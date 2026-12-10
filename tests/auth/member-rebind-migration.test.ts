/**
 * Migration 0030 against real SQL (PGlite): legacy member rows bound to nobody
 * become pending invitations, nothing bound to a real account is touched,
 * ownership is never handed over on an email, and re-running is a no-op.
 * The converted offer is then accepted through 0008's own sharing RPC, which
 * binds the seat to the accepting user's id and refuses a different address.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";

const sql = (file: string) => readFileSync(join(process.cwd(), "supabase/migrations", file), "utf8");
const ALICE = "6f1c2c1e-1111-4a4a-8b8b-000000000001";
const CAROL = "6f1c2c1e-1111-4a4a-8b8b-000000000003";
const MALLORY = "6f1c2c1e-1111-4a4a-8b8b-0000000000ff";

let db: PGlite;

async function member(ws: string, id: string, email: string, role: string) {
  await db.query(
    `insert into public.members (id, workspace_id, email, role, data) values ($1, $2, $3, $4, $5)`,
    [id, ws, email, role, JSON.stringify({ name: id })]
  );
}
async function workspace(ws: string, ownerId: string | null) {
  await db.query(
    `insert into public.workspaces (id, workspace_id, slug, name, owner_id) values ($1, $1, $1, $1, $2)`,
    [ws, ownerId]
  );
}
const rows = async <T>(text: string, params: unknown[] = []) => (await db.query<T>(text, params)).rows;
const migrate = () => db.exec(sql("0030_member_email_rebind_to_invites.sql"));
const accept = (ws: string, inviteId: string, id: string, email: string) =>
  rows<{ r: { member?: { id: string; role: string } } }>(
    `select public.zenith_workspace_sharing('accept', $1, $2, $3, 'Person', null, null, $4, null, null) as r`,
    [ws, id, email, inviteId]
  );

beforeEach(async () => {
  db = new PGlite();
  for (const role of ["service_role", "anon", "authenticated"]) await db.exec(`create role ${role} nologin`);
  // The tables 0030 and the sharing RPC touch, exactly as committed.
  await db.exec(sql("0001_system_of_record.sql"));
  await db.exec(sql("0008_workspace_ownership.sql"));
});

describe("0030 member email rebind", () => {
  it("turns a legacy email-only owner row into an admin invite and does not hand ownership to anyone by email", async () => {
    await workspace("ws-legacy", "m-legacy-owner");
    await member("ws-legacy", "m-legacy-owner", "Owner@Example.com", "admin");
    await member("ws-legacy", "m-legacy-viewer", "viewer@example.com", "viewer");
    await member("ws-legacy", ALICE, "alice@example.com", "editor");

    await migrate();

    expect((await rows<{ id: string }>(`select id from public.members order by id`)).map((r) => r.id)).toEqual([ALICE]);
    const invites = await rows<{ id: string; email: string; role: string; data: { createdBy: string }; expires_at: Date }>(
      `select id, email, role, data, expires_at from public.invites where accepted_at is null and revoked_at is null order by role`
    );
    expect(invites.map((i) => [i.id, i.email, i.role])).toEqual([
      ["inv_rebind_ws-legacy_m-legacy-owner", "owner@example.com", "admin"],
      ["inv_rebind_ws-legacy_m-legacy-viewer", "viewer@example.com", "viewer"],
    ]);
    expect(invites.every((i) => i.data.createdBy === "zenith:legacy-member-rebind")).toBe(true);
    expect(invites[0].expires_at.getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);
    // No real admin remains, so the workspace is unowned rather than owned by
    // the editor or by whoever next holds the owner's old address.
    expect(await rows(`select owner_id from public.workspaces`)).toEqual([{ owner_id: null }]);
  });

  it("re-freezes ownership on a remaining real admin, never on the converted address", async () => {
    await workspace("ws", "m-legacy");
    await member("ws", "m-legacy", "legacy@example.com", "admin");
    await member("ws", CAROL, "carol@example.com", "admin");
    await migrate();
    expect(await rows(`select owner_id from public.workspaces`)).toEqual([{ owner_id: CAROL }]);
  });

  it("leaves rows bound to an account, placeholders and duplicates of a bound row alone, and is idempotent", async () => {
    await workspace("ws", ALICE);
    // A UUID row whose stored email is stale is still Alice's: converting it
    // would offer her seat to whoever holds her old address.
    await member("ws", ALICE, "alice-old@example.com", "admin");
    await member("ws", "m-you", "you@kepler.dev", "admin");
    await member("ws", CAROL, "carol@example.com", "editor");
    await member("ws", "m-carol-legacy", "carol@example.com", "viewer");
    await db.query(
      `insert into public.invites (id, workspace_id, email, role, created_at, expires_at) values ('inv-old', 'ws', 'dave@example.com', 'viewer', now(), now() + interval '7 days')`
    );
    await member("ws", "m-dave", "dave@example.com", "editor");

    await migrate();
    const once = {
      members: await rows(`select id, role from public.members order by id`),
      invites: await rows(`select id, role, revoked_at is not null as revoked from public.invites order by id`),
      owner: await rows(`select owner_id from public.workspaces`),
    };
    expect(once.members).toEqual([
      { id: ALICE, role: "admin" },
      { id: CAROL, role: "editor" },
      { id: "m-you", role: "admin" },
    ]);
    // The older live offer for dave is revoked in favour of the row's role.
    expect(once.invites).toEqual([
      { id: "inv-old", role: "viewer", revoked: true },
      { id: "inv_rebind_ws_m-dave", role: "editor", revoked: false },
    ]);
    expect(once.owner).toEqual([{ owner_id: ALICE }]);

    await migrate();
    expect({
      members: await rows(`select id, role from public.members order by id`),
      invites: await rows(`select id, role, revoked_at is not null as revoked from public.invites order by id`),
      owner: await rows(`select owner_id from public.workspaces`),
    }).toEqual(once);
  });

  it("binds the converted seat to the accepting user's id, and refuses another address", async () => {
    await workspace("ws", "m-legacy");
    await member("ws", "m-legacy", "owner@example.com", "admin");
    await migrate();
    const inviteId = "inv_rebind_ws_m-legacy";

    await expect(accept("ws", inviteId, MALLORY, "mallory@example.com")).rejects.toThrow(/email address this invitation names/);

    const [{ r }] = await accept("ws", inviteId, ALICE, "owner@example.com");
    expect(r.member).toMatchObject({ id: ALICE, role: "admin" });
    expect(await rows(`select id, role from public.members`)).toEqual([{ id: ALICE, role: "admin" }]);
    // Ownership follows only from holding the admin seat under the lock:
    // the first sharing call by the new admin finds owner_id NULL and names her.
    await rows(`select public.zenith_workspace_sharing('invite', 'ws', $1, 'owner@example.com', 'A', null, 'viewer', null, 'x@example.com', 'inv-x')`, [ALICE]);
    expect(await rows(`select owner_id from public.workspaces`)).toEqual([{ owner_id: ALICE }]);
  });
});
