/**
 * Audit 2026-12-09, finding 8: without an environment, placement expanded the
 * manifest at a hard-coded aws/ap-south-1, and the referenced DNS zone kept
 * it, so every option read "AWS ap-south-1 + ..." and required AWS. Real
 * expansion and solver; in-memory reads only.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { expansionBaseline, mergeIdenticalCandidates, PREVIEW_REGION, recommendPlacement, type PlacementConnection, type RecommendReads, type RecommendedCandidate } from "@/lib/placement/recommend";
import { manifestForPlacement } from "@/lib/actions/defs/placement";
import { ManifestV2 } from "@/lib/resources/manifest-v2";
import { Resource } from "@/lib/domain/types";

const input = { workspaceId: "ws-a", projectId: "proj-a" };
let manifest: ManifestV2;
let connections: PlacementConnection[];
let reads: RecommendReads;
const verified = (...providers: string[]) => providers.map((provider) => ({ workspaceId: "ws-a", provider, verified: true }));
const sites = (c: RecommendedCandidate) => [...new Set(Object.values(c.assignments).map((a) => `${a.provider}/${a.region}`))].sort();
const all = (r: Awaited<ReturnType<typeof recommendPlacement>>) => [...(r.result.chosen ? [r.result.chosen] : []), ...r.result.alternatives, ...r.unconnectedCandidates];

beforeEach(() => {
  manifest = ManifestV2.parse({ version: 2, placement: { provider: "auto" }, constraints: { userRegions: ["europe"] },
    services: [{ id: "svc-web", name: "web", kind: "web", source: { type: "image", image: "example.test/app:1" }, port: 8080 }],
    resources: [{ id: "res-db", name: "db", kind: "postgres" }],
    routes: [{ id: "rt-app", host: "app.example.com", tls: true, managedDns: true }],
    bindings: [{ id: "b-route", from: "rt-app", to: "svc-web", capability: "http" }, { id: "b-sql", from: "svc-web", to: "res-db", capability: "sql" }] });
  connections = verified("aws", "gcp", "oci");
  reads = { project: vi.fn(async () => ({ id: "proj-a", workspaceId: "ws-a", workingManifest: manifest })), environment: vi.fn(async () => null), connections: vi.fn(async () => connections) };
});

describe("placement without an environment has no phantom baseline", () => {
  it("never labels, places or requires aws/ap-south-1 when the manifest does not ask for it", async () => {
    const r = await recommendPlacement({ ...input, includeUnconnected: true }, reads);
    expect(r.result.chosen).toBeDefined();
    expect(all(r).length).toBeGreaterThan(1);
    for (const c of all(r)) {
      expect(sites(c)).not.toContain("aws/ap-south-1");
      expect(sites(c).some((s) => s.endsWith(`/${PREVIEW_REGION}`))).toBe(false);
      expect(c.assignments["dns_zone/example.com"]).toBeUndefined();
      // A single-provider option needs exactly the provider it runs on.
      expect(c.missingProviders.every((p) => Object.values(c.assignments).some((a) => a.provider === p))).toBe(true);
    }
    expect(r.result.assumptions.join(" ")).toMatch(/Not placed: dns_zone\/example\.com\. A DNS zone is global/);
  });

  it("lets a GCP-only or OCI-only option run without an AWS connection", async () => {
    for (const provider of ["gcp", "oci"]) {
      connections = verified(provider);
      const r = await recommendPlacement(input, reads);
      expect(r.result.chosen, provider).toBeDefined();
      for (const c of [r.result.chosen!, ...r.result.alternatives]) {
        expect(c.requiresConnection).toBe(false);
        expect(c.missingProviders).toEqual([]);
        expect(new Set(Object.values(c.assignments).map((a) => a.provider))).toEqual(new Set([provider]));
      }
      expect(r.result.rejected.flatMap((x) => x.reasons).join(" ")).not.toMatch(/no verified connection for aws\b/);
    }
    connections = [];
    const discovery = await recommendPlacement({ ...input, includeUnconnected: true }, reads);
    const ociOnly = discovery.unconnectedCandidates.filter((c) => c.id.startsWith("single:oci:"));
    for (const c of ociOnly) expect(c.missingProviders).toEqual(["oci"]);
  });

  it("re-comparing after staging eu-west-1 keeps the network, load balancer and firewalls beside the stack", async () => {
    connections = verified("aws");
    const first = await recommendPlacement(input, reads);
    expect(first.result.chosen!.id).toBe("single:aws:eu-west-1");
    manifest = manifestForPlacement(manifest, first.result.chosen!);
    expect(expansionBaseline(manifest)).toEqual({ provider: "aws", region: "eu-west-1", preview: false });
    const again = await recommendPlacement(input, reads);
    const chosen = again.result.chosen!;
    expect(chosen.id).toBe("single:aws:eu-west-1");
    for (const c of [chosen, ...again.result.alternatives]) {
      expect(sites(c)).toEqual(["aws/eu-west-1"]);
      for (const [address, a] of Object.entries(c.assignments)) {
        if (/^(network|subnet|load_balancer|firewall|tls_certificate|dns_record)\//.test(address)) expect(`${address}=${a.provider}/${a.region}`).toBe(`${address}=aws/eu-west-1`);
      }
    }
    // One network, priced once: the staged option costs what it cost when it was compared.
    expect(Object.keys(chosen.assignments).filter((a) => a.startsWith("network/"))).toEqual(["network/main"]);
    expect(chosen.cost.monthlyUsd).toBe(first.result.chosen!.cost.monthlyUsd);
    expect(again.result.assumptions.join(" ")).toMatch(/merged into it/);
  });

  it("keeps ap-south-1 when the manifest or an explicit placement asks for it", async () => {
    connections = verified("aws", "gcp");
    manifest.placement = { provider: "aws", regions: ["ap-south-1"] };
    expect(expansionBaseline(manifest)).toEqual({ provider: "aws", region: "ap-south-1", preview: false });
    manifest.nodePlacement = { "svc-web": { provider: "aws", region: "ap-south-1" } };
    const pinned = await recommendPlacement(input, reads);
    for (const c of [pinned.result.chosen!, ...pinned.result.alternatives]) {
      expect(c.assignments["container_service/web"]).toMatchObject({ provider: "aws", region: "ap-south-1" });
      expect(c.assignments["load_balancer/public"]).toMatchObject({ provider: "aws", region: "ap-south-1" });
    }
    // A referenced resource declared in ap-south-1 is a real location: it stays pinned and requires AWS.
    manifest.placement = { provider: "auto", regions: [] };
    manifest.nodePlacement = { "res-ext": { provider: "aws", region: "ap-south-1" } };
    manifest.resources.push(Resource.parse({ id: "res-ext", name: "legacy", kind: "postgres", ownership: "referenced", externalRef: "arn:aws:rds:ap-south-1:123456789012:db:legacy" }));
    manifest.bindings.push({ id: "b-legacy", from: "svc-web", to: "res-ext", capability: "sql" });
    connections = verified("gcp");
    const external = await recommendPlacement({ ...input, includeUnconnected: true }, reads);
    expect(external.result.chosen).toBeUndefined();
    for (const c of external.unconnectedCandidates) {
      expect(c.assignments["postgres/legacy"]).toMatchObject({ provider: "aws", region: "ap-south-1" });
      expect(c.missingProviders).toContain("aws");
    }
  });

  it("does not place a referenced resource that has no declared location", async () => {
    manifest.resources.push(Resource.parse({ id: "res-ext", name: "legacy", kind: "postgres", ownership: "referenced", externalRef: "postgres://db.example.com/app" }));
    connections = verified("gcp");
    const r = await recommendPlacement(input, reads);
    expect(r.result.chosen?.missingProviders).toEqual([]);
    expect(r.result.chosen?.assignments["postgres/legacy"]).toBeUndefined();
    expect(r.result.assumptions.join(" ")).toMatch(/Not placed: dns_zone\/example\.com, postgres\/legacy\./);
  });

  it("derives the expansion baseline from the environment, the manifest, then a pinned primary", () => {
    const env = { id: "env-a", projectId: "proj-a", provider: "gcp" as const, name: "S", class: "staging" as const, region: "europe-west1", connectionId: "c", baseDomain: "x.test", createdAt: "2026-09-30T00:00:00Z", policies: { approvalRequired: false, allowStatefulDeletion: false } };
    expect(expansionBaseline(manifest, env)).toEqual({ provider: "gcp", region: "europe-west1", preview: false });
    expect(expansionBaseline(manifest)).toEqual({ provider: "aws", region: PREVIEW_REGION, preview: true });
    manifest.nodePlacement = { "res-db": { provider: "oci", region: "eu-frankfurt-1" } };
    expect(expansionBaseline(manifest)).toEqual({ provider: "oci", region: "eu-frankfurt-1", preview: false });
  });

  it("merges options that place every component identically, keeping the id that names where they run", () => {
    const base = { cost: { monthlyUsd: 1 }, latencyMs: {}, crossBoundary: [], score: 0, scoreBreakdown: {}, warnings: [] } as unknown as RecommendedCandidate;
    const at = (id: string, region: string) => ({ ...base, id, assignments: { "container_service/web": { provider: "aws", region, nativeType: "aws:ecs_service" } } });
    const { kept, dropped } = mergeIdenticalCandidates([at("single:aws:ap-south-1", "eu-west-1"), at("single:aws:eu-west-1", "eu-west-1"), at("single:aws:us-east-1", "us-east-1")]);
    expect(kept.map((c) => c.id)).toEqual(["single:aws:eu-west-1", "single:aws:us-east-1"]);
    expect(dropped).toBe(1);
  });
});
