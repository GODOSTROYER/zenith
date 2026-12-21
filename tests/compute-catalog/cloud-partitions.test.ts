import { describe, expect, it } from "vitest";
import { importCloudRegions } from "@/lib/compute-catalog/cloud-partitions";
import { source } from "@/lib/compute-catalog/normalize-common";
import type { RawComputeSnapshot } from "@/lib/compute-catalog/types";

const now = "2026-12-01T00:00:00Z";
const url = "https://compute.googleapis.com/compute/v1/projects/fixture/aggregated/machineTypes";
const options = { version: "scoped", generatedAt: now };
async function* pages(...input: RawComputeSnapshot[]) { yield* input; }
async function collect(input: AsyncIterable<RawComputeSnapshot>, regions?: string[], limit = 1300) {
  const results = [];
  for await (const catalog of importCloudRegions(input, regions, options, limit)) results.push(catalog);
  return results;
}
function page(regions: string[], next?: string): RawComputeSnapshot {
  return { kind: "gcp_machine_types", url, retrievedAt: now, data: {
    items: Object.fromEntries(regions.map(region => ["zones/" + region + "-a", { machineTypes: [{
      name: "n2-standard-4", guestCpus: 4, memoryMb: 16384, architecture: "X86_64", isSharedCpu: false, description: "x".repeat(800),
    }] }])), ...(next ? { nextPageToken: next } : {}),
  } };
}

describe("large cloud archive regional projection", () => {
  it("joins a native page larger than the join limit by region, preserving original source digests", async () => {
    const original = page(["us-central1", "europe-west1", "asia-east1"]);
    expect(JSON.stringify(original.data).length).toBeGreaterThan(1300);
    const catalogs = await collect(pages(original));
    expect(catalogs).toHaveLength(3);
    for (const catalog of catalogs) {
      expect(catalog.offers).toHaveLength(1);
      expect(catalog.coverage[0]!.regions).toEqual([catalog.offers[0]!.region]);
      expect(catalog.offers[0]!.specSource.sha256).toBe(source(original).sha256);
    }
  });
  it("requires complete pagination even when the missing continuation contains no requested region", async () => {
    const first = page(["us-central1"], "next");
    await expect(collect(pages(first), ["europe-west1"])).rejects.toThrow("Incomplete pagination");
    const second = { ...page(["europe-west1"]), url: url + "?pageToken=next" };
    const [catalog] = await collect(pages(first, second), ["europe-west1"]);
    expect(catalog!.offers.map(o => o.region)).toEqual(["europe-west1"]);
    expect(catalog!.offers[0]!.specSource.sha256).toBe(source(second).sha256);
  });
});
