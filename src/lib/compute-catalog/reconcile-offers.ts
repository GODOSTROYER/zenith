import { isDeepStrictEqual } from "node:util";
import { compareUsd } from "./money";
import { object, offerId, rows, text } from "./normalize-common";
import { gcpMachineRows } from "./normalize-gcp";
import { BASE_PLATFORM, type VmPlatform } from "./platform";
import type { AccountTarget } from "./account-regions";
import type { ComputeOffer, ComputeProvider, RawComputeSnapshot, SourceEvidence } from "./types";

export interface ReconciliationExclusion {
  provider: ComputeProvider;
  region?: string;
  id?: string;
  platform?: VmPlatform;
  reason: string;
  detail?: string;
  published?: unknown;
  reference?: unknown;
}
export interface ReconciliationAdmission {
  provider: ComputeProvider;
  region: string;
  id: string;
  inventoryValidUntil: string;
  platforms: (VmPlatform & { validUntil: string })[];
}
export interface ReconciledRegion {
  region: string;
  publishedOffers: number | null;
  nativeInventory: number | null;
  matchedInventory: number;
  matchedRates: number;
  offeredAndPriced: number;
  exclusions: Record<string, number>;
}

export function emptyRegion(region: string, publishedOffers: number | null): ReconciledRegion {
  return { region, publishedOffers, nativeInventory: null, matchedInventory: 0, matchedRates: 0, offeredAndPriced: 0, exclusions: {} };
}

/** Count native inventory BEFORE hardware normalization drops an unrecognized row. */
export class NativeInventory {
  readonly byRegion = new Map<string, Set<string>>();
  readonly malformed = new Map<string, number>();
  constructor(readonly selected: ReadonlySet<string>) {}
  observe(snapshot: RawComputeSnapshot) {
    const add = (provider: ComputeProvider, region?: string, type?: string, zone?: string) => {
      if (region && !this.selected.has(region)) return;
      if (!region || !type) {
        const key = region ?? "*";
        this.malformed.set(key, (this.malformed.get(key) ?? 0) + 1);
        return;
      }
      const set = this.byRegion.get(region) ?? new Set<string>();
      set.add(offerId(provider, region, type, zone));
      this.byRegion.set(region, set);
    };
    const raw = object(snapshot.data);
    if (snapshot.kind === "gcp_machine_types") for (const { machine, zone } of gcpMachineRows(snapshot)) {
      add("gcp", zone?.match(/^(.+\d)-[a-z]$/)?.[1], text(machine.name), zone);
    }
    if (snapshot.kind === "aws_instance_offerings") for (const row of rows(raw.InstanceTypeOfferings)) {
      const valid = ["region", "availability-zone", "availability-zone-id"].includes(String(row.LocationType)) && text(row.Location);
      add("aws", snapshot.region, valid ? text(row.InstanceType) : undefined, row.LocationType === "region" ? undefined : text(row.Location));
    }
    if (snapshot.kind === "azure_resource_skus") for (const row of rows(raw.value)) {
      if (row.resourceType !== "virtualMachines") continue;
      if (!Array.isArray(row.locations) || !row.locations.length) { add("azure"); continue; }
      for (const location of row.locations) {
        const region = text(location);
        const details = rows(row.locationInfo).find(entry => entry.location === region);
        const zones = details?.zones;
        if (Array.isArray(zones) && zones.length) for (const zone of zones) {
          add("azure", region, text(zone) ? text(row.name) : undefined, text(zone));
        } else add("azure", region, text(row.name));
      }
    }
  }
}

function officialEvidence(target: AccountTarget, region: string, source: SourceEvidence | undefined, kind: "spec" | "offering" | "price"): boolean {
  if (!source?.sha256 || !/^[a-f0-9]{64}$/.test(source.sha256)) return false;
  const url = new URL(source.url);
  if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash) return false;
  if (kind === "price") {
    if (target.provider === "aws") return source.kind === "aws_ec2_prices" && url.host === "pricing.us-east-1.amazonaws.com" &&
      /^\/offers\/v1\.0\/aws\/AmazonEC2\/[^/]+\/[^/]+\/index\.json$/.test(url.pathname) && url.pathname.split("/").at(-2) === region;
    if (target.provider === "gcp") return source.kind === "gcp_skus" && url.host === "cloudbilling.googleapis.com" && url.pathname === "/v1/services/6F81-5844-456A/skus";
    return source.kind === "azure_retail_prices" && url.host === "prices.azure.com" && url.pathname.toLowerCase() === "/api/retail/prices";
  }
  if (target.provider === "aws") return source.kind === (kind === "spec" ? "aws_instance_types" : "aws_instance_offerings") &&
    url.host === "ec2." + region + ".amazonaws.com" + (region.startsWith("cn-") ? ".cn" : "") && url.pathname === "/" &&
    url.searchParams.getAll("Action").join() === (kind === "spec" ? "DescribeInstanceTypes" : "DescribeInstanceTypeOfferings");
  if (target.provider === "gcp") return source.kind === "gcp_machine_types" && url.host === "compute.googleapis.com" &&
    url.pathname.startsWith("/compute/v1/projects/" + target.accountId + "/") && /\/(?:aggregated|zones\/[^/]+)\/machineTypes(?:\/[^/]+)?$/.test(url.pathname);
  return source.kind === "azure_resource_skus" && url.host === "management.azure.com" &&
    url.pathname.toLowerCase() === "/subscriptions/" + target.accountId.toLowerCase() + "/providers/microsoft.compute/skus";
}

const rates = (offer: ComputeOffer) => [{ platform: BASE_PLATFORM, price: offer.price }, ...offer.platformRates ?? []];
const platformKey = (platform: VmPlatform) => platform.operatingSystem + "/" + platform.tenancy;

export function compareAccountRegion(input: {
  target: AccountTarget; stats: ReconciledRegion; rawIds: ReadonlySet<string>; reference: ReadonlyMap<string, ComputeOffer>;
  published: ReadonlyMap<string, ComputeOffer>; now: number; maxAgeMs: number; directoryAt: number;
}, exclude: (row: ReconciliationExclusion) => void, admit: (row: ReconciliationAdmission) => void) {
  const { target, stats, rawIds, reference, published, now, maxAgeMs, directoryAt } = input;
  const { provider } = target, { region } = stats;
  const scope = { provider, region };
  stats.nativeInventory = rawIds.size;
  const issue = (reason: string, details?: Omit<ReconciliationExclusion, "provider" | "region" | "reason">) => {
    stats.exclusions[reason] = (stats.exclusions[reason] ?? 0) + 1;
    exclude({ ...scope, ...details, reason });
  };
  if (!rawIds.size) issue("no_native_vm_inventory");
  for (const id of new Set([...rawIds, ...published.keys(), ...reference.keys()])) {
    const expected = reference.get(id), actual = published.get(id);
    if (!rawIds.has(id)) { issue("absent_from_account_inventory", { id }); continue; }
    if (!expected) { issue("native_hardware_unrecognized", { id }); continue; }
    if (!actual) { issue("missing_from_published_catalog", { id }); continue; }
    if (expected.offeringState !== "offered" || actual.offeringState !== "offered") {
      issue("offering_unavailable_or_restricted", { id, detail: expected.warnings.join(" ") }); continue;
    }
    if ([expected, actual].some(row => !officialEvidence(target, region, row.specSource, "spec") ||
        (provider === "aws" && !officialEvidence(target, region, row.offeringSource, "offering")))) {
      issue("inventory_source_or_account_unverified", { id }); continue;
    }
    const timestamps = [directoryAt, ...[expected, actual].flatMap(offer => [Date.parse(offer.specSource.retrievedAt),
      ...(provider === "aws" ? [Date.parse(offer.offeringSource!.retrievedAt)] : [])])];
    const inventoryUntil = Math.min(...timestamps) + maxAgeMs;
    if (timestamps.some(at => !Number.isFinite(at) || at > now) || inventoryUntil <= now) {
      issue("stale_or_future_inventory", { id, published: actual.specSource, reference: expected.specSource }); continue;
    }
    if (expected.instanceType !== actual.instanceType || expected.zone !== actual.zone || expected.vcpus !== actual.vcpus ||
        expected.memoryMiB !== actual.memoryMiB || expected.architecture !== actual.architecture || expected.cpuMode !== actual.cpuMode ||
        !isDeepStrictEqual(expected.hardware, actual.hardware)) {
      issue("hardware_mismatch", { id, published: actual.specSource, reference: expected.specSource }); continue;
    }
    stats.matchedInventory++;
    const platforms: ReconciliationAdmission["platforms"] = [];
    const expectedRates = new Map(rates(expected).map(r => [platformKey(r.platform), r]));
    const actualRates = new Map(rates(actual).map(r => [platformKey(r.platform), r]));
    for (const key of new Set([...expectedRates.keys(), ...actualRates.keys()])) {
      const a = actualRates.get(key), b = expectedRates.get(key);
      const platform = (a ?? b)!.platform;
      const info = { id, platform, published: a?.price ?? null, reference: b?.price ?? null };
      if (!a?.price || !b?.price) {
        issue(!b?.price ? "missing_native_list_rate" : "missing_published_rate", { ...info, detail: expected.warnings.join(" ") }); continue;
      }
      if (!officialEvidence(target, region, a.price.source, "price") || !officialEvidence(target, region, b.price.source, "price")) {
        issue("price_source_unverified", info); continue;
      }
      const observed = [a.price, b.price].map(p => Date.parse(p.source.retrievedAt));
      const until = Math.min(inventoryUntil, Math.min(...observed) + maxAgeMs);
      if (observed.some(at => !Number.isFinite(at) || at > now) || until <= now ||
          [a.price, b.price].some(p => p.effectiveAt && Date.parse(p.effectiveAt) > now)) {
        issue("stale_or_future_price", info); continue;
      }
      if (compareUsd(a.price.hourlyUsd, b.price.hourlyUsd) !== 0 || !a.price.nativeSku || a.price.nativeSku !== b.price.nativeSku) {
        issue("price_or_native_meter_mismatch", info); continue;
      }
      platforms.push({ ...platform, validUntil: new Date(until).toISOString() });
    }
    stats.matchedRates += platforms.length;
    if (platforms.length) stats.offeredAndPriced++;
    admit({ ...scope, id, inventoryValidUntil: new Date(inventoryUntil).toISOString(), platforms });
  }
}
