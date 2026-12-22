-- Exact-run, capped LOCAL REHEARSAL observations. Intentionally cannot record actual
-- AWS evidence, mint a serving address, dispatch work, authorize rollback, or clear costs.
-- Source of identities is 0036's admitted intake. No snapshots, raw logs, arbitrary
-- messages, URLs, secret refs or credential fields are accepted or retained.
create table if not exists public.beta_release_observations (
  workspace_id text not null, project_id text not null, environment_id text not null,
  deployment_id text not null, revision_id text not null, generation bigint not null check(generation>=0),
  mode text not null check(mode in ('customer-owned','zenith-managed')),
  origin text not null default 'local-rehearsal' check(origin='local-rehearsal'),
  source text not null, sequence integer not null check(sequence>0), code text not null,
  observed_at timestamptz not null, recorded_at timestamptz not null default clock_timestamp(),
  evidence_digest text not null check(evidence_digest ~ '^[a-f0-9]{64}$'),
  review_digest text not null check(review_digest ~ '^[a-f0-9]{64}$'),
  source_digest text not null check(source_digest ~ '^[a-f0-9]{64}$'),
  target_digest text not null check(target_digest ~ '^[a-f0-9]{64}$'), dispatch_id uuid not null,
  primary key(deployment_id,generation,source,sequence),
  foreign key(workspace_id,project_id,environment_id,deployment_id,revision_id)
    references public.beta_release_intake(workspace_id,project_id,environment_id,deployment_id,revision_id) on delete cascade,
  check ((source='build' and code in ('build_started','build_finished','build_failed'))
    or (source='rollout' and code in ('rollout_started','rollout_stopped','rollout_finished'))
    or (source='https' and code in ('identity_correlated','reachability_only','identity_mismatch','observation_stale','not_observed'))
    or (source='monitor' and code in ('health_reported','health_failed','signal_unavailable'))
    or (source='recovery' and code in ('prior_capsule_matched','retained_inputs_unavailable','no_predecessor','recovery_not_proven'))
    or (source='cleanup' and code in ('absence_observed','retained_assets','inventory_unconfirmed')))
);
create index if not exists beta_release_observations_recent on public.beta_release_observations(deployment_id,generation,recorded_at desc,source,sequence desc);
alter table public.beta_release_observations enable row level security;
revoke all on public.beta_release_observations from public,anon,authenticated,service_role;

-- Owner-run local validation worker only. No role on a deployed web/API client is
-- granted execute. Any independent, future live-write authority needs a separate migration.
create or replace function public.zenith_append_release_rehearsal(p_witness jsonb,p_note jsonb)
returns text language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  v public.beta_release_intake%rowtype; held public.reviewed_deployment_outbox%rowtype;
  prior public.beta_release_observations%rowtype; s text:=p_note->>'source'; c text:=p_note->>'code';
  n integer; at_time timestamptz; now_at timestamptz; total integer; newest integer; latest_at timestamptz;
begin
  if jsonb_typeof(p_witness) is distinct from 'object' or jsonb_typeof(p_note) is distinct from 'object'
     or p_witness - array['workspaceId','projectId','environmentId','deploymentId','revisionId','mode','generation','reviewDigest','sourceDigest','targetDigest','dispatchId'] <> '{}'::jsonb
     or p_note - array['source','sequence','code','observedAt','evidenceDigest'] <> '{}'::jsonb
     or not(p_witness ?& array['workspaceId','projectId','environmentId','deploymentId','revisionId','mode','generation','reviewDigest','sourceDigest','targetDigest','dispatchId'])
     or jsonb_typeof(p_witness->'generation') is distinct from 'number'
     or jsonb_typeof(p_note->'sequence') is distinct from 'number'
     or not(p_note ?& array['source','sequence','code','observedAt','evidenceDigest'])
     or (p_note->>'sequence') is null or (p_note->>'sequence') !~ '^[1-9][0-9]{0,9}$'
     or coalesce(p_note->>'evidenceDigest','') !~ '^[a-f0-9]{64}$'
     or coalesce(p_note->>'observedAt','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]{8,15}(Z|[+-][0-9]{2}:[0-9]{2})$' then return 'refused'; end if;
  n:=(p_note->>'sequence')::integer; at_time:=(p_note->>'observedAt')::timestamptz;
  -- Match the original hold before taking the child intake lock. A revoked or replaced
  -- writer cannot append or replay a positive note after a callback arrives late.
  select * into held from public.reviewed_deployment_outbox where deployment_id=p_witness->>'deploymentId' for share;
  if not found or held.state<>'held' then return 'refused'; end if;
  select * into v from public.beta_release_intake where deployment_id=held.deployment_id for update;
  if not found or v.state<>'validated_held' or v.expiry<=clock_timestamp()
    or (v.workspace_id,v.project_id,v.environment_id,v.deployment_id,v.revision_id,v.mode,v.review_digest,v.source_digest,v.target_digest,v.dispatch_id::text,v.generation::text)
       is distinct from
       (p_witness->>'workspaceId',p_witness->>'projectId',p_witness->>'environmentId',p_witness->>'deploymentId',p_witness->>'revisionId',p_witness->>'mode',p_witness->>'reviewDigest',p_witness->>'sourceDigest',p_witness->>'targetDigest',p_witness->>'dispatchId',p_witness->>'generation')
    or (held.workspace_id,held.project_id,held.environment_id,held.revision_id) is distinct from (v.workspace_id,v.project_id,v.environment_id,v.revision_id)
    or not exists(select 1 from public.environments e join public.deployments d on (d.workspace_id,d.project_id,d.environment_id,d.id,d.revision_id)=(v.workspace_id,v.project_id,e.id,v.deployment_id,v.revision_id)
      where (e.workspace_id,e.project_id,e.id,e.active_deployment_id)=(v.workspace_id,v.project_id,v.environment_id,v.deployment_id)
      and d.status='planning' and d.ended_at is null and d.data @> '{"guidedReviewHeld":true}'::jsonb)
    then return 'refused'; end if;
  select * into prior from public.beta_release_observations where deployment_id=v.deployment_id and generation=v.generation and source=s and sequence=n;
  if found then
    if (prior.code,prior.observed_at,prior.evidence_digest) is not distinct from (c,at_time,p_note->>'evidenceDigest')
      then return 'replayed'; else return 'conflict'; end if;
  end if;
  now_at:=clock_timestamp();
  if at_time > now_at + interval '1 second' or at_time < now_at - interval '5 minutes' then return 'stale'; end if;
  select count(*) into total from public.beta_release_observations where deployment_id=v.deployment_id;
  if total>=256 then return 'capped'; end if;
  select max(sequence),max(observed_at) into newest,latest_at from public.beta_release_observations
     where deployment_id=v.deployment_id and generation=v.generation and source=s;
  if newest>=n or latest_at>at_time then return 'stale'; end if;
  insert into public.beta_release_observations(workspace_id,project_id,environment_id,deployment_id,revision_id,generation,mode,source,sequence,code,observed_at,evidence_digest,review_digest,source_digest,target_digest,dispatch_id)
    values(v.workspace_id,v.project_id,v.environment_id,v.deployment_id,v.revision_id,v.generation,v.mode,s,n,c,at_time,p_note->>'evidenceDigest',v.review_digest,v.source_digest,v.target_digest,v.dispatch_id);
  return 'recorded';
exception when check_violation or not_null_violation or invalid_text_representation or datetime_field_overflow or numeric_value_out_of_range or invalid_datetime_format then return 'refused';
end $$;
revoke all on function public.zenith_append_release_rehearsal(jsonb,jsonb) from public,anon,authenticated,service_role;

-- Privileged app read only. Current member and exact current scope are checked in SQL
-- in addition to the authenticated external GET. Retained observations never assert live serving.
create or replace function public.zenith_read_release_observations(p_request jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  v public.beta_release_intake%rowtype; result jsonb; amount integer; used integer; role_name text;
  w text:=p_request->>'workspaceId'; p text:=p_request->>'projectId'; e text:=p_request->>'environmentId';
  d text:=p_request->>'deploymentId'; r text:=p_request->>'revisionId'; a text:=p_request->>'principalId';
begin
  if jsonb_typeof(p_request) is distinct from 'object' or p_request - array['workspaceId','projectId','environmentId','deploymentId','revisionId','principalId','role']<>'{}'::jsonb then return null; end if;
  select role into role_name from public.members m where m.workspace_id=w and m.id=a for share;
  if not found or role_name not in ('viewer','editor','admin') or role_name is distinct from p_request->>'role' then return null; end if;
  select i.* into v from public.beta_release_intake i
   join public.projects proj on (proj.workspace_id,proj.id)=(i.workspace_id,i.project_id)
   join public.environments env on (env.workspace_id,env.project_id,env.id)=(i.workspace_id,i.project_id,i.environment_id)
   join public.deployments run on (run.workspace_id,run.project_id,run.environment_id,run.id,run.revision_id)=(i.workspace_id,i.project_id,i.environment_id,i.deployment_id,i.revision_id)
   join public.revisions rev on (rev.workspace_id,rev.project_id,rev.id)=(i.workspace_id,i.project_id,i.revision_id)
   where (i.workspace_id,i.project_id,i.environment_id,i.deployment_id,i.revision_id)=(w,p,e,d,r) for share of i;
  if not found then return null; end if;
  -- Retain old generations for audit, but never substitute them for the selected generation.
  select count(*),count(*) filter(where generation=v.generation) into used,amount from public.beta_release_observations
   where workspace_id=w and project_id=p and environment_id=e and deployment_id=d and revision_id=r;
  select coalesce(jsonb_agg(jsonb_build_object('source',b.source,'sequence',b.sequence,'code',b.code,'observedAt',b.observed_at) order by b.recorded_at desc,b.source,b.sequence desc),'[]'::jsonb)
   into result from (select source,sequence,code,observed_at,recorded_at from public.beta_release_observations
    where (workspace_id,project_id,environment_id,deployment_id,revision_id,generation,mode,review_digest,source_digest,target_digest,dispatch_id)
    =(w,p,e,d,r,v.generation,v.mode,v.review_digest,v.source_digest,v.target_digest,v.dispatch_id) order by recorded_at desc,source,sequence desc limit 32)b;
  return jsonb_build_object('scope',jsonb_build_object('workspaceId',w,'projectId',p,'environmentId',e,'deploymentId',d,'revisionId',r),
    'mode',v.mode,'origin','local-rehearsal','available',amount,'capped',used>=256,'entries',result);
end $$;
revoke all on function public.zenith_read_release_observations(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.zenith_read_release_observations(jsonb) to service_role;
