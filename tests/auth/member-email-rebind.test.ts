/**
 * D5 / auth audit §3 H2 on the file store: a member row grants access by user
 * id only. A second account holding the same address gets neither the seat nor
 * the ownership; a legacy row bound to nobody becomes a pending invite, which
 * the holder of the address accepts while signed in — binding it to their id —
 * and which nobody else can accept or bootstrap around.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Invite, Member, Workspace } from "@/lib/domain/types";
import type { SessionUser } from "@/lib/auth/session";
import { tempDataDir } from "../_support/data-dir";

tempDataDir("zenith-member-rebind-");
process.env.ZENITH_STORE = "file";
vi.mock("@/lib/supabase/env", async (original) => ({
  ...(await original<typeof import("@/lib/supabase/env")>()),
  isSupabaseConfigured: () => true,
}));

const { db, resetDb } = await import("@/lib/db/store");
const { ensureMember, readInvites, workspaceOwnerId, LEGACY_REBIND_CREATOR } = await import("@/lib/server/membership");
const { workspacesFor } = await import("@/lib/server/workspace");
const { membershipsOf } = await import("@/lib/server/account");
const { mutateSharing, pendingInvitations } = await import("@/lib/server/workspace-sharing");

const WS = "ws-rebind";
const ALICE = "6f1c2c1e-1111-4a4a-8b8b-000000000001";
const BOB = "6f1c2c1e-1111-4a4a-8b8b-000000000002";
const MALLORY = "6f1c2c1e-1111-4a4a-8b8b-0000000000ff";
const AT = "2026-09-01T00:00:00.000Z";

const user = (id: string, email: string, name = id): SessionUser => ({ id, email, name });
const row = (id: string, email: string, role: Member["role"]): Member => ({ id, workspaceId: WS, name: id, email, role });
const ws = (ownerId?: string): Workspace => ({ id: WS, name: "Kepler Labs", slug: "kepler", createdAt: AT, ownerId });
const here = () => db().workspaces.find((w) => w.id === WS)!;

function seed(workspace: Workspace, members: Member[], invites: Invite[] = []) {
  resetDb({ workspaces: [workspace], members, settings: { invites } });
}

describe("a second account with the same email", () => {
  // Alice's row is bound (a UUID). She changed her address to alice@new and has
  // not signed in since, so the row still says alice@old. Mallory registers a
  // fresh account with alice@old.
  beforeEach(() =>
    seed(ws(ALICE), [row(ALICE, "alice@old.test", "admin"), row(BOB, "bob@zenith.test", "editor")])
  );

  it("gets neither the seat nor the ownership", () => {
    const outcome = ensureMember(user(MALLORY, "alice@old.test", "Mallory"));
    expect(outcome).toHaveProperty("denied");
    expect(db().members.map((m) => m.id).sort()).toEqual([ALICE, BOB].sort());
    expect(db().members.find((m) => m.id === ALICE)?.email).toBe("alice@old.test");
    expect(here().ownerId).toBe(ALICE);
    expect(workspaceOwnerId(here())).toBe(ALICE);
  });

  it("is not placed in the workspace, and account export/deletion does not reach Alice's row", () => {
    expect(workspacesFor(user(MALLORY, "alice@old.test"))).toEqual([]);
    expect(membershipsOf(user(MALLORY, "alice@old.test"))).toEqual([]);
  });

  it("does not turn a bound row into an offer it could accept", async () => {
    ensureMember(user(MALLORY, "alice@old.test", "Mallory"));
    expect(readInvites()).toEqual([]);
    expect(await pendingInvitations(user(MALLORY, "alice@old.test"))).toEqual([]);
  });

  it("cannot join through an invitation to the address Alice's row still holds", async () => {
    db().settings.invites = [{
      id: "inv-stale", workspaceId: WS, email: "alice@old.test", role: "viewer",
      createdBy: ALICE, createdAt: AT, expiresAt: new Date(Date.now() + 60_000).toISOString(),
    }];
    await expect(mutateSharing({ operation: "accept", inviteId: "inv-stale", actorId: MALLORY, actorEmail: "alice@old.test", actorName: "Mallory" }))
      .rejects.toMatchObject({ status: 409 });
    expect(db().members.some((m) => m.id === MALLORY)).toBe(false);
  });

  it("still lets Alice in by id, and syncs her confirmed new address onto the row", () => {
    const outcome = ensureMember(user(ALICE, "alice@new.test", "Alice"));
    if ("denied" in outcome) throw new Error(outcome.denied.message);
    expect(outcome.member).toMatchObject({ id: ALICE, email: "alice@new.test", role: "admin" });
    expect(here().ownerId).toBe(ALICE);
  });
});

describe("a legacy email-only row", () => {
  // The pre-id shape: a minted (non-UUID) id waiting for the email to sign in.
  beforeEach(() =>
    seed(ws("m-legacy-owner"), [row("m-legacy-owner", "Owner@Example.test", "admin"), row(BOB, "bob@zenith.test", "editor")])
  );

  it("becomes a pending invite instead of granting access, and ownership is not handed over", () => {
    const outcome = ensureMember(user(ALICE, "owner@example.test", "Alice"));
    if (!("denied" in outcome)) throw new Error("expected a denial");
    expect(outcome.denied.message).toMatch(/pending invitation to Kepler Labs/);
    expect(outcome.denied.fix).toContain("/invite?invite=");

    expect(db().members.map((m) => m.id)).toEqual([BOB]);
    const [invite] = readInvites();
    expect(invite).toMatchObject({
      workspaceId: WS, email: "owner@example.test", role: "admin", createdBy: LEGACY_REBIND_CREATOR,
    });
    expect(Date.parse(invite.expiresAt!)).toBeGreaterThan(Date.now() + 29 * 86_400_000);
    // No real admin remains: unowned, not owned by Bob or by the address.
    expect(here().ownerId).toBeUndefined();
    expect(workspaceOwnerId(here())).toBeUndefined();
    expect(workspacesFor(user(ALICE, "owner@example.test"))).toEqual([]);
  });

  it("is converted once: a second sign-in does not mint another offer", () => {
    ensureMember(user(ALICE, "owner@example.test"));
    ensureMember(user(ALICE, "owner@example.test"));
    expect(readInvites()).toHaveLength(1);
  });

  it("binds to the accepting user's id on re-accept, and only then can she own the workspace", async () => {
    ensureMember(user(ALICE, "owner@example.test", "Alice"));
    const [invite] = await pendingInvitations(user(ALICE, "owner@example.test"));
    expect(invite.workspaceName).toBe("Kepler Labs");

    const result = await mutateSharing({ operation: "accept", inviteId: invite.id, actorId: ALICE, actorEmail: "owner@example.test", actorName: "Alice" });
    expect(result.member).toMatchObject({ id: ALICE, role: "admin" });

    const outcome = ensureMember(user(ALICE, "owner@example.test", "Alice"));
    if ("denied" in outcome) throw new Error(outcome.denied.message);
    expect(outcome.member.id).toBe(ALICE);
    expect(here().ownerId).toBe(ALICE);
    expect(workspacesFor(user(ALICE, "owner@example.test")).map((w) => w.id)).toEqual([WS]);
  });

  it("cannot be accepted by a user signed in with another email", async () => {
    ensureMember(user(ALICE, "owner@example.test"));
    const [invite] = readInvites();
    await expect(mutateSharing({ operation: "accept", inviteId: invite.id, actorId: MALLORY, actorEmail: "mallory@example.test", actorName: "Mallory" }))
      .rejects.toMatchObject({ status: 404 });
    expect(db().members.map((m) => m.id)).toEqual([BOB]);
    expect(readInvites()[0].acceptedAt).toBeUndefined();
  });

  it("keeps ownership on a remaining real admin when one exists", () => {
    seed(ws("m-legacy"), [row("m-legacy", "legacy@example.test", "admin"), row(BOB, "bob@zenith.test", "admin")]);
    ensureMember(user(ALICE, "legacy@example.test"));
    expect(here().ownerId).toBe(BOB);
  });
});

describe("no bootstrap around a pending offer", () => {
  it("does not hand an emptied workspace to the next stranger as its first member", () => {
    seed(ws("m-legacy"), [row("m-legacy", "owner@example.test", "admin")]);
    ensureMember(user(ALICE, "owner@example.test"));
    expect(db().members).toEqual([]);
    const stranger = ensureMember(user(MALLORY, "mallory@example.test"));
    expect(stranger).toHaveProperty("denied");
    expect(db().members).toEqual([]);
  });

  it("placeholder self-heal does not promote an editor past a pending admin offer", () => {
    seed(ws(), [
      row("m-you", "you@kepler.dev", "admin"),
      row("m-legacy", "owner@example.test", "admin"),
      row(BOB, "bob@zenith.test", "editor"),
    ]);
    ensureMember(user(ALICE, "owner@example.test"));
    const bob = ensureMember(user(BOB, "bob@zenith.test", "Bob"));
    if ("denied" in bob) throw new Error(bob.denied.message);
    expect(bob.member.role).toBe("editor");
  });

  it("never converts or matches a placeholder row by its address", () => {
    seed(ws(), [row("m-you", "you@kepler.dev", "admin"), row(BOB, "bob@zenith.test", "admin")]);
    const outcome = ensureMember(user(MALLORY, "you@kepler.dev", "Mallory"));
    expect(outcome).toHaveProperty("denied");
    expect(readInvites()).toEqual([]);
    expect(db().members.some((m) => m.id === MALLORY)).toBe(false);
  });
});
