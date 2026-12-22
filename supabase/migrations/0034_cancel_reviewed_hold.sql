-- Cancel only a reservation proved never to have been released. This RPC has
-- no credentials or workflow handle. Keep the original receipt as a tombstone
-- so lost responses cannot reserve this review a second time.
alter table public.reviewed_deployment_outbox
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_by text;
alter table public.reviewed_deployment_outbox
  drop constraint if exists reviewed_deployment_outbox_state_check;
alter table public.reviewed_deployment_outbox
  add constraint reviewed_deployment_outbox_state_check check (
    (state = 'held' and cancelled_at is null and cancelled_by is null) or
    (state = 'cancelled' and cancelled_at is not null and cancelled_by is not null));

-- Workers must never append execution evidence to a held or cancelled product
-- receipt, even if a stale writer bypasses the normal worker port. The receipt
-- lock serializes this defense with cancellation and is not a provider lease.
create or replace function public.zenith_guard_held_execution_events() returns trigger
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  perform 1 from public.reviewed_deployment_outbox where deployment_id=new.deployment_id for share;
  if found then raise exception 'A held product review cannot receive execution events.' using errcode='23514'; end if;
  return new;
end $$;
revoke all on function public.zenith_guard_held_execution_events() from public,anon,authenticated,service_role;
drop trigger if exists zenith_guard_held_execution_events on public.deployment_events;
create trigger zenith_guard_held_execution_events before insert or update on public.deployment_events
  for each row execute function public.zenith_guard_held_execution_events();

create or replace function public.zenith_cancel_reviewed_hold(p_request jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  w text := p_request->>'workspaceId';
  p text := p_request->>'projectId';
  e text := p_request->>'environmentId';
  a text := p_request->>'actorId';
  d text := p_request->>'deploymentId';
  r text := p_request->>'revisionId';
  member public.members%rowtype;
  env public.environments%rowtype;
  h public.reviewed_deployment_outbox%rowtype;
  run public.deployments%rowtype;
  stopped timestamptz;
begin
  if jsonb_typeof(p_request) is distinct from 'object'
     or exists(select 1 from unnest(array[w,p,e,a,d,r]) as k(val)
               where coalesce(length(k.val),0) not between 1 and 160) then
    return jsonb_build_object('outcome','denied');
  end if;
  -- The lock order follows hold admission. Authority changes must serialize
  -- before or after cancellation, never between its check and write.
  select * into member from public.members where workspace_id=w and id=a for share;
  if not found or member.role not in ('admin','editor') then return jsonb_build_object('outcome','denied'); end if;
  perform 1 from public.projects where workspace_id=w and id=p for update;
  if not found then return jsonb_build_object('outcome','denied'); end if;
  select * into env from public.environments where workspace_id=w and project_id=p and id=e for update;
  if not found then return jsonb_build_object('outcome','denied'); end if;
  select * into h from public.reviewed_deployment_outbox
    where (workspace_id,project_id,environment_id,deployment_id,revision_id)=(w,p,e,d,r) for update;
  if not found or (h.requested_by<>a and member.role<>'admin') then return jsonb_build_object('outcome','denied'); end if;
  -- An exact terminal receipt remains replayable after a new operation starts.
  -- Never clear a different writer or move the current serving revision.
  if h.state='cancelled' then
    return jsonb_build_object('outcome','cancelled','deploymentId',d,'revisionId',r,'replayed',true);
  end if;
  select * into run from public.deployments
    where (workspace_id,project_id,environment_id,id,revision_id)=(w,p,e,d,r) for update;
  if not found or h.state <> 'held' or env.active_deployment_id is distinct from d
     or env.deployed_revision_id is distinct from h.previous_revision_id
     or run.status <> 'planning' or run.ended_at is not null
     or run.data->>'executor' is distinct from 'workflow'
     or run.data->'guidedReviewHeld' is distinct from 'true'::jsonb
     or run.data->'steps' is distinct from '[]'::jsonb or run.data->'outputs' is distinct from '[]'::jsonb
     or run.data->>'previousRevisionId' is distinct from h.previous_revision_id
     or exists(select 1 from public.deployment_events ev where ev.deployment_id=d)
     -- Refuse an unknown execution projection, including any operation binding.
     or run.data - array['executor','guidedReviewHeld','previousRevisionId','actor','steps','outputs','changeSummary','estCostDeltaUsd'] <> '{}'::jsonb then
    return jsonb_build_object('outcome','reconciliation_required');
  end if;
  stopped := clock_timestamp();
  update public.reviewed_deployment_outbox set state='cancelled',cancelled_at=stopped,cancelled_by=a
    where workspace_id=w and deployment_id=d;
  update public.deployments set status='cancelled',ended_at=stopped,updated_at=stopped,version=version+1
    where workspace_id=w and id=d;
  update public.environments set active_deployment_id=null,updated_at=stopped,version=version+1
    where workspace_id=w and id=e;
  insert into public.workspace_versions as v (workspace_id,version,touched_projects,updated_at)
    values(w,1,jsonb_build_array(p),stopped)
    on conflict (workspace_id) do update set version=v.version+1,touched_projects=excluded.touched_projects,updated_at=excluded.updated_at;
  return jsonb_build_object('outcome','cancelled','deploymentId',d,'revisionId',r,'replayed',false);
end $$;
revoke all on function public.zenith_cancel_reviewed_hold(jsonb) from public, anon, authenticated;
grant execute on function public.zenith_cancel_reviewed_hold(jsonb) to service_role;
