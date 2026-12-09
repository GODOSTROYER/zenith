/**
 * One figure for one choice: the placement candidate, the placement.apply
 * review, env.setTarget's plan and the deploy plan must agree (audit findings
 * 7 and 16), and the candidate must not carry the phantom aws/ap-south-1
 * baseline (finding 8). Seeded-style data: the atlas SaaS blueprint, a staging
 * environment on the Sandbox connection, a verified AWS connection (faked in
 * stored verification only; no cloud is contacted).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tempDataDir } from "../_support/data-dir";
import type { ActionContext } from "@/lib/actions/core";

tempDataDir("zenith-placement-deploy-");
const { db, resetDb } = await import("@/lib/db/store");
const { runAction } = await import("@/lib/actions/core");
await import("@/lib/actions/defs");
const { candidateSite } = await import("@/lib/actions/defs/placement");
const { placementReads, recommendPlacement } = await import("@/lib/placement/recommend");
const { changesetForAsync } = await import("@/lib/actions/defs/deploy");
const { setPlatformBrokerForTests } = await import("@/lib/capabilities/platform");
const { ids, makeHarness } = await import("../agent-v3/support");
const { blueprints } = await import("@/lib/blueprints");

const ctx: ActionContext = { workspaceId: ids.ws, projectId: ids.project, environmentId: ids.env, actor: { type: "user", id: "bob", name: "Bob" } };
/** The planner's "Working copy without an environment" comparison. */
const unscoped: ActionContext = { ...ctx, environmentId: undefined };
const constraints = { userRegions: ["europe"] };
const money = (text: string | undefined, pattern: RegExp): number => {
  const m = text?.match(pattern);
  if (!m) throw new Error(`No figure in: ${text}`);
  return Number(m[1].replace(/,/g, ""));
};

beforeEach(async () => {
  const h = await makeHarness();
  setPlatformBrokerForTests(h.broker);
  const manifest = blueprints.find((b) => b.id === "saas-standard")!.manifestFactory("atlas");
  resetDb({
    workspaces: [{ id: ids.ws, name: "Kepler", slug: "kepler", createdAt: "2026-09-30T00:00:00Z" }],
    members: [{ id: "bob", workspaceId: ids.ws, name: "Bob", email: "bob@example.test", role: "editor" }],
    projects: [{ id: ids.project, workspaceId: ids.ws, name: "Atlas", slug: "atlas", workingManifest: manifest, createdAt: "2026-09-30T00:00:00Z", origin: { type: "blueprint", blueprint: "saas-standard" } }],
    environments: [{ id: ids.env, projectId: ids.project, name: "staging", class: "staging", connectionId: "conn-sandbox", region: "local-1", baseDomain: "atlas.zenith.app",
      createdAt: "2026-09-30T00:00:00Z", policies: { approvalRequired: false, allowStatefulDeletion: false, budgetUsdMonthly: 120 } }],
    connections: [{ id: "conn-sandbox", workspaceId: ids.ws, provider: "sandbox", label: "Zenith Sandbox", region: "local-1", status: "healthy", grantedPermissions: [], createdAt: "2026-09-30T00:00:00Z" }],
  } as never);
  vi.spyOn(placementReads, "connections").mockResolvedValue([{ workspaceId: ids.ws, provider: "aws", verified: true }]);
});
afterEach(() => { vi.restoreAllMocks(); setPlatformBrokerForTests(null); });

describe("placement → environment target → deploy plan", () => {
  it("shows the same monthly figure at every step for aws/eu-west-1", async () => {
    const r = await recommendPlacement({ workspaceId: ids.ws, projectId: ids.project, constraints });
    const candidate = [r.result.chosen!, ...r.result.alternatives].find((c) => c.id === "single:aws:eu-west-1")!;
    expect(candidate).toBeDefined();
    expect(candidateSite(candidate)).toEqual({ provider: "aws", region: "eu-west-1" });
    const figure = candidate.cost.monthlyUsd;

    // 1. The review dialog for staging the manifest.
    const input = { projectId: ids.project, constraints, candidateId: candidate.id, expectedHash: r.manifestHash, expectedSeed: r.result.deterministicSeed, targetEnvironmentId: ids.env };
    const review = await runAction("placement.apply", unscoped, input, { mode: "plan" });
    expect(review.plan?.blocked).toBeUndefined();
    const reviewed = money(review.plan?.details[0], /^Estimated \$([\d,.]+)\/month on AWS eu-west-1 \(catalog [^,]+, prices as of \d{4}-\d{2}-\d{2}\); simulated: not billed\.$/);
    expect(Math.abs(reviewed - figure)).toBeLessThanOrEqual(0.01);
    // The delta is no longer the editor's flat V1 $0.00.
    const was = money(review.plan?.details[1], /priced at \$([\d,.]+)\/month today/);
    expect(review.plan?.costDeltaUsd).toBeCloseTo(reviewed - was, 2);
    expect(review.plan?.costDeltaUsd).not.toBe(0);
    expect(review.plan?.details.join(" ")).not.toMatch(/Projected monthly total/);
    const staged = await runAction("placement.apply", unscoped, input, { mode: "execute" });
    expect(staged.result?.ok).toBe(true);

    // 2. env.setTarget's plan, then its execution.
    const target = { environmentId: ids.env, provider: "aws", region: "eu-west-1", candidateId: candidate.id, catalogVersion: candidate.cost.catalogVersion, monthlyUsd: figure, managementMode: "zenith_managed" as const };
    const targetPlan = await runAction("env.setTarget", ctx, target, { mode: "plan" });
    expect(targetPlan.plan?.blocked).toBeUndefined();
    const planned = money(targetPlan.plan?.details[0], /priced for AWS eu-west-1: \$([\d,.]+)\/month/);
    expect(Math.abs(planned - figure)).toBeLessThanOrEqual(0.01);
    // The comparison figure agrees, so the plan does not need to explain a difference.
    expect(targetPlan.plan?.details.join(" ")).not.toMatch(/The placement comparison showed/);
    const set = await runAction("env.setTarget", ctx, target, { mode: "execute" });
    expect(set.result?.ok).toBe(true);
    expect(db().environments[0]).toMatchObject({ target: { provider: "aws", region: "eu-west-1" }, managementMode: "zenith_managed", connectionId: "conn-sandbox" });

    // 3. The deploy plan.
    const cs = await changesetForAsync(db().environments[0], db().projects[0]);
    expect(Math.abs(cs.projectedMonthlyUsd - figure)).toBeLessThanOrEqual(0.01);
    const deploy = await runAction("deploy.plan", ctx, {}, { mode: "plan" });
    const projected = money(deploy.plan?.details.find((d) => d.startsWith("Projected monthly cost")), /after this deploy: \$([\d,.]+)/);
    expect(Math.abs(projected - figure)).toBeLessThanOrEqual(0.01);
    expect(Math.abs((db().environments[0].target?.monthlyUsd ?? 0) - figure)).toBeLessThanOrEqual(0.01);
  });

  it("does not pin candidates to the phantom aws/ap-south-1 baseline", async () => {
    const r = await recommendPlacement({ workspaceId: ids.ws, projectId: ids.project, constraints });
    const eu = [r.result.chosen!, ...r.result.alternatives].find((c) => c.id === "single:aws:eu-west-1")!;
    const places = new Set(Object.values(eu.assignments).map((a) => `${a.provider}/${a.region}`));
    expect([...places]).toEqual(["aws/eu-west-1"]);
    // A sandbox environment is not a real location either.
    delete db().environments[0].policies.budgetUsdMonthly;
    const scoped = await recommendPlacement({ workspaceId: ids.ws, projectId: ids.project, environmentId: ids.env, constraints });
    expect(scoped.result.chosen).toBeDefined();
    for (const c of [scoped.result.chosen!, ...scoped.result.alternatives]) {
      const sites = Object.values(c.assignments);
      expect(sites.some((a) => a.provider === "sandbox")).toBe(false);
      if (!c.id.includes("ap-south-1")) expect(sites.some((a) => a.region === "ap-south-1")).toBe(false);
    }
    // An OCI-only discovery option no longer claims to need AWS.
    const discovery = await recommendPlacement({ workspaceId: ids.ws, projectId: ids.project, constraints, includeUnconnected: true });
    for (const c of discovery.unconnectedCandidates) if (c.id.startsWith("single:oci:")) expect(c.missingProviders).toEqual(["oci"]);
  });

  it("prices only the staged manifest when no environment is chosen, and refuses a foreign one", async () => {
    const r = await recommendPlacement({ workspaceId: ids.ws, projectId: ids.project, constraints });
    const base = { projectId: ids.project, constraints, candidateId: "single:aws:eu-west-1", expectedHash: r.manifestHash, expectedSeed: r.result.deterministicSeed };
    const plain = await runAction("placement.apply", unscoped, base, { mode: "plan" });
    expect(plain.plan?.details[0]).toMatch(/^Estimated \$[\d,.]+\/month on AWS eu-west-1 \(catalog/);
    expect(plain.plan?.details[0]).not.toMatch(/simulated/);
    expect(plain.plan?.costDeltaUsd).toBe(0);
    const foreign = await runAction("placement.apply", unscoped, { ...base, targetEnvironmentId: "env-elsewhere" }, { mode: "plan" });
    expect(foreign.plan?.blocked).toMatch(/environment of this project/);
  });
});
