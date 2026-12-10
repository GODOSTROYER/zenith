/**
 * Joining a workspace: who may, as what, and what a refusal says.
 *
 * Signing up is not joining. A real user joins only as that workspace's first
 * real member, with a bootstrap role on an unowned workspace, or by accepting
 * an invite that names their email. Owned workspaces use stored membership
 * roles so operator claims cannot undo a collaboration decision. Everyone else is refused by
 * name, with the admins who can invite them.
 *
 * A member row grants access by **user id only** (D5). An email is an address,
 * not a person: after an email change and re-registration, or an account
 * deletion, a different Supabase user can hold the address a row names. Rows
 * that would have matched by email alone used to be rebound to whoever signed
 * in — seat and workspace ownership included (auth audit §3 H2). Legacy rows
 * that were never bound to an auth user become pending invites instead
 * (`rebindLegacyRows`, and migration 0028 for PostgreSQL), which the holder of
 * the address accepts explicitly while signed in.
 *
 * Split out of `server/context.ts`, which re-exports everything here.
 */
import { db, isPostgres, save } from "@/lib/db/store";
import type { Invite, Member, Workspace } from "@/lib/domain/types";
import { membershipPolicy } from "@/lib/auth/policy";
import type { SessionUser } from "@/lib/auth/session";

/** Invites in the settings bag: the store's `Database` shape is a spine file. */
// TODO(ceiling): settings.invites; move to a Database column when the store gains one
export const readInvites = (): Invite[] => {
  const raw = db().settings.invites;
  return Array.isArray(raw) ? (raw as Invite[]) : [];
};

export const writeInvites = (invites: Invite[]): void => {
  db().settings.invites = invites;
  save();
};

/** Seeded stand-ins nobody can sign in as. They must never hold the admin seat. */
const PLACEHOLDER_EMAILS = new Set(["you@local", "you@kepler.dev"]);
const isPlaceholder = (m: Member): boolean =>
  !m.email || PLACEHOLDER_EMAILS.has(m.email.toLowerCase());

export const isLiveInvite = (invite: Invite, now = Date.now()): boolean =>
  !invite.acceptedAt && !invite.revokedAt &&
  (!invite.expiresAt || Date.parse(invite.expiresAt) > now);

/**
 * Every id `ensureMember` has ever written for a signed-in person is a Supabase
 * auth user id, which is a UUID. A row whose id is not one was created before
 * ids existed (seeded, or an early invite that stored a minted id and waited for
 * the email to sign in) and has never been bound to anybody. Only such rows are
 * converted: a UUID row is somebody's, even when its stored email is stale
 * (their confirmed email change syncs on their next sign-in), so it is left
 * alone and simply grants nothing to a different id.
 */
const AUTH_USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUnboundLegacyRow = (m: Member): boolean => !isPlaceholder(m) && !AUTH_USER_ID.test(m.id);

/** `createdBy` of the invites a legacy row became; the migration uses the same marker. */
export const LEGACY_REBIND_CREATOR = "zenith:legacy-member-rebind";
/**
 * Longer than a normal invite's seven days: the holder did not ask for this,
 * and when the row was a workspace's only admin nobody else can resend it.
 */
export const LEGACY_REBIND_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

/** A live offer is a seat somebody is entitled to claim, so the workspace is not up for grabs. */
const awaitingInvite = (workspaceId: string, role?: Member["role"]): boolean =>
  readInvites().some((i) => i.workspaceId === workspaceId && isLiveInvite(i) && (!role || i.role === role));

/**
 * Convert this address's never-bound legacy rows into pending invites (file
 * store; PostgreSQL does the same once, in migration 0028).
 *
 * Idempotent by construction: the row is removed as its invite is written, so a
 * second run finds nothing. Triggered by the sign-in of whoever holds the
 * address because that is the only person the offer is for; it cannot hurt
 * anyone else, since only rows bound to nobody are touched and accepting still
 * proves the address while signed in.
 *
 * Ownership is never handed over on an email. If the converted row was the
 * owner, ownership is re-frozen on the remaining real admins by the same
 * deterministic rule 0008 used (lowest id), i.e. on someone who is already an
 * admin; with no admin left the workspace stays unowned until the admin invite
 * is accepted, and only then does the legacy rule name the accepter. The
 * invite keeps the row's role, so the last admin seat is never dropped
 * without a pending offer standing in for it.
 */
export function rebindLegacyRows(user: SessionUser): Invite[] {
  if (isPostgres()) return [];
  const d = db();
  const email = user.email.trim().toLowerCase();
  if (!email) return [];
  const legacy = d.members.filter(
    (m) => m.id !== user.id && m.email.trim().toLowerCase() === email && isUnboundLegacyRow(m)
  );
  if (!legacy.length) return [];
  const now = new Date();
  const invites = readInvites();
  const created: Invite[] = [];
  for (const row of legacy) {
    const ws = d.workspaces.find((w) => w.id === row.workspaceId);
    const wasOwner = ws ? workspaceOwnerId(ws) === row.id : false;
    d.members.splice(d.members.indexOf(row), 1);
    if (ws && wasOwner) {
      ws.ownerId = undefined;
      ws.ownerId = workspaceOwnerId(ws);
    }
    // Already bound in this workspace under their real id: the legacy row was
    // a duplicate, and an offer would only shadow the live membership.
    if (d.members.some((m) => m.workspaceId === row.workspaceId && m.id === user.id)) continue;
    // The member row is the standing decision; an older live offer for the
    // same address must not leave two pending invites (the PG unique index
    // forbids it too), so it is revoked in favour of the row's role.
    for (const i of invites)
      if (i.workspaceId === row.workspaceId && i.email.toLowerCase() === email && isLiveInvite(i, now.getTime()))
        i.revokedAt = now.toISOString();
    const invite: Invite = {
      id: `inv_rebind_${row.workspaceId}_${row.id}`,
      workspaceId: row.workspaceId,
      email,
      role: row.role,
      createdBy: LEGACY_REBIND_CREATOR,
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + LEGACY_REBIND_LIFETIME_MS).toISOString(),
    };
    invites.push(invite);
    created.push(invite);
  }
  d.settings.invites = invites;
  save();
  return created;
}

/** Stable legacy choice, independent of the caller or member array order. */
export function workspaceOwnerId(workspace: Workspace): string | undefined {
  return workspace.ownerId ?? db().members
    .filter((member) => member.workspaceId === workspace.id && member.role === "admin" && !isPlaceholder(member))
    .map((member) => member.id).sort()[0];
}

export function ownedWorkspaces(userId: string): Workspace[] {
  return db().workspaces.filter((workspace) => workspaceOwnerId(workspace) === userId);
}

export interface MemberDenial {
  message: string;
  fix: string;
}

/**
 * Which workspace this user's sign-in is about, when the caller has not said.
 *
 * Order matters. An invite is checked **before** the first-real-member rule:
 * with two workspaces, someone invited to B must join B, not silently take the
 * admin seat of an empty A that happens to sort first.
 */
function joinTarget(user: SessionUser): Workspace | undefined {
  const d = db();
  const email = user.email.toLowerCase();
  // By id only (D5): a row naming this address but another id is not theirs.
  const held = d.members.find((m) => m.id === user.id);
  if (held) return d.workspaces.find((w) => w.id === held.workspaceId);

  const invite = !isPostgres() && readInvites().find((i) => !i.expiresAt && isLiveInvite(i) && i.email.toLowerCase() === email);
  const invited = invite && d.workspaces.find((w) => w.id === invite.workspaceId);
  if (invited) return invited;

  // Where the policy admits by membership or invite only, that is the whole
  // answer: no taking over an empty workspace, no install-wide role claim.
  const policy = membershipPolicy();
  // A pending invite is a seat somebody already holds a claim to — notably a
  // legacy admin row converted by `rebindLegacyRows` — so a workspace with one
  // is not empty, and a stranger cannot bootstrap into it.
  const empty = policy.emptyWorkspaceGrantsAdmin
    ? d.workspaces.find((w) => !d.members.some((m) => m.workspaceId === w.id && !isPlaceholder(m)) && !awaitingInvite(w.id))
    : undefined;
  if (empty) return empty;
  // Operator role claims only bootstrap an unowned installation; they never
  // overwrite collaboration permissions or pick between several workspaces.
  return policy.claimsGrantRoles && user.role && d.workspaces.length === 1 && !workspaceOwnerId(d.workspaces[0]) &&
    !awaitingInvite(d.workspaces[0].id)
    ? d.workspaces[0]
    : undefined;
}

/**
 * Upsert the signed-in user into a workspace's member list.
 *
 * Every rule below is scoped to one workspace: being admin of A grants nothing
 * in B.
 */
export function ensureMember(
  user: SessionUser,
  target?: Workspace
): { member: Member } | { denied: MemberDenial } {
  const d = db();
  const policy = membershipPolicy();
  // Before any lookup, so a converted row is an offer by the time we look.
  rebindLegacyRows(user);
  const ws = target ?? joinTarget(user);
  if (!ws)
    return {
      denied: d.workspaces.length
        ? denial(user, d.workspaces)
        : {
            message: "No workspace exists yet, so there is nothing to join.",
            fix: "Complete onboarding at /onboarding, or run `npm run seed`.",
          },
    };

  const mine = (): Member[] => d.members.filter((m) => m.workspaceId === ws.id);
  // Once a workspace has an owner, its collaboration decisions are the
  // authority. A stale operator claim must never undo removal or demotion.
  const claimsGrantRoles = policy.claimsGrantRoles && !workspaceOwnerId(ws) && !awaitingInvite(ws.id);
  const email = user.email.toLowerCase();
  // By id only (D5). This used to fall back to the email and then rewrite the
  // row's id — and the workspace's ownerId — to whoever signed in with it.
  let member = mine().find((m) => m.id === user.id);
  let dirty = false;

  // Freeze the legacy owner before a profile sync can rebind an invited id.
  if (member && !ws.ownerId && !isPostgres()) {
    ws.ownerId = workspaceOwnerId(ws);
    if (ws.ownerId) dirty = true;
  }

  if (member) {
    // The id already matches; only the display name follows the profile.
    // Nothing here ever changes `member.id` or `ws.ownerId`.
    if (member.name !== user.name) {
      member.name = user.name;
      dirty = true;
    }
    // A confirmed email change arrives as a claim on the first request after
    // the confirmation link is opened — `userFromClaims` reads it, and this is
    // the one place the stored copy follows. The member row is what every
    // member list, export and denial sentence reads, so it must not keep
    // showing the address the person no longer has. Pending invites are keyed
    // by the address they named and are deliberately untouched: an invite is a
    // standing offer to an email, not to a person.
    if (user.email && member.email !== user.email) {
      member.email = user.email;
      dirty = true;
    }
    // Where claims do not grant roles, one never rewrites a stored role
    // either: the member table is the only authority, so a demotion or a
    // removal sticks.
    if (claimsGrantRoles && user.role && member.role !== user.role && workspaceOwnerId(ws) !== member.id) {
      member.role = user.role;
      dirty = true;
    }
  } else {
    const role = (claimsGrantRoles ? user.role : undefined) ?? joinRole(ws.id, email);
    if (!role) return { denied: denial(user, [ws]) };
    member = { id: user.id, workspaceId: ws.id, name: user.name, email: user.email, role };
    d.members.push(member);
    dirty = true;
  }

  // Self-heal: a workspace whose only admin is a placeholder has, in practice,
  // no admin at all — every admin action is unreachable for everybody. The
  // first real user to sign in takes the seat, and the placeholder goes.
  // Not a takeover path: `member` was matched by id (or admitted by invite or
  // the first-member rule), a placeholder-addressed account is never promoted,
  // and a pending admin offer (a converted legacy admin) keeps the seat for
  // the person it names.
  const stale = mine().filter((m) => m !== member && isPlaceholder(m));
  if (stale.length) {
    if (
      !isPlaceholder(member) &&
      !mine().some((m) => !stale.includes(m) && m.role === "admin") &&
      !awaitingInvite(ws.id, "admin")
    )
      member.role = "admin";
    for (const p of stale) d.members.splice(d.members.indexOf(p), 1);
    dirty = true;
  }

  if (!ws.ownerId && !isPostgres()) {
    ws.ownerId = workspaceOwnerId(ws);
    if (ws.ownerId) dirty = true;
  }

  if (dirty) save();
  return { member };
}

/* ------------------------------- last admin ------------------------------- */

/**
 * True when this member is the only thing standing between us and no admin.
 *
 * A workspace with no admin is a workspace where members, budgets, policies
 * and connections can never be changed again by anybody, so both the member
 * routes and account deletion refuse to create one. Both read this, so there
 * is one rule rather than two that can drift.
 */
export const isLastAdmin = (member: Member): boolean =>
  member.role === "admin" &&
  !db().members.some(
    (m) => m.workspaceId === member.workspaceId && m.role === "admin" && m !== member
  );

/**
 * The workspaces this user is the sole admin of — the reason to refuse a
 * deletion, named so the refusal can say which one and where to fix it.
 */
export function soleAdminWorkspaces(userId: string): Workspace[] {
  const d = db();
  const out: Workspace[] = [];
  for (const member of d.members) {
    if (member.id !== userId || !isLastAdmin(member)) continue;
    const ws = d.workspaces.find((w) => w.id === member.workspaceId);
    if (ws) out.push(ws);
  }
  return out;
}

/** The role a never-seen user may join with, or undefined to refuse them. */
function joinRole(workspaceId: string, email: string): Member["role"] | undefined {
  const real = db().members.filter((m) => m.workspaceId === workspaceId && !isPlaceholder(m));
  // The first real user owns the workspace, where the policy says an empty one
  // is a seat at all. A pending offer means it is not empty (see joinTarget).
  if (real.length === 0 && membershipPolicy().emptyWorkspaceGrantsAdmin && !awaitingInvite(workspaceId)) return "admin";

  // PostgreSQL acceptance must use the locked RPC, never a stale snapshot write.
  if (isPostgres()) return undefined;
  const invites = readInvites();
  const invite = invites.find(
    (i) => i.workspaceId === workspaceId && !i.expiresAt && isLiveInvite(i) && i.email.toLowerCase() === email
  );
  if (!invite) return undefined;
  invite.acceptedAt = new Date().toISOString();
  writeInvites(invites);
  return invite.role;
}

/** Refused by name, naming the admins of the workspace(s) who could let them in. */
function denial(user: SessionUser, workspaces: Workspace[]): MemberDenial {
  const who = user.email || user.name;
  // A pending offer for this address (including a converted legacy row) is
  // the answer, not "ask an admin": accepting it while signed in binds the
  // seat to this account.
  const email = user.email.trim().toLowerCase();
  const offer = email && !isPostgres()
    ? readInvites().find((i) => isLiveInvite(i) && i.email.toLowerCase() === email && workspaces.some((w) => w.id === i.workspaceId))
    : undefined;
  const offered = offer && workspaces.find((w) => w.id === offer.workspaceId);
  if (offered)
    return {
      message: `${who} has a pending invitation to ${offered.name} that has not been accepted yet.`,
      fix: `Open /invite?invite=${encodeURIComponent(offer.id)} while signed in as ${who} and accept it.`,
    };
  // Naming the admins only works when there is one workspace to name them of:
  // handing a stranger every admin address on the server is not a fix.
  if (workspaces.length !== 1)
    return {
      message: `${who} is not a member of any of the ${workspaces.length} workspaces on this server.`,
      fix: `Ask an admin of the workspace you should be in to invite ${who} from Settings → Members.`,
    };
  const ws = workspaces[0];
  const admins = db().members.filter(
    (m) => m.workspaceId === ws.id && m.role === "admin" && !isPlaceholder(m)
  );
  return {
    message: `${who} is not a member of ${ws.name}.`,
    fix: admins.length
      ? `Ask ${admins.map((a) => `${a.name} (${a.email})`).join(" or ")} to invite ${who} from Settings → Members.`
      : membershipPolicy().deniedFix(user, ws),
  };
}
