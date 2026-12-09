/** Capture read-only AWS Spot rate observations in an authorized account and emit a price-book options fragment. */
import { DescribeAvailabilityZonesCommand, DescribeSpotPriceHistoryCommand, EC2Client, type AvailabilityZone, type SpotPrice } from "@aws-sdk/client-ec2";
import { randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { z } from "zod";
import { verifiedAwsCredentials, type AwsIdentityResolver } from "../../src/lib/compute-catalog/aws-identity";
import { compareUsd } from "../../src/lib/compute-catalog/money";
import { canonicalPath } from "../../src/lib/compute-catalog/paths";
import { OptionSchema } from "../../src/lib/compute-catalog/price-book";
import { isAwsInventoryRegion, requireComputeCollectionScope } from "../../src/lib/compute-catalog/scope";
import { computeCatalogPath } from "../../src/lib/compute-catalog/store";
import type { ComputeOffer } from "../../src/lib/compute-catalog/types";
import { matchesOfferingRegion } from "../../src/lib/compute-catalog/offering-evidence";
import { providerRegions } from "./service-prices/hardware";

const RECHECK_MS = 10 * 60_000;
const MAX_PAGES = 2000;
type Credentials = Awaited<ReturnType<typeof verifiedAwsCredentials>>;
interface SpotReader {
  zones(): Promise<AvailabilityZone[]>;
  history(start: Date, end: Date, token?: string): Promise<{ SpotPriceHistory?: SpotPrice[]; NextToken?: string }>;
  close(): void;
}
function awsReader(region: string, credentials: Credentials): SpotReader {
  const client = new EC2Client({ region, credentials, maxAttempts: 3, ignoreConfiguredEndpointUrls: true });
  return {
    async zones() {
      const result = await client.send(new DescribeAvailabilityZonesCommand({ Filters: [{ Name: "region-name", Values: [region] }] }),
        { abortSignal: AbortSignal.timeout(60_000) });
      if (!result.AvailabilityZones) throw new Error("AWS returned invalid availability-zone inventory.");
      return result.AvailabilityZones;
    },
    history: (StartTime, EndTime, NextToken) => client.send(new DescribeSpotPriceHistoryCommand({
      ProductDescriptions: ["Linux/UNIX"], MaxResults: 1000, StartTime, EndTime, NextToken,
    }), { abortSignal: AbortSignal.timeout(60_000) }),
    close: () => client.destroy(),
  };
}
type SpotOption = Extract<z.infer<typeof OptionSchema>, { hourlyUsd: string }>;
interface SpotRuntime {
  env: Readonly<Record<string, string | undefined>>;
  now: () => string;
  identity?: AwsIdentityResolver;
  reader?: typeof awsReader;
}
function datesAt(now: string) {
  const end = new Date(now);
  if (!Number.isFinite(end.getTime())) throw new Error("Spot capture requires a valid clock.");
  return { start: new Date(end.getTime() - 60_000), end };
}
function locationKey(zone: string, instanceType: string) {
  return JSON.stringify([zone, instanceType]);
}
async function regionalPrices(region: string, offered: Set<string>, reader: SpotReader, now: string): Promise<SpotOption[]> {
  const { start, end } = datesAt(now);
  const byName = new Map<string, string>();
  const available = new Set<string>();
  for (const entry of await reader.zones()) {
    if (entry.RegionName !== region || entry.State !== "available" || !entry.ZoneName || !entry.ZoneId) continue;
    if (byName.has(entry.ZoneName) && byName.get(entry.ZoneName) !== entry.ZoneId) throw new Error("AWS returned ambiguous zone inventory.");
    byName.set(entry.ZoneName, entry.ZoneId);
    available.add(entry.ZoneId);
  }
  const seenTokens = new Set<string>();
  const latest = new Map<string, { at: number; row: SpotOption; conflict: boolean }>();
  let next: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const response = await reader.history(start, end, next);
    if (!Array.isArray(response.SpotPriceHistory)) throw new Error("AWS returned invalid Spot price history.");
    for (const item of response.SpotPriceHistory) {
      if (item.ProductDescription !== "Linux/UNIX" || !item.InstanceType) continue;
      const named = item.AvailabilityZone && byName.get(item.AvailabilityZone);
      if (item.AvailabilityZoneId && item.AvailabilityZone && named !== item.AvailabilityZoneId) {
        if (named || available.has(item.AvailabilityZoneId)) throw new Error("AWS Spot history conflicts with the registered zone ID.");
        continue;
      }
      const zone = item.AvailabilityZoneId || named;
      if (!zone || !available.has(zone)) continue;
      const key = locationKey(zone, item.InstanceType);
      if (!offered.has(key)) continue;
      const at = item.Timestamp?.getTime();
      if (at === undefined || !Number.isFinite(at) || at > end.getTime()) throw new Error("AWS returned an invalid effective time for an offered Spot rate.");
      const previous = latest.get(key);
      if (previous && at < previous.at) continue;
      const hourlyUsd = item.SpotPrice;
      if (!hourlyUsd || !/^(?:0|[1-9]\d{0,14})(?:\.\d{1,15})?$/.test(hourlyUsd) || compareUsd(hourlyUsd, "0") === 0) {
        throw new Error("AWS returned an invalid hourly price for an offered Spot rate.");
      }
      if (previous && at === previous.at) {
        if (compareUsd(previous.row.hourlyUsd, hourlyUsd) !== 0) previous.conflict = true;
        continue;
      }
      const row: SpotOption = {
        provider: "aws", model: "spot", region, zone, instanceType: item.InstanceType, id: `aws-spot/${region}/${zone}/${item.InstanceType}`,
        source: `AWS EC2 DescribeSpotPriceHistory (${region}, Linux/UNIX)`, hourlyUsd,
        retrievedAt: end.toISOString(), effectiveAt: new Date(at).toISOString(), expiresAt: new Date(end.getTime() + RECHECK_MS).toISOString(),
      };
      latest.set(key, { at, row, conflict: false });
    }
    next = response.NextToken;
    if (!next) {
      return [...latest.values()].filter(item => !item.conflict).map(item => item.row);
    }
    if (seenTokens.has(next)) throw new Error("AWS repeated a Spot history continuation token.");
    seenTokens.add(next);
  }
  throw new Error("AWS Spot history exceeded its pagination limit.");
}

/** Rates match only a supported Linux/shared machine with provider-confirmed zonal inventory. */
type HardwareRegion = { region: string; offers: ComputeOffer[] };
export async function captureAwsSpot(hardware: AsyncIterable<HardwareRegion> | Iterable<HardwareRegion>, regions: string[], runtime: SpotRuntime): Promise<SpotOption[]> {
  if (runtime.env.ZENITH_LIVE_CATALOG_REFRESH !== "1") throw new Error("Set ZENITH_LIVE_CATALOG_REFRESH=1 for read-only price collection.");
  if (!regions.length || regions.length > 128 || regions.some(r => !isAwsInventoryRegion(r)) || new Set(regions).size !== regions.length) {
    throw new Error("Select distinct AWS regional API regions.");
  }
  const request = { provider: "aws" as const, awsInventory: true, regions };
  const account = requireComputeCollectionScope(request, runtime.env, runtime.now).manifest.sandboxes.aws.accountId;
  if (!account) throw new Error("The approved scope must specify an AWS account.");
  const approvedRegions = new Set(regions);
  let credentials: Credentials | undefined;
  const prices: SpotOption[] = [];
  for await (const { region, offers } of hardware) {
    if (!approvedRegions.has(region)) continue;
    const now = Date.parse(runtime.now());
    const offered = new Set<string>();
    for (const offer of offers) {
      const age = now - Date.parse(offer.specSource.retrievedAt);
      const offeringAge = offer.offeringSource && matchesOfferingRegion(offer.offeringSource, region) ? now - Date.parse(offer.offeringSource.retrievedAt) : NaN;
      if (offer.region === region && offer.provider === "aws" && offer.offeringState === "offered" && offer.zone &&
          offer.operatingSystem === "linux" && offer.tenancy === "shared" && offer.specSource.kind === "aws_instance_types" &&
          age >= 0 && age <= 24 * 3_600_000 && offeringAge >= 0 && offeringAge <= 24 * 3_600_000) offered.add(locationKey(offer.zone, offer.instanceType));
    }
    if (!offered.size) continue;
    credentials ??= await verifiedAwsCredentials(region, account, runtime.identity);
    // Recheck the scope before opening another EC2 client in a long capture.
    const current = requireComputeCollectionScope(request, runtime.env, runtime.now);
    if (current.manifest.sandboxes.aws.accountId !== account) throw new Error("The approved Spot account changed during capture.");
    const reader = (runtime.reader ?? awsReader)(region, credentials);
    try {
      for (const row of await regionalPrices(region, offered, reader, runtime.now())) prices.push(row);
    } finally { reader.close(); }
  }
  return prices.sort((a, b) => a.id.localeCompare(b.id));
}

async function main() {
  const { values } = parseArgs({ options: { catalog: { type: "string" }, regions: { type: "string" }, out: { type: "string" }, help: { type: "boolean" } } });
  if (values.help) {
    console.log("compute:spot --regions us-east-1,us-west-2 --catalog <inventory.json|sqlite> --out <options.json>");
    return;
  }
  if (!values.out || !values.regions) throw new Error("--regions and --out are required.");
  const path = values.catalog || computeCatalogPath();
  const out = resolve(values.out);
  if (await canonicalPath(path) === await canonicalPath(out)) throw new Error("Spot output must differ from the input catalog.");
  const rows = await captureAwsSpot(providerRegions(path, "aws"), values.regions.split(",").map(value => value.trim()), {
    env: process.env, now: () => new Date().toISOString(),
  });
  if (rows.some(row => Date.parse(row.expiresAt) <= Date.now())) throw new Error("Spot capture exceeded its ten-minute window. Collect fewer regions per run.");
  const payload = JSON.stringify(rows);
  if (rows.length > 500_000 || Buffer.byteLength(payload) > 128 * 1024 * 1024) throw new Error("Spot fragment exceeds price-book size limits. Collect fewer regions.");
  await mkdir(dirname(out), { recursive: true, mode: 0o700 });
  const temp = out + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temp, payload, { flag: "wx", mode: 0o600 });
    await rename(temp, out);
  } finally { await rm(temp, { force: true }); }
  console.log(`Published ${rows.length} zonal Linux Spot observations. No observation establishes future price or launch capacity.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : "Spot capture failed."); process.exitCode = 1; });
}
