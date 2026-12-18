-- Atomic first-service reservation at the product authority. This migration
-- adds a HELD outbox only: there is no claim, provider, workflow, or sender.
create table if not exists public.reviewed_deployment_outbox (
  workspace_id text not null,
  project_id text not null,
  environment_id text not null references public.environments(id) on delete cascade,
  review_token text not null check (review_token ~ '^[0-9a-f]{64}$'),
  requested_by text not null,
  revision_id text not null unique,
  deployment_id text not null unique,
  revision_number integer not null check (revision_number > 0),
  previous_revision_id text,
  connection_id text not null,
  platform_connection_id text not null,
  project_version bigint not null,
  environment_version bigint not null,
  connection_version bigint not null,
  requires_approval boolean not null,
  state text not null default 'held' check (state = 'held'),
  created_at timestamptz not null default clock_timestamp(),
  primary key (workspace_id, project_id, environment_id, review_token)
);

-- Keep exactly one held command for an environment even if an unrelated writer
-- clears the product display's active_deployment_id. Keep the receipt when
-- product history is archived; scoped deletion comes from the environment FK.
create unique index if not exists reviewed_deployment_outbox_held_environment
  on public.reviewed_deployment_outbox(environment_id) where state = 'held';

alter table public.reviewed_deployment_outbox enable row level security;
revoke all on table public.reviewed_deployment_outbox from public, anon, authenticated, service_role;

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
  witness jsonb := p_request->'witness';
  member public.members%rowtype;
  conn public.connections%rowtype;
  project public.projects%rowtype;
  environment public.environments%rowtype;
  held public.reviewed_deployment_outbox%rowtype;
  manifest jsonb;
  author jsonb;
  revision text;
  deployment text;
  rev_no integer;
  created timestamptz;
  estimate numeric;
  approval_required boolean;
begin
  if jsonb_typeof(p_request) is distinct from 'object'
     or coalesce(length(w), 0) not between 1 and 160
     or coalesce(length(p), 0) not between 1 and 160
     or coalesce(length(e), 0) not between 1 and 160
     or coalesce(length(a), 0) not between 1 and 160
     or coalesce(token, '') !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('outcome', 'invalid_input');
  end if;

  -- Lock in the product store's regular write order: member, connection,
  -- project, environment. Hold current membership until the commit.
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

  -- The held receipt, not a process timeout, answers a repeat. Read it before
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
    select 1 from public.reviewed_deployment_outbox where environment_id = e and state = 'held'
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

  manifest := project.data->'workingManifest';
  if jsonb_typeof(manifest) is distinct from 'object' or manifest->>'version' not in ('1', '2')
     or manifest->>'version' is null or jsonb_typeof(witness->'estimatedCostDeltaUsd') is distinct from 'number' then
    return jsonb_build_object('outcome', 'invalid_input');
  end if;
  estimate := (witness->>'estimatedCostDeltaUsd')::numeric;
  if abs(estimate) > 1000000000 then return jsonb_build_object('outcome', 'invalid_input'); end if;
  approval_required := (environment.data#>>'{policies,approvalRequired}')::boolean;
  created := clock_timestamp();
  author := jsonb_build_object('type', 'user', 'id', a, 'name', left(coalesce(nullif(member.data->>'name', ''), 'Workspace member'), 160));
  revision := 'rvw-' || gen_random_uuid()::text;
  deployment := 'dpl-' || gen_random_uuid()::text;
  select coalesce(max(number), 0) + 1 into rev_no from public.revisions where workspace_id = w and project_id = p;

  insert into public.revisions (id, workspace_id, project_id, number, created_at, data)
    values (revision, w, p, rev_no, created, jsonb_build_object('message', 'Reviewed AWS deployment (held)', 'author', author));
  -- Write the locked product row's manifest, not a JSON document from the caller.
  insert into public.revision_manifests (revision_id, workspace_id, manifest)
    values (revision, w, manifest);
  insert into public.deployments (id, workspace_id, project_id, environment_id, revision_id, status, created_at, data)
    values (deployment, w, p, e, revision, 'planning', created,
      jsonb_strip_nulls(jsonb_build_object('executor', 'workflow', 'guidedReviewHeld', true, 'previousRevisionId', environment.deployed_revision_id,
        'actor', author, 'steps', '[]'::jsonb, 'outputs', '[]'::jsonb,
        'changeSummary', 'Reviewed AWS deployment (held)', 'estCostDeltaUsd', estimate)));
  update public.environments
    set active_deployment_id = deployment, version = version + 1, updated_at = created
    where workspace_id = w and project_id = p and id = e;

  insert into public.reviewed_deployment_outbox (workspace_id, project_id, environment_id, review_token,
    requested_by, revision_id, revision_number, deployment_id, previous_revision_id, connection_id, platform_connection_id,
    project_version, environment_version, connection_version, requires_approval, state, created_at)
  values (w, p, e, token, a, revision, rev_no, deployment, environment.deployed_revision_id, conn.id, conn.data->>'platformConnectionId',
    project.version, environment.version, conn.version, approval_required, 'held', created);

  insert into public.workspace_versions as v (workspace_id, version, touched_projects, updated_at)
    values (w, 1, jsonb_build_array(p), created)
    on conflict (workspace_id) do update set version = v.version + 1, touched_projects = excluded.touched_projects, updated_at = excluded.updated_at;

  return jsonb_build_object('outcome', 'held', 'replayed', false, 'state', 'held',
    'revisionId', revision, 'revisionNumber', rev_no, 'deploymentId', deployment);
end;
$$;

revoke all on function public.zenith_hold_reviewed_deployment(jsonb) from public, anon, authenticated;
grant execute on function public.zenith_hold_reviewed_deployment(jsonb) to service_role;
