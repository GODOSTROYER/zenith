import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { exportNativePriceOptions } from "../../scripts/cost/native-price-options";
import { publishTariffs } from "../../scripts/cost/service-prices/database";
import type { Tariff } from "../../scripts/cost/service-prices/native";
import { saveComputeCatalog } from "@/lib/compute-catalog/store";
import type { ComputeCatalog, SourceEvidence } from "@/lib/compute-catalog/types";

const now = "2026-12-05T12:00:00.000Z", active = "2026-12-01T00:00:00.000Z";
const skuService = { gcp: "6F81-5844-456A", azure: "DZH313Z7MMC8" };
const sourceUrl = { gcp: "https://cloudbilling.googleapis.com/v1/services/6F81-5844-456A/skus", azure: "https://prices.azure.com/api/retail/prices" };
const regions = { gcp: "us-central1", azure: "eastus" };
type Provider = keyof typeof regions;
let directory: string, tariffs: string, output: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "native-vm-price-"));
  tariffs = join(directory, "rates.sqlite"); output = join(directory, "options.json");
});
afterEach(async () => { await rm(directory, { recursive: true, force: true }); });

async function hardware(provider: Provider, ext: string) {
  const region = regions[provider];
  const spec: SourceEvidence = { kind: provider === "gcp" ? "gcp_machine_types" : "azure_resource_skus",
    url: provider === "gcp" ? "https://compute.googleapis.com/compute/v1/projects/example/aggregated/machineTypes" : "https://management.azure.com/subscriptions/example/providers/Microsoft.Compute/skus", retrievedAt: now };
  const rate: SourceEvidence = { kind: provider === "gcp" ? "gcp_skus" : "azure_retail_prices", url: sourceUrl[provider], retrievedAt: now };
  const catalog: ComputeCatalog = {
    schemaVersion: 1, version: "native-fixture", generatedAt: now, warnings: [], sources: [spec, rate],
    coverage: [{ provider, regions: [region], offerCount: 1, pricedOfferCount: 1, scope: "imported_snapshots", warnings: [] }],
    offers: [{ id: "synthetic-hardware", provider, region, zone: provider === "gcp" ? "us-central1-a" : "1",
      instanceType: provider === "gcp" ? "e2-standard-4" : "Standard_D4s_v5", vcpus: 4, memoryMiB: 16384,
      architecture: "x86_64", cpuMode: "sustained", operatingSystem: "linux", tenancy: "shared", purchaseModel: "on_demand",
      price: { hourlyUsd: "0.2", source: rate }, specSource: spec, offeringState: "offered", warnings: [] }],
  };
  const path = join(directory, "catalog." + ext);
  await saveComputeCatalog(catalog, path);
  return path;
}
async function publish(provider: Provider, items: Record<string, unknown>[], retrievedAt = now) {
  async function* stream(): AsyncGenerator<Tariff> {
    for (const native of items) yield { service: skuService[provider], sku: String(native.skuId), regions: [regions[provider]], source: sourceUrl[provider], retrievedAt, native };
  }
  await publishTariffs(tariffs, provider, undefined, stream());
}
const azureSpot = {
  serviceId: skuService.azure, serviceName: "Virtual Machines", type: "Consumption", isPrimaryMeterRegion: true, currencyCode: "USD",
  productName: "Virtual Machines Dsv5 Series", skuName: "D4s v5 Spot", meterName: "D4s v5 Spot", skuId: "SKU", meterId: "spot",
  armRegionName: regions.azure, armSkuName: "Standard_D4s_v5", unitOfMeasure: "1 Hour", tierMinimumUnits: 0,
  retailPrice: 0.025, effectiveStartDate: active,
};
function google(component: "Core" | "Ram", nanos: number, unit = component === "Core" ? "h" : "GiBy.h") {
  return { skuId: component, description: `Spot Preemptible E2 Instance ${component} running in Americas`,
    category: { serviceDisplayName: "Compute Engine", resourceFamily: "Compute", usageType: "Preemptible" },
    serviceRegions: [regions.gcp], pricingInfo: [{ effectiveTime: active, pricingExpression: {
      usageUnit: unit, tieredRates: [{ startUsageAmount: 0, unitPrice: { currencyCode: "USD", units: "0", nanos } }],
    } }],
  };
}

describe("offline native pricing options", () => {
  it.each(["json", "sqlite"])("joins public Linux Azure Spot and whole-term reservation rates to %s inventory", async ext => {
    const catalog = await hardware("azure", ext);
    await publish("azure", [
      azureSpot,
      { ...azureSpot, meterId: "windows", productName: "Virtual Machines Dsv5 Series Windows", retailPrice: 0 },
      { ...azureSpot, meterId: "license", productName: "Virtual Machines Red Hat Series", retailPrice: 0 },
      { ...azureSpot, meterId: "foreign", armRegionName: "westus", retailPrice: 0 },
      { ...azureSpot, meterId: "future", effectiveStartDate: "2027-01-01T00:00:00Z", retailPrice: 0 },
      { ...azureSpot, meterId: "reservation", meterName: "D4s v5", skuName: "D4s v5", type: "Reservation", reservationTerm: "1 Year", retailPrice: 800 },
    ]);
    expect((await exportNativePriceOptions(tariffs, catalog, output, now)).options).toBe(2);
    const [spot, reserved] = JSON.parse(await readFile(output, "utf8"));
    expect(spot).toMatchObject({ id: "SKU:spot", zone: "1", hourlyUsd: "0.025", effectiveAt: active });
    expect(reserved).toMatchObject({ model: "commitment", months: 12, upfrontUsd: "800", recurringMonthlyUsd: "0", source: sourceUrl.azure });
  });

  it("composes GCP Spot CPU and memory in exact USD and declines unsupported, missing, conflicting or outdated components", async () => {
    const catalog = await hardware("gcp", "sqlite");
    const cpu = google("Core", 20_000_000), ram = google("Ram", 3_000_000);
    await publish("gcp", [cpu, ram, { ...cpu, skuId: "ondemand", category: { ...cpu.category, usageType: "OnDemand" } }]);
    await exportNativePriceOptions(tariffs, catalog, output, now);
    const original = await readFile(output, "utf8");
    expect(JSON.parse(original)).toMatchObject([{ model: "spot", id: "Core+Ram", hourlyUsd: "0.128", zone: "us-central1-a", retrievedAt: now }]);
    for (const items of [[cpu], [cpu, google("Ram", 1_000, "By.h")], [cpu, ram, { ...google("Ram", 1_000), skuId: "parallel" }]]) {
      await publish("gcp", items);
      await expect(exportNativePriceOptions(tariffs, catalog, output, now)).rejects.toThrow("No current comparable");
    }
    await publish("gcp", [cpu, ram], "2026-12-02T00:00:00Z");
    await expect(exportNativePriceOptions(tariffs, catalog, output, now)).rejects.toThrow("No current comparable");
    expect(await readFile(output, "utf8")).toBe(original);
  });

  it("refuses a corrupt source and prevents its own inputs from being replaced", async () => {
    const catalog = await hardware("azure", "json");
    await publish("azure", [azureSpot]);
    await expect(exportNativePriceOptions(tariffs, catalog, tariffs, now)).rejects.toThrow("separate");
    await writeFile(catalog, "bad catalog");
    await expect(exportNativePriceOptions(tariffs, catalog, output, now)).rejects.toThrow();
  });
});
