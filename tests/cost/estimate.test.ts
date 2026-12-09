/**
 * Environment-aware estimates: the dated catalog by provider and region, with
 * the flat table only as a labelled fallback, and sandbox/LocalStack marked
 * simulated. These figures are what deploy.plan, placement and the cost views
 * show, so they are pinned here.
 */
import { describe, expect, it } from "vitest";
import type { Manifest, Resource, Service } from "@/lib/domain/types";
import { costTargetFor, estimateManifestCost, changesetPricerFor } from "@/lib/cost/estimate";
import { monthlyCostUsd } from "@/lib/cost/pricing";
import { diffManifests } from "@/lib/domain/graph";
import { emptyManifest } from "@/lib/domain/types";
import { loadDefaultCatalog } from "@/lib/placement/pricebook";

const service = (over: Partial<Service> & Pick<Service, "id" | "name">): Service => ({
  kind: "web", source: { type: "image", image: "alpine:3" }, size: "standard", replicas: 2, env: [], ownership: "managed", ...over,
});
const resource = (over: Partial<Resource> & Pick<Resource, "id" | "kind" | "name">): Resource => ({ config: {}, size: "small", ownership: "managed", ...over });

/** Shaped like the seeded "atlas" system: web ×2, worker, postgres, redis, a route. */
const atlas: Manifest = {
  version: 1,
  services: [service({ id: "web", name: "web" }), service({ id: "worker", name: "worker", kind: "worker", size: "small", replicas: 1 })],
  resources: [resource({ id: "db", kind: "postgres", name: "db", size: "standard" }), resource({ id: "cache", kind: "redis", name: "cache" })],
  routes: [{ id: "rt", host: "app.example.test", pathPrefix: "/", tls: true, managedDns: true }],
  bindings: [],
};

const aws = (region: string) => ({ provider: "aws", region, simulated: false });

describe("estimateManifestCost", () => {
  it("prices from the dated catalog for the provider and region, with provenance", () => {
    const e = estimateManifestCost(atlas, aws("us-east-1"));
    const catalog = loadDefaultCatalog();
    expect(e.basis).toBe("catalog");
    expect(e.catalogVersion).toBe(catalog.version);
    expect(e.priceDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(e.label).toContain("AWS us-east-1");
    expect(e.label).toContain(catalog.version);
    // Real list prices are well above the old flat table (audit P5: ~40% of real).
    expect(e.totalUsd).toBeGreaterThan(monthlyCostUsd(atlas) * 1.8);
  });

  it("depends on region and provider", () => {
    const east = estimateManifestCost(atlas, aws("us-east-1")).totalUsd;
    const ireland = estimateManifestCost(atlas, aws("eu-west-1")).totalUsd;
    const gcp = estimateManifestCost(atlas, { provider: "gcp", region: "europe-west1", simulated: false }).totalUsd;
    expect(ireland).not.toBe(east);
    expect(gcp).not.toBe(ireland);
  });

  it("per-resource rows plus shared networking add up to the total (to the cent)", () => {
    const e = estimateManifestCost(atlas, aws("eu-west-1"));
    const sum = Object.values(e.perNode).reduce((a, b) => a + b, 0) + e.sharedUsd;
    expect(Math.abs(sum - e.totalUsd)).toBeLessThanOrEqual(0.05);
    expect(e.perNode.db).toBeGreaterThan(0);
    expect(e.perNode.web).toBeGreaterThan(e.perNode.worker);
    expect(e.sharedUsd).toBeGreaterThan(0); // load balancer / NAT / egress
  });

  it("marks sandbox and LocalStack as simulated and prices them as the AWS equivalent", () => {
    for (const provider of ["sandbox", "localstack"]) {
      const e = estimateManifestCost(atlas, { provider, region: "local", simulated: true });
      expect(e.simulated).toBe(true);
      expect(e.basis).toBe("catalog");
      expect(e.pricedProvider).toBe("aws");
      expect(e.label).toMatch(/runs nothing billable/);
      expect(e.totalUsd).toBe(estimateManifestCost(atlas, aws("us-east-1")).totalUsd);
    }
  });

  it("approximates an uncatalogued region with a labelled stand-in", () => {
    const e = estimateManifestCost(atlas, aws("sa-east-1"));
    expect(e.basis).toBe("catalog");
    expect(e.pricedRegion).not.toBe("sa-east-1");
    expect(e.approximation).toMatch(/sa-east-1 is not in the catalog/);
  });

  it("falls back to the flat table only with a label when the provider is not in the catalog", () => {
    const e = estimateManifestCost(atlas, { provider: "kubernetes", region: "cluster", simulated: false });
    expect(e.basis).toBe("flat_fallback");
    expect(e.totalUsd).toBe(monthlyCostUsd(atlas));
    expect(e.fallbackReason).toMatch(/no Kubernetes prices/);
    expect(e.label).toMatch(/flat-rate/i);
  });

  it("is zero, not NaN, for an empty manifest", () => {
    const e = estimateManifestCost(emptyManifest(), aws("us-east-1"));
    expect(e.totalUsd).toBe(0);
    expect(Number.isFinite(e.sharedUsd)).toBe(true);
  });

  it("chooses the target over the connection, and the connection decides billing", () => {
    const t = costTargetFor({ region: "local", target: { provider: "aws", region: "eu-west-1", selectedAt: "x" } }, "sandbox", "local");
    expect(t).toMatchObject({ provider: "aws", region: "eu-west-1", simulated: true, executesOn: "sandbox" });
    expect(costTargetFor({ region: "local" }, "aws", "us-east-1")).toMatchObject({ provider: "aws", region: "us-east-1", simulated: false });
    expect(costTargetFor({ region: "local" }, undefined)).toMatchObject({ provider: "sandbox", simulated: true });
  });
});

describe("diffManifests with an environment pricer", () => {
  it("prices the plan from the catalog and agrees with the estimate", () => {
    const pricer = changesetPricerFor(aws("eu-west-1"));
    const cs = diffManifests(emptyManifest(), atlas, pricer);
    const e = estimateManifestCost(atlas, aws("eu-west-1"));
    expect(cs.projectedMonthlyUsd).toBe(e.totalUsd);
    expect(cs.totalCostDeltaUsd).toBe(e.totalUsd);
    expect(cs.cost).toMatchObject({ basis: "catalog", provider: "aws", region: "eu-west-1", simulated: false, currentMonthlyUsd: 0 });
    expect(cs.items.find((i) => i.nodeId === "shared-infrastructure")?.op).toBe("create");
    // No "placement not priced" warning once a pricer prices the environment.
    expect(cs.warnings.join(" ")).not.toMatch(/does not price placement/);
  });

  it("reports the delta against what is deployed and attributes it per resource", () => {
    const pricer = changesetPricerFor(aws("us-east-1"));
    const bigger: Manifest = { ...atlas, resources: atlas.resources.map((r) => (r.id === "db" ? { ...r, size: "performance" as const } : r)) };
    const cs = diffManifests(atlas, bigger, pricer);
    const db = cs.items.find((i) => i.nodeId === "db");
    expect(db?.op).toBe("update");
    expect(db!.costDeltaUsd).toBeGreaterThan(0);
    expect(cs.totalCostDeltaUsd).toBeCloseTo(cs.projectedMonthlyUsd - cs.cost!.currentMonthlyUsd, 2);
  });

  it("without a pricer keeps the legacy flat table (other callers unchanged)", () => {
    const cs = diffManifests(emptyManifest(), atlas);
    expect(cs.projectedMonthlyUsd).toBe(monthlyCostUsd(atlas));
    expect(cs.cost).toBeUndefined();
  });
});

describe("staged placement pins", () => {
  it("do not add extra sites when a whole environment is priced in one region", async () => {
    const { upgradeManifest } = await import("@/lib/resources/upgrade");
    const v2 = upgradeManifest(atlas, { provider: "auto" });
    const pinned = { ...v2, placement: { ...v2.placement, provider: "aws", regions: ["eu-west-1"] },
      nodePlacement: { web: { provider: "aws", region: "eu-west-1" }, db: { provider: "aws", region: "eu-west-1" } } } as typeof v2;
    const plain = estimateManifestCost(atlas, aws("us-east-1")).totalUsd;
    expect(estimateManifestCost(pinned, aws("us-east-1")).totalUsd).toBe(plain);
  });
});

describe("kinds the catalog does not price", () => {
  it("carry a managed email sender on the labelled flat table instead of $0", () => {
    const withMail: Manifest = { ...atlas, resources: [...atlas.resources, resource({ id: "mail", kind: "email", name: "mail" })] };
    const e = estimateManifestCost(withMail, aws("us-east-1"));
    expect(e.perNode.mail).toBe(monthlyCostUsd({ ...withMail, services: [], routes: [], resources: [withMail.resources[2]] }));
    expect(e.perNode.mail).toBeGreaterThan(0);
    expect(e.flatNodes).toContain("mail");
    expect(e.label).toMatch(/flat-rate table/);
    expect(e.totalUsd).toBeCloseTo(estimateManifestCost(atlas, aws("us-east-1")).totalUsd + e.perNode.mail, 2);
  });
});
