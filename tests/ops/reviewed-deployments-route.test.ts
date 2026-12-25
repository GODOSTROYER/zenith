/** Who may use the reservation route, and what it accepts. The release rules run against real SQL in tests/bridge/reviewed-dispatch.test.ts. */
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/server/errors";

const OPERATOR = "0b9d4e1c-1111-4222-8333-444455556666";
const mocks = vi.hoisted(() => ({ session: vi.fn(), stepUp: vi.fn(), list: vi.fn(), release: vi.fn(), limits: vi.fn() }));
vi.mock("@/lib/supabase/route", () => ({ sessionUserFromRequest: mocks.session }));
vi.mock("@/lib/auth/mfa", async (original) => ({ ...(await original<typeof import("@/lib/auth/mfa")>()), requireStepUp: mocks.stepUp }));
vi.mock("@/lib/ops/reviewed-deployments", async (original) => ({ ...(await original<typeof import("@/lib/ops/reviewed-deployments")>()),
  listReservations: mocks.list, releaseReservation: mocks.release, changeLimits: mocks.limits }));
const route = await import("@/app/api/admin/ops/reviewed-deployments/route");

const ORIGIN = "http://zenith.test";
const call = (method: "GET" | "POST" | "PUT", body?: unknown, { query = "", origin = ORIGIN } = {}) => route[method](new NextRequest(`${ORIGIN}/api/admin/ops/reviewed-deployments${query}`,
  { method, headers: { origin, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
const release = { workspaceId: "ws_1", deploymentId: "dpl-1", note: "checked the account" };

beforeEach(() => {
  vi.stubEnv("ZENITH_OPS_ADMIN_IDS", OPERATOR);
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.session.mockResolvedValue({ id: OPERATOR });
});
afterEach(() => vi.unstubAllEnvs());

describe("/api/admin/ops/reviewed-deployments", () => {
  it("refuses an anonymous caller and a signed-in stranger on every method", async () => {
    for (const [session, status] of [[null, 401], [{ id: "someone-else" }, 403]] as const) {
      mocks.session.mockResolvedValue(session);
      for (const response of [await call("GET"), await call("POST", release), await call("PUT", { max_builds: 2, expectedVersion: 1 })]) expect(response.status).toBe(status);
    }
    expect([mocks.list, mocks.release, mocks.limits].every((mock) => mock.mock.calls.length === 0)).toBe(true);
  });

  it("writes only from the same origin and after step-up", async () => {
    expect((await call("POST", release, { origin: "http://elsewhere.test" })).status).toBe(403);
    mocks.stepUp.mockRejectedValue(new ApiError("Confirm it is you.", 403));
    expect((await call("POST", release)).status).toBe(403);
    expect((await call("PUT", { max_builds: 2, expectedVersion: 1 })).status).toBe(403);
    expect(mocks.release).not.toHaveBeenCalled();
    expect(mocks.limits).not.toHaveBeenCalled();
  });

  it("passes the operator's own id, never one from the body", async () => {
    mocks.release.mockResolvedValue({ workspaceId: "ws_1", deploymentId: "dpl-1", state: "released" });
    expect(await (await call("POST", release)).json()).toMatchObject({ reservation: { state: "released" } });
    expect(mocks.release).toHaveBeenCalledExactlyOnceWith(release, OPERATOR);
    expect((await call("POST", { ...release, actorId: "someone" })).status).toBe(400);
    mocks.limits.mockResolvedValue({ version: 2 });
    expect((await call("PUT", { max_builds: 2, expectedVersion: 1 })).status).toBe(200);
    expect(mocks.limits).toHaveBeenCalledExactlyOnceWith({ max_builds: 2, expectedVersion: 1 }, OPERATOR);
  });

  it("refuses a missing note, an empty change and an unknown limit, and passes a refusal through", async () => {
    expect((await call("POST", { ...release, note: " " })).status).toBe(400);
    expect((await call("PUT", { expectedVersion: 1 })).status).toBe(400);
    expect((await call("PUT", { max_everything: 9, expectedVersion: 1 })).status).toBe(400);
    expect((await call("PUT", { max_builds: -1, expectedVersion: 1 })).status).toBe(400);
    expect((await call("GET", undefined, { query: "?workspaceId=a%20b" })).status).toBe(400);
    mocks.release.mockRejectedValue(new ApiError("The deployment workflow is still running in Temporal, so nothing was released.", 409));
    expect((await call("POST", release)).status).toBe(409);
  });
});
