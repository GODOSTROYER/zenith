"use client";
/**
 * 33 step 2 — "Choose a repository": a connected repository, a branch, the app
 * folder, Dockerfile and build folder, then the port and health path found in
 * the code (or marked as assumptions). Continue attaches the source to the
 * project, adds or updates the draft service pinned to the inspected commit,
 * and keeps the findings for the review page. Nothing deploys.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowRight, CheckCircle2, Info } from "lucide-react";
import { DetailCard } from "@/components/flow/detail-card";
import { FlowActions, FocusedFlow } from "@/components/flow/focused-flow";
import { useRunAction } from "@/components/screens/use-run-action";
import { useProjectData } from "@/components/shell/project-context";
import { languageLabel } from "@/components/sources/analysis-labels";
import { Evidence, FindingsList, OpenQuestions, SourceFactsList } from "@/components/sources/import-review";
import { sourceError } from "@/components/sources/repository-picker";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { cx } from "@/lib/format";
import {
  attachProjectSource,
  inspectImport,
  inspectRepository,
  readBranches,
  readProjectSource,
  type GithubBranch,
  type GithubInspection,
  type ProjectSourceView,
} from "@/lib/client/setup-github";
import {
  buildCheck,
  buildFolderOptions,
  continueBlockedReason,
  defaultImportTarget,
  NEW_SERVICE,
  serviceNameFor,
  updatableServices,
  type BuildCheck,
  type SetupGithubModel,
} from "@/lib/view/setup-github";
import { slugify } from "@/lib/importers/types";
import type { Service } from "@/lib/domain/types";
import { checkHealthPath } from "@/lib/domain/health-path";
import type { GitSource } from "@/lib/view/github-build-draft";
import { DEFAULT_WEB_PORT, importQuestions, suppliedEnv } from "@/lib/view/setup-import-review";
import { repositoryConflict } from "@/lib/view/setup-repository-rule";
import { ensureImportSource, ImportReviewError, targetAttached } from "@/lib/view/github-import";
import { AccountIcon, AccountTrailing, LinkedMarks } from "./parts";

type Loaded<T> = { status: "idle" } | { status: "loading" } | { status: "error"; message: string } | { status: "ready"; data: T };

const CHECK_ICON = { ok: CheckCircle2, warn: AlertTriangle, info: Info } as const;
const CHECK_INK = { ok: "text-ok", warn: "text-warn", info: "text-info" } as const;

export function ChooseStep({
  model,
  back,
  onCancel,
  addRepositoryHref,
  reviewHref,
  pagination,
}: {
  model: SetupGithubModel;
  back: string;
  onCancel: () => void;
  addRepositoryHref: string;
  reviewHref: string;
  pagination?: ReactNode;
}) {
  const { project } = useProjectData();
  const router = useRouter();
  const workspaceId = project.workspaceId;
  const { run } = useRunAction();

  const firstConnected = model.repositories.find((r) => !r.disabled)?.bindingId ?? "";
  const [bindingId, setBindingId] = useState(firstConnected);
  const [branch, setBranch] = useState<string>();
  const [branches, setBranches] = useState<Loaded<GithubBranch[]>>({ status: "idle" });
  const [providerDefault, setProviderDefault] = useState<string>();
  const [nextBranches, setNextBranches] = useState<string | null>(null);
  const [loadingBranches, setLoadingBranches] = useState(false);
  const [branchPageError, setBranchPageError] = useState<string>();
  const branchLifetime = useRef<AbortSignal | null>(null);
  const paging = useRef(false);
  const selectionTouched = useRef(false);
  const [inspection, setInspection] = useState<Loaded<GithubInspection>>({ status: "idle" });
  const [root, setRoot] = useState<string>();
  // Inspecting one app returns only that app, so the folders found at this commit are kept for switching between them.
  const [found, setFound] = useState<{ key: string; folders: Map<string, string> }>({ key: "", folders: new Map() });
  const [attempt, setAttempt] = useState(0);
  const [source, setSource] = useState<Loaded<{ source: ProjectSourceView | null; version: number }>>({ status: "loading" });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [archived, setArchived] = useState(false);
  // Absent means "what the inspection detected"; a value is a person's own choice at the same commit.
  const [dockerfile, setDockerfile] = useState<string>();
  const [contextDir, setContextDir] = useState<string>();
  const [edits, setEdits] = useState<{ target?: string; name?: string; port?: string; health?: string }>({});
  const forgetChoices = () => { setDockerfile(undefined); setContextDir(undefined); setEdits({}); setFailure(undefined); };
  const inFlight = useRef(false);

  const repository = model.repositories.find((r) => r.bindingId === bindingId);

  // The project's current source and its version (the attach is compare-and-set on it).
  useEffect(() => {
    const controller = new AbortController();
    setSource({ status: "loading" });
    readProjectSource(workspaceId, project.id, controller.signal)
      .then((data) => !controller.signal.aborted && setSource({ status: "ready", data }))
      .catch((error: unknown) => !controller.signal.aborted && setSource({ status: "error", message: sourceError(error) }));
    return () => controller.abort();
  }, [workspaceId, project.id, attempt]);

  const current = source.status === "ready" ? source.data.source : null;
  const preferredRef = !selectionTouched.current && current && !current.revoked && current.bindingId === bindingId ? current.ref : undefined;
  const preferredRoot = preferredRef && current?.root ? current.root : undefined;
  useEffect(() => {
    if (!selectionTouched.current && current && !current.revoked && model.repositories.some(r => r.bindingId === current.bindingId && !r.disabled)) setBindingId(current.bindingId);
  }, [current, model.repositories]);

  // Branches of the chosen repository. Trust the provider or the attached
  // source, never a name heuristic; show a default even when it is on page 2.
  useEffect(() => {
    setBranch(undefined);
    setInspection({ status: "idle" });
    setRoot(preferredRoot);
    setDockerfile(undefined); setContextDir(undefined); setEdits({}); setArchived(false);
    setProviderDefault(undefined); setNextBranches(null); setBranchPageError(undefined);
    setLoadingBranches(false); paging.current = false;
    if (!bindingId) {
      setBranches({ status: "idle" });
      return;
    }
    const controller = new AbortController();
    branchLifetime.current = controller.signal;
    setBranches({ status: "loading" });
    readBranches(workspaceId, bindingId, controller.signal)
      .then((out) => {
        if (controller.signal.aborted) return;
        setBranches({ status: "ready", data: out.branches });
        setProviderDefault(out.defaultBranch);
        setArchived(Boolean(out.archived));
        setNextBranches(out.nextCursor ?? null);
        setBranch(out.branches.length ? preferredRef || out.defaultBranch : undefined);
      })
      .catch((error: unknown) => !controller.signal.aborted && setBranches({ status: "error", message: sourceError(error) }));
    return () => controller.abort();
  }, [workspaceId, bindingId, attempt, preferredRef, preferredRoot]);

  const loadBranchPage = async () => {
    const signal = branchLifetime.current;
    if (!signal || signal.aborted || paging.current || !nextBranches) return;
    paging.current = true; setLoadingBranches(true); setBranchPageError(undefined);
    try {
      const out = await readBranches(workspaceId, bindingId, signal, nextBranches);
      if (signal.aborted) return;
      if (out.nextCursor === nextBranches) throw new Error("Branch list did not advance. Refresh and retry.");
      setBranches(prior => prior.status !== "ready" ? prior : ({ status: "ready", data: [...new Map([...prior.data, ...out.branches].map(b => [b.name, b])).values()] }));
      setNextBranches(out.nextCursor ?? null);
    } catch (err) { if (!signal.aborted) setBranchPageError(sourceError(err)); }
    finally { if (!signal.aborted) { paging.current = false; setLoadingBranches(false); } }
  };

  // The build check: inspect the branch (and, once chosen, one folder or Dockerfile at the same commit).
  const pinnedCommit = inspection.status === "ready" ? inspection.data.commitSha : undefined;
  const pinned = useRef<string | undefined>(undefined);
  pinned.current = pinnedCommit;
  useEffect(() => {
    if (!repository || repository.disabled || !branch) return;
    const controller = new AbortController();
    setInspection({ status: "loading" });
    inspectRepository(
      workspaceId,
      { repository: repository.fullName, ref: branch, root, dockerfile, contextDir,
        ...((root ?? dockerfile ?? contextDir) !== undefined && pinned.current ? { commit: pinned.current } : {}) },
      controller.signal
    )
      .then((data) => {
        if (controller.signal.aborted) return;
        const key = `${bindingId}@${data.commitSha}`;
        setFound((before) => ({ key, folders: new Map([...(before.key === key ? before.folders : []), ...appFolders(data)]) }));
        setInspection({ status: "ready", data });
      })
      .catch((error: unknown) => !controller.signal.aborted && setInspection({ status: "error", message: sourceError(error) }));
    return () => controller.abort();
    // `repository` is derived from bindingId; re-running on its identity would refetch each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, bindingId, branch, root, dockerfile, contextDir, attempt]);

  const check: BuildCheck | undefined = inspection.status === "ready" ? buildCheck(inspection.data) : undefined;
  const result = inspection.status === "ready" ? inspection.data : undefined;
  const findings = check?.ready ? result?.importFindings : undefined;
  const manifest = project.workingManifest;
  const conflict = repository ? repositoryConflict(manifest, repository.fullName) : undefined;
  const defaultName = result && check?.candidate ? serviceNameFor(result.repo, check.candidate.root) : "";
  const updatable = repository ? updatableServices(manifest.services, repository.fullName) as (Service & { source: GitSource })[] : [];
  const target = edits.target ?? (repository && check?.candidate?.dockerfile ? defaultImportTarget(manifest.services, repository.fullName, { name: defaultName, dockerfile: check.candidate.dockerfile }) : NEW_SERVICE);
  const updating = target === NEW_SERVICE ? undefined : updatable.find(s => s.id === target);
  const taken = [...manifest.services, ...manifest.resources].map(node => node.name);
  const name = edits.name ?? defaultName;
  const nameError = updating || !check?.ready ? undefined : slugify(name, "") === "" ? "Use at least two letters or digits."
    : taken.includes(slugify(name, "")) ? `The draft already has "${slugify(name, "")}". Choose another name${updatable.some(s => s.name === slugify(name, "")) ? ", or update that service" : ""}.` : undefined;
  // An existing service keeps its own settings; otherwise the code's value, otherwise a default that is labelled as one.
  const portText = edits.port ?? String(updating?.port ?? findings?.port?.value ?? DEFAULT_WEB_PORT);
  const port = /^[1-9]\d{0,4}$/.test(portText.trim()) && Number(portText) <= 65535 ? Number(portText) : undefined;
  const portError = port === undefined ? "Enter a port from 1 to 65535." : undefined;
  const healthText = (edits.health ?? updating?.healthPath ?? findings?.healthPath?.value ?? "").trim();
  const healthCheck = healthText ? checkHealthPath(healthText) : undefined;
  const healthError = healthCheck && !healthCheck.ok ? healthCheck.error : undefined;
  const proposed = result?.buildSource && check?.ready ? {
    ...(updating ?? { id: NEW_SERVICE, name: slugify(name, "web"), kind: "web" as const, size: "small" as const, replicas: 1, env: [], ownership: "managed" as const }),
    port, healthPath: healthText || undefined,
    source: { type: "git" as const, ...result.buildSource },
  } : undefined;
  const questions = proposed ? importQuestions(manifest, proposed, findings) : [];
  const blocked =
    (repository && !repository.disabled ? conflict : undefined) ??
    continueBlockedReason({ bindingId: repository && !repository.disabled ? bindingId : undefined, branch, check, checking: inspection.status === "loading" }) ??
    nameError ?? portError ?? healthError ??
    (source.status === "loading" ? "Reading this project's source…" : source.status === "error" ? "Retry reading this project's source first." : undefined);

  const branchOptions = useMemo(() => {
    // GitHub names a default branch even for a repository without a single commit; there is nothing to choose then.
    if (branches.status !== "ready" || branches.data.length === 0) return [];
    const options = new Map(branches.data.map(b => [b.name, b.protected ? `${b.name} · protected` : b.name]));
    if (providerDefault) options.set(providerDefault, `${options.get(providerDefault) ?? providerDefault} · default`);
    if (branch && !options.has(branch)) options.set(branch, `${branch} · attached`);
    return [...options].map(([value,label]) => ({ value, label }));
  }, [branches, providerDefault, branch]);

  const proceed = async () => {
    if (blocked || inFlight.current || source.status !== "ready" || inspection.status !== "ready" || !check?.candidate || !branch || !repository) return;
    inFlight.current = true; setBusy(true); setFailure(undefined);
    const candidate = check.candidate;
    let attached = false;
    try {
      let checked = inspection.data;
      if (candidate.dockerfile && !checked.buildSource && candidate.root) {
        const before = checked;
        checked = await inspectRepository(workspaceId, { repository: repository.fullName, ref: branch, commit: before.commitSha, root: candidate.root, dockerfile, contextDir });
        if (checked.commitSha !== before.commitSha || checked.bindingVersion !== before.bindingVersion)
          throw new ImportReviewError("The inspected revision or repository grant changed. Refresh and review before continuing.");
      }
      if (!checked.viaBinding || checked.bindingId !== bindingId || `${checked.owner}/${checked.repo}`.toLowerCase() !== repository.fullName.toLowerCase())
        throw new ImportReviewError("The repository connection changed during inspection. Refresh and review the source again.");
      const proof = checked.buildSource;
      if (!candidate.dockerfile || !proof || ( proof.repo.toLowerCase() !== repository.fullName.toLowerCase() || proof.ref !== checked.commitSha || proof.dockerfile !== candidate.dockerfile))
        throw new ImportReviewError("The selected Dockerfile has no matching inspected commit. Refresh the build check before continuing.");
      const importTarget = { projectId: project.id, bindingId, ref: branch, root: candidate.root, contextDir: proof.contextDir };
      const saved = await ensureImportSource(importTarget, source.data.version,
        () => readProjectSource(workspaceId, project.id), expectedVersion => attachProjectSource(workspaceId, { ...importTarget, expectedVersion }));
      attached = true; setSource({ status: "ready", data: saved });
      const result = await run("system.addService", {
        input: {
          projectId: project.id, name: updating?.name ?? slugify(name, "web"), kind: "web",
          repo: `https://github.com/${repository.fullName}`, ref: proof.ref, dockerfile: proof.dockerfile,
          port, healthPath: healthText,
          githubImport: { bindingId, branch, root: candidate.root, proof: { contextDir: proof.contextDir, contextDigest: proof.contextDigest },
            ...(updating ? { replaces: { serviceId: updating.id, ref: updating.source.ref } } : {}) },
        },
        scope: { projectId: project.id },
      }, { silent: true });
      if (!result) { setFailure("The source is attached. Review the service error, then continue again. A retry will not create another copy."); return; }
      const serviceId = (result.data as { serviceId?: string } | undefined)?.serviceId;
      // The review page inspects the same commit again when this does not land, so it never blocks the way there.
      if (serviceId) await inspectImport(workspaceId, { projectId: project.id, serviceId, branch, root: candidate.root }).catch(() => undefined);
      router.push(reviewHref);
    } catch (error) {
      setFailure(`${attached ? "The source is attached. " : ""}${error instanceof ImportReviewError ? error.message : sourceError(error)}`);
    } finally { inFlight.current = false; setBusy(false); }
  };

  const retry = () => setAttempt((n) => n + 1);

  return (
    <FocusedFlow
      ground="dots"
      back={{ href: back, label: "Back" }}
      illustration={<LinkedMarks />}
      title="Choose a repository"
      subtitle="Pick what to build. You review everything before it deploys."
      footer={
        <div className="space-y-4">
          <FlowActions
            secondary={
              <Button variant="quiet" size="lg" onClick={onCancel}>
                Cancel
              </Button>
            }
            primary={
              <Button variant="primary" size="lg" busy={busy} disabled={Boolean(blocked)} disabledReason={blocked} onClick={() => void proceed()}>
                Continue
                <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </Button>
            }
          />
          <div aria-live="polite" className="space-y-3">
            {failure && <Callout tone="err" actions={<Button size="sm" variant="quiet" onClick={retry}>Refresh source</Button>}>{failure}</Callout>}
            <p className="text-center text-[13px] text-ink-mute">
              Continue adds this app to your draft. Nothing is built or deployed yet.
            </p>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {model.revokedNote && <Callout tone="warn">{model.revokedNote}</Callout>}
        {source.status === "error" && (
          <Callout tone="err" title="This project's source couldn't be read" actions={<Button size="sm" variant="quiet" onClick={retry}>Retry</Button>}>
            {source.message}
          </Callout>
        )}
        <DetailCard
          icon={<AccountIcon />}
          title={model.account!.name}
          subtitle={model.account!.typeLabel}
          trailing={<AccountTrailing account={model.account!} />}
          footer={
            <Link href={addRepositoryHref} className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-signal-text hover:underline">
              Connect another repository
              <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
            </Link>
          }
        >
          <div className="space-y-4">
            <Field label="Repository">
              <Select
                value={bindingId}
                placeholder="Choose a repository"
                disabled={busy}
                options={model.repositories.map((r) => ({ value: r.bindingId, label: r.note ? `${r.fullName} · ${r.note}` : r.fullName, disabled: r.disabled }))}
                onChange={(event) => { selectionTouched.current = true; setBranch(undefined); setInspection({ status: "idle" }); setRoot(undefined); forgetChoices(); setBindingId(event.target.value); }}
              />
            </Field>
            {pagination}
            {conflict && <Callout tone="warn" title="This project uses another repository">{conflict}</Callout>}
            <Field label="Branch" help="Zenith builds the newest commit on this branch as it is now. Later pushes don't deploy by themselves.">
              {branches.status === "loading" ? (
                <Skeleton height={40} />
              ) : (
                <Select
                  value={branch ?? ""}
                  placeholder={branches.status === "ready" && branchOptions.length === 0 ? "No branches" : "Choose a branch"}
                  disabled={busy || branches.status !== "ready" || branchOptions.length === 0}
                  options={branchOptions}
                  onChange={(event) => {
                    setRoot(undefined); setInspection({ status: "idle" }); forgetChoices();
                    setBranch(event.target.value);
                  }}
                />
              )}
            </Field>
            {nextBranches && <Button size="sm" variant="quiet" busy={loadingBranches} disabled={busy} onClick={() => void loadBranchPage()}>Load more branches</Button>}
            {branchPageError && <Callout tone="warn">{branchPageError}</Callout>}
            {branches.status === "error" && (
              <Callout tone="err" actions={<Button size="sm" variant="quiet" onClick={retry}>Retry</Button>}>
                {branches.message}
              </Callout>
            )}
            {branches.status === "ready" && branchOptions.length === 0 && (
              <Callout tone="warn" title="This repository is empty" actions={<Button size="sm" variant="quiet" onClick={retry}>Check again</Button>}>
                Push a first commit that includes a Dockerfile, then check again.
              </Callout>
            )}
            {archived && (
              <Callout tone="info" title="This repository is archived on GitHub">
                You can still deploy it, but nobody can push a fix until its owner unarchives it.
              </Callout>
            )}
            <BuildResult
              inspection={inspection}
              check={check}
              root={root}
              folders={found.folders}
              disabled={busy}
              onRoot={(value) => { setRoot(value); forgetChoices(); }}
              onDockerfile={(value) => { setDockerfile(value); setContextDir(undefined); setEdits({}); setFailure(undefined); }}
              onContextDir={(value) => { setContextDir(value); setFailure(undefined); }}
              onRetry={retry}
            />
            {proposed && result && (
              <>
                <section aria-label="Service settings" className="space-y-4">
                  {updatable.length > 0 && (
                    <Field label="Add to the draft as" help={updating ? `Moves ${updating.name} to this commit. Its variables, connections and size stay as they are.` : "Adds a separate service built from the same repository."}>
                      <Select value={target} disabled={busy}
                        options={[...updatable.map(s => ({ value: s.id, label: `Update ${s.name}` })), { value: NEW_SERVICE, label: "A new service" }]}
                        onChange={event => setEdits({ target: event.target.value })} />
                    </Field>
                  )}
                  {!updating && (
                    <Field label="Service name" error={nameError}>
                      <Input value={name} maxLength={31} disabled={busy} autoComplete="off" spellCheck={false} onChange={event => setEdits(e => ({ ...e, name: event.target.value }))} />
                    </Field>
                  )}
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Port" error={portError} help={findings?.port && findings.port.value === port ? <Evidence items={findings.port.evidence} />
                      : findings?.port ? `Your code points to port ${findings.port.value}.` : "Not found in your code, so this is an assumption. Check it matches your app."}>
                      <Input value={portText} inputMode="numeric" maxLength={5} disabled={busy} autoComplete="off" onChange={event => setEdits(e => ({ ...e, port: event.target.value }))} />
                    </Field>
                    <Field label="Health check path" error={healthError} help={findings?.healthPath && findings.healthPath.value === healthText ? <Evidence items={findings.healthPath.evidence} />
                      : findings?.healthPath ? `Your code has ${findings.healthPath.value}.` : "Not found in your code. Leave empty to use the hosting provider's default check."}>
                      <Input value={edits.health ?? healthText} placeholder="/health" maxLength={200} disabled={busy} autoComplete="off" spellCheck={false} onChange={event => setEdits(e => ({ ...e, health: event.target.value }))} />
                    </Field>
                  </div>
                </section>
                <section aria-label="What will be built" className="space-y-2 border-t border-line pt-4">
                  <h3 className="text-[14px] font-semibold text-ink">What will be built</h3>
                  <SourceFactsList facts={{ repository: repository!.fullName, commitSha: result.commitSha, ref: result.commitSha, branch, dockerfile: result.buildSource!.dockerfile, contextDir: result.buildSource!.contextDir, port, healthPath: healthText || undefined, findings }} />
                </section>
                {questions.length > 0 && (
                  <section aria-label="Not sure yet" className="space-y-3 border-t border-line pt-4">
                    <h3 className="text-[14px] font-semibold text-ink">Not sure yet ({questions.length})</h3>
                    <p className="text-[13px] text-ink-mute">You confirm these on the review page before anything deploys. Add missing variables and databases from the draft.</p>
                    <OpenQuestions questions={questions} />
                  </section>
                )}
                {findings && (
                  <details className="border-t border-line pt-4">
                    <summary className="cursor-pointer text-[13px] font-semibold text-signal-text">Variables, data stores and risks found in the code</summary>
                    <div className="mt-3"><FindingsList findings={findings} supplied={updating ? suppliedEnv(manifest, updating) : new Set()} /></div>
                  </details>
                )}
              </>
            )}
            {current && (
              <p className="text-[13px] text-ink-mute [overflow-wrap:anywhere]">
                Attached now: {current.repository} ({current.ref}).{" "}
                {repository && branch && check?.candidate && targetAttached(current, { projectId: project.id, bindingId, ref: branch, root: check.candidate.root, contextDir: result?.buildSource?.contextDir ?? "" })
                  ? "Continue resumes this import." : "Continuing with a different selection replaces the attached source."}
              </p>
            )}
          </div>
        </DetailCard>
      </div>
    </FocusedFlow>
  );
}

/** A source plan can advertise app roots beyond the build candidates (for example, services without a Dockerfile). */
function appFolders(result: GithubInspection): Map<string, string> {
  const folders = new Map<string, string>();
  for (const c of result.candidates) folders.set(c.root, `${c.root || "Repository root"}${c.language ? ` · ${languageLabel(c.language)}` : ""}`);
  if (result.plan?.multiApp) for (const app of result.plan.apps)
    if (!folders.has(app.root)) folders.set(app.root, app.root || "Repository root");
  return folders;
}

function BuildResult({
  inspection,
  check,
  root,
  folders,
  disabled,
  onRoot,
  onDockerfile,
  onContextDir,
  onRetry,
}: {
  inspection: Loaded<GithubInspection>;
  check: BuildCheck | undefined;
  root: string | undefined;
  folders: Map<string, string>;
  disabled: boolean;
  /** `undefined` looks at the whole repository again */
  onRoot: (root: string | undefined) => void;
  onDockerfile: (path: string) => void;
  onContextDir: (dir: string) => void;
  onRetry: () => void;
}) {
  if (inspection.status === "idle") return null;
  if (inspection.status === "loading")
    return (
      <p role="status" className="rounded-ctl bg-inset px-3 py-2.5 text-[13px] text-ink-mute">
        Reading this branch’s build files. Your code is not run.
      </p>
    );
  if (inspection.status === "error")
    return (
      <Callout tone="err" title="Build check failed" actions={<Button size="sm" variant="quiet" onClick={onRetry}>Retry</Button>}>
        {inspection.message}
      </Callout>
    );
  if (!check) return null;
  const Icon = CHECK_ICON[check.tone];
  const result = inspection.data;
  const dockerfiles = result.dockerfiles ?? [], chosen = result.buildSource;
  const canPickDockerfile = !check.needsRoot && (dockerfiles.length > 1 || (dockerfiles.length === 1 && !chosen));
  const buildFolders = chosen && check.candidate ? buildFolderOptions(check.candidate.root, chosen.dockerfile, chosen.contextDir) : [];
  const suggested = result.suggestedContext;
  return (
    <section aria-label="Build check" className="space-y-3 rounded-ctl bg-inset px-3 py-3">
      <div className="flex items-start gap-2.5">
        <Icon aria-hidden="true" className={cx("mt-0.5 h-4 w-4 shrink-0", CHECK_INK[check.tone])} strokeWidth={1.75} />
        <div className="min-w-0">
          <p className="text-[14px] font-semibold text-ink">{check.title}</p>
          <p className="mt-0.5 text-[13px] text-ink-mute [overflow-wrap:anywhere]">{check.detail}</p>
        </div>
      </div>
      {(folders.size > 1 || (check.needsRoot && folders.size > 0)) && (
        <Field label="App folder">
          <Select
            value={root ?? (!check.needsRoot && result.selected ? result.selected.root || "." : "")}
            placeholder="Choose an app folder"
            disabled={disabled}
            options={[...folders].map(([folder, label]) => ({ value: folder || ".", label }))}
            onChange={(event) => onRoot(event.target.value)}
          />
        </Field>
      )}
      {folders.size <= 1 && root !== undefined && <Button size="sm" variant="quiet" disabled={disabled} onClick={() => onRoot(undefined)}>Choose another app folder</Button>}
      {canPickDockerfile && (
        <Field label="Dockerfile" help={dockerfiles.length > 1 ? `${dockerfiles.length} Dockerfiles are in this repository. Pick the one that builds this app.` : undefined}>
          <Select value={chosen?.dockerfile ?? ""} placeholder="Choose a Dockerfile" disabled={disabled}
            options={dockerfiles.map(path => ({ value: path, label: path }))} onChange={(event) => onDockerfile(event.target.value)} />
        </Field>
      )}
      {chosen && buildFolders.length > 1 && (
        <Field label="Build folder" help={suggested && suggested.dir === chosen.contextDir
          ? suggested.basis === "copy_sources" ? <Evidence items={suggested.evidence} /> : "An assumption: the Dockerfile doesn't say which folder it copies from."
          : "The folder your Dockerfile copies files from."}>
          <Select value={chosen.contextDir || "."} disabled={disabled} options={buildFolders.map(dir => ({ value: dir || ".", label: dir || "Repository root" }))}
            onChange={(event) => onContextDir(event.target.value === "." ? "" : event.target.value)} />
        </Field>
      )}
      {!check.ready && !check.needsRoot && <Button size="sm" variant="quiet" onClick={onRetry}>Check again</Button>}
      {inspection.data.truncated && (
        <p className="text-[12px] text-warn">The repository exceeded an analysis limit; some folders were not checked.</p>
      )}
    </section>
  );
}
