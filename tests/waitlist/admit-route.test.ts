/**
 * The real route, operator check and file repository. Session and MFA step-up
 * are stubbed: this does not verify a live Supabase session or factor.
 */
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FileWaitlistRepository } from "@/lib/waitlist/file";

const mocks = vi.hoisted(() => ({
  user: null as { id: string; email: string; name: string } | null,
  stepUp: vi.fn(),
  repository: vi.fn(),
}));
vi.mock("@/lib/supabase/route", () => ({ sessionUserFromRequest: async () => mocks.user }));
vi.mock("@/lib/auth/mfa", () => ({ requireStepUp: mocks.stepUp }));
vi.mock("@/lib/waitlist/repository", () => ({ waitlistRepository: mocks.repository }));

const { GET, POST } = await import("@/app/api/admin/waitlist/access/route");

const ORIGIN = "https://zenith.test";
const person = (id: string, email: string) => ({ id, email, name: email });
const OPERATOR = person("11111111-1111-4111-8111-111111111111", "operator@example.com");
/** A platform ops admin and a workspace admin are not waitlist operators. */
const OPS_ADMIN = person("22222222-2222-4222-8222-222222222222", "ops@example.com");
const MEMBER = person("33333333-3333-4333-8333-333333333333", "member@example.com");

let directory: string;
let repository: FileWaitlistRepository;

const post = (body: unknown, origin = ORIGIN) => POST(new NextRequest(`${ORIGIN}/api/admin/waitlist/access`, {
  method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify(body),
}));
const get = () => GET(new NextRequest(`${ORIGIN}/api/admin/waitlist/access`));
const admit = (email: string, requestId: string = randomUUID(), action = "admit") => post({ action, email, requestId });

beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), "zenith-admit-route-"));
  repository = new FileWaitlistRepository(path.join(directory, "waitlist.sqlite"));
  mocks.repository.mockReset().mockResolvedValue(repository);
  mocks.stepUp.mockReset().mockResolvedValue({ aal: "aal2" });
  mocks.user = OPERATOR;
  vi.stubEnv("ZENITH_BETA_PROFILE", "aws-private");
  vi.stubEnv("ZENITH_WAITLIST_GATE_ENABLED", "1");
  vi.stubEnv("ZENITH_WAITLIST_ADMIN_IDS", OPERATOR.id);
  vi.stubEnv("ZENITH_OPS_ADMIN_IDS", OPS_ADMIN.id);
});
afterEach(() => {
  repository.close();
  rmSync(directory, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

describe("operator admission by email", () => {
  it("admits the exact canonical address and records the operator", async () => {
    const response = await admit("  Invited.Person@Example.TEST ");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ action: "admit", email: "invited.person@example.test", changed: true, replayed: false, inviteOnly: true });
    expect(await repository.admitted("invited.person@example.test")).toBe(true);
    // No provider-specific folding: a dot or plus variant is another address.
    for (const other of ["invitedperson@example.test", "invited.person+1@example.test"])
      expect(await repository.admitted(other)).toBe(false);
    expect(await (await get()).json()).toMatchObject({ events: [{ action: "admit", email: "invited.person@example.test", actorId: OPERATOR.id, changed: true }] });
    expect(mocks.stepUp).toHaveBeenCalledOnce();
  });

  it("is idempotent, and a replayed request never re-admits after a revocation", async () => {
    const requestId = randomUUID();
    expect(await (await admit("a@example.test", requestId)).json()).toMatchObject({ changed: true, replayed: false });
    expect(await (await admit("a@example.test", requestId)).json()).toMatchObject({ changed: true, replayed: true });
    expect(await (await admit("a@example.test")).json()).toMatchObject({ changed: false, replayed: false });
    expect((await repository.list({ limit: 10 })).total).toBe(1);

    expect(await (await admit("A@example.test", randomUUID(), "revoke")).json()).toMatchObject({ changed: true });
    expect(await repository.admitted("a@example.test")).toBe(false);
    expect(await (await admit("a@example.test", requestId)).json()).toMatchObject({ replayed: true });
    expect(await repository.admitted("a@example.test")).toBe(false);
    expect((await admit("b@example.test", requestId)).status).toBe(409);
  });

  it("revokes without returning the address to the approval queue, and admits it again on request", async () => {
    await admit("a@example.test");
    await admit("a@example.test", randomUUID(), "revoke");
    expect((await repository.preview({ mode: "all" }, OPERATOR.id)).count).toBe(0);
    expect(await (await admit("a@example.test", randomUUID(), "revoke")).json()).toMatchObject({ changed: false });
    expect(await (await admit("a@example.test")).json()).toMatchObject({ changed: true });
    expect(await repository.admitted("a@example.test")).toBe(true);
    expect((await repository.accessEvents({ limit: 10 })).map((event) => [event.action, event.changed]))
      .toEqual([["admit", true], ["revoke", false], ["revoke", true], ["admit", true]]);
  });

  it("admits a person already queued, keeping their answers", async () => {
    await repository.join({ email: "queued@example.test", name: "Queued", useCase: "Private projects" });
    await admit("queued@example.test");
    expect((await repository.list({ limit: 10 })).entries).toMatchObject([{ status: "admitted", name: "Queued", useCase: "Private projects", admittedBy: OPERATOR.id }]);
  });

  it.each([["anonymous", null, 401], ["ordinary ops admin", OPS_ADMIN, 403], ["workspace member", MEMBER, 403]] as const)(
    "refuses %s the same way for every address, without touching the list", async (_label, user, status) => {
      await repository.setAccess("admit", "known@example.test", OPERATOR.id, randomUUID());
      mocks.user = user;
      mocks.repository.mockClear();
      const answers = [];
      for (const email of ["known@example.test", "unknown@example.test", "not-an-email"]) {
        for (const action of ["admit", "revoke"]) {
          const response = await admit(email, randomUUID(), action);
          expect(response.status).toBe(status);
          answers.push(await response.text());
        }
      }
      expect(new Set(answers).size).toBe(1);
      expect((await get()).status).toBe(status);
      expect(mocks.repository).not.toHaveBeenCalled();
    });

  it("refuses a cross-origin request and input that is not one email address", async () => {
    expect((await post({ action: "admit", email: "a@example.test", requestId: randomUUID() }, "https://other.test")).status).toBe(403);
    for (const body of [{}, { action: "admit", email: "a@example.test" }, { action: "open", email: "a@example.test", requestId: randomUUID() },
      { action: "admit", email: "a@example.test, b@example.test", requestId: randomUUID() }, { action: "admit", email: "*@example.test x", requestId: randomUUID() },
      { action: "admit", email: "a@example.test", requestId: randomUUID(), open: true }])
      expect((await post(body)).status).toBe(400);
    expect((await repository.list({ limit: 10 })).total).toBe(0);
    expect((await repository.settings()).open).toBe(false);
  });
});
