-- Legacy member rows bound to nobody become pending invitations (product
-- decision D5; auth audit §3 H2).
--
-- ## Why
--
-- Membership used to be resolved by user id OR lower(email)
-- (`src/lib/db/pg/core.ts` memberRowsFor, `src/lib/server/membership.ts`), and a
-- row found by email was then rewritten to the id of whoever signed in, together
-- with the workspace's ownership. An address is not a person: after an email
-- change and re-registration, or an account deletion, a DIFFERENT Supabase user
-- can hold the address a row names, and that user took the seat and the
-- workspace. Membership is now by user id only. This migration converts the rows
-- that only ever worked through the email match into explicit offers, which the
-- holder of the address accepts while signed in (`/invite`, the existing
-- `zenith_workspace_sharing('accept', …)` path from 0008). Accepting inserts a
-- member row under the accepting user's id; nothing is ever rebound by email.
--
-- ## Which rows
--
-- Every id the application has written for a signed-in person is a Supabase
-- auth user id, i.e. a UUID. A row whose id is NOT a UUID was created before
-- ids existed (seeded, or an early invitation that minted an id and waited for
-- the email to sign in) and has never been bound to an account. Those rows are
-- "email-only": converted here.
--
-- Deliberately NOT converted:
--   * UUID rows, even when no auth.users row (or one with another email) exists.
--     A stale email is the normal state of a member who changed address and has
--     not signed in since; converting it would lock them out and offer their
--     seat to whoever holds the OLD address. A UUID with no auth user (an account
--     deleted outside the app) grants nothing to anyone now that lookup is by
--     id; turning it into an offer would hand the seat to the address's next
--     holder, which is the takeover this migration exists to close. An admin
--     can remove such a row.
--   * Placeholder rows ('', you@local, you@kepler.dev). Nobody can sign in as
--     them and an offer to such an address would be claimable by whoever
--     registers it; the application's placeholder self-heal still handles them.
--   * The rule also needs no auth schema, so it applies unchanged on the bare
--     PostgreSQL CI lane (scripts/ci/apply-supabase-migrations.sh), and it is the
--     same rule the file store applies at sign-in (`isUnboundLegacyRow`).
--
-- ## What each converted row becomes
--
--   * A pending invitation for lower(btrim(email)) with the row's role, a
--     deterministic id ('inv_rebind_<workspace>_<member id>'), createdBy
--     'zenith:legacy-member-rebind' and a 30-day expiry (longer than the normal
--     seven days: the holder did not ask for this, and when the row was the only
--     admin nobody else can resend it). An older live offer for the same address
--     in that workspace is revoked first, because the member row is the standing
--     decision and 0008's unique index allows one pending offer per address.
--   * If the same address already has a UUID-bound row in that workspace the
--     legacy row was a duplicate: it is deleted and no offer is created.
--   * The last admin is never deleted without an admin offer standing in for it.
--
-- ## Ownership
--
-- Ownership is never transferred on an email. A workspace whose owner_id named
-- a converted (non-UUID) row is re-frozen on the remaining real admins by 0008's
-- deterministic rule (lowest id), i.e. on someone who is already an admin. With
-- no real admin left owner_id becomes NULL: the workspace is unowned until the
-- admin offer is accepted, after which the sharing RPC's own NULL-owner rule
-- (0008, under the workspace lock) names the accepting admin. Owner-only actions
-- are unavailable in between.
--
-- ## Idempotence
--
-- Converted rows are deleted in the same transaction that writes their offer,
-- so a second run selects nothing; the offer insert is also `on conflict do
-- nothing` on its deterministic id, and the ownership step only touches owners
-- that no longer name a member row.

do $$
declare
  v_uuid constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_now timestamptz := clock_timestamp();
  r record;
begin
  for r in
    select m.workspace_id, m.id, lower(btrim(m.email)) as email, m.role
    from public.members m
    where lower(btrim(m.email)) not in ('', 'you@local', 'you@kepler.dev')
      and m.id !~* v_uuid
    order by m.workspace_id, m.id
    for update
  loop
    if not exists (
      select 1 from public.members b
      where b.workspace_id = r.workspace_id and b.id <> r.id
        and lower(btrim(b.email)) = r.email and b.id ~* v_uuid
    ) then
      update public.invites set revoked_at = v_now, version = version + 1, updated_at = v_now
      where workspace_id = r.workspace_id and lower(email) = r.email
        and accepted_at is null and revoked_at is null;
      insert into public.invites (id, workspace_id, email, role, created_at, expires_at, data)
      values (
        'inv_rebind_' || r.workspace_id || '_' || r.id, r.workspace_id, r.email, r.role,
        v_now, v_now + interval '30 days',
        jsonb_build_object('createdBy', 'zenith:legacy-member-rebind', 'legacyMemberId', r.id)
      )
      on conflict (id) do nothing;
    end if;
    delete from public.members where workspace_id = r.workspace_id and id = r.id;
  end loop;

  update public.workspaces w
  set owner_id = (
        select m.id from public.members m
        where m.workspace_id = w.id and m.role = 'admin'
          and lower(btrim(m.email)) not in ('', 'you@local', 'you@kepler.dev')
        order by m.id limit 1
      ),
      version = version + 1,
      updated_at = v_now
  where w.owner_id is not null
    and w.owner_id !~* v_uuid
    and not exists (select 1 from public.members m where m.workspace_id = w.id and m.id = w.owner_id);
end;
$$;
