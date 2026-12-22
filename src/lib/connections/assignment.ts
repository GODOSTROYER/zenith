import { createHash } from "node:crypto";
import type { CloudConnection } from "@/lib/domain/types";
import { confirmsCustomerAwsIdentity } from "./assignment-policy";

export const AWS_ASSIGNMENT_BLOCK = "This workspace cannot confirm an eligible AWS connection. Review its saved identity and connection health before selecting it.";
/** Optional, opaque evidence of this saved scoped identity. No request to AWS.
 * Used for stale-review detection, never as a substitute for current authorization. */
export async function readAwsPlacementEvidence(workspaceId: string, product: CloudConnection): Promise<string | undefined> {
  if (product.provider !== "aws" || product.workspaceId !== workspaceId || product.status !== "healthy" || product.revokedAt || !product.platformConnectionId) return undefined;
  try {
    const [{ repos }, { bridgeDeps }] = await Promise.all([import("@/lib/controlplane/db"), import("@/lib/bridge/deps")]);
    const stored = await repos.connections.get(await bridgeDeps().connectionSql(), workspaceId, product.platformConnectionId);
    if (!stored || !confirmsCustomerAwsIdentity(workspaceId, product, stored)) return undefined;
    const c = stored.config;
    if (c.provider !== "aws") return undefined;
    return createHash("sha256").update(JSON.stringify([workspaceId, product.id, stored.id, stored.verifiedAt, c.mode, c.region, c.accountId, c.observeRoleArn, c.deployRoleArn, c.secretWriterRoleArn, c.codeBuildRoleArn, c.externalId])).digest("hex");
  } catch {
    return undefined;
  }
}
export async function readAwsPlacementGate(workspaceId: string, product: CloudConnection): Promise<boolean> {
  return Boolean(await readAwsPlacementEvidence(workspaceId, product));
}
