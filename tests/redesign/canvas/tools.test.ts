import { describe, expect, it } from "vitest";
import { zoomLabel } from "@/components/canvas/canvas-controls";
import { revisionLabel } from "@/components/canvas/live-revision";
import { alertTitle, selectAlert, simulateLabel } from "@/components/canvas/alert-strip";
import { isGimbalShortcut, isTypingTarget } from "@/components/canvas/gimbal-pill";
import { changeChipSummary } from "@/components/canvas/proposed-change-chip";
import { liveTargetsOf, runningDeploymentFor } from "@/components/canvas/use-live-targets";
import { SHARED_ITEM_ID } from "@/components/cost/running-cost-model";
import type { AlertEvent, ChangeItem, Changeset, Deployment, DeploymentStep } from "@/lib/domain/types";

describe("zoomLabel", () => {
  it("prints the live zoom as a whole percentage", () => {
    expect(zoomLabel(1)).toBe("100%");
    expect(zoomLabel(0.756)).toBe("76%");
    expect(zoomLabel(Number.NaN)).toBe("—");
    expect(zoomLabel(0)).toBe("—");
  });
});

describe("revisionLabel", () => {
  const revisions = [{ id: "rev_a", number: 1 }, { id: "rev_b", number: 2 }];
  it("names the deployed revision by number", () => {
    expect(revisionLabel("rev_b", revisions)).toBe("Revision 2");
  });
  it("is null when never deployed or unknown", () => {
    expect(revisionLabel(undefined, revisions)).toBeNull();
    expect(revisionLabel("rev_x", revisions)).toBeNull();
  });
});

const alert = (over: Partial<AlertEvent>): AlertEvent => ({
  id: "a1",
  ruleId: "r1",
  projectId: "p",
  environmentId: "env_prod",
  firedAt: "2026-12-01T10:00:00.000Z",
  summary: "api degraded in Production.",
  severity: "medium",
  detail: "",
  simulated: true,
  ...over,
});

describe("selectAlert", () => {
  it("is null when nothing fires", () => {
    expect(selectAlert([])).toBeNull();
    expect(selectAlert([alert({ resolvedAt: "2026-12-01T11:00:00.000Z" })])).toBeNull();
  });
  it("leads with the worst, then unacknowledged, then newest, and counts the rest", () => {
    const pick = selectAlert([
      alert({ id: "old-high", severity: "high", firedAt: "2026-12-01T09:00:00.000Z" }),
      alert({ id: "new-high-acked", severity: "high", acknowledgedAt: "x", firedAt: "2026-12-01T12:00:00.000Z" }),
      alert({ id: "low", severity: "low", firedAt: "2026-12-01T13:00:00.000Z" }),
    ]);
    expect(pick?.lead.id).toBe("old-high");
    expect(pick?.more).toBe(2);
  });
  it("ignores other environments", () => {
    expect(selectAlert([alert({ environmentId: "env_dev" })], "env_prod")).toBeNull();
  });
  it("titles from the evaluator's sentence", () => {
    expect(alertTitle(alert({}))).toBe("api degraded in Production");
  });
});

describe("simulateLabel", () => {
  it("names the service or falls back", () => {
    expect(simulateLabel("api")).toBe("Simulate api scaling");
    expect(simulateLabel(undefined)).toBe("Simulate a change");
    expect(simulateLabel("  ")).toBe("Simulate a change");
  });
});

describe("gimbal shortcut", () => {
  const ev = (over: Partial<Parameters<typeof isGimbalShortcut>[0]>) => ({
    key: "/",
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    target: { tagName: "DIV" } as unknown as EventTarget,
    ...over,
  });
  it("fires on a bare / outside text fields", () => {
    expect(isGimbalShortcut(ev({}))).toBe(true);
    expect(isGimbalShortcut(ev({ target: null }))).toBe(true);
  });
  it("ignores modifiers, other keys and typing targets", () => {
    expect(isGimbalShortcut(ev({ metaKey: true }))).toBe(false);
    expect(isGimbalShortcut(ev({ ctrlKey: true }))).toBe(false);
    expect(isGimbalShortcut(ev({ key: "f" }))).toBe(false);
    expect(isGimbalShortcut(ev({ defaultPrevented: true }))).toBe(false);
    expect(isGimbalShortcut(ev({ target: { tagName: "INPUT", type: "text" } as unknown as EventTarget }))).toBe(false);
    expect(isGimbalShortcut(ev({ target: { tagName: "TEXTAREA" } as unknown as EventTarget }))).toBe(false);
    expect(isGimbalShortcut(ev({ target: { tagName: "DIV", isContentEditable: true } as unknown as EventTarget }))).toBe(false);
  });
  it("treats checkboxes as non-typing", () => {
    expect(isTypingTarget({ tagName: "INPUT", type: "checkbox" } as unknown as EventTarget)).toBe(false);
  });
});

const item = (over: Partial<ChangeItem>): ChangeItem => ({
  op: "create",
  nodeType: "resource",
  nodeId: "storage",
  nodeName: "object storage",
  explanation: "",
  costDeltaUsd: 6,
  risk: "low",
  ...over,
});
const cs = (items: ChangeItem[], total: number, projected = 71): Changeset => ({
  items,
  totalCostDeltaUsd: total,
  projectedMonthlyUsd: projected,
  warnings: [],
});

describe("changeChipSummary", () => {
  it("is null when nothing is pending (the shared line alone is not a change)", () => {
    expect(changeChipSummary(undefined)).toBeNull();
    expect(changeChipSummary(cs([], 0))).toBeNull();
    expect(changeChipSummary(cs([item({ nodeId: SHARED_ITEM_ID, nodeType: "manifest" })], 2))).toBeNull();
  });
  it("one change → its title and the total delta, est.", () => {
    const s = changeChipSummary(cs([item({})], 6));
    expect(s).toMatchObject({ title: "Add object storage", count: 1, deltaUsd: 6, deltaLabel: "+$6/mo est." });
  });
  it("several → N proposed changes and the server total", () => {
    const s = changeChipSummary(
      cs([item({}), item({ op: "update", nodeType: "service", nodeId: "api", nodeName: "api", costDeltaUsd: 8 }), item({ nodeId: SHARED_ITEM_ID, nodeType: "manifest", costDeltaUsd: 3 })], 17, 82)
    );
    expect(s?.title).toBe("2 proposed changes");
    expect(s?.count).toBe(2);
    expect(s?.deltaLabel).toBe("+$17/mo est.");
  });
  it("prints a saving with a minus", () => {
    expect(changeChipSummary(cs([item({ op: "delete", costDeltaUsd: -6 })], -6, 59))?.deltaLabel).toBe("−$6/mo est.");
  });
});

const step = (over: Partial<DeploymentStep>): DeploymentStep => ({
  id: "s",
  seq: 1,
  phase: "provision",
  title: "",
  targetId: "",
  status: "pending",
  ...over,
});
const dep = (over: Partial<Deployment>): Deployment => ({
  id: "d1",
  projectId: "p",
  environmentId: "env_prod",
  revisionId: "rev",
  status: "applying",
  steps: [],
  outputs: [],
  changeSummary: "",
  estCostDeltaUsd: 0,
  actor: { kind: "human", id: "u", name: "U" } as unknown as Deployment["actor"],
  createdAt: "2026-12-01T10:00:00.000Z",
  ...over,
});

describe("live targets", () => {
  it("lists the targets of running steps, deduplicated", () => {
    const d = dep({
      steps: [
        step({ id: "a", seq: 2, status: "running", targetId: "db" }),
        step({ id: "b", seq: 1, status: "running", targetId: "api" }),
        step({ id: "c", seq: 3, status: "running", targetId: "api" }),
        step({ id: "d", seq: 4, status: "done", targetId: "web" }),
        step({ id: "e", seq: 5, status: "running", targetId: "" }),
      ],
    });
    expect(liveTargetsOf(d)).toEqual(["api", "db"]);
  });
  it("is empty when terminal, errored or absent", () => {
    const steps = [step({ status: "running", targetId: "api" })];
    expect(liveTargetsOf(dep({ status: "succeeded", steps }))).toEqual([]);
    expect(liveTargetsOf(dep({ error: "stuck", steps }))).toEqual([]);
    expect(liveTargetsOf(undefined)).toEqual([]);
  });
  it("picks the environment's running deployment, preferring the lease holder", () => {
    const list = [
      dep({ id: "old", createdAt: "2026-12-01T09:00:00.000Z" }),
      dep({ id: "new", createdAt: "2026-12-01T11:00:00.000Z" }),
      dep({ id: "done", status: "succeeded", createdAt: "2026-12-01T12:00:00.000Z" }),
      dep({ id: "other", environmentId: "env_dev" }),
      dep({ id: "waiting", status: "awaiting_approval", createdAt: "2026-12-01T13:00:00.000Z" }),
    ];
    expect(runningDeploymentFor(list, "env_prod")?.id).toBe("new");
    expect(runningDeploymentFor(list, "env_prod", "old")?.id).toBe("old");
    expect(runningDeploymentFor(list, "env_staging")).toBeUndefined();
    expect(runningDeploymentFor(list, undefined)).toBeUndefined();
  });
});
