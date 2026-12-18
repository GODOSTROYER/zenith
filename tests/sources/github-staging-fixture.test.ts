import { describe, expect, it } from "vitest";
import { githubStagingFixtureEnabled } from "@/lib/sources/github/staging-fixture-mode";
import {
  createGithubStagingFixture, GITHUB_FIXTURE_ADMIN, GITHUB_STAGING_FIXTURE, githubFixtureCommit, type FixturePush,
} from "@/lib/sources/github/staging-fixture";

const scope = GITHUB_STAGING_FIXTURE;
const admin = GITHUB_FIXTURE_ADMIN;
const editor = { workspaceId: scope.workspaceId, role: "editor" } as const;
const viewer = { workspaceId: scope.workspaceId, role: "viewer" } as const;
const outsider = { ...admin, workspaceId: "different-fixture" };
const at = "2026-12-18T05:30:00.000Z";
const retryAt = "2026-12-18T05:32:00.000Z";
const settings = { enabled: true, branch: scope.branch, environmentId: scope.environmentId, environmentClass: "staging" };
const makePush = (overrides: Partial<FixturePush> = {}): FixturePush => ({
  appId: scope.appId, installationId: scope.installationId, repositoryId: scope.repositoryId,
  deliveryId: "delivery-1", ref: `refs/heads/${scope.branch}`, commit: githubFixtureCommit(1), at,
  provenance: "verified-fixture", ...overrides,
});

const active = (approvalRequired = false) => {
  const simulation = createGithubStagingFixture({ approvalRequired });
  expect(simulation.beginAuthorization(admin)).toEqual({ ok: true, provenance: "local-fixture" });
  expect(simulation.setAutoDeploy(admin, settings)).toEqual({ ok: true, provenance: "local-fixture" });
  return simulation;
};

describe("offline GitHub staging fixture", () => {
  it("only exposes the fixture for an explicitly opted-in demo without live auth", () => {
    expect(githubStagingFixtureEnabled({ NODE_ENV: "test" })).toBe(false);
    expect(githubStagingFixtureEnabled({ ZENITH_DEMO_MODE: "true" })).toBe(false);
    expect(githubStagingFixtureEnabled({ ZENITH_DEMO_MODE: "0" })).toBe(false);
    expect(githubStagingFixtureEnabled({ ZENITH_DEMO_MODE: "1" })).toBe(true);
    expect(githubStagingFixtureEnabled({ ZENITH_DEMO_MODE: "1", NEXT_PUBLIC_SUPABASE_URL: "https://demo.invalid" })).toBe(false);
    expect(githubStagingFixtureEnabled({ ZENITH_DEMO_MODE: "1", NEXT_PUBLIC_SUPABASE_ANON_KEY: "fixture-key-not-used" })).toBe(false);
  });


  it("is off by default: workspace members can read, only the two-party fixture authority can authorize", () => {
    const simulation = createGithubStagingFixture();
    expect(simulation.installation(viewer)).toMatchObject({ active: false, repository: null, provenance: "local-fixture" });
    expect(simulation.installation(outsider)).toBeNull();
    expect(simulation.autoDeploy(editor)).toMatchObject({ enabled: false, branch: "pilot", environmentClass: "staging" });
    expect(simulation.autoDeploy(outsider)).toBeNull();
    expect(simulation.setAutoDeploy(admin, settings)).toEqual({ ok: false, reason: "install-first" });
    expect(simulation.beginAuthorization(editor)).toEqual({ ok: false, reason: "unauthorized" });
    expect(simulation.beginAuthorization({ ...admin, githubAppAdmin: false })).toEqual({ ok: false, reason: "unauthorized" });
    expect(createGithubStagingFixture({ appAvailable: false }).beginAuthorization(admin)).toEqual({ ok: false, reason: "app-unavailable" });
    simulation.beginAuthorization(admin);
    expect(simulation.installation(viewer)).toMatchObject({ active: true, repository: scope.repository });
    expect(simulation.receiveFixturePush(makePush())).toMatchObject({ delivery: { status: "skipped", attempts: [{ reason: "automation-off" }] } });
  });

  it.each([
    ["production class", { environmentClass: "production" }],
    ["unselected target", { environmentId: "other-staging" }],
    ["unselected branch", { branch: "main" }],
  ])("refuses %s even for admin before changing state", (_reason, override) => {
    const simulation = createGithubStagingFixture();
    simulation.beginAuthorization(admin);
    expect(simulation.setAutoDeploy(editor, settings)).toEqual({ ok: false, reason: "unauthorized" });
    expect(simulation.setAutoDeploy(admin, { ...settings, ...override })).toEqual({ ok: false, reason: "scope-mismatch" });
    expect(simulation.autoDeploy(admin)?.enabled).toBe(false);
  });

  it.each([
    ["app", { appId: 1 }, "scope-mismatch"],
    ["installation", { installationId: 2 }, "scope-mismatch"],
    ["repository", { repositoryId: 3 }, "scope-mismatch"],
    ["provenance", { provenance: "unverified-fixture" }, "unverified"],
    ["commit", { commit: "main" }, "invalid-event"],
  ] satisfies [string, Partial<FixturePush>, string][])("doesn't record a push with an unverified %s", (_kind, override, reason) => {
    const simulation = active();
    expect(simulation.receiveFixturePush(makePush(override))).toEqual({ ok: false, reason });
    expect(simulation.pushes(viewer)?.pushes).toEqual([]);
  });

  it("records exactly one pinned local staging intent across duplicate receipts and one SHA", () => {
    const simulation = active();
    const push = makePush();
    const expected = {
      ok: true, duplicate: false,
      delivery: { status: "delivered", intent: {
        provenance: "local-fixture", workspaceId: scope.workspaceId, projectId: scope.projectId,
        appId: scope.appId, installationId: scope.installationId, repositoryId: scope.repositoryId,
        ref: push.ref, commit: push.commit, environmentId: scope.environmentId, environmentClass: "staging", outcome: "would-queue",
      } },
    };
    expect(simulation.receiveFixturePush(push)).toMatchObject(expected);
    expect(simulation.receiveFixturePush(push)).toMatchObject({ ...expected, duplicate: true });
    expect(simulation.receiveFixturePush(makePush({ deliveryId: "another-id" }))).toMatchObject({
      ok: true, duplicate: false, delivery: { status: "skipped", attempts: [{ reason: "already-planned" }] },
    });
    expect(simulation.pushes(admin)?.pushes.filter(p => p.intent)).toHaveLength(1);
  });

  it("keeps existing approval requirements and never records a granted approval or a real deployment", () => {
    const simulation = active(true);
    expect(simulation.receiveFixturePush(makePush())).toMatchObject({
      delivery: { status: "delivered", intent: { environmentClass: "staging", outcome: "approval-required" } },
    });
    expect(simulation.delivery(editor, "delivery-1")?.message).toMatch(/nothing was approved or started/i);
  });

  it("logs skipped wrong branches, branch deletion, and stale deliveries, without intents", () => {
    const simulation = active();
    simulation.setFixtureBranchHead(githubFixtureCommit(2));
    for (const [i, overrides, reason] of [
      [1, { ref: "refs/heads/topic" }, "wrong-branch"],
      [2, { commit: null }, "branch-deleted"],
      [3, {}, "stale-head"],
    ] as const) {
      expect(simulation.receiveFixturePush(makePush({ ...overrides, deliveryId: `delivery-${i}` }))).toMatchObject({
        delivery: { status: "skipped", attempts: [{ reason }] },
      });
    }
    expect(simulation.pushes(editor)?.pushes.every(p => !p.intent)).toBe(true);
  });

  it("reads exact receipts with tenant isolation, stable cursor and filters, never inventing a record", () => {
    const simulation = active();
    simulation.receiveFixturePush(makePush());
    simulation.receiveFixturePush(makePush({ deliveryId: "delivery-2", ref: "refs/heads/other" }));
    const firstPage = simulation.pushes(viewer, { limit: 1 });
    expect(firstPage).toMatchObject({ nextCursor: 2, pushes: [{ deliveryId: "delivery-2" }] });
    expect(simulation.pushes(viewer, { cursor: firstPage?.nextCursor, limit: 1 })?.pushes.map(p => p.deliveryId)).toEqual(["delivery-1"]);
    expect(simulation.pushes(viewer, { status: "failed" })?.pushes).toHaveLength(0);
    expect(simulation.delivery(viewer, "missing")).toBeNull();
    expect(simulation.delivery(outsider, "delivery-2")).toBeNull();
    expect(simulation.pushes(outsider)).toBeNull();
  });

  it("can retry a current failed fixture push once, retaining the original failed attempt", () => {
    const simulation = active();
    simulation.receiveFixturePush(makePush(), { recorderUnavailable: true });
    expect(simulation.retryDelivery(viewer, "delivery-1", retryAt)).toEqual({ ok: false, reason: "unauthorized" });
    expect(simulation.retryDelivery(outsider, "delivery-1", retryAt)).toEqual({ ok: false, reason: "unauthorized" });
    expect(simulation.retryDelivery(editor, "delivery-1", retryAt)).toMatchObject({
      delivery: { status: "delivered", attempts: [{ at, status: "failed" }, { at: retryAt, status: "delivered" }] },
    });
    expect(simulation.retryDelivery(editor, "delivery-1", retryAt)).toEqual({ ok: false, reason: "not-retryable" });
  });

  it.each([
    ["a new branch head", (sim: ReturnType<typeof active>) => sim.setFixtureBranchHead(githubFixtureCommit(2)), "stale-head"],
    ["a disabled installation", (sim: ReturnType<typeof active>) => sim.suspendFixtureInstallation(), "installation-inactive"],
    ["an off switch", (sim: ReturnType<typeof active>) => sim.setAutoDeploy(admin, { ...settings, enabled: false }), "automation-off"],
  ] as const)("checks %s again on retry", (_why, change, reason) => {
    const simulation = active();
    simulation.receiveFixturePush(makePush(), { recorderUnavailable: true });
    change(simulation);
    expect(simulation.retryDelivery(admin, "delivery-1", retryAt)).toMatchObject({
      delivery: { status: "skipped", attempts: [{ status: "failed" }, { reason }] },
    });
    expect(simulation.delivery(admin, "delivery-1")?.intent).toBeUndefined();
  });
});
