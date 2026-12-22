import type { CloudConnection } from "@/lib/domain/types";
import type { ProviderConnection } from "@/lib/credentials/types";
import { isAccountId, isExternalId, parseRoleArn } from "@/lib/credentials/aws/arn";
import {conflictingAwsRole} from "@/lib/credentials/aws/role-separation";
import { isSupportedAwsConnectionRegion } from "@/lib/aws-bootstrap-input";

/** Stored registration evidence only. No new AWS session, funding or serving claim. */
export function confirmsCustomerAwsIdentity(
  workspaceId: string, product: CloudConnection | undefined, platform: ProviderConnection | null | undefined,
): boolean {
  if (!workspaceId || !product || !platform || product.workspaceId !== workspaceId || platform.workspaceId !== workspaceId ||
      product.provider !== "aws" || product.status !== "healthy" || !!product.revokedAt || !product.platformConnectionId ||
      platform.id !== product.platformConnectionId || (platform.legacyConnectionId ?? platform.id) !== product.id ||
      platform.status !== "verified" || !!platform.revokedAt || !platform.verifiedAt || !Number.isFinite(Date.parse(platform.verifiedAt))) return false;
  const c = platform.config;
  if (c?.provider !== "aws" || (c.mode !== "oidc_web_identity" && c.mode !== "aws_assume_role") || c.endpoint !== undefined ||
      (c.mode === "aws_assume_role" && !isExternalId(c.externalId)) ||
      !isSupportedAwsConnectionRegion(c.region) || product.region !== c.region || !isAccountId(c.accountId) || conflictingAwsRole(c)) return false;
  return [c.observeRoleArn, c.deployRoleArn, ...(c.secretWriterRoleArn !== undefined ? [c.secretWriterRoleArn] : []), ...(c.codeBuildRoleArn !== undefined ? [c.codeBuildRoleArn] : [])].every(arn => {
    const role = parseRoleArn(arn);
    return role?.partition === "aws" && role.accountId === c.accountId;
  });
}
