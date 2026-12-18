/** The guided AWS profile ships closed to new cloud writes; cancellation and readback are separate. */
import { awsPrivateBetaEnabled, providerOperationBlock } from "@/lib/beta/profile";
import { isPostgres, q } from "@/lib/db/store";
import type { Environment } from "@/lib/domain/types";
import { isServerless } from "@/lib/serverless";

const cloudHold = "AWS apply is not enabled for this private beta. The reviewed plan is available, but a shared, transactional deployment reservation and staging verification are required before any cloud dispatch.";

/** A previously prepared real workflow never becomes a local rehearsal if the target is subsequently rebound. */
export const privateWorkflowBlock = (): string | undefined => awsPrivateBetaEnabled() ? cloudHold : undefined;

export function privateDeployBlock(env?: Environment): string | undefined {
  if (!awsPrivateBetaEnabled()) return;
  const conn = env && q.connection(env.connectionId);
  if (!conn) return "Connect an environment before reviewing a deployment.";
  const blocked = providerOperationBlock(conn.provider);
  if (blocked) return blocked;
  if (conn.provider === "aws")
    return cloudHold;
  if (isPostgres() || isServerless())
    return "Guided rehearsal requires the single-writer local store until shared deployment reservations are available. Nothing was deployed.";
}
