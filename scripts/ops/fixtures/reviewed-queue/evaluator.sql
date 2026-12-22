-- DISPOSABLE EVALUATOR ONLY. Not a product migration or provider dispatcher.
-- The installer owns a newly created database, sets two explicit markers and
-- applies migration 0032 normally. Nothing here writes to the product schema.
begin;
do $guard$
begin
  if current_database() <> 'reviewed_hold_fixture'
     or coalesce(current_setting('zenith.disposable_fixture', true), '') !~ '^[0-9a-f]{24}$'
     or current_setting('zenith.local_queue_evaluator', true) is distinct from 'explicit-opt-in'
     or (inet_server_addr() is not null and inet_server_addr() <> '127.0.0.1'::inet) then
    raise exception 'Refusing to install local queue outside the marked loopback fixture';
  end if;
end
$guard$;

create schema zenith_queue_fixture;
revoke all on schema zenith_queue_fixture from public;

-- Receipt authority is the exact held product row and its owned, current bindings.
-- Rechecking it at admission and handoff is a snapshot check, not a live IAM decision.
create view zenith_queue_fixture.current_receipts as
select h.workspace_id, h.project_id, h.environment_id, h.deployment_id, h.revision_id, h.review_token
from public.reviewed_deployment_outbox h
join public.members m on (m.workspace_id,m.id) = (h.workspace_id,h.requested_by)
join public.projects p on (p.workspace_id,p.id,p.version) = (h.workspace_id,h.project_id,h.project_version)
join public.environments e on (e.workspace_id,e.project_id,e.id,e.active_deployment_id,e.connection_id) =
                              (h.workspace_id,h.project_id,h.environment_id,h.deployment_id,h.connection_id)
join public.connections c on (c.workspace_id,c.id,c.version) = (h.workspace_id,h.connection_id,h.connection_version)
join public.deployments d on (d.workspace_id,d.project_id,d.environment_id,d.id,d.revision_id) =
                              (h.workspace_id,h.project_id,h.environment_id,h.deployment_id,h.revision_id)
join public.revision_manifests rm on (rm.workspace_id,rm.revision_id) = (h.workspace_id,h.revision_id)
where h.state='held' and m.role in ('admin','editor') and e.version = h.environment_version + 1
  and e.deployed_revision_id is not distinct from h.previous_revision_id
  and c.provider='aws' and c.status='healthy' and c.data->>'revokedAt' is null
  and c.data->>'platformConnectionId'=h.platform_connection_id
  and e.data->>'managementMode'='zenith_managed' and coalesce(e.data#>>'{target,provider}','aws')='aws'
  and e.data#>'{policies,approvalRequired}'=to_jsonb(h.requires_approval)
  and p.data->'workingManifest'=rm.manifest
  and d.status='planning' and d.data->'guidedReviewHeld'='true'::jsonb;

-- Being held is NOT an execution permit. The isolated fixture driver explicitly
-- permits exactly one synthetic receipt; ordinary authenticated roles cannot do this.
create table zenith_queue_fixture.permits (
  workspace_id text not null, deployment_id text not null, revision_id text not null,
  review_token text not null check(review_token ~ '^[0-9a-f]{64}$'),
  primary key(workspace_id,deployment_id,revision_id,review_token)
);
create table zenith_queue_fixture.jobs (
  operation_id uuid primary key default gen_random_uuid(),
  workspace_id text not null, project_id text not null, environment_id text not null,
  deployment_id text not null unique, revision_id text not null, review_token text not null,
  state text not null default 'queued' check (state in ('queued','leased','uncertain','running','succeeded','failed')),
  fence integer not null default 0 check(fence between 0 and 3),
  owner_id text, attempt_id uuid, lease_until timestamptz, observed_run_id uuid,
  created_at timestamptz not null default clock_timestamp(),
  available_at timestamptz not null default clock_timestamp(),
  unique(workspace_id,project_id,environment_id,review_token)
);
-- A single global work unit models the initial beta concurrency cap. It is kept
-- through uncertain outcomes, regardless of elapsed lease or missing observations.
create table zenith_queue_fixture.capacity (
  id integer primary key check(id=1), held_by uuid unique references zenith_queue_fixture.jobs(operation_id)
);
insert into zenith_queue_fixture.capacity values(1,null);

-- These write-once synthetic worker events are independent of the queue transitions.
-- A start alone does not settle a job, and a terminal event alone does not prove a start.
create table zenith_queue_fixture.events (
  workspace_id text not null, deployment_id text not null, revision_id text not null, review_token text not null,
  operation_id uuid not null, fence integer not null, owner_id text not null, attempt_id uuid not null,
  run_id uuid not null, phase text not null, result text not null,
  check ((phase='start' and result='accepted') or (phase='finish' and result in ('succeeded','failed'))),
  primary key(workspace_id,operation_id,fence,attempt_id,phase)
);

create function zenith_queue_fixture.deny_event_change() returns trigger language plpgsql as $$
begin raise exception 'Synthetic observations are append-only'; end $$;
create trigger rehearsal_events_immutable before update or delete on zenith_queue_fixture.events
  for each row execute function zenith_queue_fixture.deny_event_change();

create function zenith_queue_fixture.stage(w text,p text,e text,d text,r text,t text)
returns uuid language plpgsql set search_path=pg_catalog,pg_temp as $$
declare op uuid;
begin
  -- Lock the fixture permit and receipt's current product bindings through the write.
  -- Contended authority fails closed rather than admitting an obsolete snapshot.
  perform 1 from zenith_queue_fixture.current_receipts a
    join zenith_queue_fixture.permits k using(workspace_id,deployment_id,revision_id,review_token)
    where (a.workspace_id,a.project_id,a.environment_id,a.deployment_id,a.revision_id,a.review_token)=(w,p,e,d,r,t)
    for share of a,k skip locked;
  if not found then return null; end if;
  insert into zenith_queue_fixture.jobs(workspace_id,project_id,environment_id,deployment_id,revision_id,review_token)
    values(w,p,e,d,r,t) on conflict(deployment_id) do nothing;
  select j.operation_id into op from zenith_queue_fixture.jobs j
    where (j.workspace_id,j.project_id,j.environment_id,j.deployment_id,j.revision_id,j.review_token)=(w,p,e,d,r,t);
  return op;
end $$;

-- The same lock order (capacity first, job second) is used everywhere that
-- reserves/releases capacity. SKIP LOCKED makes competing claims non-blocking.
create function zenith_queue_fixture.claim(w text,worker text)
returns setof zenith_queue_fixture.jobs language plpgsql set search_path=pg_catalog,pg_temp as $$
declare candidate uuid;
begin
  if worker is null or worker !~ '^[a-z0-9_-]{1,64}$' then return; end if;
  perform 1 from zenith_queue_fixture.capacity where id=1 and held_by is null for update skip locked;
  if not found then return; end if;
  select j.operation_id into candidate from zenith_queue_fixture.jobs j
    join zenith_queue_fixture.current_receipts a using(workspace_id,project_id,environment_id,deployment_id,revision_id,review_token)
    join zenith_queue_fixture.permits k using(workspace_id,deployment_id,revision_id,review_token)
    where j.workspace_id=w and j.state='queued' and j.fence<3 and j.available_at<=clock_timestamp()
    order by j.created_at,j.operation_id limit 1 for update of j skip locked for share of a,k skip locked;
  if not found then return; end if;
  update zenith_queue_fixture.capacity set held_by=candidate where id=1;
  return query update zenith_queue_fixture.jobs set state='leased',owner_id=worker,
    attempt_id=gen_random_uuid(),fence=fence+1,lease_until=clock_timestamp()+interval '30 seconds'
    where operation_id=candidate returning *;
end $$;

create function zenith_queue_fixture.begin_handoff(w text,op uuid,f integer,worker text,attempt uuid)
returns boolean language plpgsql set search_path=pg_catalog,pg_temp as $$
declare j zenith_queue_fixture.jobs%rowtype;
begin
  select * into j from zenith_queue_fixture.jobs q
    where (q.workspace_id,q.operation_id,q.fence,q.owner_id,q.attempt_id)=(w,op,f,worker,attempt)
      and q.state='leased' and q.lease_until>clock_timestamp() for update skip locked;
  if not found then return false; end if;
  perform 1 from zenith_queue_fixture.current_receipts a
    join zenith_queue_fixture.permits k using(workspace_id,deployment_id,revision_id,review_token)
    where (a.workspace_id,a.project_id,a.environment_id,a.deployment_id,a.revision_id,a.review_token)=
          (j.workspace_id,j.project_id,j.environment_id,j.deployment_id,j.revision_id,j.review_token)
    for share of a,k skip locked;
  if not found then return false; end if;
  update zenith_queue_fixture.jobs q set state='uncertain',lease_until=null
    where q.operation_id=op and q.lease_until>clock_timestamp()
      and exists(select 1 from zenith_queue_fixture.capacity s where s.held_by=op);
  return found;
end $$;

create function zenith_queue_fixture.reap_unsent(w text,op uuid)
returns boolean language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  perform 1 from zenith_queue_fixture.capacity where id=1 and held_by=op for update;
  if not found then return false; end if;
  update zenith_queue_fixture.jobs set state=case when fence<3 then 'queued' else 'failed' end,
    owner_id=null,attempt_id=null,lease_until=null,available_at=clock_timestamp()+fence*interval '1 second'
    where workspace_id=w and operation_id=op and state='leased' and lease_until <= clock_timestamp();
  if not found then return false; end if;
  update zenith_queue_fixture.capacity set held_by=null where id=1 and held_by=op;
  return true;
end $$;

create function zenith_queue_fixture.reconcile(w text,op uuid)
returns text language plpgsql set search_path=pg_catalog,pg_temp as $$
declare j zenith_queue_fixture.jobs%rowtype; seen uuid; terminal text;
begin
  perform 1 from zenith_queue_fixture.capacity where id=1 and held_by=op for update;
  if not found then
    -- Idempotent replay after terminal commit. A different workspace learns nothing.
    return (select state from zenith_queue_fixture.jobs where workspace_id=w and operation_id=op
      and state in ('succeeded','failed'));
  end if;
  select * into j from zenith_queue_fixture.jobs where workspace_id=w and operation_id=op for update;
  if not found then return null; end if;
  if j.state not in ('uncertain','running') then return j.state; end if;

  select s.run_id,z.result into seen,terminal from zenith_queue_fixture.events s
    left join zenith_queue_fixture.events z
      on (z.workspace_id,z.deployment_id,z.revision_id,z.review_token,z.operation_id,z.fence,z.owner_id,z.attempt_id,z.run_id)=
         (s.workspace_id,s.deployment_id,s.revision_id,s.review_token,s.operation_id,s.fence,s.owner_id,s.attempt_id,s.run_id)
      and z.phase='finish'
    where s.phase='start' and
      (s.workspace_id,s.deployment_id,s.revision_id,s.review_token,s.operation_id,s.fence,s.owner_id,s.attempt_id)=
      (j.workspace_id,j.deployment_id,j.revision_id,j.review_token,j.operation_id,j.fence,j.owner_id,j.attempt_id);
  if not found or (j.observed_run_id is not null and j.observed_run_id<>seen) then return j.state; end if;
  update zenith_queue_fixture.jobs set state=coalesce(terminal,'running'),observed_run_id=seen where operation_id=op;
  if terminal is not null then update zenith_queue_fixture.capacity set held_by=null where id=1 and held_by=op; end if;
  return coalesce(terminal,'running');
end $$;

revoke all on all functions in schema zenith_queue_fixture from public;
revoke all on all tables in schema zenith_queue_fixture from public;
commit;
