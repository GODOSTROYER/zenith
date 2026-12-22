/** Navigation hint only. Never a permission, stored assignment or arbitrary return URL. */
const WORKSPACE_ACCOUNTS = "/workspace/cloud-accounts";
const AWS_SETUP = "/platform/connections/aws";
const id = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value);
type Search = Pick<URLSearchParams, "getAll">;
interface Origin { workspaceId: string; projectId: string; environmentId?: string }
interface VisibleScope {
  workspace: { id: string };
  projects: ReadonlyArray<{ id: string; workspaceId: string; slug: string; name: string }>;
  environments: ReadonlyArray<{ id: string; projectId: string; name: string }>;
}
export interface CloudHandoff {
  href: string;
  label: string;
  origin: Origin;
}

function encodeOrigin(origin: Origin): string | undefined {
  if (!id(origin.workspaceId) || !id(origin.projectId) || (origin.environmentId !== undefined && !id(origin.environmentId))) return;
  const q = new URLSearchParams({ fromWorkspace: origin.workspaceId, fromProject: origin.projectId });
  if (origin.environmentId) q.set("fromEnv", origin.environmentId);
  return q.toString();
}

export function workspaceAccountsHref(origin: Origin): string {
  const q = encodeOrigin(origin);
  return q ? WORKSPACE_ACCOUNTS + "?" + q : WORKSPACE_ACCOUNTS;
}

export function cloudReturn(search: Search | null | undefined, data: VisibleScope | null | undefined): CloudHandoff | undefined {
  if (!data || !search) return;
  const ws = search.getAll("fromWorkspace"), projects = search.getAll("fromProject"), envs = search.getAll("fromEnv");
  if (ws.length !== 1 || projects.length !== 1 || envs.length > 1 || !id(ws[0]) || !id(projects[0]) || (envs.length === 1 && !id(envs[0])) || ws[0] !== data.workspace.id) return;
  const project = data.projects.find(p => p.id === projects[0] && p.workspaceId === data.workspace.id);
  if (!project || !id(project.slug)) return;
  const env = envs[0] && data.environments.find(e => e.id === envs[0] && e.projectId === project.id);
  const origin = { workspaceId: data.workspace.id, projectId: project.id, ...(env ? { environmentId: env.id } : {}) };
  // A deleted/foreign/missing environment is not permission to select this project's first environment.
  return env
    ? { origin, href: "/p/" + project.slug + "/cloud-accounts?env=" + encodeURIComponent(env.id), label: "Choose hosting for " + project.name + " · " + env.name }
    : { origin, href: "/p/" + project.slug + "/settings#environments", label: "Choose an environment in " + project.name };
}

/** Attach only verified opaque IDs, only within these first-party flows. Never forward to a provider. */
export function carryCloudReturn(path: string, handoff?: CloudHandoff): string {
  if (!handoff || (path !== AWS_SETUP && !/^\/workspace\/cloud-accounts(?:\/health(?:\/[A-Za-z0-9_-]+)?)?$/.test(path))) return path;
  const q = encodeOrigin(handoff.origin);
  return q ? path + "?" + q : path;
}
