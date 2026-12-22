import type { CloudConnection } from "@/lib/domain/types";
import { confirmsCustomerAwsIdentity } from "./assignment-policy";

export const AWS_ASSIGNMENT_BLOCK = "This workspace cannot confirm an eligible AWS connection. Review its saved identity and connection health before selecting it.";
/** Database read only, repeated in plan and apply. Never asks the provider to verify or deploy. */
export async function readAwsPlacementGate(workspaceId: string, product: CloudConnection): Promise<boolean> {
  if (product.provider !== "aws" || product.workspaceId !== workspaceId || product.status !== "healthy" || product.revokedAt || !product.platformConnectionId) return false;
  try {
    const [{ repos }, { bridgeDeps }] = await Promise.all([import("@/lib/controlplane/db"), import("@/lib/bridge/deps")]);
    const stored = await repos.connections.get(await bridgeDeps().connectionSql(), workspaceId, product.platformConnectionId);
    return confirmsCustomerAwsIdentity(workspaceId, product, stored);
  } catch {
    return false;
  }
}
