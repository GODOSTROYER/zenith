/** The checked-in 2026-12-09 public price snapshot must stay valid, labelled and spot-checked. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bundledPriceSnapshot, withSnapshot, BUNDLED_SNAPSHOT_DATE } from "@/lib/compute-catalog/snapshot";
import { parseRawPriceSnapshot } from "@/lib/compute-catalog/snapshot/build";
import { recommendCompute } from "@/lib/compute-catalog/recommend";

const DIR = join(process.cwd(), "src/lib/compute-catalog/snapshot", BUNDLED_SNAPSHOT_DATE);
const files = readdirSync(DIR).filter(f => f.endsWith(".json")).sort();

describe("bundled public price snapshot", () => {
  it("covers all six providers with a dated, sourced file each", () => {
    expect(files).toEqual(["aws.json", "azure.json", "digitalocean.json", "fly.json", "gcp.json", "hetzner.json"]);
    for (const file of files) {
      const raw = parseRawPriceSnapshot(JSON.parse(readFileSync(join(DIR, file), "utf8")));
      expect(raw.capturedOn).toBe(BUNDLED_SNAPSHOT_DATE);
      expect(raw.retrievedAt.startsWith(BUNDLED_SNAPSHOT_DATE)).toBe(true);
      for (const source of raw.sources) {
        expect(source.url.startsWith("https://")).toBe(true);
        expect(source.sha256).toMatch(/^[a-f0-9]{64}$/);
      }
    }
  });

  it.each(files)("%s records at least five spot checks against independent fetches", (file) => {
    const raw = parseRawPriceSnapshot(JSON.parse(readFileSync(join(DIR, file), "utf8")));
    expect(raw.spotChecks.length).toBeGreaterThanOrEqual(5);
    // Mismatches are allowed only when recorded with an explanation.
    for (const check of raw.spotChecks.filter(c => c.verdict === "MISMATCH")) expect(check.notes?.length).toBeGreaterThan(10);
  });

  it("normalizes every offer to the shared offer schema with egress per GiB", () => {
    const { catalog, info } = bundledPriceSnapshot();
    expect(info.providers).toEqual(["aws", "azure", "digitalocean", "fly", "gcp", "hetzner"]);
    expect(catalog.offers.length).toBeGreaterThan(500);
    for (const offer of catalog.offers) {
      expect(offer.price?.source.kind).toBe(`${offer.provider}_price_snapshot`);
      expect(Number(offer.price!.hourlyUsd)).toBeGreaterThan(0);
      expect(offer.vcpus).toBeGreaterThan(0);
      expect(offer.hardware?.gpus).toBeGreaterThanOrEqual(0);
    }
    for (const provider of ["digitalocean", "hetzner", "fly", "gcp"] as const) {
      expect(catalog.offers.filter(o => o.provider === provider).every(o => o.egress !== undefined)).toBe(true);
    }
    // GCP lists Premium-tier egress per GiB; the snapshot must keep that unit.
    expect(catalog.offers.find(o => o.provider === "gcp")!.egress).toMatchObject({ publishedUnit: "GiB" });
  });

  it("answers a default CPU request on every provider well after capture, labelled as a snapshot", () => {
    const { catalog } = bundledPriceSnapshot();
    const result = recommendCompute(catalog, { minimumVcpus: 2, minimumMemoryMiB: 4096, hardware: { gpus: { max: 0 } }, limit: 100 }, { now: "2027-06-01T00:00:00Z" });
    expect(result.chosen?.priceBasis).toBe("public_price_snapshot");
    for (const provider of ["aws", "gcp", "azure", "digitalocean", "hetzner", "fly"] as const) {
      expect(result.providers[provider].eligible, provider).toBeGreaterThan(0);
    }
  });

  it("merges only providers a live catalog does not cover", () => {
    const { catalog } = bundledPriceSnapshot();
    const live = { ...catalog, version: "live-x", coverage: catalog.coverage.filter(c => c.provider === "aws"), offers: catalog.offers.filter(o => o.provider === "aws") };
    const merged = withSnapshot(live);
    expect(merged.source).toBe("live_catalog_with_snapshot_providers");
    expect(merged.snapshotProviders).toEqual(["azure", "digitalocean", "fly", "gcp", "hetzner"]);
    expect(merged.catalog.version).toBe("live-x+public-snapshot-2026-12-09");
    expect(withSnapshot(undefined).source).toBe("public_price_snapshot");
  });
});
