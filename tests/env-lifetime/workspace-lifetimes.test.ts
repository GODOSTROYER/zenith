import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { tempDataDir } from "../_support/data-dir";
tempDataDir("zenith-lifetimes-", { fast: true });
const { seed, ctx } = await import("../bridge/support");
const { db, q } = await import("@/lib/db/store");
const sweep = await import("@/lib/env-lifetime/sweep");
const { workspaceLifetimes } = await import("@/lib/env-lifetime/workspace-lifetimes");
const now = Date.parse("2026-12-25T08:00:00.000Z");
beforeEach(() => { vi.stubEnv("ZENITH_BETA_PROFILE", "aws-private"); seed(); q.environment(ctx.environmentId!)!.expiresAt = "2026-12-24T08:00:00.000Z"; });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

it("joins the open review to its environment and leaves other workspaces out", async () => {
  vi.spyOn(sweep, "openTeardownReviews").mockResolvedValue([{ id: "r", environmentId: ctx.environmentId!, projectId: ctx.projectId!, expiresAt: "x", openedAt: "2026-12-24T09:00:00.000Z" }]);
  expect(await workspaceLifetimes(ctx.workspaceId, now)).toEqual({ reviewsUnreadable: false, environments: { [ctx.environmentId!]: {
    state: "expired", at: "2026-12-24T08:00:00.000Z", text: "Expired 24 hours ago.", reviewOpenedAt: "2026-12-24T09:00:00.000Z", projectSlug: "bridge" } } });
  expect((await workspaceLifetimes("other", now)).environments).toEqual({});
});
it("says when reviews could not be read, and still shows expiry", async () => {
  vi.spyOn(sweep, "openTeardownReviews").mockRejectedValue(new Error("down"));
  expect(await workspaceLifetimes(ctx.workspaceId, now)).toMatchObject({ reviewsUnreadable: true, environments: { [ctx.environmentId!]: { state: "expired" } } });
});
it("covers AWS in the beta only", async () => {
  db().connections[0].provider = "sandbox";
  expect((await workspaceLifetimes(ctx.workspaceId, now)).environments).toEqual({});
  db().connections[0].provider = "aws"; vi.stubEnv("ZENITH_BETA_PROFILE", "off");
  expect((await workspaceLifetimes(ctx.workspaceId, now)).environments).toEqual({});
});
