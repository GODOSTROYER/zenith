/**
 * DELETE /api/account/sessions — "everywhere" has to mean both session systems.
 *
 * Hosted app sessions are opaque cookies this server issued; Supabase knows
 * nothing about them. Ending the identity without ending those would leave a
 * browser that keeps opening apps after it has been signed out, so the order is
 * part of the contract.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: null as { id: string; email: string; name: string } | null,
  order: [] as string[],
  ended: 2,
  signOutError: null as { message: string } | null,
  signOutScope: undefined as string | undefined,
}));

vi.mock("@/lib/server/request", () => ({
  route: (a: unknown, b?: unknown) => (typeof a === "function" ? a : b),
  currentRequest: () => ({ user: state.user }),
  intParam: () => 0,
}));

vi.mock("@/lib/hosted/access", () => ({
  terminateAppSessionsForSubject: (subject: string, reason: string) => {
    state.order.push(`sessions:${subject}:${reason}`);
    return state.ended;
  },
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      signOut: async (opts?: { scope?: string }) => {
        state.order.push("signOut");
        state.signOutScope = opts?.scope;
        return { error: state.signOutError };
      },
    },
  }),
}));

// The caller's verified session, and the revocation it must leave behind: GoTrue
// deleting the refresh tokens does not end access tokens already issued.
vi.mock("@/lib/supabase/route", () => ({
  sessionFromRequest: async () =>
    state.user ? { user: state.user, claims: { sub: state.user.id, session_id: "s-1", iat: 1, exp: 2 } } : null,
}));
vi.mock("@/lib/auth/session-revocation", () => ({
  recordSignOut: async (claims: { session_id: string }, options: { everySession: boolean }) => {
    state.order.push(`revoke:${claims.session_id}:${options.everySession ? "every-session" : "one"}`);
  },
}));

const { DELETE } = await import("@/app/api/account/sessions/route");
const run = () => (DELETE as unknown as (req: unknown) => Promise<{ appSessionsEnded: number }>)({});

beforeEach(() => {
  state.user = { id: "u-me", email: "me@example.com", name: "Mika" };
  state.order = [];
  state.ended = 2;
  state.signOutError = null;
  state.signOutScope = undefined;
});

describe("sign out everywhere", () => {
  it("ends the hosted app sessions before the identity, and globally", async () => {
    expect(await run()).toEqual({ appSessionsEnded: 2 });
    // Revoked after GoTrue answers, so a token refreshed meanwhile is covered too.
    expect(state.order).toEqual(["sessions:u-me:signed_out", "signOut", "revoke:s-1:every-session"]);
    expect(state.signOutScope).toBe("global");
  });

  it("says what did and did not end when the identity refuses", async () => {
    state.signOutError = { message: "network down" };
    await expect(run()).rejects.toMatchObject({
      status: 502,
      message: "Your other sessions were not all ended: network down",
    });
    // The local refusal is still recorded: it is the part this server can guarantee.
    expect(state.order).toContain("revoke:s-1:every-session");
  });

  it("refuses a caller with no account", async () => {
    state.user = null;
    await expect(run()).rejects.toMatchObject({ status: 401 });
    expect(state.order).toEqual([]);
  });
});
