import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadAdmittedCatalog, productionComputeEvidenceRequired } from "@/lib/compute-catalog/admitted-catalog";
import type { ComputeRecommendationResult } from "@/lib/compute-catalog/recommend";
import { normalizeComputeSnapshots } from "@/lib/compute-catalog/normalize";
import { saveComputeCatalog } from "@/lib/compute-catalog/store";
import { runComputeCatalogCli } from "../../scripts/cost/compute-catalog";

const observed = "2026-01-01T00:00:00.000Z", later = "2026-01-01T04:00:00.000Z", expired = "2025-12-31T23:00:00.000Z";
const origin = "https://management.azure.com/subscriptions/test/providers/Microsoft.Compute/skus";
const terms = "https://prices.azure.com/api/retail/prices";
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const sizes = ["Standard_D2s_v5", "Standard_D4s_v5"];
const catalog = normalizeComputeSnapshots([
  { kind: "azure_resource_skus", url: origin, retrievedAt: observed, data: { value: sizes.map((name, i) => ({
    name, resourceType: "virtualMachines", locations: ["eastus"], family: "standardDSv5Family", capabilities: [
      { name: "vCPUs", value: String(2 + i * 2) }, { name: "MemoryGB", value: String(8 + i * 8) }, { name: "CpuArchitectureType", value: "x64" },
    ],
  })) } },
  { kind: "azure_retail_prices", url: terms, retrievedAt: observed, data: { Items: sizes.flatMap(armSkuName =>
    ["Virtual Machines Dsv5 Series", "Virtual Machines Dsv5 Series Windows"].map((productName, i) => ({
      serviceName: "Virtual Machines", type: "Consumption", currencyCode: "USD", productName, armSkuName, armRegionName: "eastus",
      meterId: armSkuName + i, unitOfMeasure: "1 Hour", tierMinimumUnits: 0, retailPrice: 1 + i,
    }))) } },
], { version: "receipt-test", generatedAt: observed });
const scope = { azure: "00000000-0000-4000-8000-000000000001" };
let dir: string, file: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "zenith-admissions-")); file = join(dir, "catalog.json"); await saveComputeCatalog(catalog, file); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

async function receipt() {
  const line = { provider: "azure", id: catalog.offers[0]!.id, region: "eastus", inventoryValidUntil: later,
    platforms: [{ operatingSystem: "linux", tenancy: "shared", validUntil: expired }, { operatingSystem: "windows", tenancy: "shared", validUntil: later }] };
  const bytes = JSON.stringify(line) + "\n";
  await writeFile(join(dir, "admissions.ndjson"), bytes);
  await writeFile(join(dir, "coverage.json"), JSON.stringify({ schemaVersion: 1, state: "partial", assessedAt: observed, maxAgeHours: 8, catalog: { version: catalog.version, sha256: sha(await readFile(file)) },
    admissions: { file: "admissions.ndjson", sha256: sha(bytes), rows: 1 }, providers: [{ provider: "azure", accountId: scope.azure, regions: [{ region: "eastus", state: "partial", matchedInventory: 1 }] }] }));
}
describe("production reconciliation admissions", () => {
  it.each(["json", "sqlite"])("binds %s hardware and individual OS rates to the exact verified account and rejects until published", async ext => {
    file = join(dir, "catalog." + ext);
    if (ext === "sqlite") await saveComputeCatalog(catalog, file);
    const at = Date.parse(observed);
    await expect(loadAdmittedCatalog(file, dir, scope, at)).rejects.toThrow();
    await receipt();
    const verified = await loadAdmittedCatalog(file, dir, scope, at);
    expect(verified.offers).toHaveLength(1);
    expect(verified.offers[0]).toMatchObject({ price: null, platformRates: [{ platform: { operatingSystem: "windows" }, price: { hourlyUsd: "2" } }] });
    expect(await loadAdmittedCatalog(file, dir, { azure: "different-account" }, at)).toMatchObject({ offers: [], sources: [] });
    expect((await loadAdmittedCatalog(file, dir, scope, Date.parse(later))).offers).toEqual([]);
    await expect(loadAdmittedCatalog(file, dir, scope, at + 8 * 3_600_000)).rejects.toThrow("stale");
  });
  it("rejects altered files even if the advertised version and row count stay the same", async () => {
    await receipt();
    const at = Date.parse(observed);
    await loadAdmittedCatalog(file, dir, scope, at);
    await writeFile(file, (await readFile(file, "utf8")).replace('"hourlyUsd": "2"', '"hourlyUsd": "0"'));
    await expect(loadAdmittedCatalog(file, dir, scope, at)).rejects.toThrow();
    await saveComputeCatalog(catalog, file);
    await receipt();
    const list = join(dir, "admissions.ndjson");
    await writeFile(list, (await readFile(list, "utf8")).replace("windows", "linux"));
    await expect(loadAdmittedCatalog(file, dir, scope, at)).rejects.toThrow();
  });
  it("checks connected-only CLI offers against the exact verified account in the requested workspace", async () => {
    await receipt();
    const { placementReads } = await import("@/lib/placement/recommend");
    const read = vi.spyOn(placementReads, "connections");
    const input = join(dir, "request.json");
    const request = { hardware: {}, pricing: { platforms: [{ operatingSystem: "windows", tenancy: "shared" }] } };
    const run = async () => {
      let output = "";
      await runComputeCatalogCli(["recommend", "--workspace", "ws", "--environment", "env", "--azure-subscription", scope.azure, "--request", input, "--catalog", file], {
        env: { NODE_ENV: "production", ZENITH_COMPUTE_RECONCILIATION_DIR: dir }, now: () => observed, write: text => { output = text; }, fetch,
      });
      return JSON.parse(output) as ComputeRecommendationResult;
    };
    try {
      await writeFile(input, JSON.stringify(request));
      expect((await run()).chosen?.offer.provider).toBe("azure");
      expect(read).not.toHaveBeenCalled();
      await writeFile(input, JSON.stringify({ ...request, selectionMode: "connected_offerings" }));
      const active = { workspaceId: "ws", provider: "azure", accountId: scope.azure, verified: true };
      for (const row of [
        { ...active, accountId: "00000000-0000-4000-8000-000000000002" },
        { ...active, verified: false }, { ...active, workspaceId: "other" }, { ...active, provider: "aws" },
      ]) {
        read.mockResolvedValueOnce([row]);
        const result = await run();
        expect(result.chosen).toBeNull();
        expect(result.rejected[0]?.reasonCodes).toContain("provider_connection_required");
      }
      read.mockResolvedValueOnce([active]);
      expect((await run()).chosen).toMatchObject({ offer: { provider: "azure" }, requiresConnection: false });
      expect(read).toHaveBeenLastCalledWith("ws");
    } finally { read.mockRestore(); }
  });
  it("blocks manually supplied prices, timestamps and latency in production CLI requests", async () => {
    expect(productionComputeEvidenceRequired({ NODE_ENV: "production" })).toBe(true);
    expect(productionComputeEvidenceRequired({ ZENITH_COMPUTE_RECONCILIATION_DIR: dir })).toBe(true);
    for (const flag of ["--price-book", "--latency-file", "--now"]) {
      await expect(runComputeCatalogCli(["recommend", "--request", file, "--catalog", file, flag, "manual"], {
        env: { NODE_ENV: "production" }, now: () => observed, write: () => {}, fetch,
      })).rejects.toThrow("operator-published");
    }
  });
});
