import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bindVmPrice } from "../../scripts/cost/vm-price-bindings";
import { publishTariffs } from "../../scripts/cost/service-prices/database";
import type { Tariff } from "../../scripts/cost/service-prices/native";
import { normalizeComputeSnapshots } from "../../src/lib/compute-catalog/normalize";
import type { RawComputeSnapshot } from "../../src/lib/compute-catalog/types";

const region = "us-central1", zone = "us-central1-a", instanceType = "x9-standard-4";
const at = "2026-12-07T00:00:00.000Z", service = "6F81-5844-456A";
const keys = ["cpu", "memory", "accelerator/example-gpu", "local-ssd"];
const units = ["h", "GiBy.h", "h", "GiBy.h"], quantities = ["4", "16", "2", "750"];
const components = keys.map((key, i) => ({ key, sku: "SKU-" + i, description: "X9 component " + i, unit: units[i], quantity: quantities[i],
  ...(key === "local-ssd" ? { unitsPerPartitionHour: "375" } : {}) }));
let dir: string, db: string, catalog: string, hardwareSnapshot: string;
const config = () => ({ provider: "gcp", service, region, zone, instanceType, db, hardwareSnapshot, requiredComponents: keys, components });
async function* rates(): AsyncGenerator<Tariff> {
  for (const part of components) yield { service, sku: part.sku, regions: [region], retrievedAt: at,
    source: "https://cloudbilling.googleapis.com/v1/services/" + service + "/skus", native: {
      skuId: part.sku, description: part.description, category: { usageType: "OnDemand", serviceDisplayName: "Compute Engine" },
      pricingInfo: [{ effectiveTime: at, pricingExpression: { usageUnit: part.unit, tieredRates: [{ unitPrice: { currencyCode: "USD", nanos: 10_000_000 } }] } }],
    } };
}
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "vm-bundle-")); db = join(dir, "rates.sqlite"); catalog = join(dir, "hardware.json"); hardwareSnapshot = join(dir, "raw.json");
  const machine = { name: instanceType, guestCpus: 4, memoryMb: 16384, architecture: "X86_64", isSharedCpu: false,
    accelerators: [{ guestAcceleratorType: "example-gpu", guestAcceleratorCount: 2 }], bundledLocalSsds: { partitionCount: 2 } };
  const s: RawComputeSnapshot = { kind: "gcp_machine_types", retrievedAt: at, url: "https://compute.googleapis.com/compute/v1/projects/test/aggregated/machineTypes",
    data: { items: { ["zones/" + zone]: { machineTypes: [machine] } } } };
  await writeFile(hardwareSnapshot, JSON.stringify({ schemaVersion: 1, snapshots: [s] }));
  await writeFile(catalog, JSON.stringify(normalizeComputeSnapshots([s], { version: "v1", generatedAt: at })));
  await publishTariffs(db, "gcp", service, rates());
});
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

describe("native GCP VM price components", () => {
  it("prices native CPU, RAM, GPUs and both SSD partitions with per-SKU evidence", async () => {
    const [offer] = await bindVmPrice(config(), catalog, at);
    expect(offer).toMatchObject({ model: "on_demand", hourlyUsd: "7.72", region, zone,
      components: keys.map((key, i) => ({ key, sku: "SKU-" + i, unitUsd: "0.01", quantity: quantities[i], source: expect.stringContaining("#SKU-" + i) })) });
  });
  it.each(["accelerator/example-gpu", "local-ssd"])("refuses omission of the native %s requirement from both operator lists", async key => {
    await expect(bindVmPrice({ ...config(), requiredComponents: keys.filter(k => k !== key), components: components.filter(c => c.key !== key) }, catalog, at)).rejects.toThrow(/component|SSD/);
  });
  it("rejects duplicate SKUs, incompatible units, missing meters, stale evidence and a different zone", async () => {
    for (const edit of [{ sku: components[1]!.sku }, { unit: "s" }, { sku: "MISSING" }]) {
      await expect(bindVmPrice({ ...config(), components: [{ ...components[0], ...edit }, ...components.slice(1)] }, catalog, at)).rejects.toThrow();
    }
    await expect(bindVmPrice(config(), catalog, "2026-12-09T00:00:00Z")).rejects.toThrow(/stale/);
    await expect(bindVmPrice({ ...config(), zone: "us-central1-b" }, catalog, at)).rejects.toThrow(/unique native/);
  });
  it("refuses ambiguous native meter identities and stale component pricing with fresh hardware", async () => {
    async function* ambiguous() {
      for await (const row of rates()) { yield row; if (row.sku === "SKU-0") yield row; }
    }
    await publishTariffs(db, "gcp", service, ambiguous());
    await expect(bindVmPrice(config(), catalog, at)).rejects.toThrow(/ambiguous native meter/);
    async function* stalePrices() {
      for await (const row of rates()) yield { ...row, retrievedAt: "2026-12-05T00:00:00Z",
        native: { ...row.native, pricingInfo: [{ effectiveTime: "2026-12-01T00:00:00Z", pricingExpression: {
          usageUnit: components.find(c => c.sku === row.sku)!.unit, tieredRates: [{ unitPrice: { currencyCode: "USD", nanos: 10_000_000 } }],
        } }] } };
    }
    await publishTariffs(db, "gcp", service, stalePrices());
    await expect(bindVmPrice(config(), catalog, at)).rejects.toThrow(/current flat regional rate/);
  });

});
