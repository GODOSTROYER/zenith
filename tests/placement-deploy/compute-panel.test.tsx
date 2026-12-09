/**
 * The VM price comparison on /platform/placement: the request is derived from
 * the manifest (never empty), every failure of the compute-recommendations
 * endpoint is explained, and any provider string renders.
 */
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { computeMinimumFor, computeRequestBody } from "@/components/placement/compute-request";
import {
  ComputeOutcomeView,
  computeCandidates,
  evidenceDate,
  requestComputeRecommendations,
  type WireComputeResponse,
} from "@/components/platform/compute-recommendations-panel";
import { ComputeRecommendationRequestSchema } from "@/lib/compute-catalog/recommend";
import { isSignerUnavailable } from "@/components/placement/setup-help";

const reply = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

const candidate = (provider: string, region: string, monthly: string, extra: Record<string, unknown> = {}) => ({
  offer: {
    id: `${provider}:${region}:m`, provider, region, instanceType: `${provider}-m`, vcpus: 2, memoryMiB: 4096,
    price: { hourlyUsd: "0.05", source: { retrievedAt: "2026-12-08T06:00:00Z" } },
  },
  monthlyComputeUsd: monthly, weightedLatencyP95Ms: null, requiresConnection: false, ...extra,
});
const ok: WireComputeResponse = {
  environmentId: "env-staging",
  result: {
    catalogVersion: "2026-12-08.1", catalogGeneratedAt: "2026-12-08T06:05:00Z",
    chosen: candidate("hetzner", "fsn1", "12.40") as never,
    alternatives: [candidate("aws", "eu-west-1", "70.08", { weightedLatencyP95Ms: 23.4, offer: { ...candidate("aws", "eu-west-1", "70.08").offer, price: { hourlyUsd: "0.096", effectiveAt: "2026-12-01T00:00:00Z", source: { retrievedAt: "2026-12-08T06:00:00Z" } } } }) as never],
    consideredCount: 40, eligibleCount: 2, rejectedCount: 38, exclusions: ["Network egress."], warnings: [],
  },
};

describe("hardware minimum from the manifest", () => {
  it("sums declared sizes and replicas, rounds up, and is a valid request", () => {
    const min = computeMinimumFor([{ name: "web", size: "standard", replicas: 2 }, { name: "worker", size: "small", replicas: 1 }]);
    expect(min).toMatchObject({ minimumVcpus: 3, minimumMemoryMiB: 2560 });
    expect(min.basis).toMatch(/web standard × 2, worker small × 1/);
    expect(ComputeRecommendationRequestSchema.safeParse(computeRequestBody(min)).success).toBe(true);
  });
  it("is never empty, even with no services", () => {
    const min = computeMinimumFor([]);
    expect(min).toMatchObject({ minimumVcpus: 1, minimumMemoryMiB: 1024 });
    expect(ComputeRecommendationRequestSchema.safeParse(computeRequestBody(min)).success).toBe(true);
  });
});

describe("calling the compute-recommendations route", () => {
  it("posts same-origin with the workspace header and a non-empty body", async () => {
    const fetcher = reply(200, ok);
    const out = await requestComputeRecommendations("ws-1", "env-staging", { minimumVcpus: 2, minimumMemoryMiB: 2048, limit: 10 }, fetcher as unknown as typeof fetch);
    expect(out.kind).toBe("ok");
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/platform/v1/environments/env-staging/compute-recommendations");
    expect(init).toMatchObject({ method: "POST", credentials: "same-origin", headers: { "x-zenith-workspace": "ws-1" } });
    expect(JSON.parse(String(init.body))).toMatchObject({ minimumVcpus: 2, minimumMemoryMiB: 2048 });
  });
  it("maps an unpublished catalog, a 400, a refusal, a missing signer and a network failure", async () => {
    const call = (f: ReturnType<typeof vi.fn>) => requestComputeRecommendations("ws", "env", {}, f as unknown as typeof fetch);
    await expect(call(reply(503, { error: { code: "platform_store_unavailable", message: "A validated compute catalog is not available.", fix: "Ask an operator…", details: { reason: "compute_catalog_unavailable" } } })))
      .resolves.toMatchObject({ kind: "catalog_unavailable", reason: "compute_catalog_unavailable", fix: "Ask an operator…" });
    await expect(call(reply(400, { error: { code: "invalid_request", message: "A single VM offer cannot satisfy the manifest's availability or multi-zone objective." } })))
      .resolves.toMatchObject({ kind: "invalid" });
    await expect(call(reply(403, { error: { code: "policy_denied", message: "Current policy does not authorize compute recommendations." } })))
      .resolves.toMatchObject({ kind: "refused", status: 403 });
    await expect(call(reply(503, { error: { code: "signer_unavailable", message: "Capability grants cannot be signed" } }))).resolves.toEqual({ kind: "signer_unavailable" });
    await expect(call(vi.fn(async () => { throw new TypeError("Failed to fetch"); }))).resolves.toMatchObject({ kind: "network" });
    // Other store outages (latency evidence) are not described as a missing catalog.
    await expect(call(reply(503, { error: { code: "platform_store_unavailable", message: "Regional latency evidence could not be validated.", details: { reason: "compute_latency_invalid" } } })))
      .resolves.toMatchObject({ kind: "refused", status: 503 });
  });
});

describe("rendering the comparison", () => {
  it("lists every provider with price, region, latency or 'Not measured', catalog version and evidence date", () => {
    const html = renderToStaticMarkup(<ComputeOutcomeView outcome={{ kind: "ok", data: ok }} simulated onUse={() => undefined} />);
    expect(html).toContain("Hetzner");
    expect(html).toContain("fsn1");
    expect(html).toContain("$12.40");
    expect(html).toContain("Not measured");
    expect(html).toContain("23 ms p95 (measured)");
    expect(html).toContain("Catalog 2026-12-08.1");
    expect(html).toContain("Prices as of 2026-12-08");
    expect(html).toContain("Prices as of 2026-12-01");
    expect(html).toContain("Simulated: not billed");
    expect(html).toContain('aria-label="Use this cloud: AWS eu-west-1"');
    expect(evidenceDate(computeCandidates(ok)[1])).toBe("2026-12-01");
  });
  it("lists the best fit of every cloud even when one provider holds every ranked slot (integration E2E step 5)", () => {
    const flyOnly = [candidate("fly", "shared-cpu-1x", "3"), candidate("fly", "shared-cpu-2x", "4")];
    const best = { aws: candidate("aws", "c6i.large", "62"), gcp: candidate("gcp", "e2-standard-2", "48"), azure: candidate("azure", "F2s_v2", "61"),
      digitalocean: candidate("digitalocean", "c-2", "42"), hetzner: candidate("hetzner", "ccx13", "42.49"), fly: flyOnly[0] };
    const data = { ...ok, result: { ...ok.result, chosen: flyOnly[0] as never, alternatives: flyOnly as never,
      providers: Object.fromEntries(Object.entries(best).map(([p, c]) => [p, { considered: 10, eligible: 5, best: c }])) as never } };
    const rows = computeCandidates(data as never);
    expect(new Set(rows.map((c) => c.offer.provider))).toEqual(new Set(["fly", "aws", "gcp", "azure", "digitalocean", "hetzner"]));
    expect(rows[0]).toBe(flyOnly[0]);
    expect(rows.slice(1, 6).map((c) => c.offer.provider)).toEqual(["digitalocean", "hetzner", "gcp", "azure", "aws"]);
    expect(rows).toHaveLength(7);
    const html = renderToStaticMarkup(<ComputeOutcomeView outcome={{ kind: "ok", data: data as never }} simulated={false} />);
    for (const name of ["ccx13", "c6i.large", "e2-standard-2", "F2s_v2", "c-2"]) expect(html).toContain(name);
  });

  it("renders an unknown provider string as given", () => {
    const data = { ...ok, result: { ...ok.result, chosen: candidate("newcloud", "x-1", "5") as never, alternatives: [] } };
    expect(renderToStaticMarkup(<ComputeOutcomeView outcome={{ kind: "ok", data }} simulated={false} />)).toContain("newcloud");
  });
  it("explains an empty catalog and an unpublished one", () => {
    const empty = { ...ok, result: { ...ok.result, chosen: null, alternatives: [] } };
    expect(renderToStaticMarkup(<ComputeOutcomeView outcome={{ kind: "ok", data: empty }} simulated={false} />)).toMatch(/No VM in the catalog fits this request.*40 offers considered/);
    const missing = renderToStaticMarkup(<ComputeOutcomeView outcome={{ kind: "catalog_unavailable", message: "x", reason: "compute_catalog_unavailable" }} simulated={false} />);
    expect(missing).toContain("The compute price catalog is not published on this installation yet");
    expect(missing).toContain("ZENITH_COMPUTE_CATALOG_PATH");
    expect(missing).toContain("refresh-reconciled.sh");
  });
  it("tells exactly what to set when grants cannot be signed (demo mode)", () => {
    const html = renderToStaticMarkup(<ComputeOutcomeView outcome={{ kind: "signer_unavailable" }} simulated={false} />);
    expect(html).toContain("ZENITH_CONTROL_SIGNING_JWK");
    expect(html).toContain("generateKeyPairSync(&#x27;ed25519&#x27;)");
    expect(isSignerUnavailable(new Error("Capability grants cannot be signed: the control-plane signing key is not configured or is unusable."))).toBe(true);
    expect(isSignerUnavailable(new Error("Something else"))).toBe(false);
  });
});

describe("fix/cloud-catalog contract (additive fields)", () => {
  const next: WireComputeResponse = {
    ...ok,
    catalog: { source: "public_price_snapshot", version: "snapshot-2026-12-08", snapshot: { capturedOn: "2026-12-08" } },
    result: {
      ...ok.result,
      latency: { basis: "not_measured", measured: false, note: "Latency not measured: no probes are registered." },
      chosen: candidate("digitalocean", "fra1", "18.00", { monthlyComparedUsd: "21.60", priceBasis: "DigitalOcean public pricing page", priceCapturedOn: "2026-12-07" }) as never,
      alternatives: [candidate("fly", "ams", "15.00") as never],
    },
  };
  it("shows the compared monthly price, its basis and capture date, the snapshot source and the latency note", () => {
    const html = renderToStaticMarkup(<ComputeOutcomeView outcome={{ kind: "ok", data: next }} simulated={false} onUse={() => undefined} />);
    expect(html).toContain("$21.60");
    expect(html).not.toContain("$18.00");
    expect(html).toContain("DigitalOcean public pricing page");
    expect(html).toContain("Prices as of 2026-12-07");
    expect(html).toContain("public price snapshot");
    expect(html).toContain("Latency not measured: no probes are registered.");
    expect(html).toContain("$15.00"); // older candidates without the new field still render compute-only
    expect(evidenceDate(computeCandidates(next)[0])).toBe("2026-12-07");
  });
});
