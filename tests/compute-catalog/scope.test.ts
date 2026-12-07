import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { collectComputeSnapshots, type ComputeCollectionDeps, type ComputeCollectionRequest } from "@/lib/compute-catalog/collect";
import { fetchComputeArchive, importComputeArchive } from "@/lib/compute-catalog/archive";
import { runComputeCatalogCli } from "../../scripts/cost/compute-catalog";
import type { ScopeManifest } from "../../scripts/release/scope";
import { computeScopeFixture, COMPUTE_SCOPE_NOW, COMPUTE_SCOPE_PROJECT, COMPUTE_SCOPE_SUBSCRIPTION, syntheticAwsIdentity, writeComputeScopeFixture } from "./scope-fixture";

let directory: string;
beforeEach(() => { directory = mkdtempSync(join(tmpdir(), "zenith-compute-scope-")); });
afterEach(() => { rmSync(directory, { recursive: true, force: true }); });
const now = () => COMPUTE_SCOPE_NOW;
const reply = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
const index = (...regions: string[]) => ({ regions: Object.fromEntries(regions.map(region => [region, { currentVersionUrl: `/offers/v1.0/aws/AmazonEC2/current/${region}/index.json` }])) });

function fakeIo(manifest = computeScopeFixture()) {
  const fetcher = vi.fn<typeof fetch>();
  const inventory = vi.fn<NonNullable<ComputeCollectionDeps["awsInventoryPage"]>>();
  const env = writeComputeScopeFixture(directory, manifest);
  const deps: ComputeCollectionDeps = { env, fetch: fetcher, now, awsIdentity: syntheticAwsIdentity, awsInventoryPage: inventory, gcpAccessToken: "synthetic-gcp-token", azureAccessToken: "synthetic-arm-token" };
  return { deps, fetcher, inventory };
}

describe("approved compute catalog collection scope", () => {
  it("refuses a missing scope file before any HTTP or SDK request", async () => {
    const { deps, fetcher, inventory } = fakeIo();
    deps.env = { ...deps.env, ZENITH_LIVE_SCOPE_FILE: join(directory, "missing-scope.json") };
    await expect(collectComputeSnapshots({ provider: "aws", awsInventory: true }, deps)).rejects.toMatchObject({ code: "manifest_unreadable" });
    expect(fetcher).not.toHaveBeenCalled();
    expect(inventory).not.toHaveBeenCalled();
  });

  it.each([
    ["unapproved", "not_approved", (manifest: ScopeManifest) => { manifest.approval.status = "not_approved"; }],
    ["modified after approval", "approval_stale", (manifest: ScopeManifest) => { manifest.harnesses["compute-catalog"]!.description = "Changed scope content"; }],
    ["expired", "approval_expired", (manifest: ScopeManifest) => { manifest.approval.expiresAt = COMPUTE_SCOPE_NOW; }],
  ] as const)("refuses %s approval before any provider request", async (_label, code, edit) => {
    const manifest = computeScopeFixture();
    edit(manifest);
    const { deps, fetcher, inventory } = fakeIo(manifest);
    await expect(collectComputeSnapshots({ provider: "aws", awsInventory: true }, deps)).rejects.toMatchObject({ code });
    expect(fetcher).not.toHaveBeenCalled();
    expect(inventory).not.toHaveBeenCalled();
  });

  it.each([
    ["missing harness", "harness_unknown", (manifest: ScopeManifest) => { delete manifest.harnesses["compute-catalog"]; }],
    ["wrong provider", "provider_not_granted", (manifest: ScopeManifest) => { manifest.harnesses["compute-catalog"]!.providers = ["gcp"]; }],
    ["no read action", "action_not_granted", (manifest: ScopeManifest) => { manifest.harnesses["compute-catalog"]!.actions = ["mutate_run_tagged"]; }],
  ] as const)("enforces the dedicated grant: %s", async (_label, code, edit) => {
    const { deps, fetcher, inventory } = fakeIo(computeScopeFixture(edit));
    await expect(collectComputeSnapshots({ provider: "aws" }, deps)).rejects.toMatchObject({ code });
    expect(fetcher).not.toHaveBeenCalled();
    expect(inventory).not.toHaveBeenCalled();
  });

  it("does not let an invalid clock bypass approval expiry", async () => {
    const { deps, fetcher } = fakeIo();
    await expect(collectComputeSnapshots({ provider: "aws" }, { ...deps, now: () => "not-a-date" })).rejects.toMatchObject({ code: "manifest_invalid" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("permits AWS all-region public prices with only the public grant and no AWS account", async () => {
    const { deps, fetcher, inventory } = fakeIo(computeScopeFixture(manifest => {
      manifest.harnesses["compute-catalog"]!.providers = ["public"];
      manifest.sandboxes.aws.accountId = null;
    }));
    fetcher.mockResolvedValueOnce(reply(index("af-south-1", "us-east-1", "us-east-1-wl1-bos-wlz-1")))
      .mockResolvedValueOnce(reply({ products: {}, terms: {} }))
      .mockResolvedValueOnce(reply({ products: {}, terms: {} }))
      .mockResolvedValueOnce(reply({ products: {}, terms: {} }));
    const snapshots = await collectComputeSnapshots({ provider: "aws" }, deps);
    expect(snapshots.map(snapshot => snapshot.region)).toEqual(["af-south-1", "us-east-1", "us-east-1-wl1-bos-wlz-1"]);
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(inventory).not.toHaveBeenCalled();
  });

  it.each([true, "true" as unknown as boolean])("requires native AWS permission when inventory is truthy (%s)", async awsInventory => {
    const { deps, fetcher, inventory } = fakeIo(computeScopeFixture(manifest => { manifest.harnesses["compute-catalog"]!.providers = ["public"]; }));
    await expect(collectComputeSnapshots({ provider: "aws", regions: ["us-east-1"], awsInventory }, deps)).rejects.toMatchObject({ code: "provider_not_granted" });
    expect(fetcher).not.toHaveBeenCalled();
    expect(inventory).not.toHaveBeenCalled();
  });

  it("allows approved AWS inventory with its native grant and fake SDK", async () => {
    const { deps, fetcher, inventory } = fakeIo(computeScopeFixture(manifest => { manifest.harnesses["compute-catalog"]!.providers = ["aws"]; }));
    fetcher.mockResolvedValueOnce(reply(index("us-east-1"))).mockResolvedValueOnce(reply({ products: {}, terms: {} }));
    inventory.mockResolvedValueOnce({ InstanceTypes: [] }).mockResolvedValueOnce({ InstanceTypeOfferings: [] });
    const snapshots = await collectComputeSnapshots({ provider: "aws", awsInventory: true }, deps);
    expect(snapshots.map(snapshot => snapshot.kind)).toEqual(["aws_ec2_prices", "aws_instance_types", "aws_instance_offerings"]);
    expect(inventory.mock.calls).toEqual([["us-east-1", "types", undefined], ["us-east-1", "offerings", undefined]]);
  });

  it("checks the AWS caller account before the first regional price or authenticated read", async () => {
    const { deps, fetcher, inventory } = fakeIo();
    fetcher.mockResolvedValueOnce(reply(index("us-east-1")));
    const incorrectIdentity = vi.fn(async () => ({ ...await syntheticAwsIdentity(), accountId: "321098765432" }));
    await expect(collectComputeSnapshots({ provider: "aws", awsInventory: true }, { ...deps, awsIdentity: incorrectIdentity })).rejects.toMatchObject({ code: "sandbox_unconfirmed" });
    expect(incorrectIdentity).toHaveBeenCalledWith("us-east-1");
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(inventory).not.toHaveBeenCalled();
  });

  it("limits native AWS all-regions to the intersection of discovery and approval before regional reads", async () => {
    const { deps, fetcher, inventory } = fakeIo();
    fetcher.mockResolvedValueOnce(reply(index("us-east-1", "us-west-1"))).mockResolvedValueOnce(reply({ products: {}, terms: { OnDemand: {} } }));
    inventory.mockResolvedValueOnce({ InstanceTypes: [] }).mockResolvedValueOnce({ InstanceTypeOfferings: [] });
    const manifest = await fetchComputeArchive({ provider: "aws", awsInventory: true }, deps, join(directory, "native-aws"));
    expect(manifest.request.regions).toEqual(["us-east-1"]);
    expect(manifest.files.map(file => file.region)).toEqual(["us-east-1", "us-east-1", "us-east-1"]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(inventory.mock.calls.every(([region]) => region === "us-east-1")).toBe(true);
  });

  it("fails native AWS all-regions with an empty approved intersection before STS or regional reads", async () => {
    const { deps, fetcher, inventory } = fakeIo();
    fetcher.mockResolvedValueOnce(reply(index("us-west-1")));
    const identity = vi.fn(syntheticAwsIdentity);
    await expect(collectComputeSnapshots({ provider: "aws", awsInventory: true }, { ...deps, awsIdentity: identity })).rejects.toThrow(/No published AWS/);
    expect(identity).not.toHaveBeenCalled();
    expect(inventory).not.toHaveBeenCalled();
  });

  it.each([
    ["aws", { provider: "aws", awsInventory: true, regions: ["us-east-1"] }, (manifest: ScopeManifest) => { manifest.sandboxes.aws.accountId = null; }],
    ["gcp", { provider: "gcp", gcpProject: COMPUTE_SCOPE_PROJECT, regions: ["us-central1"] }, (manifest: ScopeManifest) => { manifest.sandboxes.gcp.projectId = null; }],
    ["azure", { provider: "azure", azureSubscription: COMPUTE_SCOPE_SUBSCRIPTION, regions: ["eastus"] }, (manifest: ScopeManifest) => { manifest.sandboxes.azure.tenantId = null; }],
  ] satisfies [string, ComputeCollectionRequest, (manifest: ScopeManifest) => void][])("requires a confirmed native %s sandbox", async (_label, request, edit) => {
    const { deps, fetcher, inventory } = fakeIo(computeScopeFixture(edit));
    await expect(collectComputeSnapshots(request, deps)).rejects.toMatchObject({ code: "sandbox_unconfirmed" });
    expect(fetcher).not.toHaveBeenCalled();
    expect(inventory).not.toHaveBeenCalled();
  });

  it.each([
    ["AWS region", { provider: "aws", awsInventory: true, regions: ["eu-west-1"] }],
    ["GCP project", { provider: "gcp", gcpProject: "another-project", regions: ["us-central1"] }],
    ["Azure subscription", { provider: "azure", azureSubscription: "11111111-2222-4333-8444-555555555555", regions: ["eastus"] }],
    ["GCP region", { provider: "gcp", gcpProject: COMPUTE_SCOPE_PROJECT, regions: ["europe-west1"] }],
    ["Azure region", { provider: "azure", azureSubscription: COMPUTE_SCOPE_SUBSCRIPTION, regions: ["westus"] }],
  ] satisfies [string, ComputeCollectionRequest][])("refuses an unmatched %s before provider I/O", async (_label, request) => {
    const { deps, fetcher, inventory } = fakeIo();
    await expect(collectComputeSnapshots(request, deps)).rejects.toMatchObject({ code: "sandbox_unconfirmed" });
    expect(fetcher).not.toHaveBeenCalled();
    expect(inventory).not.toHaveBeenCalled();
  });

  it("expands GCP all regions to its approved list and excludes out-of-scope global inventory on import", async () => {
    const { deps, fetcher } = fakeIo();
    const machine = { name: "e2-standard-4", guestCpus: 4, memoryMb: 16384, isSharedCpu: false };
    fetcher.mockResolvedValueOnce(reply({ items: {
      "zones/us-central1-a": { machineTypes: [machine] },
      "zones/europe-west1-b": { machineTypes: [machine] },
    } })).mockResolvedValueOnce(reply({ skus: [] }));
    const path = join(directory, "all-approved-gcp");
    const manifest = await fetchComputeArchive({ provider: "gcp", gcpProject: COMPUTE_SCOPE_PROJECT }, deps, path);
    expect(manifest.request.regions).toEqual(["us-central1"]);
    const catalog = await importComputeArchive(path, { version: "scope-test", generatedAt: now() });
    expect(catalog.offers.map(offer => offer.region)).toEqual(["us-central1"]);
  });

  it("captures and prices an exact requested GCP custom machine from its native get response", async () => {
    const { deps, fetcher } = fakeIo();
    const zone = "us-central1-a";
    const name = "n2-custom-4-16384";
    const skus = [["Core", "h", 20_000_000], ["Ram", "GiBy.h", 3_000_000]].map(([component, usageUnit, nanos]) => ({
      skuId: String(component), description: `N2 Custom Instance ${component} running in Americas`,
      category: { usageType: "OnDemand", serviceDisplayName: "Compute Engine", resourceFamily: "Compute" },
      serviceRegions: ["us-central1"], pricingInfo: [{ pricingExpression: { usageUnit, tieredRates: [{ unitPrice: { currencyCode: "USD", nanos } }] } }],
    }));
    fetcher.mockResolvedValueOnce(reply({ kind: "compute#machineTypeAggregatedList", items: {} })).mockResolvedValueOnce(reply({ skus }))
      .mockResolvedValueOnce(reply({ kind: "compute#machineType", name, zone, guestCpus: 4, memoryMb: 16384, isSharedCpu: false }));
    const path = join(directory, "gcp-custom");
    const manifest = await fetchComputeArchive({ provider: "gcp", gcpProject: COMPUTE_SCOPE_PROJECT, gcpCustomMachines: [`${zone}/${name}`] }, deps, path);
    expect(manifest.files).toHaveLength(3);
    expect(String(fetcher.mock.calls[2]![0])).toContain(`/zones/${zone}/machineTypes/${name}`);
    const catalog = await importComputeArchive(path, { version: "custom-test", generatedAt: now() });
    expect(catalog.offers[0]).toMatchObject({ instanceType: name, zone, price: { hourlyUsd: "0.128" } });
  });

  it.each(["europe-west1-b/n2-custom-4-16384", "us-central1-a/../../bad"])("rejects a custom target outside approved native paths before I/O: %s", async target => {
    const { deps, fetcher } = fakeIo();
    await expect(collectComputeSnapshots({ provider: "gcp", gcpProject: COMPUTE_SCOPE_PROJECT, gcpCustomMachines: [target] }, deps)).rejects.toThrow(/approved regions/);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("requests Retail Prices for exactly the approved Azure regions and records that scope", async () => {
    const { deps, fetcher } = fakeIo();
    fetcher.mockResolvedValueOnce(reply({ value: [] })).mockResolvedValueOnce(reply({ Items: [] }));
    const manifest = await fetchComputeArchive({ provider: "azure", azureSubscription: COMPUTE_SCOPE_SUBSCRIPTION }, deps, join(directory, "all-approved-azure"));
    expect(manifest.request.regions).toEqual(["centralindia", "eastus"]);
    expect(new URL(String(fetcher.mock.calls[1]![0])).searchParams.get("$filter")).toBe("serviceName eq 'Virtual Machines' and (armRegionName eq 'centralindia' or armRegionName eq 'eastus')");
  });

  it("splits a large Azure region grant into bounded retail queries and paginates each", async () => {
    const regionNames = Array.from({ length: 45 }, (_, i) => `region${String(i).padStart(2, "0")}`);
    const { deps, fetcher } = fakeIo(computeScopeFixture(manifest => { manifest.sandboxes.azure.regions = regionNames; }));
    fetcher.mockImplementation(async input => {
      const url = new URL(String(input));
      if (url.host === "management.azure.com") return reply({ value: [] });
      if (url.searchParams.has("$skip")) return reply({ Items: [] });
      url.searchParams.set("$skip", "1000");
      return reply({ Items: [], NextPageLink: url.toString() });
    });
    const manifest = await fetchComputeArchive({ provider: "azure", azureSubscription: COMPUTE_SCOPE_SUBSCRIPTION }, deps, join(directory, "many-azure"));
    const firstPages = fetcher.mock.calls.map(([url]) => new URL(String(url))).filter(url => url.host === "prices.azure.com" && !url.searchParams.has("$skip"));
    const requested = firstPages.flatMap(url => [...url.searchParams.get("$filter")!.matchAll(/armRegionName eq '([^']+)'/g)].map(match => match[1]));
    expect(requested).toEqual(regionNames);
    expect(manifest.files).toHaveLength(7);
  });

  it("validates native names from the approved list before interpolating regional price filters", async () => {
    const { deps, fetcher } = fakeIo(computeScopeFixture(manifest => { manifest.sandboxes.azure.regions = ["eastus' or 'x"]; }));
    await expect(collectComputeSnapshots({ provider: "azure", azureSubscription: COMPUTE_SCOPE_SUBSCRIPTION }, deps)).rejects.toThrow(/native region/);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("stops between pages and preserves an empty destination when the live approval expires", async () => {
    const { deps, fetcher } = fakeIo();
    let at = now();
    deps.now = () => at;
    fetcher.mockImplementationOnce(async () => {
      at = "2026-11-28T00:00:00.000Z";
      return reply({ items: {}, nextPageToken: "page2" });
    });
    const path = join(directory, "expired-between-pages");
    await expect(fetchComputeArchive({ provider: "gcp", gcpProject: COMPUTE_SCOPE_PROJECT }, deps, path)).rejects.toMatchObject({ code: "approval_expired" });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(existsSync(path)).toBe(false);
  });

  it("matches the approved Azure subscription GUID case insensitively", async () => {
    const { deps, fetcher } = fakeIo();
    fetcher.mockResolvedValueOnce(reply({ value: [] })).mockResolvedValueOnce(reply({ Items: [] }));
    const snapshots = await collectComputeSnapshots({ provider: "azure", azureSubscription: COMPUTE_SCOPE_SUBSCRIPTION.toUpperCase(), regions: ["eastus"] }, deps);
    expect(snapshots).toHaveLength(2);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it.each(["gcp", "azure"] as const)("refuses an unapproved CLI %s fetch before opening its token file", async provider => {
    const manifest = computeScopeFixture();
    manifest.approval.status = "not_approved";
    const { deps, fetcher } = fakeIo(manifest);
    const output = join(directory, "archive");
    const tokenFile = join(directory, "missing-token-file");
    const args = provider === "gcp"
      ? ["--gcp-project", COMPUTE_SCOPE_PROJECT, "--gcp-token-file", tokenFile, "--regions", "us-central1"]
      : ["--azure-subscription", COMPUTE_SCOPE_SUBSCRIPTION, "--azure-token-file", tokenFile, "--regions", "eastus"];
    const write = vi.fn();
    // Opening this missing file would throw the CLI's distinct access-token error.
    // Reaching ScopeError proves approval is checked first, even with the live opt-in.
    await expect(runComputeCatalogCli(["fetch", "--provider", provider, "--out", output, ...args], { env: deps.env, fetch: fetcher, now, write })).rejects.toMatchObject({ code: "not_approved" });
    expect(fetcher).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(existsSync(output)).toBe(false);
  });
});
