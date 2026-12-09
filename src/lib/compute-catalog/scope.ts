import { requireScope, ScopeError, type Scope } from "../../../scripts/release/scope";
import type { ComputeCollectionRequest } from "./collect";
import type { LiveComputeProvider } from "./types";

export const COMPUTE_CATALOG_HARNESS = "compute-catalog";

/** Price-index Local/Wavelength locations are not regional EC2 SDK endpoints. */
export function isAwsInventoryRegion(region: string): boolean {
  return /^[a-z]{2}(?:-[a-z]+)+-\d+$/.test(region);
}

export function assertComputeScopeRegions(scope: Scope, provider: LiveComputeProvider, regions: readonly string[]): void {
  const approved = scope.manifest.sandboxes[provider].regions;
  if (regions.some(region => !approved.includes(region))) {
    throw new ScopeError("sandbox_unconfirmed", `Compute catalog ${provider} regions must match the approved sandbox regions.`);
  }
}

/** Enforce the existing approved scope contract; no collector-specific approval bypass exists. */
export function requireComputeCollectionScope(
  request: ComputeCollectionRequest,
  env: Readonly<Record<string, string | undefined>>,
  now: () => string,
): Scope {
  const clock = () => {
    const date = new Date(now());
    if (!Number.isFinite(date.getTime())) throw new ScopeError("manifest_invalid", "Compute collection requires a valid current timestamp for scope approval checks.");
    return date;
  };
  clock();
  const provider = request.provider === "aws" && !request.awsInventory ? "public" : request.provider;
  const scope = requireScope(COMPUTE_CATALOG_HARNESS, provider, env, clock);
  if (provider === "public") return scope;

  if (request.provider === "gcp" && request.gcpProject !== scope.manifest.sandboxes.gcp.projectId) {
    throw new ScopeError("sandbox_unconfirmed", "The GCP project must match the approved compute-catalog sandbox.");
  }
  if (request.provider === "azure" && request.azureSubscription?.toLowerCase() !== scope.manifest.sandboxes.azure.subscriptionId?.toLowerCase()) {
    throw new ScopeError("sandbox_unconfirmed", "The Azure subscription must match the approved compute-catalog sandbox.");
  }
  if (request.regions) {
    const regions = request.provider === "aws" ? request.regions.filter(isAwsInventoryRegion) : request.regions;
    assertComputeScopeRegions(scope, request.provider, regions);
  }
  // GCP/Azure APIs still return global machine/SKU metadata for the matched account.
  // Regions constrain requested output, not the wire response. AWS regions are also
  // checked after index discovery. The collector verifies the AWS account with STS
  // and pins those credentials for subsequent native reads.
  return scope;
}

/** An all-regions archive must record the authorized output because native inventories are global. */
export function resolveComputeCollectionRegions(request: ComputeCollectionRequest, scope: Scope): ComputeCollectionRequest {
  if (request.provider === "aws" || request.regions !== undefined) return request;
  return { ...request, regions: [...scope.manifest.sandboxes[request.provider].regions].sort() };
}
