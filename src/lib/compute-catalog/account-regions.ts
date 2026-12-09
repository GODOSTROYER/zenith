import { createHash } from "node:crypto";
import { DescribeRegionsCommand, EC2Client } from "@aws-sdk/client-ec2";
import { guardAwsAttempt, verifiedAwsCredentials } from "./aws-identity";
import { readProviderJson, type ComputeCollectionDeps } from "./collect";
import { object, text, type ObjectValue } from "./normalize-common";
import { isAwsInventoryRegion } from "./scope";
import { hasCredentialQuery } from "./source-url";
import type { ComputeProvider } from "./types";

export interface AccountTarget {
  provider: ComputeProvider;
  accountId: string;
  regions: string[];
}
type DirectoryPage = { url: string; retrievedAt: string; sha256: string; data: unknown };
export interface AccountRegionDirectory {
  regions: { name: string; exclusion?: string }[];
  pages: DirectoryPage[];
}

export async function accountRegions(target: AccountTarget, deps: ComputeCollectionDeps, checkScope: () => void): Promise<AccountRegionDirectory> {
  const { provider, accountId } = target;
  const entries = new Map<string, string | undefined>();
  const pages: DirectoryPage[] = [];
  const add = (value: unknown, exclusion?: string) => {
    if (typeof value !== "string" || !/^[a-z][a-z0-9-]{1,63}$/.test(value)) throw Error("Invalid native region name.");
    if (entries.has(value) && entries.get(value) !== exclusion) throw Error("Conflicting native region states.");
    entries.set(value, exclusion);
  };
  checkScope();
  if (provider === "aws") {
    const region = target.regions.find(isAwsInventoryRegion);
    if (!region) throw Error("No approved AWS regional endpoint for account verification.");
    const credentials = await verifiedAwsCredentials(region, accountId, deps.awsIdentity, checkScope);
    const ec2 = new EC2Client({ region, credentials, maxAttempts: 3, ignoreConfiguredEndpointUrls: true });
    ec2.middlewareStack.addRelativeTo(guardAwsAttempt(checkScope), { name: "checkRegionDirectoryScope", relation: "after", toMiddleware: "retryMiddleware" });
    try {
      const result = await ec2.send(new DescribeRegionsCommand({ AllRegions: true }), { abortSignal: AbortSignal.timeout(60_000) });
      if (!Array.isArray(result.Regions)) throw Error("Invalid EC2 region directory.");
      const data = { Regions: result.Regions };
      pages.push({ url: `https://ec2.${region}.amazonaws.com${region.startsWith("cn-") ? ".cn" : ""}/?Action=DescribeRegions&AllRegions=true`,
        retrievedAt: deps.now(), sha256: createHash("sha256").update(JSON.stringify(data)).digest("hex"), data });
      for (const row of result.Regions) {
        const enabled = row.OptInStatus === "opted-in" || row.OptInStatus === "opt-in-not-required";
        add(row.RegionName, enabled ? undefined : row.OptInStatus === "not-opted-in" ? "region_not_enabled" : "region_state_unverified");
      }
    } finally { ec2.destroy(); }
  } else {
    const isGcp = provider === "gcp";
    const token = isGcp ? deps.gcpAccessToken : deps.azureAccessToken;
    if (!token) throw Error("Missing access token for account region inventory.");
    const endpoint = new URL(isGcp ? `https://compute.googleapis.com/compute/v1/projects/${encodeURIComponent(accountId)}/regions`
      : `https://management.azure.com/subscriptions/${encodeURIComponent(accountId)}/locations`);
    endpoint.searchParams.set(isGcp ? "maxResults" : "api-version", isGcp ? "500" : "2022-12-01");
    let url = endpoint;
    const seen = new Set<string>();
    while (true) {
      if (url.origin !== endpoint.origin || url.pathname !== endpoint.pathname || url.username || url.password || url.hash || hasCredentialQuery(url) ||
          seen.has(url.href) || seen.size >= 2000) throw Error("Invalid region directory pagination.");
      seen.add(url.href);
      const page = await readProviderJson(url, { ...deps, checkScope }, token);
      const raw: ObjectValue = object(page.data);
      if (raw.error || (raw.warning && object(raw.warning).code !== "NO_RESULTS_ON_PAGE")) throw Error("Incomplete region directory response.");
      const items = raw[isGcp ? "items" : "value"] ?? (isGcp && raw.kind === "compute#regionList" ? [] : undefined);
      if (!Array.isArray(items)) throw Error("Invalid region directory page.");
      for (const item of items) {
        const row = object(item);
        const regionType = text(object(row.metadata).regionType)?.toLowerCase();
        const exclusion = isGcp ? row.status === "UP" ? undefined : "region_state_unverified"
          : regionType === "physical" ? undefined : regionType === "logical" ? "nonphysical_location" : "region_state_unverified";
        add(row.name, exclusion);
      }
      pages.push(page);
      const next = raw[isGcp ? "nextPageToken" : "nextLink"];
      if (next === undefined || next === null || next === "") break;
      if (typeof next !== "string") throw Error("Invalid region directory continuation.");
      url = isGcp ? new URL(endpoint) : new URL(next);
      if (isGcp) url.searchParams.set("pageToken", next);
    }
  }
  if (!entries.size) throw Error("The account region directory returned no regions.");
  return { pages, regions: [...entries].sort(([a], [b]) => a.localeCompare(b)).map(([name, exclusion]) => ({ name, ...(exclusion ? { exclusion } : {}) })) };
}
