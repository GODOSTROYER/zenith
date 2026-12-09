import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EC2Client, type DescribeRegionsCommand, type DescribeRegionsCommandOutput } from "@aws-sdk/client-ec2";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadAdmittedCatalog } from "@/lib/compute-catalog/admitted-catalog";
import { accountRegions } from "@/lib/compute-catalog/account-regions";
import { collectComputeSnapshots } from "@/lib/compute-catalog/collect";
import { normalizeComputeSnapshots } from "@/lib/compute-catalog/normalize";
import { reconcileProductionCatalog, type ReconcileRuntime } from "@/lib/compute-catalog/production-reconciliation";
import { saveComputeCatalog } from "@/lib/compute-catalog/store";
import { COMPUTE_SCOPE_NOW as now, COMPUTE_SCOPE_PROJECT as project, COMPUTE_SCOPE_SUBSCRIPTION as subscription,
  computeScopeFixture, syntheticAwsIdentity, writeComputeScopeFixture } from "./scope-fixture";

let dir: string;
const sha = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "zenith-reconcile-test-")); });
afterEach(async () => { vi.restoreAllMocks(); await rm(dir, { recursive: true, force: true }); });
const json = (data: unknown) => new Response(JSON.stringify(data));
const region = "us-central1";
const machine = { name: "e2-standard-2", guestCpus: 2, memoryMb: 8192, architecture: "X86_64", isSharedCpu: false };
const inventory = () => ({ items: { ["zones/" + region + "-a"]: { machineTypes: [machine, { ...machine, name: "n2-unrated" }, { name: "unsupported" }] } } });
const skus = (unitNanos: number) => ["Core", "Ram"].map(component => ({
  skuId: component, description: "E2 Instance " + component + " running in Americas", serviceRegions: [region],
  category: { resourceFamily: "Compute", serviceDisplayName: "Compute Engine", usageType: "OnDemand" },
  pricingInfo: [{ effectiveTime: "2026-11-01T00:00:00Z", pricingExpression: { usageUnit: component === "Core" ? "h" : "GiBy.h",
    tieredRates: [{ startUsageAmount: 0, unitPrice: { currencyCode: "USD", nanos: unitNanos } }] } }],
}));
function gcpRuntime(unitNanos = 10_000_000): ReconcileRuntime {
  const env = writeComputeScopeFixture(dir, computeScopeFixture(m => { m.harnesses["compute-catalog"]!.providers = ["gcp"]; }));
  return { env, now: () => now, gcpAccessToken: "test-only", fetch: vi.fn<typeof fetch>(async input => {
    const u = new URL(String(input));
    if (u.pathname.endsWith("/regions")) return json(u.searchParams.has("pageToken")
      ? { items: [{ name: "europe-west1", status: "UP" }] } : { items: [{ name: region, status: "UP" }], nextPageToken: "second" });
    if (u.pathname.endsWith("/aggregated/machineTypes")) return json(inventory());
    if (u.pathname.endsWith("/skus")) return json({ skus: skus(unitNanos) });
    throw Error("Unexpected endpoint");
  }) };
}
const ndjson = async (out: string, name: string) => (await readFile(join(out, name), "utf8")).trim().split("\n").filter(Boolean).map(line => JSON.parse(line));

it("produces an explicit blocked report without contacting a provider or treating missing accounts as empty regions", async () => {
  const env = writeComputeScopeFixture(dir);
  const fetcher = vi.fn<typeof fetch>();
  const report = await reconcileProductionCatalog({ catalog: join(dir, "absent"), out: join(dir, "receipt"), maxAgeHours: 24 },
    { env, now: () => "2026-12-01T00:00:00Z", fetch: fetcher });
  expect(report.state).toBe("blocked"); expect(report.catalogExclusion).toBe("catalog_missing");
  expect(report.admissions).toMatchObject({ rows: 0, sha256: sha("") });
  expect(report.providers.map(p => [p.directoryRegions, p.accountId, p.exclusions])).toEqual(Array(3).fill([null, null, { scope_approval_expired: 1 }]));
  expect(fetcher).not.toHaveBeenCalled();
});

it("refuses a collector approval from a different account directory read before any live transport", async () => {
  const rt = gcpRuntime();
  await expect(collectComputeSnapshots({ provider: "gcp", gcpProject: project, regions: [region] }, { ...rt, expectedScopeDigest: sha("another scope") })).rejects.toThrow("scope changed");
  expect(rt.fetch).not.toHaveBeenCalled();
});

it.each(["json", "sqlite"])("compares the exact %s catalog to independent regional publications, retaining raw missing hardware and unpriced offers", async extension => {
  const rt = gcpRuntime(), out = join(dir, "receipt"), file = join(dir, "catalog." + extension);
  const published = await collectComputeSnapshots({ provider: "gcp", regions: [region], gcpProject: project }, rt);
  const data = normalizeComputeSnapshots(published, { version: "scoped", generatedAt: now });
  await saveComputeCatalog(data, file);
  const report = await reconcileProductionCatalog({ catalog: file, out, maxAgeHours: 24 }, rt);
  expect(report.catalog).toEqual({ version: "scoped", sha256: sha(await readFile(file)) });
  const gcp = report.providers.find(p => p.provider === "gcp")!;
  expect(gcp).toMatchObject({ accountId: project, directoryRegions: 2, regions: [
    { region: "europe-west1", exclusions: { outside_approved_region_scope: 1 } },
    { region, nativeInventory: 3, matchedInventory: 2, offeredAndPriced: 1, matchedRates: 1,
      exclusions: { native_hardware_unrecognized: 1, missing_native_list_rate: 1 } },
  ] });
  expect(report.state).toBe("partial");
  const admissions = await ndjson(out, "admissions.ndjson");
  expect(admissions.find(row => row.id.includes("e2-standard"))?.platforms).toEqual([
    { operatingSystem: "linux", tenancy: "shared", validUntil: "2026-11-28T00:00:00.000Z" },
  ]);
  expect(admissions.find(row => row.id.includes("n2-unrated"))?.platforms).toEqual([]);
  expect(report.admissions.sha256).toBe(sha(await readFile(join(out, "admissions.ndjson"))));
  const verified = await loadAdmittedCatalog(file, out, { gcp: project }, Date.parse(now));
  expect(verified.offers.map(o => [o.instanceType, o.price?.hourlyUsd ?? null])).toEqual([["e2-standard-2", "0.1"], ["n2-unrated", null]]);
  expect((await loadAdmittedCatalog(file, out, { gcp: "another-project" }, Date.parse(now))).offers).toEqual([]);
  const excluded = await ndjson(out, "exclusions.ndjson");
  expect(excluded).toContainEqual(expect.objectContaining({ reason: "native_hardware_unrecognized", id: expect.stringContaining("unsupported") }));
  expect(await readFile(join(out, "gcp", "manifest.json"), "utf8")).toContain("sha256");
});

it.each(["stale", "changed", "foreign"])("withholds the %s rate or foreign inventory from admissions with the reason and original evidence", async mode => {
  const rt = gcpRuntime(), out = join(dir, "report"), file = join(dir, "published.json");
  const snapshots = await collectComputeSnapshots({ provider: "gcp", regions: [region], gcpProject: project }, rt);
  for (const raw of snapshots) {
    if (mode === "stale" && raw.kind === "gcp_skus") raw.retrievedAt = "2026-11-24T00:00:00Z";
    if (mode === "foreign" && raw.kind === "gcp_machine_types") raw.url = raw.url.replace(project, "another-project");
  }
  await saveComputeCatalog(normalizeComputeSnapshots(snapshots, { version: "check", generatedAt: now }), file);
  const result = await reconcileProductionCatalog({ catalog: file, out, maxAgeHours: 24 }, mode === "changed" ? gcpRuntime(30_000_000) : rt);
  const gcp = result.providers.find(p => p.provider === "gcp")!.regions.find(r => r.region === region)!;
  expect(gcp.offeredAndPriced).toBe(0);
  expect(gcp.matchedInventory).toBe(mode === "foreign" ? 0 : 2);
  expect(gcp.exclusions[mode === "foreign" ? "inventory_source_or_account_unverified" : mode === "stale" ? "stale_or_future_price" : "price_or_native_meter_mismatch"]).toBeGreaterThan(0);
});

it("uses account-bound directories, includes disabled/logical locations, and refuses untrusted token continuations", async () => {
  const env = writeComputeScopeFixture(dir);
  const deps = { env, now: () => now, fetch: vi.fn<typeof fetch>(), awsIdentity: syntheticAwsIdentity };
  const client = EC2Client.prototype as { send: (command: DescribeRegionsCommand) => Promise<DescribeRegionsCommandOutput> };
  const send = vi.spyOn(client, "send").mockResolvedValue({ $metadata: {}, Regions: [
    { RegionName: "us-east-1", OptInStatus: "opt-in-not-required" }, { RegionName: "ap-east-1", OptInStatus: "not-opted-in" },
  ] });
  const target = { provider: "aws" as const, accountId: "123456789012", regions: ["us-east-1"] };
  const aws = await accountRegions(target, deps, () => {});
  expect(aws.regions).toEqual([{ name: "ap-east-1", exclusion: "region_not_enabled" }, { name: "us-east-1" }]);
  await expect(accountRegions({ ...target, accountId: "999999999999" }, deps, () => {})).rejects.toThrow("must match");
  expect(send).toHaveBeenCalledTimes(1);
  const az = { provider: "azure" as const, accountId: subscription, regions: ["eastus"] };
  const azDeps = { ...deps, azureAccessToken: "test-only" };
  deps.fetch.mockResolvedValueOnce(json({ value: [{ name: "eastus", metadata: { regionType: "Physical" } },
    { name: "global", metadata: { regionType: "Logical" } }] }));
  expect((await accountRegions(az, azDeps, () => {})).regions).toEqual([{ name: "eastus" }, { name: "global", exclusion: "nonphysical_location" }]);
  deps.fetch.mockResolvedValueOnce(json({ value: [], nextLink: "https://example.invalid/foreign" }));
  await expect(accountRegions(az, azDeps, () => {})).rejects.toThrow("pagination");
  expect(deps.fetch).toHaveBeenCalledTimes(2);
});

it.each([false, true])("validates the complete Azure archive before retaining any regional admissions (later invalid partition %s)", async invalid => {
  const env = writeComputeScopeFixture(dir, computeScopeFixture(m => { m.harnesses["compute-catalog"]!.providers = ["azure"]; }));
  const names = ["centralindia", "eastus"];
  const sku = { resourceType: "virtualMachines", name: "Standard_Native", family: "standardDSv5Family", restrictions: [],
    capabilities: [{ name: "vCPUs", value: "8" }, { name: "MemoryGB", value: "32" }, { name: "CpuArchitectureType", value: "x64" }] };
  let corrupt = false;
  const azureRuntime: ReconcileRuntime = { env, now: () => now, azureAccessToken: "test-only", fetch: async input => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/locations")) return json({ value: names.map(name => ({ name, metadata: { regionType: "Physical" } })) });
    if (url.pathname.endsWith("/skus")) return json({ value: names.map(location => ({ ...sku, locations: [location], capabilities: [
      ...sku.capabilities, ...(corrupt && location === "eastus" ? [{ name: "vCPUs", value: "4" }] : []),
    ] })) });
    if (url.hostname === "prices.azure.com") return json({ Items: names.map(armRegionName => ({
      armRegionName, armSkuName: sku.name, productName: "Virtual Machines Native Series", skuName: "Native", meterName: "Native",
      meterId: "test-meter", serviceName: "Virtual Machines", type: "Consumption", currencyCode: "USD", unitOfMeasure: "1 Hour", retailPrice: 0.25,
    })) });
    throw Error("Unexpected endpoint.");
  } };
  const out = join(dir, "receipt"), catalog = join(dir, "source.json");
  const source = await collectComputeSnapshots({ provider: "azure", regions: names, azureSubscription: subscription }, azureRuntime);
  await saveComputeCatalog(normalizeComputeSnapshots(source, { version: "azure-test", generatedAt: now }), catalog);
  corrupt = invalid;
  const report = await reconcileProductionCatalog({ catalog, out, maxAgeHours: 24 }, azureRuntime);
  const az = report.providers.find(p => p.provider === "azure")!;
  expect(az.regions.map(r => r.state)).toEqual(Array(2).fill(invalid ? "unverified" : "verified"));
  expect(report.admissions.rows).toBe(invalid ? 0 : 2);
  expect(az.regions.map(r => r.matchedRates)).toEqual(Array(2).fill(invalid ? 0 : 1));
  if (invalid) {
    expect(report.admissions.sha256).toBe(sha(""));
    expect(await readFile(join(out, "admissions.ndjson"), "utf8")).toBe("");
    expect(az.regions.every(r => r.exclusions.native_archive_validation_failed === 1)).toBe(true);
  }
});

it("loads the selected refresh target and relative token after checking scope and refuses mixed sources of identity", async () => {
  const rt = gcpRuntime(), configDir = join(dir, "operator"), config = join(configDir, "refresh.json");
  await mkdir(configDir); await writeFile(join(configDir, "operator.token"), "token-from-file");
  await writeFile(config, JSON.stringify({ sources: [{ provider: "gcp", gcpProject: project, tokenFile: "operator.token", regions: [region] }] }));
  const native = await collectComputeSnapshots({ provider: "gcp", gcpProject: project, regions: [region] }, rt);
  const catalog = join(dir, "catalog.json");
  await saveComputeCatalog(normalizeComputeSnapshots(native, { version: "config-v1", generatedAt: now }), catalog);
  const fetcher = vi.fn<typeof fetch>((input, init) => {
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer token-from-file");
    return rt.fetch(input, init);
  });
  const args = { config, out: join(dir, "receipt"), catalog, maxAgeHours: 24 };
  const report = await reconcileProductionCatalog(args, { ...rt, gcpAccessToken: undefined, fetch: fetcher });
  expect(report.admissions.rows).toBe(2);
  expect(report.providers[0]?.exclusions.provider_absent_from_refresh_plan).toBe(1);
  expect(fetcher).toHaveBeenCalled();
  await expect(reconcileProductionCatalog({ ...args, azureTokenFile: "ambiguous" }, rt)).rejects.toThrow("or individual");
  await writeFile(config, JSON.stringify({ sources: [{ provider: "gcp", gcpProject: "other-account", tokenFile: "secret-missing", regions: "all" }] }));
  const wrong = await reconcileProductionCatalog({ ...args, out: join(dir, "other") }, rt);
  expect(wrong.providers.find(p => p.provider === "gcp")?.exclusions.scope_sandbox_unconfirmed).toBe(1);
});

it("invalidates every admission if an operator publishes a different catalog during live verification", async () => {
  const rt = gcpRuntime(), catalog = join(dir, "source.json"), out = join(dir, "receipt");
  const native = await collectComputeSnapshots({ provider: "gcp", regions: [region], gcpProject: project }, rt);
  const data = normalizeComputeSnapshots(native, { version: "original", generatedAt: now });
  await saveComputeCatalog(data, catalog);
  const report = await reconcileProductionCatalog({ catalog, out, maxAgeHours: 24 }, { ...rt, directory: async (target, deps, checkScope) => {
    await saveComputeCatalog({ ...data, version: "rolled" }, catalog);
    return accountRegions(target, deps, checkScope);
  } });
  expect(report).toMatchObject({ state: "blocked", admissions: { rows: 0, sha256: sha("") }, catalog: null, catalogExclusion: "catalog_changed_during_reconciliation" });
  expect(report.providers.find(p => p.provider === "gcp")?.regions.find(r => r.region === region)).toMatchObject({ matchedInventory: 0, state: "unverified" });
});

it("checks EC2 in the STS-bound account, re-reads zonal offerings and meters, and isolates a failed second region", async () => {
  const names = ["us-east-1", "us-west-2"], instanceType = "m7i.large";
  const env = writeComputeScopeFixture(dir, computeScopeFixture(m => { m.harnesses["compute-catalog"]!.providers = ["aws"]; m.sandboxes.aws.regions = names; }));
  const rt: ReconcileRuntime = { env, now: () => now, awsIdentity: syntheticAwsIdentity,
    directory: async () => ({ pages: [{ url: "https://ec2.us-east-1.amazonaws.com/?Action=DescribeRegions", retrievedAt: now, sha256: sha("fixture"), data: {} }],
      regions: names.map(name => ({ name })) }),
    awsInventoryPage: async (_region, kind) => kind === "types" ? { InstanceTypes: [{ InstanceType: instanceType,
      VCpuInfo: { DefaultVCpus: 2 }, MemoryInfo: { SizeInMiB: 8192 }, ProcessorInfo: { SupportedArchitectures: ["x86_64"] }, BurstablePerformanceSupported: false }] }
      : { InstanceTypeOfferings: [{ InstanceType: instanceType, Location: "use1-az1", LocationType: "availability-zone-id" }] },
    fetch: async input => {
      const url = String(input);
      if (url.endsWith("region_index.json")) return json({ regions: Object.fromEntries(names.map(name => [name, { currentVersionUrl: "/offers/v1.0/aws/AmazonEC2/current/" + name + "/index.json" }])) });
      if (url.includes("/us-west-2/")) return new Response("", { status: 403 });
      return json({ products: { "test-sku": { sku: "test-sku", productFamily: "Compute Instance", attributes: {
        regionCode: names[0], instanceType, vcpu: "2", memory: "8 GiB", operatingSystem: "Linux", tenancy: "Shared", operation: "RunInstances", preInstalledSw: "NA", capacitystatus: "Used",
      } } }, terms: { OnDemand: { "test-sku": { term: { effectiveDate: "2026-11-01T00:00:00Z", priceDimensions: {
        price: { unit: "Hrs", beginRange: "0", endRange: "Inf", pricePerUnit: { USD: "0.17" } },
      } } } } } });
    } };
  const native = await collectComputeSnapshots({ provider: "aws", regions: ["us-east-1"], awsInventory: true }, rt);
  const catalog = join(dir, "catalog.json"), out = join(dir, "receipt");
  await saveComputeCatalog(normalizeComputeSnapshots(native, { version: "aws-test", generatedAt: now }), catalog);
  const report = await reconcileProductionCatalog({ catalog, out, maxAgeHours: 24 }, rt);
  expect(report.providers[0]).toMatchObject({ accountId: "123456789012", regions: [{ region: names[0], offeredAndPriced: 1, matchedInventory: 1 },
    { region: names[1], exclusions: { native_collection_failed: 1 }, matchedInventory: 0, nativeInventory: null }] });
  expect(report.admissions.rows).toBe(1);
});
