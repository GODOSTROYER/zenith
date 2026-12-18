/** Non-secret breadcrumb. It never grants repository access and is not an OAuth redirect. */
type Hint = { projectId: string; env?: string; at: number };
const keyFor = (ws: string) => `zenith:resume-github-import:${ws}`;
const MAX_AGE = 30 * 60 * 1000;

export function rememberGithubProject(storage: Pick<Storage,"setItem">, ws: string, projectId: string, at = Date.now(), env?: string) {
  storage.setItem(keyFor(ws), JSON.stringify({ projectId, at, ...(env && /^[a-zA-Z0-9_-]{1,100}$/.test(env) ? { env } : {}) }));
}

export function resumeGithubProject(storage: Pick<Storage,"getItem">, ws: string, projects: readonly {id: string; name: string; slug: string}[], now = Date.now()) {
  try {
    const raw = storage.getItem(keyFor(ws));
    if (!raw) return undefined;
    const hint = JSON.parse(raw) as Hint;
    if (typeof hint?.at !== "number" || now < hint.at || now - hint.at > MAX_AGE) return undefined;
    const project = projects.find(p => p.id === hint.projectId);
    // Build the destination from a currently visible project, never from stored URLs.
    if (!project || !/^[a-z0-9][a-z0-9-]*$/.test(project.slug)) return undefined;
    const params = new URLSearchParams({ step: "choose" });
    if (typeof hint.env === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(hint.env)) params.set("env", hint.env);
    return { name: project.name, href: `/p/${encodeURIComponent(project.slug)}/setup/github?${params}` };
  } catch { return undefined; }
}

export function forgetGithubProject(storage: Pick<Storage,"removeItem">, ws: string) {
  storage.removeItem(keyFor(ws));
}

export class ImportReviewError extends Error {}

export interface ImportTarget { projectId: string; bindingId: string; ref: string; root: string; contextDir: string }
type ActiveSource = ImportTarget & { revoked?: boolean };
type Snapshot<T extends ActiveSource> = { version: number; source: T | null };

export function targetAttached(current: ActiveSource | null, target: ImportTarget) {
  return current !== null && !current.revoked && current.projectId === target.projectId &&
    current.bindingId === target.bindingId && current.ref === target.ref && current.root === target.root && current.contextDir === target.contextDir;
}

/**
 * Reconcile with the authoritative source before writing. A successful attach
 * whose response was lost is resumable. A *different* concurrent selection
 * is never silently replaced. The separately retriable draft write is keyed
 * durably by the service action, not by a browser flag.
 */
export async function ensureImportSource<T extends ActiveSource>(target: ImportTarget, reviewedVersion: number,
  read: () => Promise<Snapshot<T>>, attach: (expectedVersion: number) => Promise<Snapshot<T>>) {
  const current = await read();
  if (targetAttached(current.source, target)) return current;
  if (current.version !== reviewedVersion) throw new ImportReviewError("The project source changed. Refresh the source and review it before continuing.");
  try {
    const saved = await attach(reviewedVersion);
    if (!targetAttached(saved.source, target)) throw new ImportReviewError("The selected repository and branch are not attached.");
    return saved;
  } catch (err) {
    const reconciled = await read();
    if (targetAttached(reconciled.source, target)) return reconciled;
    throw err;
  }
}
