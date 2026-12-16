import { describe, expect, it } from "vitest";
import { diffManifests } from "@/lib/domain/graph";
import { monthlyCostUsd, nodeMonthlyCostUsd } from "@/lib/cost/pricing";
import type { ChangeItem, Manifest } from "@/lib/domain/types";
import { asV1, canDeployLabel, estimateDelta, groupChangeItems, money, perReplicaMonthlyUsd, roleLabel, serviceMonthlyUsd } from "@/lib/view";
import { atlas, bind, res, svc } from "./fixtures";

const v1 = (m: ReturnType<typeof atlas>): Manifest => asV1(m);

describe("groupChangeItems", () => {
  it("folds a new binding into the row of the resource it creates", () => {
    const deployed = atlas();
    const working = { ...deployed, resources: [...deployed.resources, res("storage", "object_store")], bindings: [...deployed.bindings, bind("b6", "api", "storage", "blob")] };
    const cs = diffManifests(v1(deployed), v1(working));
    const groups = groupChangeItems(cs, { working, deployed });
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ op: "create", nodeId: "storage", title: "Add storage", subtitle: "Connect with api" });
    expect(groups[0].items.map((i) => i.nodeType)).toEqual(["resource", "binding"]);
    expect(groups[0].costDeltaUsd).toBe(cs.totalCostDeltaUsd);
  });

  it("keeps a binding between existing nodes as its own row", () => {
    const deployed = atlas();
    const working = { ...deployed, bindings: [...deployed.bindings, bind("b7", "worker", "pg", "sql")] };
    const groups = groupChangeItems(diffManifests(v1(deployed), v1(working)), { working, deployed });
    expect(groups.map((g) => g.title)).toEqual(["Connect worker to pg"]);
  });

  it("titles updates with their fields and deletes from the deployed manifest", () => {
    const deployed = atlas();
    const working = {
      ...deployed,
      services: deployed.services.map((s) => (s.id === "api" ? { ...s, replicas: 5 } : s)),
      resources: deployed.resources.filter((r) => r.id !== "cache"),
      bindings: deployed.bindings.filter((b) => b.id !== "b5"),
    };
    const groups = groupChangeItems(diffManifests(v1(deployed), v1(working)), { working, deployed });
    const byTitle = Object.fromEntries(groups.map((g) => [g.title, g]));
    expect(byTitle["Update api"].subtitle).toBe("replicas");
    expect(byTitle["Remove cache"]).toMatchObject({ op: "delete", subtitle: "Disconnect from worker" });
    expect(byTitle["Remove cache"].items).toHaveLength(2);
  });

  it("works on a bare item list without manifests", () => {
    const items: ChangeItem[] = [
      { op: "create", nodeType: "service", nodeId: "s", nodeName: "shop", explanation: "Adds shop.", costDeltaUsd: 7, risk: "low" },
      { op: "create", nodeType: "binding", nodeId: "b", nodeName: "shop → pg", explanation: "Connects shop to pg.", costDeltaUsd: 0, risk: "medium" },
    ];
    const groups = groupChangeItems(items);
    expect(groups.map((g) => [g.title, g.subtitle])).toEqual([["Add shop", "Adds shop."], ["Connect shop to pg", "Connects shop to pg."]]);
  });
});

describe("cost", () => {
  it("prices one replica through pricing.ts", () => {
    const m = { ...atlas(), services: [svc("one", { size: "standard", replicas: 1 })] };
    expect(perReplicaMonthlyUsd("standard")).toBe(nodeMonthlyCostUsd(asV1(m), "one"));
    expect(perReplicaMonthlyUsd("small")).toBeGreaterThan(perReplicaMonthlyUsd("nano"));
  });
  it("prefers the environment-priced figure per node", () => {
    const m = atlas();
    expect(serviceMonthlyUsd(m, "api")).toBe(nodeMonthlyCostUsd(asV1(m), "api"));
    const cost = { basis: "catalog" as const, provider: "aws", region: "us-east-1", simulated: false, label: "AWS list prices", currentMonthlyUsd: 0, sharedMonthlyUsd: 0, perNodeMonthlyUsd: { api: 99 } };
    expect(serviceMonthlyUsd(m, "api", { cost })).toBe(99);
  });
  it("estimateDelta reads the changeset, with or without cost provenance", () => {
    expect(estimateDelta({ projectedMonthlyUsd: 71, totalCostDeltaUsd: 6 })).toEqual({ currentUsd: 65, afterUsd: 71, deltaUsd: 6, simulated: false });
    const cost = { basis: "flat_fallback" as const, provider: "sandbox", region: "local", simulated: true, label: "Sandbox: nothing billed", currentMonthlyUsd: 60, sharedMonthlyUsd: 0, perNodeMonthlyUsd: {} };
    expect(estimateDelta({ projectedMonthlyUsd: 71, totalCostDeltaUsd: 6, cost })).toEqual({ currentUsd: 60, afterUsd: 71, deltaUsd: 11, simulated: true, basisLabel: "Sandbox: nothing billed" });
    expect(monthlyCostUsd(asV1(atlas()))).toBeGreaterThan(0);
  });
  it("money formats like the design", () => {
    expect(money(65, { perMonth: true })).toBe("$65/mo");
    expect(money(7.5)).toBe("$7.50");
    expect(money(6, { sign: true, perMonth: true })).toBe("+$6/mo");
    expect(money(-3)).toBe("−$3");
    expect(money(1240)).toBe("$1 240");
    expect(money(0, { sign: true })).toBe("$0");
    expect(money(Number.NaN)).toBe("—");
  });
});

describe("roles", () => {
  it("labels roles, the owner included", () => {
    expect(roleLabel("admin", true)).toBe("Owner");
    expect(roleLabel("admin")).toBe("Admin");
    expect(roleLabel("editor")).toBe("Developer");
    expect(roleLabel("viewer", true)).toBe("Viewer");
  });
  it("derives deploy access from role and approval policy", () => {
    const prod = { policies: { approvalRequired: true } };
    const staging = { policies: { approvalRequired: false } };
    expect(canDeployLabel("admin", prod)).toBe("Can approve");
    expect(canDeployLabel("editor", prod)).toBe("Needs approval");
    expect(canDeployLabel("editor", staging)).toBe("Can deploy");
    expect(canDeployLabel("admin", staging)).toBe("Can deploy");
    expect(canDeployLabel("viewer", prod)).toBe("View only");
  });
});
