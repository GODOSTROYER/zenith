/** Dated public price snapshots, their recommender semantics, and the fixes from the 2026-12-09 audit. */
import { describe, expect, it } from "vitest";
import { buildSnapshotCatalog, parseRawPriceSnapshot, PriceSnapshotError } from "@/lib/compute-catalog/snapshot/build";
import { recommendCompute } from "@/lib/compute-catalog/recommend";
import { awsHardware, azureHardware, gcpHardware } from "@/lib/compute-catalog/hardware";
import { deriveRequirementsFromManifest } from "@/lib/compute-catalog/workload";
import { estimateP95RttMs, latencyEstimator } from "@/lib/compute-catalog/latency-estimate";
import { parseComputeCatalog } from "@/lib/compute-catalog/store";

const AT = "2026-12-09T10:00:00Z";
const source = (id: string, host: string) => ({ id, url: `https://${host}/pricing`, retrievedAt: AT, sha256: "a".repeat(64), description: "fixture page" });

function hetzner(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1, provider: "hetzner", capturedOn: "2026-12-09", retrievedAt: AT, currency: "USD",
    sources: [source("s1", "www.hetzner.com")], fx: null,
    egress: { includedGiBPerMonth: 20480, overageUsdPerGiB: "0.00119", publishedRate: "1.28", publishedUnit: "TB", pooled: false, sourceId: "s1" },
    regions: [
      { id: "fsn1", name: "Falkenstein", country: "DE", continent: "europe", lat: 50.47, lon: 12.37 },
      { id: "ash", name: "Ashburn", country: "US", continent: "north_america", lat: 39.04, lon: -77.49 },
    ],
    offers: [
      { instanceType: "cx22", vcpus: 2, memoryMiB: 4096, architecture: "x86_64", cpuMode: "shared", gpus: 0,
        disk: { includedGiB: 40, type: "local_ssd" }, egress: null,
        prices: { fsn1: { hourlyUsd: "0.0080", monthlyUsd: "4.99" } }, priceBasis: "published_monthly_cap", sourceId: "s1" },
      { instanceType: "ccx13", vcpus: 2, memoryMiB: 8192, architecture: "x86_64", cpuMode: "sustained", gpus: 0,
        disk: { includedGiB: 80, type: "local_ssd" }, egress: null,
        prices: { fsn1: { hourlyUsd: "0.0240", monthlyUsd: "14.99" }, ash: { hourlyUsd: "0.0250", monthlyUsd: "15.49" } },
        priceBasis: "published_monthly_cap", sourceId: "s1" },
    ],
    spotChecks: [{ item: "ccx13 fsn1", snapshotValue: "14.99", officialValue: "14.99", url: "https://www.hetzner.com/cloud", checkedAt: AT, verdict: "MATCH" }],
    notes: ["fixture"],
    ...overrides,
  };
}
function aws() {
  return {
    schemaVersion: 1, provider: "aws", capturedOn: "2026-12-09", retrievedAt: AT, currency: "USD",
    sources: [source("s1", "b0.p.awsstatic.com")], fx: null, egress: null,
    regions: [{ id: "eu-central-1", name: "Frankfurt", country: "DE", continent: "europe", lat: 50.1, lon: 8.7 }],
    offers: [{ instanceType: "m6i.large", vcpus: 2, memoryMiB: 8192, architecture: "x86_64", cpuMode: "sustained", gpus: 0,
      disk: null, egress: null, prices: { "eu-central-1": { hourlyUsd: "0.115", monthlyUsd: null } }, priceBasis: "published_hourly", sourceId: "s1" }],
    spotChecks: [], notes: [],
  };
}

const LATER = "2027-02-15T00:00:00.000Z"; // ~68 days after capture: older than every live freshness limit.

describe("public price snapshot builder", () => {
  it("builds a valid, labelled catalog with snapshot source kinds, disk and egress", () => {
    const { catalog, info, regions } = buildSnapshotCatalog([hetzner(), aws()]);
    expect(() => parseComputeCatalog(JSON.parse(JSON.stringify(catalog)))).not.toThrow();
    expect(catalog.version).toBe("public-snapshot-2026-12-09");
    expect(info).toMatchObject({ kind: "public_price_snapshot", capturedOn: "2026-12-09", providers: ["aws", "hetzner"] });
    expect(catalog.offers.map(o => o.id)).toEqual(["aws:eu-central-1:m6i.large", "hetzner:fsn1:cx22", "hetzner:ash:ccx13", "hetzner:fsn1:ccx13"]);
    const ccx = catalog.offers.find(o => o.id === "hetzner:ash:ccx13")!;
    expect(ccx.price).toMatchObject({ hourlyUsd: "0.0250", monthlyUsd: "15.49", source: { kind: "hetzner_price_snapshot" } });
    expect(ccx.disk).toEqual({ includedGiB: 80, type: "local_ssd" });
    expect(ccx.egress).toMatchObject({ includedGiBPerMonth: 20480, overageUsdPerGiB: "0.00119", publishedUnit: "TB" });
    expect(ccx.hardware).toEqual({ gpus: 0 });
    expect(ccx.warnings.join(" ")).toContain("snapshot captured 2026-12-09");
    expect(regions.find(r => r.id === "ash")).toMatchObject({ provider: "hetzner", country: "US" });
  });

  it.each([
    ["an unknown price region", { offers: [{ ...hetzner().offers[0], prices: { nbg9: { hourlyUsd: "1", monthlyUsd: null } } }] }],
    ["an unknown source", { offers: [{ ...hetzner().offers[0], sourceId: "nope" }] }],
    ["credentials in a source URL", { sources: [{ ...source("s1", "x"), url: "https://user:pw@www.hetzner.com/" }] }],
    ["a non-USD currency", { currency: "EUR" }],
    ["an unknown key", { extra: true }],
    ["a price with an exponent", { offers: [{ ...hetzner().offers[0], prices: { fsn1: { hourlyUsd: "1e-3", monthlyUsd: null } } }] }],
  ])("rejects %s", (_label, overrides) => {
    expect(() => parseRawPriceSnapshot(hetzner(overrides))).toThrow(PriceSnapshotError);
  });

  it("rejects duplicate providers and mixing snapshot evidence with native evidence", () => {
    expect(() => buildSnapshotCatalog([hetzner(), hetzner()])).toThrow(PriceSnapshotError);
    const { catalog } = buildSnapshotCatalog([aws()]);
    const mixed = JSON.parse(JSON.stringify(catalog));
    const native = { kind: "aws_instance_types", url: "https://ec2.eu-central-1.amazonaws.com/", retrievedAt: AT };
    mixed.sources.push(native);
    mixed.offers[0].specSource = native;
    expect(() => parseComputeCatalog(mixed)).toThrow(/mixes snapshot and native evidence/);
  });
});

describe("recommendations on a snapshot catalog", () => {
  const { catalog } = buildSnapshotCatalog([hetzner(), aws()]);

  it("labels snapshot prices with their capture date instead of rejecting them as stale", () => {
    const result = recommendCompute(catalog, { minimumVcpus: 2, minimumMemoryMiB: 4096 }, { now: LATER });
    expect(result.chosen).not.toBeNull();
    expect(result.rejected.flatMap(r => r.reasonCodes)).not.toContain("stale_price");
    expect(result.rejected.flatMap(r => r.reasonCodes)).not.toContain("stale_inventory");
    expect(result.chosen).toMatchObject({ priceBasis: "public_price_snapshot", priceCapturedOn: "2026-12-09" });
    expect(result.warnings.join(" ")).toContain("dated public list-price snapshot");
  });

  it("reports latency as not requested when no latency preference is given", () => {
    const result = recommendCompute(catalog, { minimumVcpus: 2 }, { now: LATER, registeredProbeCount: 0 });
    expect(result.latency).toMatchObject({ basis: "not_requested", measured: false, limitEnforced: false });
    expect(result.chosen?.latencyBasis).toBe("not_requested");
  });

  it("applies the monthly cap on the price-book / account-pricing path too", () => {
    const none = { reason: "no_verified_target_account" } as const;
    const accountPricing = { aws: none, gcp: none, azure: none, digitalocean: none, hetzner: none, fly: none };
    const result = recommendCompute(catalog, { minimumVcpus: 2, minimumMemoryMiB: 8192, allowedProviders: ["hetzner"] }, { now: LATER, accountPricing });
    expect(result.chosen).toMatchObject({ offer: { id: "hetzner:fsn1:ccx13" }, monthlyComputeUsd: "14.99" });
  });

  it("caps hourly billing at the published monthly price", () => {
    const result = recommendCompute(catalog, { minimumVcpus: 2, minimumMemoryMiB: 8192, allowedProviders: ["hetzner"] }, { now: LATER });
    // 0.024 × 730 = 17.52 exceeds the 14.99 monthly cap.
    expect(result.chosen).toMatchObject({ offer: { id: "hetzner:fsn1:ccx13" }, monthlyComputeUsd: "14.99" });
    const short = recommendCompute(catalog, { minimumVcpus: 2, minimumMemoryMiB: 8192, allowedProviders: ["hetzner"], hoursPerMonth: 100 }, { now: LATER });
    expect(short.chosen?.monthlyComputeUsd).toBe("2.4");
  });

  it("adds first-tier egress beyond the allowance and refuses offers without egress terms", () => {
    const result = recommendCompute(catalog, { minimumVcpus: 2, minimumMemoryMiB: 8192, egressGiBPerMonth: 21480, instanceCount: 2 }, { now: LATER });
    // 1000 GiB over the 20480 GiB allowance, per instance × 2 instances, at 0.00119/GiB = 2.38; compute 2 × 14.99.
    expect(result.chosen).toMatchObject({ offer: { id: "hetzner:fsn1:ccx13" }, monthlyEgressUsd: "2.38", monthlyComparedUsd: "32.36" });
    expect(result.rejected.find(r => r.offerId === "aws:eu-central-1:m6i.large")?.reasonCodes).toContain("missing_egress_price");
  });

  it("CPU-only requests (gpus.max = 0) accept CPU VMs whose GPU count is known to be zero", () => {
    const result = recommendCompute(catalog, { hardware: { vcpus: { min: 2 }, gpus: { max: 0 } } }, { now: LATER });
    expect(result.eligibleCount).toBeGreaterThan(0);
    expect(result.rejected.flatMap(r => r.reasonCodes)).not.toContain("hardware_unverified");
  });

  it("derives costWeight from latencyWeight when only the latency weight is given", () => {
    const result = recommendCompute(catalog, { minimumVcpus: 2, latencyWeight: 0.4, audience: [{ id: "europe", weight: 1 }] }, { now: LATER, registeredProbeCount: 0 });
    expect(result.request.costWeight).toBeCloseTo(0.6);
  });
});

describe("latency without registered probes", () => {
  const { catalog, regions } = buildSnapshotCatalog([hetzner(), aws()]);
  const estimate = latencyEstimator(new Map(regions.map(r => [`${r.provider}:${r.id}`, { lat: r.lat, lon: r.lon }])));
  const request = { minimumVcpus: 2, minimumMemoryMiB: 8192, costWeight: 0.5, latencyWeight: 0.5, audience: [{ id: "us-east", weight: 1 }] };

  it("falls back to distance estimates, flagged as not measured, instead of chosen: null", () => {
    const result = recommendCompute(catalog, request, { now: LATER, registeredProbeCount: 0, estimateLatencyMs: estimate });
    expect(result.chosen).not.toBeNull();
    expect(result.chosen).toMatchObject({ offer: { region: "ash" }, latencyBasis: "estimated_distance", weightedRttP95Ms: null });
    expect(result.chosen!.weightedLatencyP95Ms).toBeGreaterThan(0);
    expect(result.latency).toMatchObject({ basis: "estimated_distance", measured: false, probesRegistered: 0, limitEnforced: true });
    expect(result.latency.note).toContain("Latency not measured");
    expect(result.chosen!.warnings.join(" ")).toContain("Latency not measured");
  });

  it("applies a latency limit to estimates and says so", () => {
    const result = recommendCompute(catalog, { ...request, maxRttP95Ms: 40 }, { now: LATER, registeredProbeCount: 0, estimateLatencyMs: estimate });
    expect(result.chosen?.offer.region).toBe("ash");
    expect(result.rejected.find(r => r.offerId === "hetzner:fsn1:ccx13")?.reasons.join(" ")).toContain("estimated (not measured)");
  });

  it("ranks by cost only when the audience geography is unknown, but never waives a hard limit it cannot check", () => {
    const office = { ...request, audience: [{ id: "office-lan", weight: 1 }] };
    const result = recommendCompute(catalog, office, { now: LATER, registeredProbeCount: 0, estimateLatencyMs: estimate });
    expect(result.chosen).toMatchObject({ offer: { id: "hetzner:fsn1:ccx13" }, latencyBasis: "not_measured" });
    expect(result.latency).toMatchObject({ basis: "not_measured", measured: false });
    const limited = recommendCompute(catalog, { ...office, maxRttP95Ms: 500 }, { now: LATER, registeredProbeCount: 0, estimateLatencyMs: estimate });
    expect(limited.chosen).toBeNull();
    expect(limited.rejected[0]?.reasons.join(" ")).toContain("latency limit cannot be checked");
  });

  it("keeps the strict measured behaviour when probes are registered", () => {
    const result = recommendCompute(catalog, request, { now: LATER, registeredProbeCount: 3, estimateLatencyMs: estimate, latencyObservations: [{
      provider: "aws", region: "eu-central-1", audienceId: "us-east", metric: "rtt_p95_ms", valueMs: 90, sampleCount: 100, observedAt: "2027-02-14T23:30:00.000Z", source: "probe",
    }] });
    expect(result.latency.basis).toBe("measured");
    expect(result.rejected.find(r => r.offerId === "hetzner:ash:ccx13")?.reasonCodes).toContain("latency_missing");
  });

  it("estimates plausible distances", () => {
    expect(estimateP95RttMs({ lat: 39, lon: -77.5 }, { lat: 39.04, lon: -77.49 })).toBeLessThan(15);
    const transatlantic = estimateP95RttMs({ lat: 39, lon: -77.5 }, { lat: 50.1, lon: 8.7 });
    expect(transatlantic).toBeGreaterThan(100);
    expect(transatlantic).toBeLessThan(200);
    expect(estimate({ provider: "aws", region: "us-east-1" }, "europe")).toBeGreaterThan(100); // planner geography fallback
    expect(estimate({ provider: "aws", region: "unknown-1" }, "europe")).toBeUndefined();
  });
});

describe("absent GPU inventory on genuine CPU type records means zero GPUs", () => {
  it("AWS DescribeInstanceTypes, GCP machineTypes and Azure resource SKUs", () => {
    expect(awsHardware({ InstanceType: "m6i.large", VCpuInfo: { DefaultVCpus: 2 } })?.gpus).toBe(0);
    expect(gcpHardware({ name: "n2-standard-2", guestCpus: 2 })?.gpus).toBe(0);
    expect(azureHardware({ vCPUs: "2", MemoryGB: "8" })?.gpus).toBe(0);
    // Not a type record: still unknown, as before.
    expect(awsHardware({})).toBeUndefined();
    expect(gcpHardware({ accelerators: [{ guestAcceleratorType: "other-accelerator", guestAcceleratorCount: 1 }] })?.gpus).toBeUndefined();
  });
});

describe("hardware derived from the working manifest", () => {
  it("sums managed runtime services × replicas, skips static and referenced services, and adds an OS reserve", () => {
    const derived = deriveRequirementsFromManifest({ services: [
      { name: "web", kind: "web", size: "performance", replicas: 2, ownership: "managed" },
      { name: "jobs", kind: "worker", size: "small", replicas: 0, ownership: "managed" },
      { name: "site", kind: "static", size: "performance", replicas: 3, ownership: "managed" },
      { name: "legacy", kind: "web", size: "performance", replicas: 1, ownership: "referenced" },
    ] });
    // 2 × (2 vCPU, 4096 MiB) + 1 × (0.5 vCPU, 512 MiB) = 4.5 vCPU, 8704 MiB (+512 reserve → 9216).
    expect(derived).toMatchObject({ source: "manifest", minimumVcpus: 5, minimumMemoryMiB: 9216 });
    expect(derived.basis.join("\n")).toContain("web: 2 × performance");
  });

  it("defaults to 1 vCPU / 1 GiB with no runtime services", () => {
    expect(deriveRequirementsFromManifest({ services: [] })).toMatchObject({ source: "default", minimumVcpus: 1, minimumMemoryMiB: 1024 });
    expect(deriveRequirementsFromManifest(undefined).source).toBe("default");
  });
});
