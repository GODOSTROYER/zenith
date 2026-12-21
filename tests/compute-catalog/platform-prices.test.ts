import { describe, expect, it } from "vitest";
import { normalizeComputeSnapshots } from "@/lib/compute-catalog/normalize";
import { uniqueOffers } from "@/lib/compute-catalog/normalize-common";
import { PriceBookSchema } from "@/lib/compute-catalog/price-book";
import { recommendCompute } from "@/lib/compute-catalog/recommend";
import type { ComputeOffer, RawComputeSnapshot } from "@/lib/compute-catalog/types";
import type { VmPlatform } from "@/lib/compute-catalog/platform";

const observed = "2026-12-01T10:00:00.000Z";
const now = "2026-12-01T11:00:00.000Z";
const windows: VmPlatform = { operatingSystem: "windows", tenancy: "shared" };
const dedicated: VmPlatform = { operatingSystem: "windows", tenancy: "dedicated_instance" };
const terms = { effectiveAt: observed, retrievedAt: observed, expiresAt: "2026-12-03T00:00:00.000Z", source: "contract-test" };
const machine = { name: "n2-highmem-16", guestCpus: 16, memoryMb: 131072, architecture: "X86_64", isSharedCpu: false };
const inventory: RawComputeSnapshot = { kind: "gcp_machine_types", url: "https://compute.googleapis.com/compute/v1/projects/example/aggregated/machineTypes", retrievedAt: observed,
  data: { items: { "zones/us-central1-a": { machineTypes: [machine] } } } };
const catalog = normalizeComputeSnapshots([inventory], { version: "test", generatedAt: observed });
const offer = catalog.offers[0]!;
const dimensions = { vcpus: { min: 12, max: 20 }, memoryMiB: { min: 98_304 } };
const request = { hardware: dimensions, hoursPerMonth: 10, pricing: { models: ["private"], platforms: [windows] } };
function book(options: unknown[]) {
  return PriceBookSchema.parse({ version: 1, workspaceId: "ws", environmentId: "env", options, charges: [] });
}
const privateRow = { provider: "gcp", region: offer.region, instanceType: offer.instanceType, model: "private", id: "contract", ...terms };

describe("platform-aware VM price comparisons", () => {
  it("keeps alternative license and tenancy terms separate through zonal overrides", () => {
    const priceBook = book([
      { ...privateRow, hourlyUsd: "0.01", zone: offer.zone },
      { ...privateRow, hourlyUsd: "0.3", platform: windows },
      { ...privateRow, hourlyUsd: "0.25", zone: offer.zone, platform: windows },
      { ...privateRow, hourlyUsd: "0.55", platform: dedicated },
    ]);
    const compare = (platform: VmPlatform) => recommendCompute(catalog, { ...request, pricing: { ...request.pricing, platforms: [platform] } }, { now, priceBook }).chosen;
    expect(compare(windows)).toMatchObject({ configuration: windows, monthlyComparedUsd: "2.5" });
    expect(compare(dedicated)).toMatchObject({ configuration: dedicated, monthlyComparedUsd: "5.5" });
    expect(compare({ operatingSystem: "suse", tenancy: "shared" })).toBeNull();
    expect(recommendCompute(catalog, { ...request, pricing: { platforms: [windows] } }, { now, priceBook }).chosen).toBeNull();
  });

  it("requires a current complete rate in every requested platform and purchase combination", () => {
    const price = { hourlyUsd: "0.01", source: { ...offer.specSource, kind: "gcp_skus" as const } };
    const imported = { ...catalog, offers: [{ ...offer, price, platformRates: [{ platform: windows, price: { ...price, hourlyUsd: "0.75" } }] }] };
    const compare = (pricing: unknown) => recommendCompute(imported, { ...request, pricing }, { now });
    expect(compare({}).chosen?.monthlyComparedUsd).toBe("0.1");
    expect(compare({ platforms: [windows] }).chosen).toMatchObject({ configuration: windows, monthlyComparedUsd: "7.5" });
    expect(compare({ platforms: [dedicated] }).chosen).toBeNull();
    expect(compare({ providerModels: { gcp: [] } }).providers.gcp).toMatchObject({ eligible: 0, best: null });
    expect(() => compare({ models: ["on_demand"], providerModels: { gcp: ["private"] } })).toThrow();
    imported.offers[0]!.platformRates[0]!.price.source = { ...price.source, retrievedAt: "2026-11-25T00:00:00.000Z" };
    expect(compare({ platforms: [windows] }).chosen).toBeNull();
  });

  it("validates every component observation before quoting the requested platform", () => {
    const component = { key: "vm", sku: "licensed-vm", unit: "h", quantity: "1", unitUsd: "0.3", hourlyUsd: "0.3", ...terms };
    const combined = { ...privateRow, model: "on_demand", platform: windows, hourlyUsd: "0.3" };
    const compare = (part: typeof component) => recommendCompute(catalog, { ...request, pricing: { platforms: [windows] } },
      { now, priceBook: book([{ ...combined, components: [part] }]) }).chosen;
    expect(compare(component)?.monthlyComparedUsd).toBe("3");
    expect(compare({ ...component, retrievedAt: "2026-12-01T12:00:00.000Z" })).toBeNull();
    expect(() => compare({ ...component, retrievedAt: component.expiresAt })).toThrow();
  });

  it("requires corroboration of alternative platform prices on duplicate native records", () => {
    const rate = { platform: windows, price: { source: offer.specSource, hourlyUsd: "0.5" } };
    const original: ComputeOffer = { ...offer, platformRates: [rate] };
    const conflicting = { ...original, platformRates: [{ ...rate, price: { ...rate.price, hourlyUsd: "0.2" } }] };
    expect(uniqueOffers([structuredClone(original), conflicting, structuredClone(original)])[0]?.platformRates).toBeUndefined();
    expect(uniqueOffers([structuredClone(original), structuredClone(original)])[0]?.platformRates).toEqual([rate]);
  });

  it("plans trusted custom contract shapes outside the smallest-memory public shapes and waits for native inventory", () => {
    const row = { ...privateRow, zone: offer.zone, instanceType: "n2-custom-16-149504-ext", hourlyUsd: "0.01", platform: windows };
    const priceBook = book([row, { ...row, id: "another-scope", region: "europe-west4", zone: undefined }]);
    const result = recommendCompute(catalog, request, { now, priceBook });
    expect(result.chosen).toBeNull();
    expect(result.customShapeDiscovery?.targets[0]).toEqual({ project: "example", zone: offer.zone, instanceType: row.instanceType });
    expect(result.customShapeDiscovery?.targets.filter(t => t.instanceType === row.instanceType)).toHaveLength(1);
  });
});
