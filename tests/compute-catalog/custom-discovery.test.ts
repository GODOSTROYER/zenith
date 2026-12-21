import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { planCustomDiscovery, type CustomShapeTarget } from "@/lib/compute-catalog/custom-discovery";
import { customQueuePath, desiredCustomShapes, queueCustomShapes } from "@/lib/compute-catalog/custom-queue";
import { selectGcpCustomLookups } from "@/lib/compute-catalog/gcp-custom-shapes";
import { ComputeRecommendationRequestSchema } from "@/lib/compute-catalog/recommend";
import type { ComputeCatalog, ComputeOffer } from "@/lib/compute-catalog/types";

const project = "native-project", region = "us-central1", zone = region + "-a";
const now = "2026-11-27T00:00:00Z", day = 86_400_000;
const target = (i: number, projectId = project): CustomShapeTarget => ({ project: projectId, zone, instanceType: "n2-custom-4-" + ((i + 1) * 256) });
let dir: string, path: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "custom-scope-")); path = customQueuePath(dir); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

it("deduplicates per-project targets across scopes, isolates requested regions, renews interest and expires it exactly", () => {
  const secondRegion = { ...target(1), zone: "europe-west4-a" };
  queueCustomShapes(path, "ws", "a", [target(0), secondRegion, target(1, "another-project")], 0);
  queueCustomShapes(path, "ws", "b", [target(0)], day);
  queueCustomShapes(path, "ws", "b", [target(0)], day * 2);
  expect(desiredCustomShapes(path, project, [region], day)).toEqual([zone + "/" + target(0).instanceType]);
  expect(desiredCustomShapes(path, project, [region], day * 8)).toHaveLength(1);
  expect(desiredCustomShapes(path, project, [region], day * 9)).toEqual([]);
  expect(desiredCustomShapes(path, project, ["europe-west4"], day * 7)).toEqual([]);
  expect(desiredCustomShapes(path, "another-project", [region], day)).toEqual([zone + "/" + target(1).instanceType]);
});

it("enforces batch, environment and distinct project quotas and reclaims expired slots", () => {
  const batch = (first: number, size = 128) => Array.from({ length: size }, (_, i) => target(first + i));
  expect(() => queueCustomShapes(path, "ws", "a", batch(0, 129), 0)).toThrow("batch");
  expect(queueCustomShapes(path, "ws", "a", batch(0), 0)).toBe(128);
  expect(queueCustomShapes(path, "ws", "a", [target(0), target(128)], 0)).toBe(1);
  expect(queueCustomShapes(path, "ws", "b", batch(128), 0)).toBe(128);
  expect(queueCustomShapes(path, "ws", "c", [target(0), target(256)], 0)).toBe(1);
  expect(desiredCustomShapes(path, project, [region], 0)).toHaveLength(256);
  expect(queueCustomShapes(path, "ws", "c", [target(256)], 7 * day)).toBe(1);
  expect(desiredCustomShapes(path, project, [region], 7 * day)).toEqual([zone + "/" + target(256).instanceType]);
});

it("rolls back the whole user batch on invalid native identifiers", () => {
  expect(() => queueCustomShapes(path, "ws", "a", [target(0), { ...target(1), zone: "../us-central1-a" }], 0)).toThrow("native");
  expect(desiredCustomShapes(path, project, [region], 0)).toEqual([]);
});

it("defers only excess optional native reads when operator targets fill the fetch budget", () => {
  const configured = Array.from({ length: 999 }, (_, i) => zone + "/" + target(i).instanceType);
  const planned = zone + "/" + target(999).instanceType;
  const extra = zone + "/" + target(1000).instanceType;
  const known = zone + "/" + target(1001).instanceType;
  const selected = selectGcpCustomLookups(new Set([known]), configured, [planned], [extra, planned, known, configured[0]!]);
  expect(selected.targets).toHaveLength(1000);
  expect(selected.targets).toContain(planned);
  expect(selected.deferred).toEqual([extra]);
  expect(() => selectGcpCustomLookups(new Set(), configured, [planned, extra], [])).toThrow("1,000");
});

const hardware = { vcpus: { min: 6, max: 6 }, memoryMiB: { min: 20480, max: 20480 } };
function nativeOffer(id: string, instanceType: string, fields: Partial<ComputeOffer> = {}): ComputeOffer {
  return { id, instanceType, provider: "gcp", region, zone, architecture: "x86_64", vcpus: 4, memoryMiB: 16384,
    cpuMode: "sustained", operatingSystem: "linux", tenancy: "shared", purchaseModel: "on_demand", offeringState: "offered",
    price: null, warnings: [], specSource: { kind: "gcp_machine_types", retrievedAt: now,
      url: "https://compute.googleapis.com/compute/v1/projects/" + project + "/aggregated/machineTypes" }, ...fields };
}

it("plans only from fresh, permitted, matching native evidence and distinguishes already-observed shapes", () => {
  const active = nativeOffer("native", "n2-standard-4");
  const catalog: ComputeCatalog = { schemaVersion: 1, version: "fixture", generatedAt: now, coverage: [], sources: [], warnings: [], offers: [
    active, nativeOffer("observed", "e2-custom-6-20480", { vcpus: 6, memoryMiB: 20480 }),
    nativeOffer("foreign", "n1-standard-4", { specSource: { ...active.specSource, url: "https://untrusted.invalid/compute/v1/projects/test-project/aggregated/machineTypes" } }),
    nativeOffer("unknown", "n4-standard-4", { architecture: "unknown" }),
    nativeOffer("restricted", "n2d-standard-4"), nativeOffer("catalog-only", "n4d-standard-4", { offeringState: "catalog_only" }),
    nativeOffer("stale", "n4-standard-4", { specSource: { ...active.specSource, retrievedAt: "2025-01-01T00:00:00Z" } }),
    nativeOffer("arm", "n4a-standard-2", { architecture: "arm64" }), nativeOffer("other-zone", "n1-standard-4", { zone: region + "-b" }),
  ] };
  const context = { now, connectedProviders: ["gcp" as const], policyRejections: { restricted: ["project policy"] } };
  const input = { hardware, selectionMode: "connected_offerings", allowedArchitectures: ["x86_64"], allowedZones: [{ provider: "gcp", region, zone }] };
  const request = ComputeRecommendationRequestSchema.parse(input);
  expect(planCustomDiscovery(catalog, request, context)).toMatchObject({ truncated: false,
    targets: [{ project, zone, instanceType: "n2-custom-6-20480" }], observed: [{ project, zone, instanceType: "e2-custom-6-20480" }] });
  expect(planCustomDiscovery(catalog, request, { ...context, connectedProviders: [] }).targets).toEqual([]);
  for (const filter of [{ allowedProviders: [] }, { allowedRegions: [{ provider: "aws", region }] },
    { hardware: { ...hardware, gpus: { min: 1 } } }, { hardware: { ...hardware, cpuModes: ["shared"] } },
    { hardware: { ...hardware, providerCapabilities: { aws: {} } } }]) {
    expect(planCustomDiscovery(catalog, ComputeRecommendationRequestSchema.parse({ ...input, ...filter }), context)).toMatchObject({ targets: [], observed: [] });
  }
});
