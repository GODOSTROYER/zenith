import { describe, expect, it } from "vitest";
import { diffManifests } from "@/lib/domain/graph";
import type { Changeset } from "@/lib/domain/types";
import { asV1, type ManifestGraph } from "@/lib/view";
import {
  changeCountLabel,
  draftConnections,
  draftEditShortfall,
  draftEstimate,
  draftRows,
  draftServiceView,
  findNode,
  FLAT_TABLE_NOTE,
  isNewInDraft,
  liveRevisionLabel,
  nodeOp,
  nodeSubtitle,
  projectedAfterResize,
  removeModeFor,
  rowMoney,
  sizeApplies,
  sizeSpec,
  sizeUpdateAction,
} from "@/lib/view/plan-release-draft";
import { atlas, bind, res, svc } from "../view/fixtures";

const empty = (): ManifestGraph => ({ services: [], resources: [], routes: [], bindings: [] });
const diff = (deployed: ManifestGraph, working: ManifestGraph) => diffManifests(asV1(deployed), asV1(working));

describe("draftRows", () => {
  it("never-deployed environment: one row per node, connections and domains fold in, nodes first", () => {
    const working = atlas();
    const cs = diff(empty(), working);
    const rows = draftRows(cs, working);
    expect(rows.map((r) => r.nodeId)).toEqual(["web", "api", "worker", "pg", "cache"]);
    expect(rows.every((r) => r.kind === "node" && r.editable && r.op === "create" && r.opLabel === "New")).toBe(true);
    expect(changeCountLabel(rows.length)).toBe("5 changes");
  });

  it("subtitle uses real fields only: kind, image technology, tier, instances", () => {
    const working = atlas();
    const rows = draftRows(diff(empty(), working), working);
    const web = rows.find((r) => r.nodeId === "web")!;
    expect(web.subtitle).toBe("Website · Node.js · Small");
    expect(web.mark).toBe("nodejs");
    const api = rows.find((r) => r.nodeId === "api")!;
    expect(api.subtitle).toBe("API service · Python · Small · 3 instances");
    const worker = rows.find((r) => r.nodeId === "worker")!;
    expect(worker.subtitle).toBe("Background jobs · Small"); // git source: no framework invented
    expect(rows.find((r) => r.nodeId === "pg")!.subtitle).toBe("Database · PostgreSQL · Small");
    for (const r of rows) expect(r.subtitle).not.toMatch(/\bGB\b|Next\.js/);
  });

  it("prices rows from cost.perNodeMonthlyUsd when the changeset is priced for an environment", () => {
    const working = atlas();
    const cs: Changeset = { ...diff(empty(), working) };
    cs.cost = {
      basis: "catalog", provider: "aws", region: "us-east-1", simulated: true, label: "AWS list prices",
      currentMonthlyUsd: 0, sharedMonthlyUsd: 0, perNodeMonthlyUsd: { web: 74.58 },
    };
    const web = draftRows(cs, working).find((r) => r.nodeId === "web")!;
    expect(web.monthlyUsd).toBe(74.58);
    expect(rowMoney(web)).toBe("$74.58/mo est.");
    expect(draftRows(cs, working).find((r) => r.nodeId === "api")!.monthlyUsd).toBeNull();
  });

  it("a stand-alone connection gets its own non-editable row; a removal is a signed saving", () => {
    const deployed = atlas();
    const working = { ...deployed, services: deployed.services.filter((s) => s.id !== "worker"), bindings: [...deployed.bindings.filter((b) => b.from !== "worker"), bind("b9", "web", "cache", "cache")] };
    const rows = draftRows(diff(deployed, working), working);
    const removed = rows.find((r) => r.nodeId === "worker")!;
    expect(removed).toMatchObject({ kind: "node", op: "delete", opLabel: "Removed", signed: true, editable: true });
    expect(rowMoney(removed)).toMatch(/^−\$/);
    const conn = rows.find((r) => r.kind === "connection" && r.op === "create")!;
    expect(conn).toMatchObject({ title: "Connect web to cache", editable: false, monthlyUsd: null });
    expect(rows[0].kind).toBe("node");
  });

  it("empty changeset → no rows", () => {
    const m = atlas();
    expect(draftRows(diff(m, m), m)).toEqual([]);
    expect(changeCountLabel(1)).toBe("1 change");
  });
});

describe("draftConnections", () => {
  it("Connected only when the environment runs a revision that has the binding", () => {
    const deployed = atlas();
    const working = { ...deployed, bindings: [...deployed.bindings, bind("b9", "web", "cache", "cache")] };
    const cs = diff(deployed, working);
    const list = draftConnections(working, cs, true);
    expect(list.find((c) => c.id === "b4")).toMatchObject({ status: "connected", from: { name: "api" }, to: { name: "pg", mark: "postgres" } });
    expect(list.find((c) => c.id === "b9")!.status).toBe("in_draft");
    expect(list.find((c) => c.id === "b1")!.from).toMatchObject({ name: "atlas.zenith.app", mark: "web" });
    expect(draftConnections(working, cs, false).every((c) => c.status === "in_draft")).toBe(true);
  });
});

describe("draftEstimate / liveRevisionLabel", () => {
  it("live / draft changes / after with the cost label, Simulated flag", () => {
    const e = draftEstimate({
      projectedMonthlyUsd: 125, totalCostDeltaUsd: 60,
      cost: { basis: "catalog", provider: "sandbox", region: "x", simulated: true, label: "Sandbox list prices", currentMonthlyUsd: 65, sharedMonthlyUsd: 0, perNodeMonthlyUsd: {} },
    });
    expect(e).toMatchObject({ live: "$65/mo", change: "+$60/mo", after: "$125/mo", changeTone: "increase", simulated: true, note: "Sandbox list prices" });
    const flat = draftEstimate({ projectedMonthlyUsd: 10, totalCostDeltaUsd: 0 });
    expect(flat).toMatchObject({ live: "$10/mo", change: "$0/mo", changeTone: "neutral", simulated: false, note: FLAT_TABLE_NOTE });
  });

  it("names the live revision, or says it isn't deployed", () => {
    const revs = [{ id: "r3", number: 3 }, { id: "r2", number: 2 }];
    expect(liveRevisionLabel({ deployedRevisionId: "r3" }, revs)).toEqual({ deployed: true, label: "Revision 3 is live" });
    expect(liveRevisionLabel({}, revs)).toEqual({ deployed: false, label: "Not deployed yet" });
    expect(liveRevisionLabel(undefined, revs).deployed).toBe(false);
  });
});

describe("edit service", () => {
  it("size applies to managed nodes; static sites and external resources say why not", () => {
    const m: ManifestGraph = { ...empty(), services: [svc("site", { kind: "static" }), svc("web")], resources: [res("ext", "postgres", { ownership: "external" })] };
    expect(sizeApplies(findNode(m, "web")!)).toEqual({ applies: true });
    expect(sizeApplies(findNode(m, "site")!).applies).toBe(false);
    expect(sizeApplies(findNode(m, "ext")!).applies).toBe(false);
    expect(nodeSubtitle(m, findNode(m, "ext")!)).toBe("Database · PostgreSQL · External");
    expect(findNode(m, "nope")).toBeNull();
    expect(sizeSpec("small")).toBe("0.5 vCPU · 512 MB memory");
    expect(sizeSpec("performance")).toBe("2 vCPU · 4 GB memory");
  });

  it("save stages the real update action for the node type", () => {
    expect(sizeUpdateAction("service", "web", "standard", "p1")).toEqual({ actionId: "system.updateService", input: { projectId: "p1", serviceId: "web", size: "standard" } });
    expect(sizeUpdateAction("resource", "pg", "nano", "p1")).toEqual({ actionId: "system.updateResource", input: { projectId: "p1", resourceId: "pg", size: "nano" } });
  });

  it("remove is the real remove only when the node is new for every environment, else the revert stub", () => {
    const working = atlas();
    const prod = diff(empty(), working); // never deployed: all creates
    const staging = diff(working, working); // runs it already
    expect(isNewInDraft("web", { prod })).toBe(true);
    expect(isNewInDraft("web", { prod, staging })).toBe(false);
    expect(isNewInDraft("web", {})).toBe(false);
    expect(removeModeFor("web", "service", "create", { prod })).toEqual({ kind: "remove", actionId: "system.removeService", input: { serviceId: "web" } });
    expect(removeModeFor("pg", "resource", "create", { prod })).toMatchObject({ actionId: "system.removeResource", input: { resourceId: "pg" } });
    expect(removeModeFor("web", "service", "create", { prod, staging })).toEqual({ kind: "revert" });
    expect(removeModeFor("web", "service", "update", { prod })).toEqual({ kind: "revert" });
    expect(removeModeFor("web", "service", null, { prod })).toEqual({ kind: "none" });
    expect(nodeOp("web", prod)).toBe("create");
    expect(nodeOp("web", staging)).toBeNull();
    expect(nodeOp("b1", prod)).toBeNull(); // bindings are not nodes
  });

  it("after-resize estimate moves by the option difference; unchanged choice is unchanged", () => {
    const prices = [{ size: "small" as const, monthlyUsd: 7 }, { size: "standard" as const, monthlyUsd: 14 }];
    expect(projectedAfterResize(100, prices, "small", "small")).toBe(100);
    expect(projectedAfterResize(100, prices, "small", "standard")).toBe(107);
    expect(projectedAfterResize(100, undefined, "small", "standard")).toBe(100);
    expect(projectedAfterResize(100, prices, "small", "nano")).toBe(100);
  });

  it("role gating: viewers get the shortfall sentence; editors and admins none", () => {
    expect(draftEditShortfall("viewer")).toMatch(/needs the editor role and you are viewer/);
    expect(draftEditShortfall("editor")).toBeUndefined();
    expect(draftEditShortfall("admin")).toBeUndefined();
    expect(draftEditShortfall(null)).toBeUndefined();
  });

  it("state2 URL", () => {
    expect(draftServiceView("mx q")).toBe("draft/service/mx%20q");
  });
});
