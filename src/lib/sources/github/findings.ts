/**
 * Turns one static analysis into what an import shows and records: facts with the file and line they came
 * from, and the build folder a Dockerfile's own COPY lines point to. Reads snapshot text only.
 */
import { listApps, scopeRequirements, type AppRequirements, type Evidence, type RepoSnapshot } from "@/lib/analysis";
import { isDockerfileName, isTestDockerfileName } from "@/lib/analysis/dockerfile";
import { checkHealthPath } from "@/lib/domain/health-path";
import type { EvidenceRef, ImportFindings } from "@/lib/view/setup-import-review";

const MAX_ITEMS = 200, MAX_TEXTS = 50, MAX_DOCKERFILES = 100;
const SAFE_PATH = /^(?!.*\.\.)[A-Za-z0-9._@+-]+(?:\/[A-Za-z0-9._@+-]+)*$/;
const base = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const dirOf = (path: string) => path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";

/** Every Dockerfile a person can choose, in path order. Test-only images and paths a build can't name are left out. */
export function buildableDockerfiles(snapshot: RepoSnapshot): string[] {
  return snapshot.files.map(f => f.path).filter(p => p.length <= 200 && SAFE_PATH.test(p) && isDockerfileName(base(p)) && !isTestDockerfileName(base(p))).sort().slice(0, MAX_DOCKERFILES);
}

/**
 * The snapshot as `root` looks when `dockerfile` is the one that builds it. Analysis picks one Dockerfile per
 * folder; when a person chose another, its ports and commands are the ones that count.
 */
export function withChosenDockerfile(snapshot: RepoSnapshot, root: string, dockerfile: string): { snapshot: RepoSnapshot; restore: (path: string) => string } {
  const chosen = snapshot.files.find(f => f.path === dockerfile)!;
  const stand = root ? `${root}/Dockerfile` : "Dockerfile";
  const owned = (path: string) => root === "" ? dirOf(path) === "" || path === dockerfile : path === dockerfile || path.startsWith(`${root}/`);
  const files = snapshot.files.filter(f => !(isDockerfileName(base(f.path)) && owned(f.path)));
  return { snapshot: { ...snapshot, files: [...files, { path: stand, content: chosen.content }] }, restore: path => path === stand ? dockerfile : path };
}

export interface ContextSuggestion { dir: string; basis: "copy_sources" | "convention"; evidence: EvidenceRef[] }

/** COPY/ADD sources that name something specific in the build folder: no stage copies, URLs, globs or variables. */
function copySources(content: string): { source: string; line: number }[] {
  const out: { source: string; line: number }[] = [];
  let pending = "", start = 0;
  content.split(/\r?\n/).slice(0, 2_000).forEach((raw, i) => {
    const text = raw.trim();
    if (!text || text.startsWith("#")) return;
    if (!pending) start = i + 1;
    const joined = `${pending}${text.replace(/\\$/, "").trim()} `;
    if (text.endsWith("\\") && joined.length < 4_000) { pending = joined; return; }
    pending = "";
    const words = /^(?:COPY|ADD)\s+(.{1,2000})$/i.exec(joined.trim())?.[1];
    if (!words || /--from=/.test(words)) return;
    let parts = words.split(/\s+/).filter(w => !w.startsWith("--"));
    if (parts[0]?.startsWith("[")) { try { const parsed: unknown = JSON.parse(parts.join(" ")); parts = Array.isArray(parsed) ? parsed.filter((p): p is string => typeof p === "string") : []; } catch { return; } }
    for (const part of parts.slice(0, -1)) {
      const source = part.replace(/^\.?\//, "").replace(/\/+$/, "");
      if (source && source !== "." && SAFE_PATH.test(source) && !/^https?:/i.test(part)) out.push({ source, line: start });
    }
  });
  return out.slice(0, 200);
}

/**
 * Which folder a Dockerfile is written for. Its COPY sources settle it when they exist under one candidate
 * folder and not the other; otherwise the app folder that holds the Dockerfile is the usual convention, and the
 * answer says it is only that.
 */
export function suggestContext(snapshot: RepoSnapshot, root: string, dockerfile: string): ContextSuggestion {
  const content = snapshot.files.find(f => f.path === dockerfile)?.content ?? "";
  const paths = new Set<string>();
  for (const { path } of snapshot.files) { let p = path; while (p) { paths.add(p); p = dirOf(p); } }
  const inside = root !== "" && dockerfile.startsWith(`${root}/`);
  const candidates = [...new Set([inside || root !== "" ? root : "", dirOf(dockerfile), ""])];
  const sources = copySources(content);
  const scored = candidates.map(dir => ({ dir, hits: sources.filter(s => paths.has(dir ? `${dir}/${s.source}` : s.source)) }));
  const best = scored.reduce((a, b) => b.hits.length > a.hits.length ? b : a);
  if (best.hits.length > 0 && scored.every(s => s === best || s.hits.length < best.hits.length))
    return { dir: best.dir, basis: "copy_sources", evidence: [...new Set(best.hits.map(h => h.line))].slice(0, 3).map(line => ({ path: dockerfile, line })) };
  // One folder is possible: a Dockerfile at the root of a single-app repository leaves nothing to guess.
  if (candidates.length === 1) return { dir: candidates[0], basis: "copy_sources", evidence: [{ path: dockerfile }] };
  return { dir: inside ? root : "", basis: "convention", evidence: [{ path: dockerfile }] };
}

/** Analysis sentences name their folder ("… at apps/api", "web (apps/web)"). Keep the ones about this app or the whole repository. */
export function textsFor(texts: readonly string[], root: string, roots: readonly string[]): string[] {
  const names = (text: string, dir: string) => dir === ""
    ? text.includes(" at the repository root") || / \(\.\)/.test(text)
    : text.includes(`(${dir})`) || text.split(" at ").slice(1).some(rest => rest === dir || rest.startsWith(`${dir}:`) || rest.startsWith(`${dir} `) || rest.startsWith(`${dir}.`) || rest.startsWith(`${dir},`));
  return texts.filter(text => names(text, root) || !roots.some(other => other !== root && names(text, other)));
}

export function importFindings(analysis: AppRequirements, root: string, context: ImportFindings["context"], restore: (path: string) => string = p => p): ImportFindings {
  const req = scopeRequirements(analysis, root);
  const roots = listApps(analysis).map(a => a.root);
  const refs = (items: Evidence[]): EvidenceRef[] => items.filter(e => e.path).slice(0, 3).map(e => ({ path: restore(e.path).slice(0, 240), ...(e.line ? { line: e.line } : {}) }));
  const web = req.services.filter(s => s.value.kind === "web" && s.value.root === root && !s.value.image);
  // Two web servers in one folder give no single answer; a wrong guess would look like a detection.
  const only = web.length === 1 ? web[0].value : undefined;
  const port = only?.port, health = only?.healthPath;
  const path = health ? checkHealthPath(health.value) : undefined;
  return {
    format: "zenith.github-import.v1",
    ...(port && Number.isInteger(port.value) && port.value > 0 && port.value <= 65535 ? { port: { value: port.value, evidence: refs(port.evidence) } } : {}),
    ...(health && path?.ok ? { healthPath: { value: path.value, evidence: refs(health.evidence) } } : {}),
    envVars: req.envVars.slice(0, MAX_ITEMS).map(e => ({ name: e.value.name, classification: e.value.classification, evidence: refs(e.evidence) })),
    datastores: req.datastores.slice(0, MAX_ITEMS).map(d => ({ kind: d.value.kind, ...(d.value.engine ? { engine: d.value.engine } : {}), supported: d.value.supportedInV1, evidence: refs(d.evidence) })),
    migrations: req.migrations.slice(0, 20).map(m => ({ tool: m.value.tool, evidence: refs(m.evidence) })),
    context,
    risks: textsFor(req.risks, root, roots).slice(0, MAX_TEXTS).map(t => t.slice(0, 500)),
    unknowns: [
      ...(web.length > 1 ? [`${web.length} web servers were found in this folder, so the port and health path could not be read as one answer.`] : []),
      ...(req.envVars.length > MAX_ITEMS ? [`${req.envVars.length - MAX_ITEMS} more variable names were found than are listed here.`] : []),
      ...textsFor(req.unknowns, root, roots),
    ].slice(0, MAX_TEXTS).map(t => t.slice(0, 500)),
    truncated: req.truncated,
  };
}
