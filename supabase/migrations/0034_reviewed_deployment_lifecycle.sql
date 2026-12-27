-- 0034 — life cycle, quota and fencing for reviewed deployment reservations.
--
-- 0032 reserves a reviewed deployment atomically but leaves it `held` for ever.
-- This migration gives the same record a way out and one owner at a time:
--
--   held ──claim──▶ claimed ──start confirmed──▶ dispatched ──▶ settled
--     ▲               │  │                          │  ▲           ▲
--     └────wait───────┘  └──start unconfirmed──▶ uncertain ────────┤
--                                                    └─operator──▶ released
--   held / claimed (nothing started) ──▶ cancelled | released
--
-- * The deployment and revision ids derive from the review token, so every
--   retry of one review names the same deployment, and the platform operation
--   is proposed under an idempotency key built from that deployment id.
-- * A consumer works on a row only under a lease. Each claim raises `fence`;
--   every later write must present the fence it was given.
-- * Nothing may start before `authorize`, which re-reads the requester, the
--   connection, the target and the approval under row locks. Before it, the row
--   can be cancelled in one statement and the environment is free again. After
--   it, only the authoritative platform operation decides. Each consumer also
--   takes a newer fence in the platform store, which the operation's claim
--   checks, so an authorization is only ever withdrawn once nobody can use it.
-- * Quotas are counted inside the reservation transaction, behind one lock on
--   the limits row, so two reservations cannot both take the last slot.
-- * Every terminal row says why, and frees the environment in the same
--   transaction.
-- * An environment keeps its place in the limits from its first reservation
--   until its resources are proven gone. A deployment that never started gives
--   its place back at once; one that ran keeps it, whatever its outcome, until
--   a confirmed teardown (`zenith_free_deployment_place`).
--
-- The functions are the whole interface: the tables are readable by nobody else,
-- and only `service_role` may execute them. Re-runnable.

/* -------------------------------- the row --------------------------------- */

alter table public.reviewed_deployment_outbox
  add column if not exists kind text not null default 'deploy',
  add column if not exists operation_id text,
  add column if not exists requires_build boolean not null default false,
  add column if not exists cost_delta_usd numeric not null default 0,
  add column if not exists projected_monthly_usd numeric,
  add column if not exists approved_by text,
  add column if not exists approved_at timestamptz,
  add column if not exists lease_holder text,
  add column if not exists lease_until timestamptz,
  add column if not exists fence bigint not null default 0,
  add column if not exists attempts integer not null default 0,
  add column if not exists next_attempt_at timestamptz not null default clock_timestamp(),
  add column if not exists wait_reason text,
  add column if not exists start_authorized_at timestamptz,
  add column if not exists dispatched_at timestamptz,
  add column if not exists outcome text,
  add column if not exists reason text,
  add column if not exists ended_by text,
  add column if not exists ended_at timestamptz,
  add column if not exists operation_closed_at timestamptz,
  -- why an ended reservation no longer takes a place in the limits; null while its resources may exist
  add column if not exists resources_cleared text,
  -- what the review showed, as the locked rows had it; and the exact cloud target
  add column if not exists reviewed jsonb,
  add column if not exists reviewed_target jsonb,
  -- the platform ledger's latest teardown of the environment that had begun by then, by operation id
  add column if not exists last_teardown text,
  add column if not exists updated_at timestamptz not null default clock_timestamp();

alter table public.reviewed_deployment_outbox
  drop constraint if exists reviewed_deployment_outbox_state_check,
  drop constraint if exists reviewed_deployment_outbox_kind_check,
  drop constraint if exists reviewed_deployment_outbox_lifecycle_check,
  -- a rollback deploys a revision that an earlier reservation created
  drop constraint if exists reviewed_deployment_outbox_revision_id_key;
alter table public.reviewed_deployment_outbox
  add constraint reviewed_deployment_outbox_state_check
    check (state in ('held', 'claimed', 'dispatched', 'uncertain', 'settled', 'cancelled', 'released')),
  add constraint reviewed_deployment_outbox_kind_check check (kind in ('deploy', 'rollback')),
  add constraint reviewed_deployment_outbox_lifecycle_check check (
    (state in ('settled', 'cancelled', 'released')) = (ended_at is not null and reason is not null)
    and (state = 'settled') = (outcome is not null)
    and (outcome is null or outcome in ('succeeded', 'failed', 'cancelled'))
    and (state not in ('dispatched', 'uncertain') or (operation_id is not null and start_authorized_at is not null))
    and (state <> 'held' or start_authorized_at is null)
    and (state <> 'claimed' or (lease_holder is not null and lease_until is not null))
    and (approved_by is null) = (approved_at is null)
    and (resources_cleared is null or (resources_cleared in ('not_started', 'teardown') and ended_at is not null))
  );

-- One unfinished reservation per environment, whatever stage it is in.
drop index if exists public.reviewed_deployment_outbox_held_environment;
create unique index if not exists reviewed_deployment_outbox_open_environment
  on public.reviewed_deployment_outbox (environment_id)
  where state in ('held', 'claimed', 'dispatched', 'uncertain');
create unique index if not exists reviewed_deployment_outbox_deploy_revision
  on public.reviewed_deployment_outbox (revision_id) where kind = 'deploy';
create unique index if not exists reviewed_deployment_outbox_operation
  on public.reviewed_deployment_outbox (operation_id) where operation_id is not null;
create index if not exists reviewed_deployment_outbox_due
  on public.reviewed_deployment_outbox (next_attempt_at)
  where state in ('held', 'claimed', 'dispatched', 'uncertain');

/* --------------------------------- quota ---------------------------------- */

-- One row. Its lock is what makes "count, then reserve" a single step.
create table if not exists public.reviewed_deployment_limits (
  id integer primary key default 1 check (id = 1),
  max_workspaces integer not null default 3 check (max_workspaces between 0 and 100000),
  max_running_environments integer not null default 5 check (max_running_environments between 0 and 100000),
  max_running_environments_per_workspace integer not null default 2 check (max_running_environments_per_workspace between 0 and 100000),
  max_active_deployments integer not null default 5 check (max_active_deployments between 0 and 100000),
  max_active_deployments_per_workspace integer not null default 2 check (max_active_deployments_per_workspace between 0 and 100000),
  max_builds integer not null default 1 check (max_builds between 0 and 100000),
  max_builds_per_workspace integer not null default 1 check (max_builds_per_workspace between 0 and 100000),
  -- how long a reservation that never started may hold its environment
  hold_ttl_seconds integer not null default 86400 check (hold_ttl_seconds between 300 and 2592000),
  version bigint not null default 1,
  updated_by text not null default 'migration',
  updated_at timestamptz not null default clock_timestamp()
);
insert into public.reviewed_deployment_limits (id) values (1) on conflict (id) do nothing;

alter table public.reviewed_deployment_outbox enable row level security;
alter table public.reviewed_deployment_limits enable row level security;
revoke all on table public.reviewed_deployment_outbox from public, anon, authenticated, service_role;
revoke all on table public.reviewed_deployment_limits from public, anon, authenticated, service_role;

/* -------------------------------- internals ------------------------------- */

-- Every environment that takes a place in the limits: it runs on a real cloud, it
-- has an unfinished reservation, or a deployment ran there and nothing has proven
-- since that its resources are gone.
create or replace function public.zenith_reviewed_deployment_places()
returns table (environment_id text, workspace_id text)
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select v.id, v.workspace_id
    from public.environments v join public.connections c on c.id = v.connection_id
    where v.deployed_revision_id is not null and c.provider not in ('sandbox', 'localstack')
  union
  select o.environment_id, o.workspace_id from public.reviewed_deployment_outbox o where o.resources_cleared is null;
$$;

-- The first quota a new reservation would exceed, or null. The caller holds the
-- lock on the limits row. A stuck or uncertain reservation still counts.
create or replace function public.zenith_reviewed_deployment_quota(
  l public.reviewed_deployment_limits, w text, e text, needs_build boolean, reservation_kind text)
returns jsonb
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
declare
  open_all integer; open_ws integer; builds_all integer; builds_ws integer;
  env_all integer; env_ws integer; workspaces integer;
  verdict text; maximum integer;
begin
  -- Returning to an earlier revision takes no new place: the environment already
  -- runs. It is never refused for want of quota, so it may be a second build.
  if reservation_kind = 'rollback' then return null; end if;

  select count(*), count(*) filter (where o.workspace_id = w),
         count(*) filter (where o.requires_build), count(*) filter (where o.requires_build and o.workspace_id = w)
    into open_all, open_ws, builds_all, builds_ws
    from public.reviewed_deployment_outbox o
    where o.state in ('held', 'claimed', 'dispatched', 'uncertain');

  -- This environment's own place is not a new one.
  select count(*) filter (where o.environment_id <> e), count(*) filter (where o.environment_id <> e and o.workspace_id = w),
         count(distinct o.workspace_id) filter (where o.workspace_id <> w)
    into env_all, env_ws, workspaces from public.zenith_reviewed_deployment_places() o;

  if workspaces >= l.max_workspaces then verdict := 'workspaces'; maximum := l.max_workspaces;
  elsif env_ws >= l.max_running_environments_per_workspace then verdict := 'workspace_environments'; maximum := l.max_running_environments_per_workspace;
  elsif env_all >= l.max_running_environments then verdict := 'environments'; maximum := l.max_running_environments;
  elsif open_ws >= l.max_active_deployments_per_workspace then verdict := 'workspace_deployments'; maximum := l.max_active_deployments_per_workspace;
  elsif open_all >= l.max_active_deployments then verdict := 'deployments'; maximum := l.max_active_deployments;
  elsif needs_build and builds_ws >= l.max_builds_per_workspace then verdict := 'workspace_builds'; maximum := l.max_builds_per_workspace;
  elsif needs_build and builds_all >= l.max_builds then verdict := 'builds'; maximum := l.max_builds;
  end if;
  if verdict is null then return null; end if;
  return jsonb_build_object('outcome', 'quota_exceeded', 'limit', verdict, 'maximum', maximum);
end;
$$;

-- Everything a review shows about its target and the change itself. Stored at the
-- reservation and computed again before the start: any difference refuses it.
-- `approvalRequired` is left out because switching it on has its own answer.
create or replace function public.zenith_reviewed_deployment_facts(v public.environments, c public.connections, manifest jsonb)
returns jsonb
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select jsonb_build_object(
    'class', v.class, 'name', v.data->'name', 'region', v.data->'region', 'baseDomain', v.data->'baseDomain',
    'managementMode', v.data->'managementMode', 'target', v.data->'target',
    'policies', case when jsonb_typeof(v.data->'policies') = 'object' then (v.data->'policies') - 'approvalRequired' end,
    'connection', jsonb_build_object('id', c.id, 'provider', c.provider, 'region', c.data->'region', 'platformConnectionId', c.data->'platformConnectionId'),
    'manifest', encode(sha256(convert_to(manifest::text, 'UTF8')), 'hex'));
$$;

-- What a caller may know about one reservation.
create or replace function public.zenith_reviewed_deployment_view(o public.reviewed_deployment_outbox)
returns jsonb
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select jsonb_build_object(
    'workspaceId', o.workspace_id, 'projectId', o.project_id, 'environmentId', o.environment_id,
    'deploymentId', o.deployment_id, 'revisionId', o.revision_id, 'revisionNumber', o.revision_number,
    'previousRevisionId', o.previous_revision_id, 'kind', o.kind, 'state', o.state, 'fence', o.fence, 'attempts', o.attempts,
    'requestedBy', o.requested_by, 'connectionId', o.connection_id, 'operationId', o.operation_id,
    'requiresApproval', o.requires_approval, 'approvedBy', o.approved_by, 'requiresBuild', o.requires_build,
    'costDeltaUsd', o.cost_delta_usd, 'projectedMonthlyUsd', o.projected_monthly_usd,
    'startAuthorized', o.start_authorized_at is not null, 'waitReason', o.wait_reason,
    'reviewedTarget', o.reviewed_target, 'lastTeardown', o.last_teardown,
    'outcome', o.outcome, 'reason', o.reason, 'endedBy', o.ended_by, 'operationClosed', o.operation_closed_at is not null, 'resourcesCleared', o.resources_cleared,
    'deploymentStatus', (select d.status from public.deployments d where d.id = o.deployment_id),
    'createdAt', o.created_at, 'endedAt', o.ended_at);
$$;

-- Tell open screens that a project changed, exactly as a product flush does.
create or replace function public.zenith_touch_project(w text, p text)
returns void
language sql
set search_path = pg_catalog, pg_temp
as $$
  insert into public.workspace_versions as v (workspace_id, version, touched_projects, updated_at)
    values (w, 1, jsonb_build_array(p), clock_timestamp())
    on conflict (workspace_id) do update
      set version = v.version + 1, touched_projects = excluded.touched_projects, updated_at = excluded.updated_at;
$$;

-- Move an unfinished deployment between `planning` and `awaiting_approval`, with its event.
create or replace function public.zenith_mark_reviewed_deployment(o public.reviewed_deployment_outbox, next_status text)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  update public.deployments d set status = next_status, version = d.version + 1, updated_at = clock_timestamp()
    where d.id = o.deployment_id and d.status in ('planning', 'awaiting_approval') and d.status <> next_status;
  if not found then return; end if;
  insert into public.deployment_events (deployment_id, seq, workspace_id, ts, body)
    select o.deployment_id, coalesce(max(seq), -1) + 1, o.workspace_id, clock_timestamp(), jsonb_build_object('type', 'status', 'status', next_status)
      from public.deployment_events where deployment_id = o.deployment_id
    on conflict do nothing;
  perform public.zenith_touch_project(o.workspace_id, o.project_id);
end;
$$;

-- End one reservation: the receipt, the deployment record and the environment
-- move together. The caller holds the environment and outbox row locks. A
-- deployment the worker already finished keeps the worker's record.
create or replace function public.zenith_finish_reviewed_deployment(
  o public.reviewed_deployment_outbox, final_state text, final_outcome text, final_reason text, who text, message text)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  moment timestamptz := clock_timestamp();
  -- the instant as the product writes it
  stamp text := to_char(moment at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  final_status text := case when final_outcome = 'succeeded' then 'succeeded'
    when final_state = 'cancelled' or final_outcome = 'cancelled' then 'cancelled' else 'failed' end;
  changed integer;
begin
  update public.reviewed_deployment_outbox
    set state = final_state, outcome = final_outcome, reason = left(final_reason, 200), ended_by = left(who, 160), ended_at = moment,
        lease_holder = null, lease_until = null, wait_reason = null, updated_at = moment, fence = fence + 1,
        -- a cancellation, or an end before any authorized start, leaves nothing behind
        resources_cleared = case when final_state = 'cancelled' or start_authorized_at is null then 'not_started' end,
        operation_closed_at = case when final_state = 'settled' or attempts = 0 then moment else operation_closed_at end
    where deployment_id = o.deployment_id;

  update public.deployments d
    set status = final_status, ended_at = moment, version = d.version + 1, updated_at = moment,
        data = (d.data - 'guidedReviewHeld' - 'error')
          || case when final_status = 'succeeded' or message is null then '{}'::jsonb else jsonb_build_object('error', left(message, 1000)) end
          || jsonb_build_object('steps', coalesce((
               select jsonb_agg(case when final_status <> 'succeeded' and s->>'status' in ('pending', 'running')
                   then s || jsonb_build_object('status', case when s->>'status' = 'running' then 'failed' else 'skipped' end, 'endedAt', stamp)
                   else s end order by n)
               from jsonb_array_elements(case when jsonb_typeof(d.data->'steps') = 'array' then d.data->'steps' else '[]'::jsonb end) with ordinality as steps(s, n)), '[]'::jsonb))
    where d.id = o.deployment_id and d.status not in ('succeeded', 'failed', 'cancelled', 'rolled_back');
  get diagnostics changed = row_count;

  if changed = 1 then
    insert into public.deployment_events (deployment_id, seq, workspace_id, ts, body)
      select o.deployment_id, coalesce(max(seq), -1) + 1, o.workspace_id, moment, jsonb_build_object('type', 'status', 'status', final_status)
        from public.deployment_events where deployment_id = o.deployment_id
      on conflict do nothing;
    if final_status = 'succeeded' then
      update public.revisions r
        set data = jsonb_set(r.data, '{deployedTo}', coalesce(r.data->'deployedTo', '[]'::jsonb) || to_jsonb(o.environment_id)),
            version = r.version + 1, updated_at = moment
        where r.id = o.revision_id and not coalesce(r.data->'deployedTo', '[]'::jsonb) ? o.environment_id;
    end if;
  end if;

  update public.environments v
    set active_deployment_id = null, version = v.version + 1, updated_at = moment,
        deployed_revision_id = case when changed = 1 and final_status = 'succeeded' then o.revision_id else v.deployed_revision_id end
    where v.id = o.environment_id and v.active_deployment_id = o.deployment_id;

  perform public.zenith_touch_project(o.workspace_id, o.project_id);
end;
$$;

/* --------------------------------- reserve -------------------------------- */

create or replace function public.zenith_hold_reviewed_deployment(p_request jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  w text := p_request->>'workspaceId';
  p text := p_request->>'projectId';
  e text := p_request->>'environmentId';
  a text := p_request->>'actorId';
  token text := p_request->>'reviewedToken';
  reservation_kind text := coalesce(p_request->>'kind', 'deploy');
  target jsonb := nullif(p_request->'reviewedTarget', 'null'::jsonb);
  witness jsonb := p_request->'witness';
  member public.members%rowtype;
  conn public.connections%rowtype;
  project public.projects%rowtype;
  environment public.environments%rowtype;
  held public.reviewed_deployment_outbox%rowtype;
  limits public.reviewed_deployment_limits%rowtype;
  manifest jsonb;
  author jsonb;
  revision text;
  deployment text;
  identity text;
  rev_no integer;
  created timestamptz;
  estimate numeric;
  projected numeric;
  approval_required boolean;
  needs_build boolean;
  refusal jsonb;
  summary text;
begin
  if jsonb_typeof(p_request) is distinct from 'object'
     or coalesce(length(w), 0) not between 1 and 160
     or coalesce(length(p), 0) not between 1 and 160
     or coalesce(length(e), 0) not between 1 and 160
     or coalesce(length(a), 0) not between 1 and 160
     or reservation_kind not in ('deploy', 'rollback')
     or (reservation_kind = 'rollback') <> (coalesce(length(p_request->>'revisionId'), 0) between 1 and 160)
     or coalesce(token, '') !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('outcome', 'invalid_input');
  end if;

  -- Lock in the product store's regular write order: member, connection,
  -- project, environment, then the limits row. Hold membership until the commit.
  select * into member from public.members where workspace_id = w and id = a for share;
  if not found or member.role not in ('admin', 'editor') then
    return jsonb_build_object('outcome', 'denied');
  end if;

  if jsonb_typeof(witness) = 'object' then
    select * into conn from public.connections where workspace_id = w and id = witness->>'connectionId' for share;
  end if;

  select * into project from public.projects where workspace_id = w and id = p for update;
  if not found then return jsonb_build_object('outcome', 'denied'); end if;
  select * into environment from public.environments where workspace_id = w and project_id = p and id = e for update;
  if not found then return jsonb_build_object('outcome', 'denied'); end if;

  -- The receipt, not a process timeout, answers a repeat. Read it before
  -- checking the old row versions: our own reservation advances the env version.
  select * into held from public.reviewed_deployment_outbox
    where workspace_id = w and project_id = p and environment_id = e and review_token = token;
  if found then
    if held.requested_by is distinct from a then return jsonb_build_object('outcome', 'environment_busy'); end if;
    return jsonb_build_object('outcome', 'held', 'replayed', true, 'state', held.state,
      'revisionId', held.revision_id, 'revisionNumber', held.revision_number, 'deploymentId', held.deployment_id);
  end if;

  -- A caller can look up their previous request with no current snapshot. If
  -- there was no receipt, this path doesn't acquire a writer or create a row.
  if jsonb_typeof(witness) is distinct from 'object' then
    return jsonb_build_object('outcome', 'stale_review');
  end if;
  if environment.active_deployment_id is not null or exists (
    select 1 from public.reviewed_deployment_outbox
      where environment_id = e and state in ('held', 'claimed', 'dispatched', 'uncertain')
  ) or exists (
    select 1 from public.deployments
      where workspace_id = w and environment_id = e
      and status in ('planning', 'awaiting_approval', 'applying', 'verifying', 'rolling_back')
  ) then
    return jsonb_build_object('outcome', 'environment_busy');
  end if;
  if project.version::text is distinct from witness->>'projectVersion'
     or environment.version::text is distinct from witness->>'environmentVersion'
     or conn.version::text is distinct from witness->>'connectionVersion'
     or environment.connection_id is distinct from witness->>'connectionId'
     or environment.deployed_revision_id is distinct from witness->>'previousRevisionId' then
    return jsonb_build_object('outcome', 'stale_review');
  end if;

  if conn.id is null or conn.provider is distinct from 'aws' or conn.status is distinct from 'healthy'
     or coalesce(length(conn.data->>'platformConnectionId'), 0) not between 1 and 160
     or conn.data->>'revokedAt' is not null
     or environment.data->>'managementMode' is distinct from 'zenith_managed'
     or coalesce(environment.data#>>'{target,provider}', 'aws') <> 'aws'
     or jsonb_typeof(environment.data#>'{policies,approvalRequired}') is distinct from 'boolean' then
    return jsonb_build_object('outcome', 'target_unavailable');
  end if;
  -- An expired environment, or one whose AWS inventory is unknown, takes no new deployment. Rollback is not refused.
  if reservation_kind = 'deploy' and public.zenith_environment_start_block(w, e) is not null then
    return jsonb_build_object('outcome', 'start_blocked', 'reason', public.zenith_environment_start_block(w, e));
  end if;

  -- The reviewed cloud target must be the one these locked rows point at.
  if target is not null and (jsonb_typeof(target) <> 'object' or target->>'workspaceId' is distinct from w
     or target->>'projectId' is distinct from p or target->>'environmentId' is distinct from e
     or target->>'connectionId' is distinct from conn.data->>'platformConnectionId'
     or target->>'region' is distinct from environment.data->>'region') then
    return jsonb_build_object('outcome', 'stale_review');
  end if;

  if reservation_kind = 'rollback' then
    revision := p_request->>'revisionId';
    select r.number, m.manifest into rev_no, manifest
      from public.revisions r join public.revision_manifests m on m.revision_id = r.id and m.workspace_id = r.workspace_id
      where r.workspace_id = w and r.project_id = p and r.id = revision;
    if not found then return jsonb_build_object('outcome', 'denied'); end if;
    if environment.deployed_revision_id is null or environment.deployed_revision_id = revision then
      return jsonb_build_object('outcome', 'stale_review');
    end if;
  else
    manifest := project.data->'workingManifest';
  end if;
  if jsonb_typeof(manifest) is distinct from 'object' or manifest->>'version' not in ('1', '2')
     or manifest->>'version' is null or jsonb_typeof(witness->'estimatedCostDeltaUsd') is distinct from 'number' then
    return jsonb_build_object('outcome', 'invalid_input');
  end if;
  estimate := (witness->>'estimatedCostDeltaUsd')::numeric;
  if jsonb_typeof(witness->'projectedMonthlyUsd') = 'number' then projected := (witness->>'projectedMonthlyUsd')::numeric; end if;
  if abs(estimate) > 1000000000 or abs(coalesce(projected, 0)) > 1000000000 then return jsonb_build_object('outcome', 'invalid_input'); end if;
  approval_required := (environment.data#>>'{policies,approvalRequired}')::boolean;
  needs_build := jsonb_typeof(manifest->'services') = 'array' and exists (
    select 1 from jsonb_array_elements(manifest->'services') s
      where s->>'ownership' = 'managed' and s#>>'{source,type}' = 'git');

  -- Every new reservation passes this lock, so the counts below cannot move
  -- before this transaction ends. Nothing has been written yet.
  select * into limits from public.reviewed_deployment_limits where id = 1 for update;
  if not found then return jsonb_build_object('outcome', 'unavailable'); end if;
  refusal := public.zenith_reviewed_deployment_quota(limits, w, e, needs_build, reservation_kind);
  if refusal is not null then return refusal; end if;

  created := clock_timestamp();
  author := jsonb_build_object('type', 'user', 'id', a, 'name', left(coalesce(nullif(member.data->>'name', ''), 'Workspace member'), 160));
  -- The same canonical form as reviewedRevisionId() in the product.
  identity := encode(sha256(convert_to(
    '[' || to_json(w)::text || ',' || to_json(p)::text || ',' || to_json(e)::text || ',' || to_json(token)::text || ']', 'UTF8')), 'hex');
  deployment := 'dpl-' || identity;
  summary := left(coalesce(nullif(btrim(p_request->>'changeSummary'), ''),
    case when reservation_kind = 'rollback' then 'Roll back to r' || rev_no else 'Reviewed AWS deployment' end), 300);

  if reservation_kind = 'deploy' then
    revision := 'rvw-' || identity;
    select coalesce(max(number), 0) + 1 into rev_no from public.revisions where workspace_id = w and project_id = p;
    insert into public.revisions (id, workspace_id, project_id, number, created_at, data)
      values (revision, w, p, rev_no, created, jsonb_build_object(
        'message', left(coalesce(nullif(btrim(p_request->>'message'), ''), summary), 500), 'author', author));
    -- Write the locked product row's manifest, not a JSON document from the caller.
    insert into public.revision_manifests (revision_id, workspace_id, manifest)
      values (revision, w, manifest);
  end if;
  insert into public.deployments (id, workspace_id, project_id, environment_id, revision_id, status, created_at, data)
    values (deployment, w, p, e, revision, 'planning', created,
      jsonb_strip_nulls(jsonb_build_object('executor', 'workflow', 'guidedReviewHeld', true, 'previousRevisionId', environment.deployed_revision_id,
        'actor', author, 'steps', '[]'::jsonb, 'outputs', '[]'::jsonb,
        'changeSummary', summary, 'estCostDeltaUsd', estimate)));
  update public.environments
    set active_deployment_id = deployment, version = version + 1, updated_at = created
    where workspace_id = w and project_id = p and id = e;

  insert into public.reviewed_deployment_outbox (workspace_id, project_id, environment_id, review_token,
    requested_by, revision_id, revision_number, deployment_id, previous_revision_id, connection_id, platform_connection_id,
    project_version, environment_version, connection_version, requires_approval, state, created_at,
    kind, requires_build, cost_delta_usd, projected_monthly_usd, next_attempt_at, updated_at, reviewed, reviewed_target, last_teardown)
  values (w, p, e, token, a, revision, rev_no, deployment, environment.deployed_revision_id, conn.id, conn.data->>'platformConnectionId',
    project.version, environment.version, conn.version, approval_required, 'held', created,
    reservation_kind, needs_build, estimate, projected, created, created,
    public.zenith_reviewed_deployment_facts(environment, conn, manifest), target, left(nullif(p_request->>'lastTeardown', ''), 160));

  perform public.zenith_touch_project(w, p);
  return jsonb_build_object('outcome', 'held', 'replayed', false, 'state', 'held',
    'revisionId', revision, 'revisionNumber', rev_no, 'deploymentId', deployment);
end;
$$;

/* ---------------------------------- claim --------------------------------- */

-- Lease due rows to one consumer. `dispatch` false (cloud dispatch is held)
-- leaves untouched reservations alone but still returns rows that started, were
-- abandoned half way, or outlived the hold window, so those always converge.
create or replace function public.zenith_claim_reviewed_deployments(p_request jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  holder text := p_request->>'holder';
  wanted text := p_request->>'deploymentId';
  dispatch boolean := coalesce((p_request->>'dispatch')::boolean, false);
  lease interval := make_interval(secs => least(greatest(coalesce((p_request->>'leaseSeconds')::integer, 120), 1), 600));
  batch integer := least(greatest(coalesce((p_request->>'limit')::integer, 10), 1), 50);
  o public.reviewed_deployment_outbox%rowtype;
  ttl interval;
  claimed jsonb := '[]'::jsonb;
begin
  if coalesce(length(holder), 0) not between 1 and 160 then raise exception 'reviewed deployment claim: holder required' using errcode = '22023'; end if;
  select make_interval(secs => hold_ttl_seconds) into ttl from public.reviewed_deployment_limits where id = 1;
  ttl := coalesce(ttl, interval '1 day');
  for o in
    select * from public.reviewed_deployment_outbox r
      where r.state in ('held', 'claimed', 'dispatched', 'uncertain')
        and (r.lease_until is null or r.lease_until <= clock_timestamp())
        and (wanted is null or r.deployment_id = wanted)
        and (wanted is not null or r.next_attempt_at <= clock_timestamp())
        and (r.state <> 'held' or dispatch or r.created_at + ttl <= clock_timestamp())
      order by r.next_attempt_at, r.created_at
      limit batch
      for update skip locked
  loop
    update public.reviewed_deployment_outbox
      set state = case when state = 'held' then 'claimed' else state end,
          lease_holder = holder, lease_until = clock_timestamp() + lease, fence = fence + 1, attempts = attempts + 1, updated_at = clock_timestamp()
      where deployment_id = o.deployment_id returning * into o;
    claimed := claimed || jsonb_build_array(public.zenith_reviewed_deployment_view(o)
      || jsonb_build_object('expired', o.start_authorized_at is null and o.created_at + ttl <= clock_timestamp()));
  end loop;
  return claimed;
end;
$$;

/* --------------------------------- advance -------------------------------- */

-- One fenced step by the consumer that holds the claim. Every answer carries
-- `outcome`; `lost` means another claim, a cancellation or an operator won.
create or replace function public.zenith_advance_reviewed_deployment(p_request jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  step text := p_request->>'step';
  fence_given bigint := (p_request->>'fence')::bigint;
  why text := nullif(btrim(p_request->>'reason'), '');
  message text := nullif(btrim(p_request->>'message'), '');
  moment timestamptz;
  retry_at timestamptz;
  not_started boolean := coalesce((p_request->>'notStarted')::boolean, false);
  o public.reviewed_deployment_outbox%rowtype;
  member public.members%rowtype;
  conn public.connections%rowtype;
  environment public.environments%rowtype;
begin
  select * into o from public.reviewed_deployment_outbox where deployment_id = p_request->>'deploymentId';
  if not found then return jsonb_build_object('outcome', 'lost'); end if;
  -- Same order as the reservation: member, connection, environment, receipt.
  if step = 'authorize' then
    select * into member from public.members where workspace_id = o.workspace_id and id = o.requested_by for share;
    select * into conn from public.connections where workspace_id = o.workspace_id and id = o.connection_id for share;
  end if;
  select * into environment from public.environments where id = o.environment_id for update;
  select * into o from public.reviewed_deployment_outbox where deployment_id = o.deployment_id for update;
  moment := clock_timestamp();
  if not found or o.fence is distinct from fence_given or o.state not in ('claimed', 'dispatched', 'uncertain') then
    return jsonb_build_object('outcome', 'lost', 'state', o.state);
  end if;
  retry_at := moment + make_interval(secs => least(greatest(coalesce((p_request->>'retrySeconds')::integer, 15), 0), 3600));

  if step = 'bind' then
    if o.state <> 'claimed' or coalesce(length(p_request->>'operationId'), 0) not between 1 and 160
       or (o.operation_id is not null and o.operation_id is distinct from p_request->>'operationId') then
      return jsonb_build_object('outcome', 'refused', 'reason', 'operation_mismatch');
    end if;
    update public.reviewed_deployment_outbox set operation_id = p_request->>'operationId', updated_at = moment where deployment_id = o.deployment_id;
    update public.deployments d
      set data = d.data || jsonb_build_object('operationId', p_request->>'operationId')
            || case when jsonb_typeof(p_request->'steps') = 'array' and coalesce(d.data->'steps', '[]'::jsonb) = '[]'::jsonb
                 then jsonb_build_object('steps', p_request->'steps') else '{}'::jsonb end,
          version = d.version + 1, updated_at = moment
      where d.id = o.deployment_id and d.data->>'operationId' is distinct from p_request->>'operationId';
    if found then perform public.zenith_touch_project(o.workspace_id, o.project_id); end if;
    return jsonb_build_object('outcome', 'bound');

  elsif step = 'authorize' then
    -- The last check before anything irreversible, and the only door to it.
    if o.state <> 'claimed' or o.operation_id is null then return jsonb_build_object('outcome', 'refused', 'reason', 'not_ready'); end if;
    if o.lease_until <= moment then return jsonb_build_object('outcome', 'lost', 'state', o.state); end if;
    if o.requires_approval and o.approved_at is null then return jsonb_build_object('outcome', 'refused', 'reason', 'awaiting_approval'); end if;
    if member.id is null or member.role not in ('admin', 'editor') then return jsonb_build_object('outcome', 'refused', 'reason', 'authority_revoked'); end if;
    if conn.id is null or conn.provider is distinct from 'aws' or conn.status is distinct from 'healthy' or conn.data->>'revokedAt' is not null
       or conn.data->>'platformConnectionId' is distinct from o.platform_connection_id
       or environment.connection_id is distinct from o.connection_id
       or environment.active_deployment_id is distinct from o.deployment_id
       or environment.deployed_revision_id is distinct from o.previous_revision_id
       or environment.data->>'managementMode' is distinct from 'zenith_managed'
       or o.reviewed is null
       or o.reviewed is distinct from public.zenith_reviewed_deployment_facts(environment, conn,
            (select m.manifest from public.revision_manifests m where m.revision_id = o.revision_id and m.workspace_id = o.workspace_id)) then
      return jsonb_build_object('outcome', 'refused', 'reason', 'target_changed');
    end if;
    -- An approval counts while its approver is still an admin here. Otherwise somebody else has to give it.
    if o.approved_by is not null and not exists (
      select 1 from public.members m where m.workspace_id = o.workspace_id and m.id = o.approved_by and m.role = 'admin') then
      update public.reviewed_deployment_outbox set approved_by = null, approved_at = null, requires_approval = true, updated_at = moment where deployment_id = o.deployment_id;
      return jsonb_build_object('outcome', 'refused', 'reason', 'awaiting_approval');
    end if;
    if o.kind = 'deploy' and public.zenith_environment_start_block(o.workspace_id, o.environment_id) is not null then
      return jsonb_build_object('outcome', 'refused', 'reason', public.zenith_environment_start_block(o.workspace_id, o.environment_id));
    end if;
    -- An approval policy switched on after the review applies to this deployment too.
    if (environment.data#>>'{policies,approvalRequired}')::boolean is distinct from false and o.approved_at is null then
      update public.reviewed_deployment_outbox set requires_approval = true, updated_at = moment where deployment_id = o.deployment_id;
      return jsonb_build_object('outcome', 'refused', 'reason', 'awaiting_approval');
    end if;
    update public.reviewed_deployment_outbox set start_authorized_at = coalesce(start_authorized_at, moment), wait_reason = null, updated_at = moment
      where deployment_id = o.deployment_id;
    perform public.zenith_mark_reviewed_deployment(o, 'planning');
    return jsonb_build_object('outcome', 'authorized');

  elsif step = 'adopt' then
    -- The operation was found started without this reservation's authorization.
    -- Record it, so the outcome can be followed and the environment freed.
    if o.state <> 'claimed' or o.operation_id is null then return jsonb_build_object('outcome', 'refused', 'reason', 'not_ready'); end if;
    update public.reviewed_deployment_outbox set start_authorized_at = coalesce(start_authorized_at, moment), updated_at = moment where deployment_id = o.deployment_id;
    return jsonb_build_object('outcome', 'authorized');

  elsif step = 'dispatched' then
    if o.operation_id is null or o.start_authorized_at is null then return jsonb_build_object('outcome', 'refused', 'reason', 'not_authorized'); end if;
    update public.reviewed_deployment_outbox
      set state = 'dispatched', dispatched_at = coalesce(dispatched_at, moment), wait_reason = null, lease_holder = null, lease_until = null, next_attempt_at = retry_at, updated_at = moment
      where deployment_id = o.deployment_id;
    if o.state <> 'dispatched' then
      update public.deployments d
        set data = (case when d.data ? 'workflowStartedAt' then d.data - 'error' else d.data - 'error'
              || jsonb_build_object('workflowStartedAt', to_char(coalesce((p_request->>'startedAt')::timestamptz, moment) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) end) - 'guidedReviewHeld',
            version = d.version + 1, updated_at = moment
        where d.id = o.deployment_id and d.status not in ('succeeded', 'failed', 'cancelled', 'rolled_back');
      perform public.zenith_touch_project(o.workspace_id, o.project_id);
    end if;
    return jsonb_build_object('outcome', 'dispatched');

  elsif step = 'uncertain' then
    if o.operation_id is null or o.start_authorized_at is null or why is null then return jsonb_build_object('outcome', 'refused', 'reason', 'not_authorized'); end if;
    update public.reviewed_deployment_outbox
      set state = 'uncertain', wait_reason = left(why, 200), lease_holder = null, lease_until = null, next_attempt_at = retry_at, updated_at = moment
      where deployment_id = o.deployment_id;
    if o.state <> 'uncertain' then
      update public.deployments d
        set data = (d.data - 'guidedReviewHeld') || case when message is null then '{}'::jsonb else jsonb_build_object('error', left(message, 1000)) end,
            version = d.version + 1, updated_at = moment
        where d.id = o.deployment_id and d.status not in ('succeeded', 'failed', 'cancelled', 'rolled_back');
      perform public.zenith_touch_project(o.workspace_id, o.project_id);
    end if;
    return jsonb_build_object('outcome', 'uncertain');

  elsif step = 'wait' then
    -- Give the claim back. A claimed row returns to `held` only when nothing was
    -- authorized, or the caller proved from the operation that nothing started.
    if o.state = 'claimed' and o.start_authorized_at is not null and not not_started then
      return jsonb_build_object('outcome', 'refused', 'reason', 'start_authorized');
    end if;
    update public.reviewed_deployment_outbox
      set state = case when state = 'claimed' then 'held' else state end,
          start_authorized_at = case when state = 'claimed' then null else start_authorized_at end,
          wait_reason = left(coalesce(why, wait_reason), 200), lease_holder = null, lease_until = null, next_attempt_at = retry_at, updated_at = moment
      where deployment_id = o.deployment_id;
    if o.state = 'claimed' then
      perform public.zenith_mark_reviewed_deployment(o, case when why = 'awaiting_approval' then 'awaiting_approval' else 'planning' end);
    end if;
    if o.wait_reason is distinct from why then perform public.zenith_touch_project(o.workspace_id, o.project_id); end if;
    return jsonb_build_object('outcome', 'waiting');

  elsif step = 'settle' then
    if o.start_authorized_at is null or why is null or coalesce(p_request->>'result', '') not in ('succeeded', 'failed', 'cancelled') then
      return jsonb_build_object('outcome', 'refused', 'reason', 'not_authorized');
    end if;
    perform public.zenith_finish_reviewed_deployment(o, 'settled', p_request->>'result', why, 'platform-operation', message);
    -- The caller proved that this authorized start never reached the workflow service.
    if not_started and p_request->>'result' <> 'succeeded' then
      update public.reviewed_deployment_outbox set resources_cleared = 'not_started' where deployment_id = o.deployment_id;
    end if;
    return jsonb_build_object('outcome', 'settled');

  elsif step = 'release' then
    if why is null or o.state <> 'claimed' or (o.start_authorized_at is not null and not not_started) then
      return jsonb_build_object('outcome', 'refused', 'reason', 'start_authorized');
    end if;
    -- The platform operation was cancelled before it ran: that is a cancellation, not a refusal.
    if p_request->>'result' = 'cancelled' then
      perform public.zenith_finish_reviewed_deployment(o, 'cancelled', null, why, 'dispatcher', null);
      return jsonb_build_object('outcome', 'cancelled');
    end if;
    perform public.zenith_finish_reviewed_deployment(o, 'released', null, why, 'dispatcher', message);
    update public.reviewed_deployment_outbox set resources_cleared = 'not_started' where deployment_id = o.deployment_id;
    return jsonb_build_object('outcome', 'released');
  end if;
  raise exception 'reviewed deployment advance: unknown step' using errcode = '22023';
end;
$$;

/* --------------------------------- control -------------------------------- */

-- What a person may do: cancel or approve inside their workspace, and (platform
-- operators only, authorized by the caller) close an uncertain reservation.
create or replace function public.zenith_control_reviewed_deployment(p_request jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  command text := p_request->>'command';
  w text := p_request->>'workspaceId';
  a text := p_request->>'actorId';
  note text := nullif(btrim(p_request->>'note'), '');
  o public.reviewed_deployment_outbox%rowtype;
  member public.members%rowtype;
  environment public.environments%rowtype;
  moment timestamptz;
begin
  if coalesce(length(a), 0) not between 1 and 160 then return jsonb_build_object('outcome', 'denied'); end if;
  if command in ('cancel', 'approve') then
    select * into member from public.members where workspace_id = w and id = a for share;
    if not found or member.role not in ('admin', 'editor') or (command = 'approve' and member.role <> 'admin') then
      return jsonb_build_object('outcome', 'denied');
    end if;
  elsif command is distinct from 'operator_release' and command is distinct from 'operation_closed' then
    raise exception 'reviewed deployment control: unknown command' using errcode = '22023';
  end if;
  select * into o from public.reviewed_deployment_outbox where workspace_id = w and deployment_id = p_request->>'deploymentId';
  if not found then return jsonb_build_object('outcome', 'not_found'); end if;
  select * into environment from public.environments where id = o.environment_id for update;
  select * into o from public.reviewed_deployment_outbox where deployment_id = o.deployment_id for update;
  if not found then return jsonb_build_object('outcome', 'not_found'); end if;
  moment := clock_timestamp();

  if command = 'operation_closed' then
    if o.state not in ('cancelled', 'released') then return jsonb_build_object('outcome', 'refused', 'state', o.state); end if;
    update public.reviewed_deployment_outbox set operation_closed_at = coalesce(operation_closed_at, moment), updated_at = moment where deployment_id = o.deployment_id;
    return jsonb_build_object('outcome', 'recorded');
  end if;

  if o.state in ('settled', 'cancelled', 'released') then
    return jsonb_build_object('outcome', 'finished', 'state', o.state, 'result', o.outcome, 'operationId', o.operation_id);
  end if;

  if command = 'approve' then
    if o.state not in ('held', 'claimed') then return jsonb_build_object('outcome', 'started', 'state', o.state, 'operationId', o.operation_id); end if;
    -- On production the approval comes from a second admin, when there is one.
    if environment.class = 'production' and o.requested_by = a and exists (
      select 1 from public.members m where m.workspace_id = w and m.role = 'admin' and m.id <> a) then
      return jsonb_build_object('outcome', 'separation_required');
    end if;
    -- The first approval stands while its approver is still an admin here; otherwise this one takes its place.
    if o.approved_by is not null and not exists (
      select 1 from public.members m where m.workspace_id = w and m.id = o.approved_by and m.role = 'admin') then
      o.approved_by := null; o.approved_at := null;
    end if;
    update public.reviewed_deployment_outbox
      set approved_by = coalesce(o.approved_by, a), approved_at = coalesce(o.approved_at, moment), next_attempt_at = moment, updated_at = moment
      where deployment_id = o.deployment_id;
    perform public.zenith_touch_project(o.workspace_id, o.project_id);
    return jsonb_build_object('outcome', 'approved', 'operationId', o.operation_id);
  end if;

  if command = 'cancel' then
    -- `check`: may this person cancel it, and is it early enough? Changes nothing.
    if coalesce((p_request->>'check')::boolean, false) then
      return jsonb_build_object('outcome', case when o.state in ('held', 'claimed') then 'allowed' else 'started' end, 'state', o.state, 'operationId', o.operation_id);
    end if;
    -- `operationSettled`: the caller cancelled the platform operation before anyone
    -- claimed it, which is proof that the authorized start can no longer happen.
    if o.state in ('held', 'claimed') and (o.start_authorized_at is null or coalesce((p_request->>'operationSettled')::boolean, false)) then
      perform public.zenith_finish_reviewed_deployment(o, 'cancelled', null, 'cancelled_by_member', a, null);
      return jsonb_build_object('outcome', 'cancelled', 'operationId', o.operation_id);
    end if;
    return jsonb_build_object('outcome', 'started', 'state', o.state, 'operationId', o.operation_id);
  end if;

  -- operator_release: never while a consumer is working on the row, and never
  -- for a deployment that is simply running.
  if note is null then return jsonb_build_object('outcome', 'refused', 'reason', 'note_required', 'state', o.state); end if;
  if o.lease_until > moment then return jsonb_build_object('outcome', 'refused', 'reason', 'in_progress', 'state', o.state); end if;
  if o.state <> 'uncertain' and o.start_authorized_at is not null then
    return jsonb_build_object('outcome', 'refused', 'reason', 'not_uncertain', 'state', o.state);
  end if;
  perform public.zenith_finish_reviewed_deployment(o, 'released', null, 'operator_released: ' || left(note, 160), a,
    case when o.state = 'uncertain'
      then 'An operator closed this deployment after its outcome could not be confirmed. Check the cloud account for anything it created. Note: ' || left(note, 160)
      else 'An operator released this reservation before anything started. Note: ' || left(note, 160) end);
  return jsonb_build_object('outcome', 'released', 'operationId', o.operation_id);
end;
$$;

/* ----------------------------------- read --------------------------------- */

create or replace function public.zenith_read_reviewed_deployments(p_request jsonb)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select jsonb_build_object(
    'limits', (select to_jsonb(l) - 'id' from public.reviewed_deployment_limits l where id = 1),
    'reservations', coalesce((select jsonb_agg(row_view order by created_at desc) from (
      select public.zenith_reviewed_deployment_view(o) as row_view, o.created_at
        from public.reviewed_deployment_outbox o
        where (p_request->>'workspaceId' is null or o.workspace_id = p_request->>'workspaceId')
          and (p_request->>'deploymentId' is null or o.deployment_id = p_request->>'deploymentId')
          and (p_request->>'operationId' is null or o.operation_id = p_request->>'operationId')
          and (p_request->>'environmentId' is null or o.environment_id = p_request->>'environmentId')
          and (coalesce((p_request->>'open')::boolean, false) = false or o.state in ('held', 'claimed', 'dispatched', 'uncertain'))
          and (coalesce((p_request->>'unclosed')::boolean, false) = false
               or (o.state in ('cancelled', 'released') and o.operation_closed_at is null))
        order by o.created_at desc
        limit least(greatest(coalesce((p_request->>'limit')::integer, 20), 1), 200)) picked), '[]'::jsonb));
$$;

/* --------------------------------- places --------------------------------- */

-- Environments that take a place and have nothing in progress, by id: the ones a
-- teardown may have emptied. `environmentVersion` ties the answer to what was read.
create or replace function public.zenith_read_deployment_places(p_request jsonb)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object('workspaceId', picked.workspace_id, 'environmentId', picked.id, 'environmentVersion', picked.version) order by picked.id), '[]'::jsonb)
    from (
      select v.id, v.workspace_id, v.version from public.environments v
        where v.id > coalesce(p_request->>'after', '') and v.active_deployment_id is null
          and v.id in (select places.environment_id from public.zenith_reviewed_deployment_places() places)
          and not exists (select 1 from public.reviewed_deployment_outbox o
            where o.environment_id = v.id and o.state in ('held', 'claimed', 'dispatched', 'uncertain'))
        order by v.id
        limit least(greatest(coalesce((p_request->>'limit')::integer, 200), 1), 500)) picked;
$$;

-- Give back the place of an environment whose teardown the caller confirmed from
-- the platform ledger: it runs nothing now. Every deployment there raises the
-- environment's version, so one that came after the read refuses this.
create or replace function public.zenith_free_deployment_place(p_request jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  environment public.environments%rowtype;
  moment timestamptz;
begin
  select * into environment from public.environments
    where workspace_id = p_request->>'workspaceId' and id = p_request->>'environmentId' for update;
  if not found or environment.version is distinct from (p_request->>'environmentVersion')::bigint
     or environment.active_deployment_id is not null or exists (
       select 1 from public.reviewed_deployment_outbox o
         where o.environment_id = environment.id and o.state in ('held', 'claimed', 'dispatched', 'uncertain')) then
    return jsonb_build_object('outcome', 'changed');
  end if;
  moment := clock_timestamp();
  update public.reviewed_deployment_outbox set resources_cleared = 'teardown', updated_at = moment
    where environment_id = environment.id and resources_cleared is null;
  update public.environments set deployed_revision_id = null, version = version + 1, updated_at = moment where id = environment.id;
  perform public.zenith_touch_project(environment.workspace_id, environment.project_id);
  return jsonb_build_object('outcome', 'freed');
end;
$$;

create or replace function public.zenith_set_reviewed_deployment_limits(p_request jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  l public.reviewed_deployment_limits%rowtype;
begin
  select * into l from public.reviewed_deployment_limits where id = 1 for update;
  if not found or l.version is distinct from (p_request->>'expectedVersion')::bigint then
    return jsonb_build_object('outcome', 'conflict', 'version', l.version);
  end if;
  update public.reviewed_deployment_limits set
    max_workspaces = coalesce((p_request->>'max_workspaces')::integer, max_workspaces),
    max_running_environments = coalesce((p_request->>'max_running_environments')::integer, max_running_environments),
    max_running_environments_per_workspace = coalesce((p_request->>'max_running_environments_per_workspace')::integer, max_running_environments_per_workspace),
    max_active_deployments = coalesce((p_request->>'max_active_deployments')::integer, max_active_deployments),
    max_active_deployments_per_workspace = coalesce((p_request->>'max_active_deployments_per_workspace')::integer, max_active_deployments_per_workspace),
    max_builds = coalesce((p_request->>'max_builds')::integer, max_builds),
    max_builds_per_workspace = coalesce((p_request->>'max_builds_per_workspace')::integer, max_builds_per_workspace),
    hold_ttl_seconds = coalesce((p_request->>'hold_ttl_seconds')::integer, hold_ttl_seconds),
    version = version + 1, updated_by = left(coalesce(p_request->>'actorId', 'operator'), 160), updated_at = clock_timestamp()
    where id = 1 returning * into l;
  return jsonb_build_object('outcome', 'updated', 'limits', to_jsonb(l) - 'id');
end;
$$;

/* --------------------------------- grants --------------------------------- */

revoke all on function public.zenith_reviewed_deployment_quota(public.reviewed_deployment_limits, text, text, boolean, text) from public, anon, authenticated, service_role;
revoke all on function public.zenith_reviewed_deployment_places() from public, anon, authenticated, service_role;
revoke all on function public.zenith_reviewed_deployment_facts(public.environments, public.connections, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.zenith_reviewed_deployment_view(public.reviewed_deployment_outbox) from public, anon, authenticated, service_role;
revoke all on function public.zenith_mark_reviewed_deployment(public.reviewed_deployment_outbox, text) from public, anon, authenticated, service_role;
revoke all on function public.zenith_touch_project(text, text) from public, anon, authenticated, service_role;
revoke all on function public.zenith_finish_reviewed_deployment(public.reviewed_deployment_outbox, text, text, text, text, text) from public, anon, authenticated, service_role;

revoke all on function public.zenith_hold_reviewed_deployment(jsonb) from public, anon, authenticated;
revoke all on function public.zenith_claim_reviewed_deployments(jsonb) from public, anon, authenticated;
revoke all on function public.zenith_advance_reviewed_deployment(jsonb) from public, anon, authenticated;
revoke all on function public.zenith_control_reviewed_deployment(jsonb) from public, anon, authenticated;
revoke all on function public.zenith_read_reviewed_deployments(jsonb) from public, anon, authenticated;
revoke all on function public.zenith_set_reviewed_deployment_limits(jsonb) from public, anon, authenticated;
revoke all on function public.zenith_read_deployment_places(jsonb) from public, anon, authenticated;
revoke all on function public.zenith_free_deployment_place(jsonb) from public, anon, authenticated;
grant execute on function public.zenith_hold_reviewed_deployment(jsonb) to service_role;
grant execute on function public.zenith_claim_reviewed_deployments(jsonb) to service_role;
grant execute on function public.zenith_advance_reviewed_deployment(jsonb) to service_role;
grant execute on function public.zenith_control_reviewed_deployment(jsonb) to service_role;
grant execute on function public.zenith_read_reviewed_deployments(jsonb) to service_role;
grant execute on function public.zenith_set_reviewed_deployment_limits(jsonb) to service_role;
grant execute on function public.zenith_read_deployment_places(jsonb) to service_role;
grant execute on function public.zenith_free_deployment_place(jsonb) to service_role;
