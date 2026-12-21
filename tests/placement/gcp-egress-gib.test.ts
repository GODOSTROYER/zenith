/**
 * Google lists Premium Tier internet egress at USD 0.12 per GiB (2^30 bytes),
 * not per decimal GB (audit 2026-12-09, finding 11). The catalog keeps that
 * published figure in `listed` and stores the per-GB rate, so N GB of egress
 * costs N / 1.073741824 x 0.12.
 */
import { describe, expect, it } from "vitest";
import { buildPriceBook, estimateGraphCost, loadDefaultCatalog, parseCatalog, PlacementCatalogError } from "@/lib/placement";
import { GB_PER_GIB, type PriceCatalog } from "@/lib/placement/types";
import { applyRefresh } from "@/lib/placement/catalog-refresh/merge";
import rawJson from "@/lib/placement/catalog/2026-10.json";
import { node } from "./fixtures";

const catalog = loadDefaultCatalog();
const book = buildPriceBook(catalog);
const GCP_REGIONS = ["asia-south1", "asia-southeast1", "us-central1", "europe-west1"];
const round2 = (x: number) => Math.round(x * 100) / 100;

describe("GCP internet egress is published per GiB", () => {
  it("stores USD 0.12/GiB as 0.12 / 1.073741824 per GB in every region, with the published figure traceable", () => {
    expect(GB_PER_GIB).toBe(2 ** 30 / 1e9);
    for (const region of GCP_REGIONS) {
      const e = book.find("gcp", region, "gcp.network.internet_gb")!;
      expect(e.unit).toBe("gb");
      expect(e.listed).toEqual({ usd: 0.12, per: "GiB" });
      expect(e.usd).toBeCloseTo(0.111758708953857, 14);
      expect(e.usd).toBeCloseTo(0.12 / 1.073741824, 15);
      expect(e.note).toMatch(/per GiB/);
    }
  });

  it("prices N GB of internet egress at N / 1.073741824 x 0.12 and says so in the line basis", () => {
    const egressGb = 1000;
    const est = estimateGraphCost({ nodes: [node("service/web", "container_service", "gcp", "us-central1", { size: "small" })], edges: [] }, { catalog, usage: { egressGb } });
    const line = est.lines.find((l) => l.sku === "gcp.network.internet_gb")!;
    expect(line.quantity).toBe(egressGb);
    expect(line.unit).toBe("gb");
    expect(line.monthlyUsd).toBe(round2((egressGb / 1.073741824) * 0.12)); // 111.76, not 120.00
    expect(line.monthlyUsd).toBe(111.76);
    expect(line.basis).toContain("gcp lists USD 0.12 per GiB, shown per GB (1 GiB = 1.073741824 GB)");
  });

  it("refuses a catalog whose per-GB price does not match its listed per-GiB price", () => {
    const bad = structuredClone(rawJson) as unknown as PriceCatalog;
    const e = bad.entries.find((x) => x.provider === "gcp" && x.region === "europe-west1" && x.sku === "gcp.network.internet_gb")!;
    e.usd = 0.12; // the per-GiB figure read as per GB: ~7.4% too high
    expect(() => parseCatalog(bad)).toThrow(PlacementCatalogError);
    expect(() => parseCatalog(bad)).toThrow(/lists USD 0.12 per GiB, so usd must be 0.1117587/);
    const wrongUnit = structuredClone(rawJson) as unknown as PriceCatalog;
    wrongUnit.entries.find((x) => x.provider === "gcp" && x.sku === "gcp.network.internet_gb")!.unit = "gb_month";
    expect(() => parseCatalog(wrongUnit)).toThrow(/requires unit "gb"/);
  });

  it("a refresh from GCP's per-GiB billing catalog restates price and tier boundaries per GB", () => {
    const snap = { provider: "gcp" as const, format: "gcp_billing_catalog" as const, service: "Networking", region: "us-central1", url: "https://cloudbilling.googleapis.com/v1/services/x/skus",
      retrievedAt: "2026-10-06", sha256: "a".repeat(64), bytes: 1, file: "gcp.json" };
    const r = applyRefresh({ base: catalog, snapshots: [snap], version: "2026-10-07.1", observations: [
      { provider: "gcp", region: "us-central1", sku: "gcp.network.internet_gb", unit: "gb", usd: 0.12, tiers: [{ fromGb: 0, usd: 0.12 }, { fromGb: 10240, usd: 0.11 }], note: "Premium egress", snapshotSha256: snap.sha256 },
    ] });
    const e = r.catalog.entries.find((x) => x.provider === "gcp" && x.region === "us-central1" && x.sku === "gcp.network.internet_gb")!;
    expect(e.listed).toEqual({ usd: 0.12, per: "GiB" });
    expect(e.usd).toBeCloseTo(0.12 / GB_PER_GIB, 15);
    expect(e.tiers![1]!.fromGb).toBeCloseTo(10240 * GB_PER_GIB, 9); // 10 TiB in GB
    expect(e.tiers![1]!.usd).toBeCloseTo(0.11 / GB_PER_GIB, 15);
  });
});
