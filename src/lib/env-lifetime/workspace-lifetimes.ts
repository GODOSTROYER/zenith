/** Expiry and open teardown reviews of one workspace, for the environment pages. Server only; call inside the store scope. */
import { awsPrivateBetaEnabled } from "@/lib/beta/profile";
import { db } from "@/lib/db/store";
import { log } from "@/lib/log";
import { lifetimeApplies } from "./lifetime";
import { openTeardownReviews } from "./sweep";
import { lifetimeSummary, type LifetimeSummary } from "./view";

export interface WorkspaceLifetimes {
  /** By environment id. Environments that do not expire are absent. */
  environments: Record<string, LifetimeSummary & { projectSlug: string }>;
  /** The open reviews could not be read, so their absence means nothing. */
  reviewsUnreadable: boolean;
}

export async function workspaceLifetimes(workspaceId: string, now = Date.now()): Promise<WorkspaceLifetimes> {
  const result: WorkspaceLifetimes = { environments: {}, reviewsUnreadable: false };
  if (!awsPrivateBetaEnabled()) return result;
  const { projects, environments, connections } = db();
  const slugs = new Map(projects.filter((p) => p.workspaceId === workspaceId).map((p) => [p.id, p.slug]));
  const providers = new Map(connections.filter((c) => c.workspaceId === workspaceId).map((c) => [c.id, c.provider]));
  let opened = new Map<string, string>();
  try { opened = new Map((await openTeardownReviews(workspaceId)).map((r) => [r.environmentId, r.openedAt])); }
  catch { result.reviewsUnreadable = true; log.warn("open teardown reviews could not be read", { scope: "env-lifetime", workspaceId }); }
  for (const env of environments) {
    const projectSlug = slugs.get(env.projectId);
    if (projectSlug === undefined || !lifetimeApplies(env, providers.get(env.connectionId), true)) continue;
    result.environments[env.id] = { ...lifetimeSummary(env, now, opened.get(env.id)), projectSlug };
  }
  return result;
}
