/**
 * Static source inspection for a bound (private) or public GitHub repository.
 *
 * What it does: resolves the ref to an immutable commit through the binding-aware immutable
 * access (installation token scoped to the ONE bound repository, contents:read, minted per call),
 * downloads the commit tarball through the bounded intake reader, and runs the existing static
 * analysis (roots, Dockerfile reader, manifests) over file TEXT. Monorepo subdirectories,
 * Dockerfile and buildpack strategies are DETECTED from file names and contents only.
 *
 * What it never does: write the tree to disk, run a package manager, Dockerfile RUN lines, build
 * scripts, git hooks or any repository-supplied code on the control-plane host. Executing the
 * build is the isolated build executor's job; this module hands off identifiers only
 * (`buildSource` has the shape of the existing SourceBundle input: repo + exact commit + path).
 */
import { createHash } from "node:crypto";
import type { Sql } from "@/lib/controlplane/types";
import { analyzeRepository, snapshotFromGithub, type BuildPlan, type Confidence } from "@/lib/analysis";
import { summarizeForSource, type SourcePlan } from "@/lib/analysis/summary";
import type { ImportFindings } from "@/lib/view/setup-import-review";
import { buildableDockerfiles, importFindings, suggestContext, withChosenDockerfile, type ContextSuggestion } from "./findings";
import { githubApiHeaders, githubSnapshotFailure, withPublicGithubCredential } from "./public-api";
import { withGithubRetry, isGithubRateLimited, githubRetryAfterMs, type GithubRetryOptions } from "./retry";
import { createGithubImmutableSourceAccess, type GithubImmutableSourceDeps } from "./runtime";
import { createGithubSourceStore } from "./store";
import { GithubSourceError, githubFailure, repository } from "./types";

export interface SourceInspectionRequest {
  workspaceId: string;
  environmentId?: string;
  owner: string;
  repo: string;
  /** Branch, tag or commit; resolved to an exact commit before any bytes are read. */
  ref: string;
  /** Optional monorepo subdirectory (repository-relative, no traversal). */
  root?: string;
  contextDir?: string;
  /** The Dockerfile a person chose, instead of the one detected for `root`. */
  dockerfile?: string;
  /**
   * Import detail: choose the only app when no folder was named, suggest the build folder when none was, and
   * return `importFindings`. Off by default, so existing callers keep the exact folder they asked for.
   */
  detail?: boolean;
  accessKind?: "public" | "installed";
  signal?: AbortSignal;
}
export interface BuildCandidate {
  root: string;
  strategy: BuildPlan["strategy"];
  dockerfile?: string;
  language?: string;
  needsDockerfile: boolean;
  confidence: Confidence;
  note: string;
}
export interface SourceInspection {
  owner: string;
  repo: string;
  repositoryId: number;
  commitSha: string;
  /** True when access went through a workspace GitHub App binding. */
  viaBinding: boolean;
  bindingId?: string;
  bindingVersion?: number;
  candidates: BuildCandidate[];
  selected?: BuildCandidate;
  monorepo: boolean;
  truncated: boolean;
  unknowns: string[];
  /** Input for the existing source/bundle interface. Present only for a Dockerfile build. */
  buildSource?: { repo: string; ref: string; dockerfile: string; contextDir: string; contextDigest: string };
  /** Every Dockerfile a person can choose, in path order (test-only ones left out). */
  dockerfiles?: string[];
  /** With `detail`: which folder the Dockerfile is written for, and why. */
  suggestedContext?: ContextSuggestion;
  /** With `detail` and something buildable: what an import shows and records. */
  importFindings?: ImportFindings;
  /** Always "static_only": nothing from the repository was executed here. */
  execution: "static_only";
  /** Browser-safe deploy plan (names only, never env values); see `@/lib/analysis/summary`. */
  plan: SourcePlan;
}

/** The digest that binds a build context to one repository, commit, directory tree and Dockerfile blob. Shared by inspection and build admission. */
export function computeContextDigest(i: { repo: string; commit: string; contextDir: string; contextTree: string; dockerfile: string; dockerfileBlob: string }): string {
  return createHash("sha256").update(JSON.stringify({ repo: i.repo, commit: i.commit, contextDir: i.contextDir, contextTree: i.contextTree, dockerfile: i.dockerfile, dockerfileBlob: i.dockerfileBlob })).digest("hex");
}

const ROOT_SEGMENT = /^[A-Za-z0-9._@+-]{1,100}$/;
/** Canonical repository-relative directory or "" for the repository root. */
export function normalizeInspectionRoot(raw: string | undefined): string {
  if (raw === undefined || raw === "" || raw === ".") return "";
  if (typeof raw !== "string" || raw.length > 200 || raw.startsWith("/") || raw.includes("\\")) throw new GithubSourceError("invalid");
  const parts = raw.replace(/\/+$/, "").split("/");
  if (parts.length > 12 || parts.some(part => !ROOT_SEGMENT.test(part) || part === "." || part === "..")) throw new GithubSourceError("invalid");
  return parts.join("/");
}

/** Walk the pinned commit tree one directory at a time. Returns the tree sha of the directory, or the blob mode for a file. */
async function walkTree(location: { owner: string; repo: string }, commitSha: string, path: string, kind: "tree" | "blob", authorization: string | undefined, fetchImpl: typeof fetch, signal?: AbortSignal, retry?: GithubRetryOptions): Promise<string> {
  let sha = commitSha;
  const parts = path === "" ? [] : path.split("/");
  const refuse = (reason: string): never => { throw new GithubSourceError("refused", reason); };
  const deadline = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(30_000)]);
  const bounded = <T>(pending: Promise<T>): Promise<T> => new Promise((resolve, reject) => {
    const stop = () => { deadline.removeEventListener("abort", stop); reject(new GithubSourceError("unavailable")); };
    deadline.addEventListener("abort", stop, { once: true });
    pending.then(value => { deadline.removeEventListener("abort", stop); if (deadline.aborted) stop(); else resolve(value); }, stop);
    if (deadline.aborted) stop();
  });
  for (let i = 0; i <= parts.length; i++) {
    if (deadline.aborted) throw new GithubSourceError("unavailable");
    const url = `https://api.github.com/repos/${location.owner}/${location.repo}/git/trees/${sha}`;
    const response = await withGithubRetry(() => {
      if (deadline.aborted) throw new GithubSourceError("unavailable");
      const pending = fetchImpl(url, { headers: githubApiHeaders(url, "application/vnd.github+json", "zenith-source-inspect", authorization), redirect: "error", signal: deadline });
      void pending.then(late => { if (deadline.aborted) void late.body?.cancel().catch(() => undefined); }, () => undefined);
      return bounded(pending);
    }, deadline, retry).catch(() => { throw new GithubSourceError("unavailable"); });
    const cap = 8 * 1024 * 1024;
    if (isGithubRateLimited(response)) {
      void response.body?.cancel().catch(() => undefined);
      const wait = githubRetryAfterMs(response, (retry?.now ?? Date.now)());
      throw githubFailure("rate_limited", { retryAfterSeconds: wait === undefined ? undefined : wait / 1000 });
    }
    if (!response.ok || Number(response.headers.get("content-length")) > cap || !response.body) {
      void response.body?.cancel().catch(() => undefined);
      return refuse("The repository tree at the pinned commit could not be read.");
    }
    const reader = response.body.getReader(), chunks: Uint8Array[] = []; let length = 0;
    let text: string;
    try {
      for (;;) {
        const next = await bounded(reader.read()); if (next.done) break;
        length += next.value.byteLength;
        if (length > cap) return refuse("A directory on the path is too large to verify.");
        chunks.push(next.value);
      }
      text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, length));
    } finally { void reader.cancel().catch(() => undefined); reader.releaseLock(); }
    const tree = JSON.parse(text) as { truncated?: unknown; tree?: { path?: unknown; mode?: unknown; type?: unknown; sha?: unknown }[] };
    if (tree.truncated === true || !Array.isArray(tree.tree)) return refuse("A directory on the path is too large to verify.");
    if (i === parts.length) return sha;
    const entry = tree.tree.find(e => e.path === parts[i]);
    if (!entry) return refuse(`${parts.slice(0, i + 1).join("/")} does not exist at the pinned commit.`);
    if (entry.mode === "120000") return refuse(`${parts.slice(0, i + 1).join("/")} is a symbolic link.`);
    const last = i === parts.length - 1;
    if (last && kind === "blob") { if (entry.type !== "blob" || !["100644", "100755"].includes(String(entry.mode)) || typeof entry.sha !== "string" || !/^[a-f0-9]{40}$/.test(entry.sha)) return refuse(`${path} is not a regular file.`); return entry.sha; }
    if (entry.type !== "tree" || typeof entry.sha !== "string" || !/^[a-f0-9]{40}$/.test(entry.sha)) return refuse(`${parts.slice(0, i + 1).join("/")} is not a directory.`);
    sha = entry.sha;
  }
  return sha;
}

/** Tree reads use the installation token for a bound repository, else the App client credential when configured. */
function treeReader(deps: GithubImmutableSourceDeps, location: { owner: string; repo: string }, commitSha: string, token: string | undefined, signal: AbortSignal) {
  const doFetch = deps.fetchImpl ?? fetch;
  return (path: string, kind: "tree" | "blob") => token
    ? walkTree(location, commitSha, path, kind, `Bearer ${token}`, doFetch, signal, deps.retry)
    : withPublicGithubCredential(deps.env, authorization => walkTree(location, commitSha, path, kind, authorization, doFetch, signal, deps.retry));
}

export function createGithubSourceInspector(deps: GithubImmutableSourceDeps & { db: () => Promise<Sql> }) {
  const access = createGithubImmutableSourceAccess(deps);
  return async function inspect(input: SourceInspectionRequest): Promise<SourceInspection> {
    const location = repository(input.owner, input.repo);
    const root = normalizeInspectionRoot(input.root);
    const chosenDockerfile = input.dockerfile === undefined ? undefined : normalizeInspectionRoot(input.dockerfile);
    if (chosenDockerfile !== undefined && (!chosenDockerfile || chosenDockerfile !== input.dockerfile)) throw new GithubSourceError("invalid");
    let contextDir = normalizeInspectionRoot(input.contextDir);
    const signal = AbortSignal.any([...(input.signal ? [input.signal] : []), AbortSignal.timeout(60_000)]);
    return access({ ...location, workspaceId: input.workspaceId, environmentId: input.environmentId, ref: input.ref, signal, accessKind: input.accessKind }, async (identity, token) => {
      // The commit SHA, not the moving ref, is fetched: analysis describes exactly what a build would get.
      const snapshot = await snapshotFromGithub({ owner: identity.owner, repo: identity.repo, ref: identity.commitSha, token, fetchImpl: deps.fetchImpl, timeoutMs: 45_000, signal, retry: deps.retry })
        .catch(error => { throw githubSnapshotFailure(error, { repository: `${identity.owner}/${identity.repo}`, ref: input.ref }) ?? error; });
      const analysis = analyzeRepository(snapshot);
      const dockerfiles = buildableDockerfiles(snapshot);
      if (chosenDockerfile !== undefined && !dockerfiles.includes(chosenDockerfile)) throw new GithubSourceError("refused", `${chosenDockerfile} is not a Dockerfile at commit ${identity.commitSha.slice(0, 7)}. Choose another one, then check again.`);
      const inside = (dir: string) => root === "" || dir === root || dir.startsWith(`${root}/`);
      const candidates: BuildCandidate[] = analysis.builds.filter(plan => inside(plan.value.root)).map(plan => ({
        root: plan.value.root, strategy: plan.value.strategy, ...(plan.value.dockerfile ? { dockerfile: plan.value.dockerfile } : {}),
        ...(plan.value.language ? { language: plan.value.language } : {}), needsDockerfile: plan.value.needsDockerfile, confidence: plan.confidence, note: plan.value.note,
      }));
      // A folder with no build found in it may still be real. One that isn't in the commit is refused, never read as an app with nothing in it.
      if (root !== "" && !candidates.length) await treeReader(deps, location, identity.commitSha, token, signal)(root, "tree");
      const unknowns = [...analysis.unknowns];
      const named = input.root !== undefined && input.root !== "";
      let selected = candidates.find(c => c.root === root);
      // Nothing was named and there is only one app: that app is the answer, wherever it lives.
      if (input.detail && !named && !selected && candidates.length === 1) selected = candidates[0];
      if (chosenDockerfile !== undefined && (named || selected || candidates.length === 0))
        selected = { root, confidence: "high", note: `${chosenDockerfile} was chosen for this app.`, ...selected, strategy: "dockerfile", dockerfile: chosenDockerfile, needsDockerfile: false };
      if (root !== "" && !selected) unknowns.push(`No build plan was detected at ${root}.`);
      if (selected && selected.strategy === "buildpack") unknowns.push("Buildpack builds need a Dockerfile before an isolated build can run; none is generated or executed here.");
      const dockerfile = selected?.strategy === "dockerfile" ? selected.dockerfile : undefined;
      let proof: { contextDir: string; contextDigest: string } | undefined;
      let suggestedContext: ContextSuggestion | undefined;
      let findings: ImportFindings | undefined;
      if (dockerfile && selected && input.detail) {
        suggestedContext = suggestContext(snapshot, selected.root, dockerfile);
        if (input.contextDir === undefined) contextDir = suggestedContext.dir;
        const detected = analysis.builds.find(b => b.value.root === selected!.root)?.value.dockerfile;
        // Another Dockerfile means another port and command: read the app again as that file builds it.
        const view = detected === dockerfile ? { analysis, restore: (path: string) => path } : (() => {
          const swapped = withChosenDockerfile(snapshot, selected!.root, dockerfile);
          return { analysis: analyzeRepository(swapped.snapshot), restore: swapped.restore };
        })();
        findings = importFindings(view.analysis, selected.root,
          contextDir !== suggestedContext.dir ? { basis: "chosen", evidence: [] } : { basis: suggestedContext.basis, evidence: suggestedContext.evidence }, view.restore);
      }
      if (dockerfile) {
        const tree = treeReader(deps, location, identity.commitSha, token, signal);
        const contextTree = await tree(contextDir, "tree");
        const dockerfileBlob = await tree(dockerfile, "blob");
        proof = { contextDir, contextDigest: computeContextDigest({ repo: `${identity.owner}/${identity.repo}`, commit: identity.commitSha, contextDir, contextTree, dockerfile, dockerfileBlob }) };
      }
      const bindingState = identity.binding ? await createGithubSourceStore(await deps.db()).getState(input.workspaceId, { repositoryId: identity.repositoryId }) : undefined;
      if (identity.binding && (!bindingState || bindingState.revoked || bindingState.binding.version !== identity.binding.version)) throw new GithubSourceError("refused");
      return {
        ...(bindingState ? { bindingId: bindingState.bindingId, bindingVersion: bindingState.binding.version } : {}),
        owner: identity.owner, repo: identity.repo, repositoryId: identity.repositoryId, commitSha: identity.commitSha, viaBinding: identity.binding !== null,
        candidates, ...(selected ? { selected } : {}), monorepo: Boolean(analysis.monorepo) || analysis.builds.length > 1,
        truncated: analysis.truncated, unknowns,
        ...(dockerfile ? { buildSource: { repo: `${identity.owner}/${identity.repo}`, ref: identity.commitSha, dockerfile, ...proof! } } : {}),
        ...(input.detail ? { dockerfiles, ...(suggestedContext ? { suggestedContext } : {}), ...(findings ? { importFindings: findings } : {}) } : {}),
        execution: "static_only" as const,
        // An absent or empty root is the whole repository (multi-app repos then ask for an app); "." is the root app.
        plan: summarizeForSource(analysis, { root: named ? root : undefined }),
      };
    });
  };
}

export interface ContextVerification {
  workspaceId: string;
  environmentId?: string;
  /** `owner/repo` */
  repository: string;
  /** the exact approved commit */
  commitSha: string;
  contextDir: string;
  dockerfile: string;
  contextDigest: string;
  signal?: AbortSignal;
}

/**
 * Build admission's check that a context directory really is what source inspection reported: the digest is
 * RE-DERIVED from the pinned commit through the same binding-scoped access (no symlink on the path, the
 * directory and the Dockerfile exist as regular tree entries), never trusted from the manifest. Returns false
 * on any mismatch or read failure; it never throws a detail that could leak repository content.
 */
export function createGithubContextVerifier(deps: GithubImmutableSourceDeps & { db: () => Promise<Sql> }) {
  const access = createGithubImmutableSourceAccess(deps);
  return async function verifyContext(input: ContextVerification): Promise<boolean> {
    try {
      const [owner, repoName, ...rest] = input.repository.split("/");
      if (!owner || !repoName || rest.length > 0 || !/^[a-f0-9]{40}$/.test(input.commitSha) || !/^[a-f0-9]{64}$/.test(input.contextDigest)) return false;
      const location = repository(owner, repoName);
      const root = normalizeInspectionRoot(input.contextDir === "." ? "" : input.contextDir);
      const dockerfile = normalizeInspectionRoot(input.dockerfile);
      if (!dockerfile || dockerfile !== input.dockerfile) return false;
      const signal = AbortSignal.any([...(input.signal ? [input.signal] : []), AbortSignal.timeout(60_000)]);
      return await access({ ...location, workspaceId: input.workspaceId, environmentId: input.environmentId, ref: input.commitSha, signal }, async (identity, token) => {
        if (identity.commitSha !== input.commitSha) return false;
        const tree = treeReader(deps, location, identity.commitSha, token, signal);
        const contextTree = await tree(root, "tree");
        const dockerfileBlob = await tree(dockerfile, "blob");
        const derived = computeContextDigest({ repo: `${identity.owner}/${identity.repo}`, commit: identity.commitSha, contextDir: root, contextTree, dockerfile, dockerfileBlob });
        return derived === input.contextDigest;
      });
    } catch {
      return false;
    }
  };
}
