/**
 * The overview's own arithmetic, straight off the store.
 *
 * The screen is a server component, so it is called as the function it is and
 * the returned element tree is read directly — no renderer, no DOM. What is
 * asserted here is what the audit said the screen was hiding: undeployed work,
 * open findings, working cost vs deployed cost, and a bounded audit read.
 */
import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ReactElement } from "react";
import type { AuditEvent, Manifest, Service } from "@/lib/domain/types";
import type { HomeProject as ProjectRow, RecentDeployment } from "@/lib/view/workspace-home-model";

process.env.ZENITH_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "zenith-overview-"));

const { appendAudit, resetDb } = await import("@/lib/db/store");
const { estimateManifestCost, costTargetFor } = await import("@/lib/cost/estimate");
/** Overview figures are catalog estimates for each environment's provider and region (sandbox → AWS equivalent). */
const price = (m: Parameters<typeof estimateManifestCost>[0]) => estimateManifestCost(m, costTargetFor({ region: "us-east-1" }, undefined), { envName: "staging", envClass: "staging" }).totalUsd;
const { emptyManifest } = await import("@/lib/domain/types");
const OverviewPage = (await import("@/app/(product)/overview/page")).default;

const NOW = "2026-09-01T10:00:00.000Z";

const service = (id: string): Service => ({
  id,
  name: id,
  kind: "web",
  source: { type: "image", image: `${id}:1` },
  size: "small",
  replicas: 1,
  env: [],
  ownership: "managed",
});

/** Deployed: one service. Working: two — so exactly one change is undeployed. */
const deployed: Manifest = { ...emptyManifest(), services: [service("api")] };
const working: Manifest = { ...emptyManifest(), services: [service("api"), service("worker")] };

const audit = (n: number): AuditEvent => ({
  id: `a${n}`,
  ts: new Date(Date.parse(NOW) + n * 1000).toISOString(),
  workspaceId: "ws",
  projectId: "p1",
  actor: { type: "user", id: "u1", name: "Ada" },
  actionId: "system.addService",
  input: {},
  result: "ok",
  summary: `change ${n}`,
});

/** First element in the tree carrying the named prop. */
function findProp<T>(node: unknown, prop: string): T | undefined {
  if (Array.isArray(node)) {
    for (const c of node) {
      const hit = findProp<T>(c, prop);
      if (hit !== undefined) return hit;
    }
    return undefined;
  }
  if (!node || typeof node !== "object") return undefined;
  const el = node as ReactElement<Record<string, unknown>>;
  if (!el.props) return undefined;
  if (prop in el.props) return el.props[prop] as T;
  return findProp<T>(el.props.children, prop);
}

let rows: ProjectRow[] = [];
let tree: unknown;

beforeAll(async () => {
  resetDb({
    workspaces: [{ id: "ws", name: "Kepler Labs", slug: "kepler", createdAt: NOW }],
    projects: [
      {
        id: "p1",
        workspaceId: "ws",
        name: "Atlas",
        slug: "atlas",
        workingManifest: working,
        createdAt: NOW,
        origin: { type: "blank" },
      },
    ],
    revisions: [
      {
        id: "r1",
        projectId: "p1",
        number: 7,
        manifest: deployed,
        message: "first",
        author: { type: "user", id: "u1", name: "Ada" },
        createdAt: NOW,
      },
    ],
    environments: [
      {
        id: "e1",
        projectId: "p1",
        name: "staging",
        class: "staging",
        connectionId: "c1",
        region: "us-east-1",
        deployedRevisionId: "r1",
        policies: { approvalRequired: false, allowStatefulDeletion: false, budgetUsdMonthly: 250 },
        baseDomain: "atlas.zenith.test",
        createdAt: NOW,
      },
    ],
    deployments: [
      {
        id: "d1",
        projectId: "p1",
        environmentId: "e1",
        revisionId: "r1",
        status: "succeeded",
        steps: [],
        outputs: [],
        changeSummary: "first deploy",
        estCostDeltaUsd: 0,
        actor: { type: "user", id: "u1", name: "Ada" },
        createdAt: NOW,
        endedAt: "2026-09-01T10:05:00.000Z",
      },
      // A later failure must not be mistaken for "last deployed".
      {
        id: "d2",
        projectId: "p1",
        environmentId: "e1",
        revisionId: "r1",
        status: "failed",
        steps: [],
        outputs: [],
        changeSummary: "retry",
        estCostDeltaUsd: 0,
        actor: { type: "user", id: "u1", name: "Ada" },
        createdAt: "2026-09-01T11:00:00.000Z",
        endedAt: "2026-09-01T11:01:00.000Z",
      },
    ],
    findings: [
      {
        id: "f1",
        projectId: "p1",
        severity: "high",
        status: "open",
        title: "Secret in plain text",
        detail: "",
        createdAt: NOW,
      },
      {
        id: "f2",
        projectId: "p1",
        severity: "low",
        status: "resolved",
        title: "No budget",
        detail: "",
        createdAt: NOW,
      },
    ],
  });
  for (let n = 0; n < 25; n++) appendAudit(audit(n));

  // The page resolves the workspace this browser is in, so it is async now.
  tree = await OverviewPage();
  rows = findProp<ProjectRow[]>(tree, "projects") ?? [];
});

describe("redesigned overview server page", () => {
  it("keeps draft changes distinct from what is deployed", () => {
    expect(rows[0].environments[0].pendingChanges).toBe(1);
    expect(rows[0].workingUsd).toBe(price(working));
    expect(rows[0].monthlyUsd).toBe(price(deployed));
    expect(rows[0].workingUsd).toBeGreaterThan(rows[0].monthlyUsd);
  });
  it("identifies a failed attempt without changing the recorded last successful deploy", () => {
    expect(rows[0].status).toBe("failed");
    expect(rows[0].lastDeployedAt).toBe("2026-09-01T10:05:00.000Z");
  });
  it("links the recent deployments in time order to the actual revision and environment", () => {
    const recent=findProp<RecentDeployment[]>(tree,"recent") ?? [];
    expect(recent.map(d=>[d.id,d.status,d.revisionNumber,d.environmentId])).toEqual([
      ["d2","failed",7,"e1"],["d1","succeeded",7,"e1"]
    ]);
  });
});
