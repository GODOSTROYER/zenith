/**
 * Overview cost figures come from the dated catalog for each environment's
 * provider and region, and simulated (Sandbox/LocalStack) spend is marked.
 */
import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ReactElement } from "react";
import type { CloudConnection, Manifest, Service } from "@/lib/domain/types";
import type { HomeProject as ProjectRow } from "@/lib/view/workspace-home-model";

process.env.ZENITH_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "zenith-overview-cost-"));

const { resetDb } = await import("@/lib/db/store");
const { estimateManifestCost } = await import("@/lib/cost/estimate");
const { monthlyCostUsd } = await import("@/lib/cost/pricing");
const { emptyManifest } = await import("@/lib/domain/types");
const OverviewPage = (await import("@/app/(product)/overview/page")).default;

const NOW = "2026-09-01T10:00:00.000Z";
const service = (id: string): Service => ({ id, name: id, kind: "web", source: { type: "image", image: `${id}:1` }, size: "small", replicas: 1, env: [], ownership: "managed" });
const deployed: Manifest = { ...emptyManifest(), services: [service("api")], resources: [{ id: "db", name: "db", kind: "postgres", config: {}, size: "small", ownership: "managed" }] };
const working: Manifest = { ...deployed, services: [service("api"), service("worker")] };
const connection = (id: string, provider: CloudConnection["provider"]): CloudConnection => ({ id, workspaceId: "ws", provider, label: id, region: "us-east-1", status: "healthy", grantedPermissions: [], createdAt: NOW });
const env = (id: string, klass: "staging" | "production", connectionId: string) => ({
  id, projectId: "p1", name: id, class: klass, connectionId, region: "us-east-1", deployedRevisionId: "r1",
  policies: { approvalRequired: false, allowStatefulDeletion: false }, baseDomain: "atlas.zenith.test", createdAt: NOW,
});

function find(node: unknown, pred: (el: ReactElement<Record<string, unknown>>) => boolean): ReactElement | undefined {
  if (Array.isArray(node)) {
    for (const c of node) { const hit = find(c, pred); if (hit) return hit; }
    return undefined;
  }
  if (!node || typeof node !== "object") return undefined;
  const el = node as ReactElement<Record<string, unknown>>;
  if (!el.props) return undefined;
  if (pred(el)) return el;
  return find(el.props.children, pred);
}

let rows: ProjectRow[] = [];
let tree: unknown;
const aws = { provider: "aws", region: "us-east-1", simulated: false };
const sim = { provider: "sandbox", region: "us-east-1", simulated: true };
const price = (m: Manifest, target: typeof aws, name: string, klass: "staging" | "production") =>
  estimateManifestCost(m, target, { envName: name, envClass: klass }).totalUsd;

beforeAll(async () => {
  resetDb({
    workspaces: [{ id: "ws", name: "Kepler Labs", slug: "kepler", createdAt: NOW }],
    projects: [{ id: "p1", workspaceId: "ws", name: "Atlas", slug: "atlas", workingManifest: working, createdAt: NOW, origin: { type: "blank" } }],
    revisions: [{ id: "r1", projectId: "p1", number: 1, manifest: deployed, message: "", author: { type: "user", id: "u1", name: "Ada" }, createdAt: NOW }],
    connections: [connection("c-sandbox", "sandbox"), connection("c-aws", "aws")],
    environments: [env("dev", "staging", "c-sandbox"), env("prod", "production", "c-aws")],
    deployments: [],
    findings: [],
  });
  tree = await OverviewPage();
  const grid = find(tree, (el) => "projects" in el.props);
  rows = (grid?.props as { projects?: ProjectRow[] } | undefined)?.projects ?? [];
});

describe("overview cost", () => {
  it("prices each environment from the catalog for its provider, not the flat table", () => {
    const prod = rows[0].environments.find(e=>e.id==="prod")!;
    const dev = rows[0].environments.find(e=>e.id==="dev")!;
    expect(prod.workingUsd).toBe(price(working, aws, "prod", "production"));
    expect(dev.workingUsd).toBe(price(working, sim, "dev", "staging"));
    expect(prod.workingUsd).not.toBe(monthlyCostUsd(working));
  });

  it("prices the working copy for the production environment and sums deployed cost", () => {
    expect(rows[0].workingUsd).toBe(price(working, aws, "prod", "production"));
    const expected = Math.round((price(deployed, aws, "prod", "production") + price(deployed, sim, "dev", "staging")) * 100) / 100;
    expect(rows[0].monthlyUsd).toBeCloseTo(expected, 2);
  });

  it("marks the simulated share of deployed cost as not billed", () => {
    expect(rows[0].simulatedUsd).toBeCloseTo(price(deployed, sim, "dev", "staging"),2);
    expect(rows[0].environments.find(e=>e.id==="dev")?.hosting.simulated).toBe(true);
    expect(rows[0].environments.find(e=>e.id==="prod")?.hosting.simulated).toBe(false);
  });
});
