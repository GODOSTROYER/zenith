import { awsOffering } from "./offering-fixture";
/** Real request parsing, caller resolution and ranking with trusted synthetic
 * catalog fixtures. Authorities and SQL connection reads never reach a cloud. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { NextRequest as RequestType } from "next/server";
import type { ComputeCatalog, ComputeOffer, LiveComputeProvider as ComputeProvider, SourceEvidence } from "@/lib/compute-catalog/types";
import { probeEndpointSha256, publishProbeRegistration } from "@/lib/compute-catalog/probe-registration";
import { publishProbeSnapshot, type ProbeSnapshot } from "@/lib/compute-catalog/latency";
import { tempDataDir } from "../_support/data-dir";

const routeDir = tempDataDir("zenith-compute-route-");
const NOW = "2026-11-26T12:00:00.000Z";
const RETRIEVED_AT = "2026-11-26T11:30:00.000Z";
const auth = vi.hoisted(() => ({ verify: vi.fn(), authorize: vi.fn(), session: vi.fn(), configured: vi.fn() }));
const TEST_BEARER = `Bearer za_${"x".repeat(43)}`;
vi.mock("@/lib/agent-access/authority", () => ({ requireCredentialAuthority: async () => ({ verify: auth.verify }) }));
vi.mock("@/lib/capabilities/platform", () => ({ platformBroker: async () => ({ authorizeRead: auth.authorize }) }));
type RouteHandler = (req: RequestType, params: { id: string }) => Promise<Response>;
vi.mock("@/lib/server/request", () => ({
  currentRequest: () => auth.session(),
  route: (a: RouteHandler | object, b?: RouteHandler) => {
    const handler = (typeof a === "function" ? a : b) as RouteHandler;
    return (req: RequestType, context: { params: Promise<{ id: string }> }) => context.params.then((params) => handler(req, params));
  },
}));
vi.mock("@/lib/server/actor", () => ({ resolveActor: async () => ({ type: "user", id: "bob", name: "Bob" }) }));
vi.mock("@/lib/server/workspace", () => ({ requireWorkspace: () => ({ id: "ws-a" }) }));
vi.mock("@/lib/supabase/env", () => ({ isSupabaseConfigured: () => auth.configured() }));

const { db, resetDb } = await import("@/lib/db/store");
const { Manifest } = await import("@/lib/domain/types");
const { ManifestV2 } = await import("@/lib/resources/manifest-v2");
const { placementReads } = await import("@/lib/placement/recommend");
const catalogStore = await import("@/lib/compute-catalog/store");
const { POST } = await import("@/app/api/platform/v1/environments/[id]/compute-recommendations/route");
const { platformAccess } = await import("@/app/api/platform/v1/_lib/bearer-paths");
const { BrokerError, notFound } = await import("@/lib/capabilities/errors");

const specKinds = { aws: "aws_instance_types", gcp: "gcp_machine_types", azure: "azure_resource_skus" } as const;
const priceKinds = { aws: "aws_ec2_prices", gcp: "gcp_skus", azure: "azure_retail_prices" } as const;
function evidence(provider: ComputeProvider, price = false): SourceEvidence {
  return { kind: price ? priceKinds[provider] : specKinds[provider], url: `https://example.test/${provider}/${price ? "prices" : "specifications"}`, retrievedAt: RETRIEVED_AT };
}
function offer(id: string, provider: ComputeProvider, region: string, hourlyUsd: string): ComputeOffer {
  return { id, provider, region, instanceType: `${provider}-synthetic-4`, vcpus: 4, memoryMiB: 16384,
    architecture: "x86_64", cpuMode: "sustained", operatingSystem: "linux", tenancy: "shared", purchaseModel: "on_demand",
    price: { hourlyUsd, source: evidence(provider, true) }, specSource: evidence(provider), ...(provider === "aws" ? { offeringSource: awsOffering(region, RETRIEVED_AT) } : {}), offeringState: "offered", warnings: [] };
}
function catalog(offers: ComputeOffer[]): ComputeCatalog {
  const providers = [...new Set(offers.map((entry) => entry.provider as ComputeProvider))];
  return { schemaVersion: 1, version: "synthetic-route-fixture", generatedAt: NOW,
    sources: [...providers.flatMap((provider) => [evidence(provider), evidence(provider, true)]), ...offers.flatMap(o => o.offeringSource ?? [])], offers,
    coverage: providers.map((provider) => ({ provider, regions: [...new Set(offers.filter((entry) => entry.provider === provider).map((entry) => entry.region))],
      offerCount: offers.filter((entry) => entry.provider === provider).length,
      pricedOfferCount: offers.filter((entry) => entry.provider === provider && entry.price !== null).length, scope: "imported_snapshots", warnings: [] })), warnings: [] };
}
const baseRequest = { minimumVcpus: 4, minimumMemoryMiB: 16384 };
const request = (id = "env-a", body: unknown = baseRequest, headers: Record<string, string> = {}) => POST(
  new NextRequest(`http://localhost/api/platform/v1/environments/${id}/compute-recommendations`, {
    method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ id }) },
);

beforeEach(() => {
  vi.stubEnv("ZENITH_AGENT_CONTROL", "1"); // D4 kill switch (fix/auth-hardening): za_ bearers authenticate only when agent control is on
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
  auth.verify.mockResolvedValue({ id: "int-a", label: "Test", subject: "bob", workspaceId: "ws-a" });
  auth.authorize.mockResolvedValue({ decision: { outcome: "allow" }, claims: {} });
  auth.configured.mockReturnValue(true);
  auth.session.mockReturnValue({ user: { id: "bob", name: "Bob" } });
  resetDb({ projects: ["a", "b"].map((suffix) => ({
    id: `proj-${suffix}`, workspaceId: `ws-${suffix}`, name: suffix, slug: suffix, createdAt: NOW,
    origin: { type: "blank" }, workingManifest: Manifest.parse({ version: 1 }),
  })), environments: ["a", "b"].map((suffix) => ({
    id: `env-${suffix}`, projectId: `proj-${suffix}`, name: "Staging", class: "staging", connectionId: `conn-${suffix}`,
    region: "ap-south-1", baseDomain: "example.test", createdAt: NOW, policies: { approvalRequired: false, allowStatefulDeletion: false },
  })) });
  vi.spyOn(catalogStore, "loadComputeCatalog").mockResolvedValue(catalog([
    offer("aws-india", "aws", "ap-south-1", "0.10"),
    offer("aws-us", "aws", "us-east-1", "0.09"),
    offer("gcp-india", "gcp", "asia-south1", "0.08"),
    offer("azure-india", "azure", "centralindia", "0.11"),
  ]));
  vi.spyOn(placementReads, "connections").mockResolvedValue([{ workspaceId: "ws-a", provider: "aws", verified: true }]);
  // These suites pin live-catalog semantics; the snapshot fallback/merge has its own describe block below.
  vi.stubEnv("ZENITH_COMPUTE_SNAPSHOT_FALLBACK", "0");
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); vi.restoreAllMocks(); vi.clearAllMocks(); });

describe("compute recommendation REST discovery", () => {
  it("authorizes a linked bearer at environment scope and returns read-only estimates without caching", async () => {
    const before = JSON.stringify(db());
    const response = await request("env-a", { ...baseRequest, allowedProviders: ["aws"] }, { authorization: TEST_BEARER });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(auth.verify).toHaveBeenCalledWith(TEST_BEARER);
    expect(auth.authorize).toHaveBeenCalledWith({ capability: "placement.solve", scope: { workspaceId: "ws-a", projectId: "proj-a", environmentId: "env-a" } },
      expect.objectContaining({ kind: "integration", id: "int-a", onBehalfOf: "bob" }));
    const body = await response.json();
    expect(body).toMatchObject({ workspaceId: "ws-a", projectId: "proj-a", environmentId: "env-a", policy: { scope: "compute_only" } });
    expect(body.result.chosen).toMatchObject({ requiresConnection: false });
    expect(JSON.stringify(body.result)).toContain("account_eligibility");
    expect(JSON.stringify(body.result)).toContain("capacity");
    expect(body).not.toHaveProperty("grant");
    expect(body).not.toHaveProperty("manifest");
    expect(JSON.stringify(db())).toBe(before);
  });

  it("supports authenticated browser requests", async () => {
    expect((await request()).status).toBe(200);
    expect(auth.authorize).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "user", id: "bob" }));
    expect(auth.verify).not.toHaveBeenCalled();
  });

  it("refuses unauthenticated browser requests before catalog or policy reads", async () => {
    auth.session.mockReturnValue(undefined);
    expect((await request()).status).toBe(401);
    expect(auth.authorize).not.toHaveBeenCalled();
    expect(catalogStore.loadComputeCatalog).not.toHaveBeenCalled();
  });

  it("returns identical not-found responses for missing and foreign environment ids", async () => {
    const foreign = await request("env-b");
    const missing = await request("missing");
    expect(foreign.status).toBe(404);
    expect(await foreign.json()).toEqual(await missing.json());
    expect(auth.authorize).not.toHaveBeenCalled();
    expect(catalogStore.loadComputeCatalog).not.toHaveBeenCalled();
    expect(placementReads.connections).not.toHaveBeenCalled();
  });

  it("does not reveal an environment outside a linked credential's project scope through malformed requirements", async () => {
    auth.authorize.mockRejectedValue(notFound());
    const forbidden = await request("env-a", {}, { authorization: TEST_BEARER });
    const missing = await request("missing", {}, { authorization: TEST_BEARER });
    expect(forbidden.status).toBe(404);
    expect(await forbidden.json()).toEqual(await missing.json());
    expect(auth.authorize).toHaveBeenCalledWith({ capability: "placement.solve", scope: { workspaceId: "ws-a", projectId: "proj-a", environmentId: "env-a" } },
      expect.objectContaining({ kind: "integration", id: "int-a" }));
    expect(catalogStore.loadComputeCatalog).not.toHaveBeenCalled();
    expect(placementReads.connections).not.toHaveBeenCalled();
  });

  it("does not reveal a foreign environment when a browser caller names its workspace with invalid requirements", async () => {
    auth.authorize.mockRejectedValue(notFound());
    const headers = { "x-zenith-workspace": "ws-b" };
    const foreign = await request("env-b", {}, headers);
    const missing = await request("missing", {}, headers);
    expect(foreign.status).toBe(404);
    expect(await foreign.json()).toEqual(await missing.json());
    expect(auth.authorize).toHaveBeenCalledWith({ capability: "placement.solve", scope: { workspaceId: "ws-b", projectId: "proj-b", environmentId: "env-b" } },
      expect.objectContaining({ kind: "user", id: "bob" }));
    expect(catalogStore.loadComputeCatalog).not.toHaveBeenCalled();
    expect(placementReads.connections).not.toHaveBeenCalled();
  });

  it("checks broker policy before catalog and connection metadata", async () => {
    auth.authorize.mockResolvedValue({ decision: { outcome: "deny" } });
    expect((await request()).status).toBe(403);
    expect(catalogStore.loadComputeCatalog).not.toHaveBeenCalled();
    expect(placementReads.connections).not.toHaveBeenCalled();
  });

  it("refuses a revoked bearer and conflicting workspace without reading the catalog", async () => {
    auth.verify.mockRejectedValueOnce(new BrokerError("unauthenticated", "Credential is unavailable."));
    expect((await request("env-a", baseRequest, { authorization: TEST_BEARER })).status).toBe(401);
    expect((await request("env-a", baseRequest, { authorization: TEST_BEARER, "x-zenith-workspace": "ws-b" })).status).toBe(404);
    expect(auth.authorize).not.toHaveBeenCalled();
    expect(catalogStore.loadComputeCatalog).not.toHaveBeenCalled();
  });

  it.each(["apply", "catalog", "catalogPath", "latencyObservations", "connectedProviders"])("rejects client-supplied %s instead of trusting request evidence", async (field) => {
    const response = await request("env-a", { ...baseRequest, [field]: "untrusted-value" });
    expect(response.status).toBe(400);
    expect(JSON.stringify(await response.json())).not.toContain("untrusted-value");
    expect(catalogStore.loadComputeCatalog).not.toHaveBeenCalled();
  });

  it("never falls back to bundled estimates or an unverified catalog when production evidence is missing", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ZENITH_COMPUTE_RECONCILIATION_DIR", "");
    const legacyCatalog = await import("@/lib/placement/pricebook");
    const legacyBook = await import("@/lib/compute-catalog/price-book");
    const bundled = vi.spyOn(legacyCatalog, "loadDefaultCatalog");
    const fragments = vi.spyOn(legacyBook, "readPriceBook");
    const response = await request();
    expect(response.status).toBe(503);
    expect((await response.json()).error.details.reason).toBe("compute_catalog_invalid");
    expect(bundled).not.toHaveBeenCalled();
    expect(fragments).not.toHaveBeenCalled();
    expect(catalogStore.loadComputeCatalog).not.toHaveBeenCalled();
  });
  it.each([
    [new catalogStore.ComputeCatalogUnavailableError(), "compute_catalog_unavailable"],
    [new catalogStore.ComputeCatalogValidationError(["sensitive/path/private-value"]), "compute_catalog_invalid"],
  ])("returns a redacted actionable 503 when the catalog cannot be used and the snapshot fallback is disabled", async (error, reason) => {
    vi.stubEnv("ZENITH_COMPUTE_SNAPSHOT_FALLBACK", "0");
    vi.mocked(catalogStore.loadComputeCatalog).mockRejectedValueOnce(error);
    const response = await request();
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body.error).toMatchObject({ code: "platform_store_unavailable", details: { reason } });
    expect(body.error.fix).toContain("compute:catalog");
    expect(JSON.stringify(body)).not.toContain("private-value");
    expect(placementReads.connections).not.toHaveBeenCalled();
  });

  it.each([
    { manifestBudget: 50, environmentBudget: 80, requestedBudget: 5000, expectedBudget: 50 },
    { manifestBudget: 80, environmentBudget: 50, requestedBudget: 5000, expectedBudget: 50 },
    { manifestBudget: 80, environmentBudget: 100, requestedBudget: 20, expectedBudget: 20 },
  ])("enforces the tightest compute budget: $expectedBudget USD", async ({ manifestBudget, environmentBudget, requestedBudget, expectedBudget }) => {
    db().projects[0].workingManifest = ManifestV2.parse({ version: 2, constraints: { budgetUsdMonthly: manifestBudget } });
    db().environments[0].policies.budgetUsdMonthly = environmentBudget;
    const response = await request("env-a", { ...baseRequest, budgetUsdMonthly: requestedBudget });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.policy.budgetUsdMonthly).toBe(expectedBudget);
    expect(body.policy.note).toContain("full-environment budget");
    expect(body.result.chosen).toBeNull();
  });

  it("cannot override an explicit manifest provider or region with a request allowlist", async () => {
    db().projects[0].workingManifest = ManifestV2.parse({ version: 2, placement: { provider: "aws", regions: ["ap-south-1"] } });
    const differentProvider = await (await request("env-a", { ...baseRequest, allowedProviders: ["gcp"] })).json();
    expect(differentProvider.policy).toMatchObject({ provider: "aws", regions: ["ap-south-1"] });
    expect(differentProvider.result.chosen).toBeNull();
    expect(JSON.stringify(differentProvider.result.rejected)).toContain("manifest's explicit placement provider");
    const differentRegion = await (await request("env-a", { ...baseRequest, allowedRegions: [{ provider: "aws", region: "us-east-1" }] })).json();
    expect(differentRegion.result.chosen).toBeNull();
    expect(JSON.stringify(differentRegion.result.rejected)).toContain("manifest's permitted placement regions");
  });

  it("enforces manifest residency and rejects unknown geography instead of assuming it is permitted", async () => {
    db().projects[0].workingManifest = ManifestV2.parse({ version: 2, placement: { provider: "auto", residency: ["eu"] } });
    vi.mocked(catalogStore.loadComputeCatalog).mockResolvedValue(catalog([
      offer("us-offer", "aws", "us-east-1", "0.02"),
      offer("unknown-geography", "gcp", "europe-unverified1", "0.01"),
    ]));
    const response = await request();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.policy.residency).toEqual(["eu"]);
    expect(body.result.chosen).toBeNull();
    expect(JSON.stringify(body.result.rejected)).toContain("geography is unverified");
    expect(JSON.stringify(body.result.rejected)).toContain("does not satisfy the manifest's residency");
  });

  it("retains a permitted offer when manifest pins and known residency are satisfied", async () => {
    db().projects[0].workingManifest = ManifestV2.parse({ version: 2, placement: { provider: "aws", regions: ["ap-south-1"], residency: ["in"] } });
    const body = await (await request()).json();
    expect(body.result.chosen?.offer.id).toBe("aws-india");
    expect(body.result.alternatives).toEqual([]);
  });

  it("does not mistake foreign or unverified connections for account eligibility", async () => {
    vi.mocked(placementReads.connections).mockResolvedValue([
      { workspaceId: "ws-a", provider: "aws", verified: false },
      { workspaceId: "ws-b", provider: "aws", verified: true },
    ]);
    const body = await (await request("env-a", { ...baseRequest, allowedProviders: ["aws"] })).json();
    expect(body.result.chosen).toMatchObject({ requiresConnection: true });
    expect(JSON.stringify(body.result)).toContain("account_eligibility");
  });

  it("does not substitute static geography estimates for requested measured latency", async () => {
    const response = await request("env-a", { ...baseRequest, maxRttP95Ms: 80, audience: [{ id: "audience-a", weight: 1 }] });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.result.chosen).toBeNull();
    expect(JSON.stringify(body.result.rejected)).toMatch(/latency/i);
  });

  it("strictly filters offered and connected modes and retains explicit catalog discovery", async () => {
    vi.mocked(catalogStore.loadComputeCatalog).mockResolvedValue(catalog([
      { ...offer("restricted", "azure", "centralindia", "0.01"), offeringState: "catalog_only" },
      offer("listed", "gcp", "asia-south1", "0.02"), offer("connected", "aws", "ap-south-1", "0.03"),
    ]));
    expect((await (await request()).json()).result.chosen.offer.id).toBe("listed");
    const connected = (await (await request("env-a", { ...baseRequest, selectionMode: "connected_offerings" })).json()).result;
    expect(connected.chosen.offer.id).toBe("connected");
    expect(connected.rejected).toEqual(expect.arrayContaining([
      expect.objectContaining({offerId: "restricted", reasonCodes: expect.arrayContaining(["regional_offering_unverified"])}),
      expect.objectContaining({offerId: "listed", reasonCodes: ["provider_connection_required"]}),
    ]));
    expect((await (await request("env-a", { ...baseRequest, selectionMode: "discovery" })).json()).result.chosen.offer.id).toBe("restricted");
  });

  it("uses scoped measurements to change the winner, honors manifest audiences and the tightest hard limit", async () => {
    vi.stubEnv("ZENITH_COMPUTE_LATENCY_REGISTRY_DIR", routeDir + "/probe-registry");
    const scope = { workspaceId: "ws-a", environmentId: "env-a", audienceId: "Mumbai", vantageId: "office" };
    const targets = [
      { targetId: "aws", provider: "aws", region: "ap-south-1", address: "8.8.8.8", serverName: "aws.example.org" },
      { targetId: "gcp", provider: "gcp", region: "asia-south1", address: "8.8.4.4", serverName: "gcp.example.org" },
    ] as const;
    await publishProbeRegistration({ schemaVersion: 1, ...scope, expectedHostname: "worker", targets });
    const snapshot: ProbeSnapshot = { ...scope, workerHostname: "worker", schemaVersion: 1, metric: "tcp_connect_p95_ms",
      observations: targets.map((target, idx) => ({ targetId: target.targetId, region: target.region, provider: target.provider,
        valueMs: idx ? 90 : 5, endpointSha256: probeEndpointSha256(target), observedAt: RETRIEVED_AT, sampleCount: 100 })) };
    await publishProbeSnapshot(snapshot);
    db().projects[0].workingManifest = ManifestV2.parse({ version: 2, constraints: { latencyTargetMs: 80, userRegions: ["Mumbai"] } });
    const weighted = { ...baseRequest, costWeight: 0.5, latencyWeight: 0.5, maxRttP95Ms: 1000 };
    const body = await (await request("env-a", weighted)).json();
    expect(body.result.request).toMatchObject({ maxRttP95Ms: 80, audience: [{id: "Mumbai", weight: 1}], latencyMetric: "tcp_connect_p95_ms" });
    expect(body.result.chosen).toMatchObject({ offer: {id: "aws-india"}, weightedLatencyP95Ms: 5, weightedRttP95Ms: null, latencyMetric: "tcp_connect_p95_ms" });
    expect(body.result.rejected.find((entry: {offerId: string}) => entry.offerId === "gcp-india").reasonCodes).toContain("latency_target_exceeded");
    const tighter = await (await request("env-a", { ...weighted, maxRttP95Ms: 2 })).json();
    expect(tighter.result.chosen).toBeNull();
    const missing = await (await request("env-a", { ...weighted, audience: [{id: "unnamed", weight: 1}] })).json();
    expect(missing.result.chosen).toBeNull();
    expect(missing.result.request.audience).toContainEqual({id: "Mumbai", weight: 1});
    const stale = await (await request("env-a", { ...weighted, maxLatencyAgeMinutes: 1 })).json();
    expect(stale.result.chosen).toBeNull();
    expect(JSON.stringify(stale.result.rejected)).toContain("latency_stale");
    expect(JSON.stringify(stale.result.rejected)).toContain(RETRIEVED_AT);
    await publishProbeRegistration({ schemaVersion: 1, ...scope, expectedHostname: "replacement", targets });
    const replaced = await (await request("env-a", weighted)).json();
    expect(replaced.result.chosen).toBeNull();
    expect(JSON.stringify(replaced.result.rejected)).toContain("latency_missing");
  });

  it.each([
    { placement: {provider: "auto", zones: 2} }, { constraints: { availabilityTarget: 99.9 } },
    { constraints: { tolerateSingleFailure: true } }, { constraints: { latencyTargetMs: 80 } },
  ])("fails closed on a topology objective or unenforceable audience policy", async (policy) => {
    db().projects[0].workingManifest = ManifestV2.parse({ version: 2, ...policy });
    expect((await request()).status).toBe(400);
    expect(catalogStore.loadComputeCatalog).not.toHaveBeenCalled();
  });

  it("classifies only the exact POST endpoint for linked-agent access", () => {
    const path = "/api/platform/v1/environments/env-a/compute-recommendations";
    expect(platformAccess(path, "POST")).toBe("bearer-capable");
    expect(platformAccess(path, "GET")).toBeUndefined();
    expect(platformAccess(`${path}/apply`, "POST")).toBeUndefined();
    expect(platformAccess("/api/platform/v1/environments/env.a/compute-recommendations", "POST")).toBeUndefined();
  });
});

it("loads private rates for the authenticated workspace and environment and refuses request-supplied evidence", async () => {
  const { priceBookPath } = await import("@/lib/compute-catalog/price-book");
  const { mkdtemp, rm, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = await mkdtemp(join(tmpdir(), "scoped-pricing-"));
  vi.stubEnv("ZENITH_COMPUTE_PRICE_BOOK_DIR", dir);
  const rate = { id: "account-contract", source: "contract", model: "private", hourlyUsd: "0.05", provider: "aws",
    region: "ap-south-1", instanceType: "aws-synthetic-4", retrievedAt: RETRIEVED_AT, effectiveAt: RETRIEVED_AT, expiresAt: "2026-11-27T00:00:00Z" };
  const payload = { ...baseRequest, pricing: { models: ["private"] } };
  const headers = { authorization: TEST_BEARER };
  try {
    await writeFile(priceBookPath(dir, "ws-b", "env-b"), JSON.stringify({ version: 1, workspaceId: "ws-b", environmentId: "env-b", options: [rate], charges: [] }));
    expect((await (await request("env-a", payload, headers)).json()).result.chosen).toBeNull();
    await writeFile(priceBookPath(dir, "ws-a", "env-a"), JSON.stringify({ version: 1, workspaceId: "ws-a", environmentId: "env-a", options: [rate], charges: [] }));
    expect((await (await request("env-a", payload, headers)).json()).result.chosen).toMatchObject({ pricing: { model: "private", monthlyTotalUsd: "36.5" } });
    expect((await request("env-a", { ...payload, priceBook: { options: [rate] } }, headers)).status).toBe(400);
  } finally { vi.unstubAllEnvs(); await rm(dir, { recursive: true, force: true }); }
});

it("applies structured hardware requirements through the authorized endpoint using server capability evidence", async () => {
  const baseline = offer("large-memory", "gcp", "asia-south1", "0.10");
  vi.mocked(catalogStore.loadComputeCatalog).mockResolvedValue(catalog([
    { ...baseline, vcpus: 24, memoryMiB: 196608, architecture: "arm64", hardware: { gpus: 0 } },
    { ...baseline, id: "unknown-gpus", vcpus: 24, memoryMiB: 196608 },
    { ...offer("azure-gpu", "azure", "centralindia", "0.70"), vcpus: 32, memoryMiB: 262144,
      hardware: { gpus: 2, gpuDevices: [{ model: "nvidia-a100", count: 2, memoryMiB: 81920 }] } },
  ]));
  const headers = { authorization: TEST_BEARER };
  const noGpus = await request("env-a", { hardware: { vcpus: { min: 11 }, memoryMiB: { min: 184320 }, gpus: { max: 0 } } }, headers);
  expect(noGpus.status).toBe(200);
  const { result } = await noGpus.json();
  expect(result.chosen.offer.id).toBe("large-memory");
  expect(result.rejected.find((r: {offerId: string}) => r.offerId === "unknown-gpus").reasonCodes).toContain("hardware_unverified");
  const gpu = await request("env-a", { hardware: { gpuDevice: { models: ["a100"], count: { min: 2 }, memoryMiB: { min: 40960 } } } }, headers);
  expect((await gpu.json()).result.chosen.offer.id).toBe("azure-gpu");
  const malformed = await request("env-a", { hardware: { vcpus: { min: 11, max: 10 } } }, headers);
  expect(malformed.status).toBe(400);
});

it("queues only authorized generated names and ranks a 6-vCPU VM only after scoped refresh confirms and prices it", async () => {
  const { mkdtemp, readdir, rm, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { customQueuePath, queueCustomShapes } = await import("@/lib/compute-catalog/custom-queue");
  const { refreshComputeCatalog } = await import("@/lib/compute-catalog/refresh");
  const { writeComputeScopeFixture, COMPUTE_SCOPE_PROJECT } = await import("./scope-fixture");
  const dir = await mkdtemp(join(tmpdir(), "zenith-request-discovery-"));
  const region = "us-central1", zone = region + "-a", name = "n2-custom-6-20480";
  const payload = { hardware: { vcpus: { min: 6, max: 6 }, memoryMiB: { min: 20480, max: 20480 } }, customShapes: "queue" };
  const seed = offer("n2-seed", "gcp", region, "0.20");
  seed.instanceType = "n2-standard-4"; seed.zone = zone;
  seed.specSource.url = "https://compute.googleapis.com/compute/v1/projects/" + COMPUTE_SCOPE_PROJECT + "/aggregated/machineTypes";
  vi.mocked(catalogStore.loadComputeCatalog).mockResolvedValue(catalog([seed]));
  try {
    vi.stubEnv("ZENITH_COMPUTE_CUSTOM_QUEUE_DIR", dir);
    const headers = { authorization: TEST_BEARER };
    auth.authorize.mockResolvedValueOnce({ decision: { outcome: "deny" } });
    expect((await request("env-a", payload, headers)).status).toBe(403);
    expect((await request("env-b", payload, headers)).status).toBe(404);
    expect((await request("env-a", { ...payload, project: "caller-project" }, headers)).status).toBe(400);
    const planned = (await (await request("env-a", { ...payload, customShapes: "plan" }, headers)).json()).result;
    expect(planned.customShapeDiscovery).toMatchObject({ state: "planned", observed: [], targets: [{ project: COMPUTE_SCOPE_PROJECT, zone, instanceType: name }] });
    expect(await readdir(dir)).toEqual([]);
    const pending = (await (await request("env-a", payload, headers)).json()).result;
    expect(pending.chosen).toBeNull();
    expect(pending.customShapeDiscovery).toMatchObject({ state: "queued", accepted: 1 });
    const otherTargets = [
      { project: "another-project", zone, instanceType: "e2-custom-2-8192" },
      { project: COMPUTE_SCOPE_PROJECT, zone: "europe-west4-b", instanceType: "e2-custom-2-8192" },
    ];
    queueCustomShapes(customQueuePath(dir), "another-workspace", "another-env", otherTargets, Date.parse(NOW));
    const cfg = join(dir, "refresh.json"), dest = join(dir, "catalog.sqlite");
    await writeFile(join(dir, "token"), "synthetic-token");
    await writeFile(cfg, JSON.stringify({ sources: [{ provider: "gcp", gcpProject: COMPUTE_SCOPE_PROJECT, regions: "all", tokenFile: "token" }] }));
    const skus = [["Core", "h", 20_000_000], ["Ram", "GiBy.h", 3_000_000]].map(([component, usageUnit, nanos]) => ({
      skuId: String(component), description: "N2 Custom Instance " + component + " running in Americas",
      category: { usageType: "OnDemand", serviceDisplayName: "Compute Engine", resourceFamily: "Compute" }, serviceRegions: [region],
      pricingInfo: [{ pricingExpression: { usageUnit, tieredRates: [{ unitPrice: { currencyCode: "USD", nanos } }] } }],
    }));
    const json = (data: unknown) => new Response(JSON.stringify(data));
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(json({ items: { ["zones/" + zone]: { machineTypes: [
        { name: seed.instanceType, guestCpus: 4, memoryMb: 16384, isSharedCpu: false, architecture: "X86_64" },
      ] } } }))
      .mockResolvedValueOnce(json({ skus }))
      .mockResolvedValueOnce(json({ kind: "compute#machineType", name, guestCpus: 6, memoryMb: 20480, isSharedCpu: false, architecture: "X86_64", zone }));
    const env = { ...writeComputeScopeFixture(dir), ZENITH_COMPUTE_CUSTOM_QUEUE_DIR: dir };
    await refreshComputeCatalog(cfg, dest, { env, now: () => NOW, fetch });
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(new URL(String(fetch.mock.calls.at(-1)![0])).pathname).toBe("/compute/v1/projects/" + COMPUTE_SCOPE_PROJECT + "/zones/" + zone + "/machineTypes/" + name);
    vi.mocked(catalogStore.loadComputeCatalog).mockRestore();
    vi.stubEnv("ZENITH_COMPUTE_CATALOG_PATH", dest);
    const published = (await (await request("env-a", payload, headers)).json()).result;
    expect(published.chosen.offer).toMatchObject({ instanceType: name, vcpus: 6, memoryMiB: 20480, zone, price: { hourlyUsd: "0.18" } });
    expect(published.customShapeDiscovery).toMatchObject({ state: "queued", targets: [], observed: [{ project: COMPUTE_SCOPE_PROJECT, zone, instanceType: name }] });
  } finally { vi.unstubAllEnvs(); await rm(dir, { recursive: true, force: true }); }
});

it("prices a production request only from the active verified account and labels its public fallback after a rebind", async () => {
  const admission = await import("@/lib/compute-catalog/admitted-catalog");
  const { accountBookPath } = await import("@/lib/compute-catalog/account-prices");
  const { mkdir, mkdtemp, rm, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { dirname, join } = await import("node:path");
  const dir = await mkdtemp(join(tmpdir(), "prod-account-pricing-"));
  const old = "123456789012", next = "123456789013";
  const result = catalog([offer("verified", "aws", "ap-south-1", "1.00")]);
  const load = vi.spyOn(admission, "loadAdmittedCatalog").mockResolvedValue(result);
  const path = accountBookPath(dir,"ws-a","env-a","aws",old);
  const connection = { workspaceId:"ws-a",provider:"aws",connectionId:"conn-a",verified:true,accountId:old };
  vi.stubEnv("ZENITH_COMPUTE_RECONCILIATION_DIR",dir);
  vi.stubEnv("ZENITH_COMPUTE_PRICE_BOOK_DIR",dir);
  try {
    await mkdir(dirname(path),{recursive:true});
    await writeFile(path,JSON.stringify({ version:1, workspaceId:"ws-a", environmentId:"env-a",provider:"aws",accountId:old,
      bindingSha256:"b".repeat(64), supplemental:[], rates:[{kind:"negotiated_rate",region:"ap-south-1",instanceType:"aws-synthetic-4",
        platform:{operatingSystem:"linux",tenancy:"shared"}, currency:"USD",documentId:"test-export",rowId:"row",sha256:"a".repeat(64),
        retrievedAt:RETRIEVED_AT,effectiveAt:RETRIEVED_AT,expiresAt:"2026-11-27T00:00:00.000Z",contractEndAt:"2027-01-01T00:00:00.000Z",unit:"instance_hour",hourlyUsd:"0.75"}] }));
    vi.mocked(placementReads.connections).mockResolvedValue([connection]);
    const selected = (await (await request("env-a",baseRequest)).json()).result.chosen;
    expect(selected).toMatchObject({hourlyComputeUsd:"0.75",pricing:{accountPricing:{basis:"account_terms",accountId:old}}});
    expect(load.mock.calls[0]?.[2]).toEqual({aws:old});
    vi.mocked(placementReads.connections).mockResolvedValue([{...connection,accountId:next}]);
    const changed = (await (await request("env-a",baseRequest)).json()).result.chosen;
    expect(changed).toMatchObject({hourlyComputeUsd:"1",pricing:{accountPricing:{basis:"public_fallback",reason:"account_terms_unpublished"}}});
    expect((await request("env-a",{...baseRequest,accountTargets:{aws:old}})).status).toBe(400);
  } finally { vi.unstubAllEnvs(); await rm(dir,{recursive:true,force:true}); }
});

describe("fresh-install defaults (2026-12-09 audit fixes)", () => {
  beforeEach(() => {
    vi.stubEnv("ZENITH_COMPUTE_SNAPSHOT_FALLBACK", "");
    // After the snapshot capture date; live fixtures are re-stamped to stay fresh.
    vi.setSystemTime(new Date("2026-12-20T12:00:00.000Z"));
    const live = catalog([offer("aws-india", "aws", "ap-south-1", "0.10"), offer("aws-us", "aws", "us-east-1", "0.09")]);
    vi.mocked(catalogStore.loadComputeCatalog).mockResolvedValue(JSON.parse(JSON.stringify(live).replaceAll(RETRIEVED_AT, "2026-12-20T11:30:00.000Z").replaceAll(NOW, "2026-12-20T12:00:00.000Z")));
  });
  it.each([
    [new catalogStore.ComputeCatalogUnavailableError(), "missing"],
    [new catalogStore.ComputeCatalogValidationError(["sensitive/path/private-value"]), "invalid"],
  ])("answers from the labelled public price snapshot when no live catalog is usable", async (error, liveCatalog) => {
    vi.mocked(catalogStore.loadComputeCatalog).mockRejectedValueOnce(error);
    const response = await request();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.catalog).toMatchObject({ source: "public_price_snapshot", liveCatalog, snapshot: { kind: "public_price_snapshot", capturedOn: "2026-12-09" } });
    expect(body.catalog.snapshot.providers).toEqual(["aws", "azure", "digitalocean", "fly", "gcp", "hetzner"]);
    expect(body.result.chosen).toMatchObject({ priceBasis: "public_price_snapshot", priceCapturedOn: "2026-12-09" });
    expect(JSON.stringify(body)).not.toContain("private-value");
  });

  it("adds snapshot-only providers beside a live catalog without replacing live providers", async () => {
    const body = await (await request("env-a", { ...baseRequest, limit: 100 })).json();
    expect(body.catalog).toMatchObject({ source: "live_catalog_with_snapshot_providers", liveCatalog: "loaded" });
    // The live fixture covers AWS only, so every other provider comes from the snapshot.
    expect(body.catalog.snapshot.appliesTo).toEqual(["azure", "digitalocean", "fly", "gcp", "hetzner"]);
    const ids: string[] = [body.result.chosen, ...body.result.alternatives].map((c: { offer: { id: string } }) => c.offer.id);
    expect(ids).toContain("aws-us");
    expect(ids.some(id => id.startsWith("aws:"))).toBe(false);
    expect(body.result.providers.hetzner.considered).toBeGreaterThan(0);
  });

  it("serves a valid live catalog alone when it cannot be merged with the snapshot", async () => {
    // Sources newer than generatedAt pass the route's trusted loader mock but fail a merged re-validation.
    const live = catalog([offer("aws-us", "aws", "us-east-1", "0.09")]);
    vi.mocked(catalogStore.loadComputeCatalog).mockResolvedValue(JSON.parse(JSON.stringify(live).replaceAll(RETRIEVED_AT, "2026-12-20T11:30:00.000Z")));
    const body = await (await request()).json();
    expect(body.catalog).toMatchObject({ source: "live_catalog", liveCatalog: "loaded" });
    expect(body.result.chosen.offer.id).toBe("aws-us");
  });

  it("returns 200 for an empty body, deriving hardware from the working manifest or a default", async () => {
    vi.mocked(catalogStore.loadComputeCatalog).mockRejectedValue(new catalogStore.ComputeCatalogUnavailableError());
    const empty = await request("env-a", {});
    expect(empty.status).toBe(200);
    expect((await empty.json()).requirements).toMatchObject({ source: "default", minimumVcpus: 1, minimumMemoryMiB: 1024 });
    db().projects[0].workingManifest = ManifestV2.parse({ version: 2, services: [
      { id: "svc-web", name: "web", kind: "web", source: { type: "image", image: "nginx:1" }, size: "performance", replicas: 2 },
    ] });
    const derived = await (await request("env-a", {})).json();
    expect(derived.requirements).toMatchObject({ source: "manifest", minimumVcpus: 4, minimumMemoryMiB: 8704 });
    expect(derived.result.request).toMatchObject({ minimumVcpus: 4, minimumMemoryMiB: 8704 });
    expect(derived.result.chosen.offer.vcpus).toBeGreaterThanOrEqual(4);
    const explicit = await (await request("env-a", { minimumVcpus: 2 })).json();
    expect(explicit.requirements.source).toBe("request");
    expect(explicit.result.request.minimumMemoryMiB).toBeUndefined();
  });

  it("falls back to estimated latency, flagged, when latency is weighted and no probes are registered", async () => {
    const body = await (await request("env-a", { ...baseRequest, latencyWeight: 0.5, audience: [{ id: "india", weight: 1 }] })).json();
    expect(body.result.chosen).not.toBeNull();
    expect(body.result.latency).toMatchObject({ basis: "estimated_distance", measured: false, probesRegistered: 0 });
    expect(body.result.chosen).toMatchObject({ latencyBasis: "estimated_distance" });
  });
});
