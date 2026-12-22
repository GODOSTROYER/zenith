/** Local readback admission shared by the legacy health snapshot and log tail. */
import type { Environment, Revision } from "@/lib/domain/types";
import { q } from "@/lib/db/store";
import { explicitLocalDemo, isLocalSandboxScope } from "./local-sandbox";

type Result = { state: "simulated"; revision: Revision } |
  { state: "not_deployed" | "unavailable"; message: string };

export function sandboxReadback(workspaceId: string, env: Environment): Result {
  const unavailable = (message: string) => ({ state: "unavailable" as const, message });
  if (!env.deployedRevisionId) return { state: "not_deployed", message: "No revision is deployed in this environment." };
  if (!explicitLocalDemo()) return unavailable("No service telemetry source is connected.");
  const project = q.project(env.projectId);
  const revision = q.revision(env.deployedRevisionId);
  // Don't dereference the manifest or disclose metadata if a pointer has been corrupted.
  if (project?.id !== env.projectId || project.workspaceId !== workspaceId || !revision || revision.projectId !== env.projectId)
    return unavailable("The deployed revision is unavailable.");
  if (!isLocalSandboxScope(workspaceId, env, q.connection(env.connectionId), revision.manifest))
    return unavailable("No service telemetry source is connected.");
  // The simulator reads the newest successful rollout. Never relabel its data after a rollback.
  const last = q.deploymentsOf(env.id).find(d => d.status === "succeeded");
  if (last?.projectId !== env.projectId || last.revisionId !== revision.id)
    return unavailable("There is no matching local deployment record.");
  return { state: "simulated", revision };
}
