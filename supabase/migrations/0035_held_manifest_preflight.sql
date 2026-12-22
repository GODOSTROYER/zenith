-- Capability-free preflight only. This ledger never enqueues a deployment,
-- resolves credentials, emits workflow signals, or updates a serving revision.
create table if not exists public.held_manifest_preflights (
  deployment_id text primary key references public.reviewed_deployment_outbox(deployment_id) on delete cascade,
  state text not null default 'pending' check (state in ('pending','leased','validated','needs_review','cancelled')),
  attempt integer not null default 0 check (attempt between 0 and 3),
  worker text, lease_until timestamptz, result jsonb, created_at timestamptz not null default clock_timestamp(),
  check ((state='leased') = (lease_until is not null))
);
create index if not exists held_manifest_preflights_ready on public.held_manifest_preflights(state,created_at)
  where state in ('pending','leased');
alter table public.held_manifest_preflights enable row level security;
revoke all on table public.held_manifest_preflights from public,anon,authenticated,service_role;
create or replace function public.zenith_project_held_preflight() returns trigger
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  if tg_op='INSERT' and new.state='held' then
    insert into public.held_manifest_preflights(deployment_id) values(new.deployment_id)
      on conflict(deployment_id) do nothing;
  elsif tg_op='UPDATE' and new.state='cancelled' then
    update public.held_manifest_preflights set state='cancelled', lease_until=null, result=null
      where deployment_id=new.deployment_id;
  end if;
  return new;
end $$;
revoke all on function public.zenith_project_held_preflight() from public,anon,authenticated,service_role;
drop trigger if exists zenith_project_held_preflight on public.reviewed_deployment_outbox;
create trigger zenith_project_held_preflight after insert or update of state on public.reviewed_deployment_outbox
  for each row execute function public.zenith_project_held_preflight();

-- One workspace per worker tick. The worker receives no manifest contents,
-- environment variable values, provider capability or general table access.
create or replace function public.zenith_held_manifest_preflight(p_action text,p_request jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  w text:=p_request->>'workspaceId'; worker_id text:=p_request->>'workerId'; d text:=p_request->>'deploymentId';
  h public.reviewed_deployment_outbox%rowtype; j public.held_manifest_preflights%rowtype;
  snapshot jsonb; evidence jsonb; finished_state text; now_at timestamptz;
begin
  if jsonb_typeof(p_request) is distinct from 'object' or p_action not in ('claim','finish') or p_action is null
    or coalesce(length(w),0) not between 1 and 160 or coalesce(worker_id,'') !~ '^[a-zA-Z0-9_.:-]{1,96}$'
    then return jsonb_build_object('outcome','refused'); end if;
  if p_action='claim' then
    -- Lock receipt before validation row everywhere, including cancellation.
    select r.* into h from public.reviewed_deployment_outbox r
      join public.held_manifest_preflights v on v.deployment_id=r.deployment_id
      where r.workspace_id=w and r.state='held' and
        (v.state='pending' or (v.state='leased' and v.lease_until<=clock_timestamp()))
      order by v.created_at,r.deployment_id limit 1 for update of r skip locked;
    if not found then return jsonb_build_object('outcome','idle'); end if;
    select * into j from public.held_manifest_preflights where deployment_id=h.deployment_id for update;
    now_at:=clock_timestamp();
    if j.state<>'pending' and not (j.state='leased' and j.lease_until<=now_at) then
      return jsonb_build_object('outcome','idle'); end if;
    if j.attempt>=3 then
      update public.held_manifest_preflights set state='needs_review',lease_until=null,result='{"reason":"retry_limit"}'::jsonb
        where deployment_id=h.deployment_id;
      return jsonb_build_object('outcome','retry_limit'); end if;
    update public.held_manifest_preflights set state='leased',attempt=attempt+1,worker=worker_id,lease_until=now_at+interval '60 seconds'
      where deployment_id=h.deployment_id returning * into j;
    return jsonb_build_object('outcome','claimed','deploymentId',h.deployment_id,'attempt',j.attempt);
  end if;
  if coalesce(length(d),0) not between 1 and 160 or coalesce(p_request->>'attempt','') !~ '^[1-3]$'
    then return jsonb_build_object('outcome','refused'); end if;
  select * into h from public.reviewed_deployment_outbox where workspace_id=w and deployment_id=d for update;
  if not found or h.state<>'held' then return jsonb_build_object('outcome','not_owned'); end if;
  select * into j from public.held_manifest_preflights where deployment_id=d for update;
  if not found or j.worker is distinct from worker_id or j.attempt<>(p_request->>'attempt')::int then
    return jsonb_build_object('outcome','not_owned'); end if;
  if j.state in ('validated','needs_review') and j.result->>'reason' is distinct from 'retry_limit' then
    return jsonb_build_object('outcome',j.state,'replayed',true,'evidence',j.result); end if;
  if j.state<>'leased' or j.lease_until<=clock_timestamp() then return jsonb_build_object('outcome','not_owned'); end if;
  -- Validate the pinned snapshot and exact still-held product tuple. The worker
  -- cannot supply a successful verdict or write deployment/runtime state.
  select m.manifest into snapshot from public.revision_manifests m
    join public.revisions r on (r.workspace_id,r.id)=(m.workspace_id,m.revision_id)
    join public.environments e on (e.workspace_id,e.project_id,e.id)=(w,h.project_id,h.environment_id)
    join public.deployments b on (b.workspace_id,b.project_id,b.environment_id,b.revision_id,b.id)=(w,h.project_id,h.environment_id,h.revision_id,d)
    where (m.workspace_id,m.revision_id,r.project_id)=(w,h.revision_id,h.project_id)
      and e.active_deployment_id=d and e.deployed_revision_id is not distinct from h.previous_revision_id
      and b.status='planning' and b.ended_at is null and b.data @> '{"guidedReviewHeld":true,"executor":"workflow","steps":[],"outputs":[]}'
      and b.data->'steps'='[]'::jsonb and b.data->'outputs'='[]'::jsonb and not exists(select 1 from public.deployment_events ev where ev.deployment_id=d)
      and b.data - array['executor','guidedReviewHeld','previousRevisionId','actor','steps','outputs','changeSummary','estCostDeltaUsd']='{}'::jsonb;
  if jsonb_typeof(snapshot)='object' and snapshot->'version' in ('1'::jsonb,'2'::jsonb)
     and jsonb_typeof(snapshot->'services')='array' and jsonb_typeof(snapshot->'resources')='array' then
    evidence:=jsonb_build_object('services',jsonb_array_length(snapshot->'services'),'resources',jsonb_array_length(snapshot->'resources'),'reason','snapshot_shape');
    finished_state:='validated';
  else evidence:='{"reason":"snapshot_or_scope"}'::jsonb; finished_state:='needs_review';
  end if;
  update public.held_manifest_preflights set state=finished_state,lease_until=null,result=evidence where deployment_id=d;
  return jsonb_build_object('outcome',finished_state,'replayed',false,'evidence',evidence);
end $$;
revoke all on function public.zenith_held_manifest_preflight(text,jsonb) from public,anon,authenticated;
grant execute on function public.zenith_held_manifest_preflight(text,jsonb) to service_role;
