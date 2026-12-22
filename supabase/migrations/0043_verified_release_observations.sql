-- Explicit AWS release only. Installing this creates NO policy, live authority, serving state or cloud resource.
create table if not exists zenith_execution.ingress_enrollments(
 workspace_id text not null,project_id text not null,environment_id text not null,mode text not null check(mode in('customer-owned','zenith-managed')),
 primary key(workspace_id,project_id,environment_id,mode),version integer not null check(version>0),enabled boolean not null default false,
 provider_policy_digest text not null check(provider_policy_digest~'^[a-f0-9]{64}$'),target_digest text not null check(target_digest~'^[a-f0-9]{64}$'),
 policy jsonb not null check(jsonb_typeof(policy)='object' and octet_length(policy::text)<8192),valid_until timestamptz not null check(isfinite(valid_until)));
create table if not exists zenith_execution.ingress_probes(
 operation_id text not null references zenith_execution.requests(operation_id),claim_id uuid not null,generation integer not null check(generation>0),
 binding_digest text not null check(binding_digest~'^[a-f0-9]{64}$'),trace_root text not null unique check(trace_root~'^1-[a-f0-9]{8}-[a-f0-9]{24}$'),
 sampled_at timestamptz not null default clock_timestamp(),pending jsonb not null check(jsonb_typeof(pending)='object' and octet_length(pending::text)<32768),
 primary key(operation_id,claim_id,generation));
create table if not exists zenith_execution.serving_evidence(
 operation_id text primary key references zenith_execution.requests(operation_id), workspace_id text not null,project_id text not null,environment_id text not null,deployment_id text not null,revision_id text not null,
 foreign key(workspace_id,project_id,environment_id,deployment_id,revision_id,operation_id) references zenith_execution.requests(workspace_id,project_id,environment_id,deployment_id,revision_id,operation_id),
 claim_id uuid not null,generation integer not null,operation_fence bigint not null check(operation_fence>0),review_digest text not null check(review_digest~'^[a-f0-9]{64}$'),
 artifact_digest text not null check(artifact_digest~'^sha256:[a-f0-9]{64}$'),binding_digest text not null check(binding_digest~'^[a-f0-9]{64}$'),
 receipt_digest text unique not null check(receipt_digest~'^[a-f0-9]{64}$'),observed_at timestamptz not null default clock_timestamp(),
 proof jsonb not null check(jsonb_typeof(proof)='object' and octet_length(proof::text)<16384),
 foreign key(operation_id,claim_id,generation) references zenith_execution.ingress_probes(operation_id,claim_id,generation));
create table if not exists zenith_execution.publications(
 id bigint generated always as identity primary key,operation_id text not null unique references zenith_execution.serving_evidence(operation_id),
 previous_revision_id text,receipt_digest text not null unique references zenith_execution.serving_evidence(receipt_digest),
 published_at timestamptz not null default clock_timestamp());
-- Keep the successful operation as well as the prior revision. A revision may be redeployed more than once.
alter table zenith_execution.publications add column if not exists previous_operation_id text references zenith_execution.publications(operation_id);
-- Only exact native resource streams; a project-, service- or tenant-wide stream prefix isn't a release binding.
create table if not exists zenith_execution.provider_streams(
 operation_id text not null references zenith_execution.requests(operation_id),source_kind text not null check(source_kind in('build','runtime')),
 stream_digest text not null check(stream_digest~'^[a-f0-9]{64}$'), account_id text not null check(account_id~'^[0-9]{12}$'),region text not null,
 native_resource text not null check(length(native_resource) between 1 and 256),group_name text not null check(length(group_name) between 1 and 256),
 stream_name text not null check(length(stream_name) between 1 and 512),window_start timestamptz not null,window_end timestamptz not null,
 primary key(operation_id,source_kind,stream_digest),check(window_end>window_start and window_end<=window_start+interval '24 hours'));
create table if not exists zenith_execution.provider_lines(
 seq bigint generated always as identity primary key,operation_id text not null,source_kind text not null,stream_digest text not null,
 foreign key(operation_id,source_kind,stream_digest) references zenith_execution.provider_streams(operation_id,source_kind,stream_digest),
 event_digest text not null check(event_digest~'^[a-f0-9]{64}$'),at timestamptz not null, message text not null check(octet_length(message)<=4096),
 redacted boolean not null,truncated boolean not null,unique(operation_id,source_kind,stream_digest,event_digest));
create index if not exists provider_lines_by_release on zenith_execution.provider_lines(operation_id,source_kind,seq);
create table if not exists zenith_execution.provider_cursors(
 operation_id text not null,source_kind text not null,stream_digest text not null,
 foreign key(operation_id,source_kind,stream_digest) references zenith_execution.provider_streams(operation_id,source_kind,stream_digest),
 primary key(operation_id,source_kind,stream_digest),version bigint not null default 1,cursor_value text check(length(cursor_value)<=1024),
 complete boolean not null default false,partial boolean not null default false,checked_at timestamptz not null default clock_timestamp());
create or replace function zenith_execution.guard_observer() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
 if tg_table_name='ingress_enrollments' then
 if tg_op='INSERT' and new.version=1 then return new;end if;
 if tg_op='UPDATE' then
  if (new.workspace_id,new.project_id,new.environment_id,new.mode)=(old.workspace_id,old.project_id,old.environment_id,old.mode) and new.version=old.version+1 then return new;end if;
 end if;
 end if;
 raise exception 'Native observation identity and history are immutable';
end $$;
create or replace trigger ingress_new before insert on zenith_execution.ingress_enrollments for each row execute function zenith_execution.guard_observer();
do $$ declare t text;begin foreach t in array array['ingress_enrollments','ingress_probes','serving_evidence','publications','provider_streams','provider_lines','provider_cursors'] loop
 execute format('revoke all on zenith_execution.%I from public,anon,authenticated,service_role',t);
 execute format('alter table zenith_execution.%I enable row level security',t);
 if t<>'provider_cursors' then
  execute format('create or replace trigger observer_history before update or delete on zenith_execution.%I for each row execute function zenith_execution.guard_observer()',t);
 end if;
 execute format('create or replace trigger observer_no_truncate before truncate on zenith_execution.%I for each statement execute function zenith_execution.guard_observer()',t);
end loop;end $$;
revoke all on all sequences in schema zenith_execution from public,anon,authenticated,service_role;
revoke all on function zenith_execution.guard_observer() from public,anon,authenticated,service_role;
-- A product-store success/write cannot move traffic identity to an explicit revision without a record in the same transaction.
-- SECURITY DEFINER only for a yes/no guard (no return data) so normal product updates need no read privilege on private evidence.
create or replace function zenith_execution.guard_explicit_publication() returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
 if tg_table_name='environments' then
  if new.deployed_revision_id is not distinct from old.deployed_revision_id then return new;end if;
  if exists(select 1 from zenith_execution.requests r where r.workspace_id=old.workspace_id and r.project_id=old.project_id and r.environment_id=old.id
      and (r.deployment_id=old.active_deployment_id or r.revision_id=new.deployed_revision_id))
  and not exists(select 1 from zenith_execution.publications p join zenith_execution.requests r using(operation_id)
      where r.workspace_id=old.workspace_id and r.project_id=old.project_id and r.environment_id=old.id and r.deployment_id=old.active_deployment_id and
      r.revision_id=new.deployed_revision_id and p.previous_revision_id is not distinct from old.deployed_revision_id and r.state in('running','reconciliation_required') and new.active_deployment_id is null)
  then raise exception 'Exact verified publication required';end if;
 elsif old.data->>'executionProtocol'='explicit-v1' then
  if new.data->>'executionProtocol' is distinct from 'explicit-v1' or new.data->>'operationId' is distinct from old.data->>'operationId' then raise exception 'Immutable protocol identity';end if;
  if (new.status='succeeded' and old.status is distinct from new.status or new.data->'outputs' is distinct from old.data->'outputs')
  and not exists(select 1 from zenith_execution.publications p join zenith_execution.requests r using(operation_id)
        where r.workspace_id=old.workspace_id and r.project_id=old.project_id and r.environment_id=old.environment_id and r.deployment_id=old.id and r.revision_id=old.revision_id
        and r.operation_id=old.data->>'operationId' and r.state in('running','reconciliation_required'))
  then raise exception 'Exact verified publication required';end if;
 end if;
 return new;
end $$;
revoke all on function zenith_execution.guard_explicit_publication() from public,anon,authenticated,service_role;
create or replace trigger exact_serving_pointer before update of deployed_revision_id on public.environments for each row execute function zenith_execution.guard_explicit_publication();
create or replace trigger exact_serving_result before update of status,data on public.deployments for each row execute function zenith_execution.guard_explicit_publication();

-- Called only after the native protocol has revalidated source, configuration, approvals, execution policy and cross-account target in this SAME TX.
-- Independently require product ownership, exact provider evidence/current enrollment, all predecessors, and live claim + platform lease here as well.
create or replace function zenith_execution.publish_verified(w text,p text,e text,d text,r text,o text,c uuid,g int,f bigint,b text,h text)
returns boolean language plpgsql security invoker set search_path=pg_catalog as $$
declare x record; lim int;
begin
 select req.previous_revision_id,obs.proof,req.artifact_digest into x from zenith_execution.requests req
 join zenith_execution.stage_attempts s on s.operation_id=req.operation_id and s.stage='verify' and s.claim_id=c and s.generation=g
 join zenith_execution.serving_evidence obs on (obs.operation_id,obs.claim_id,obs.generation,obs.operation_fence,obs.receipt_digest,obs.binding_digest)
    =(req.operation_id,c,g,f,h,b)
 join zenith_execution.ingress_probes j on (j.operation_id,j.claim_id,j.generation,j.binding_digest)=(obs.operation_id,c,g,b)
 join zenith_execution.ingress_enrollments i on (i.workspace_id,i.project_id,i.environment_id,i.mode,i.provider_policy_digest,i.target_digest)=
     (req.workspace_id,req.project_id,req.environment_id,req.mode,req.provider_policy_digest,req.target_digest)
 join platform.operations n on n.workspace_id=req.workspace_id and n.id=req.operation_id and n.environment_id=req.environment_id and n.project_id=req.project_id
 join platform.leases l on (l.workspace_id,l.scope,l.fence_token,l.holder)=(req.workspace_id,n.lease_scope,n.fence_token,'explicit:'||req.operation_id)
 join public.deployments dp on (dp.workspace_id,dp.project_id,dp.environment_id,dp.id,dp.revision_id)=(w,p,e,d,r)
 join public.environments en on (en.workspace_id,en.project_id,en.id)=(w,p,e)
 join public.members m on m.workspace_id=req.workspace_id and m.id=req.requested_by and m.role in ('editor','admin')
 where (req.workspace_id,req.project_id,req.environment_id,req.deployment_id,req.revision_id,req.operation_id)=(w,p,e,d,r,o)
  and req.state='running' and s.state in('claimed','uncertain') and n.status='running' and n.workflow_id='op-'||o||case when n.recovery_epoch>0 then '-e'||n.recovery_epoch::text else '' end and n.lease_scope='env:'||e and n.fence_token=f
  and n.proposal->'input'->>'executionProtocol'='explicit-v1' and n.proposal->'input'->>'reviewDigest'=req.review_digest
  and l.released_at is null and n.recovery_epoch=platform.current_recovery_epoch() and least(n.lease_until,n.expires_at,l.expires_at,i.valid_until,req.valid_until,s.lease_until)>clock_timestamp()
  and i.enabled and i.version::text=obs.proof->>'ingressGeneration' and i.policy->>'host'=obs.proof->>'host' and obs.proof->>'host'~'^[a-z0-9]+([a-z0-9.-]*[a-z0-9])?$'
  and req.review_digest=obs.review_digest and req.artifact_digest=obs.artifact_digest and obs.artifact_digest=obs.proof->>'imageDigest'
  and req.config_digest=obs.proof->>'configDigest' and req.secret_set_digest=obs.proof->>'secretSetDigest'
  and obs.observed_at between clock_timestamp()-interval '90 seconds' and clock_timestamp()
  and j.sampled_at between clock_timestamp()-interval '15 minutes' and clock_timestamp()
  and dp.ended_at is null and dp.data->>'executionProtocol'='explicit-v1' and dp.data->>'operationId'=o and dp.status in('planning','applying','verifying')
  and en.active_deployment_id=d and en.deployed_revision_id is not distinct from req.previous_revision_id
  and (select count(*) from zenith_execution.stage_attempts q where q.operation_id=o and q.stage in('build','publish','provision','rollout') and q.state='observed')=4
 for update of req,s,en,dp for share of obs,j,i,n,l,m;
 if not found then return false;end if;
 insert into zenith_execution.publications(operation_id,previous_revision_id,receipt_digest,previous_operation_id)
 values(o,x.previous_revision_id,h,(select case when prev.revision_id=x.previous_revision_id then prev.operation_id end
 from zenith_execution.publications vp join zenith_execution.requests prev on prev.operation_id=vp.operation_id
 where (prev.workspace_id,prev.project_id,prev.environment_id)=(w,p,e) and prev.state='verified' order by vp.id desc limit 1)) on conflict do nothing;
 get diagnostics lim=row_count;if lim<>1 then return false;end if;
 update public.environments set deployed_revision_id=r,active_deployment_id=null,version=version+1,updated_at=clock_timestamp()
  where workspace_id=w and project_id=p and id=e and active_deployment_id=d and deployed_revision_id is not distinct from x.previous_revision_id;
 get diagnostics lim=row_count;if lim<>1 then raise exception 'Publication writer changed';end if;
 update public.deployments set status='succeeded',ended_at=clock_timestamp(),updated_at=clock_timestamp(),version=version+1,
 data=(data-'error')||jsonb_build_object('outputs',jsonb_build_array(jsonb_build_object('key','url','label','Verified HTTPS origin','value','https://'||(x.proof->>'host'),'kind','url')),'servingEvidence','independent-aws-ingress-v1')
 where workspace_id=w and project_id=p and environment_id=e and id=d and revision_id=r and ended_at is null and data->>'operationId'=o;
 get diagnostics lim=row_count;if lim<>1 then raise exception 'Publication projection changed';end if;
 update public.revisions set data=jsonb_set(data,'{deployedTo}',case when coalesce(data->'deployedTo','[]'::jsonb)? e then data->'deployedTo' else coalesce(data->'deployedTo','[]'::jsonb)||jsonb_build_array(e) end),
  version=version+1,updated_at=clock_timestamp() where workspace_id=w and project_id=p and id=r;
 get diagnostics lim=row_count;if lim<>1 then raise exception 'Publication revision changed';end if;
 return true;
end $$;
revoke all on function zenith_execution.publish_verified(text,text,text,text,text,text,uuid,int,bigint,text,text) from public,anon,authenticated,service_role;
-- Retaining a prior capsule is not permission to roll it out or to undo database changes.
alter table zenith_execution.serving_evidence add column if not exists native_target jsonb check(native_target is null or jsonb_typeof(native_target)='object' and octet_length(native_target::text)<8192);
create table if not exists zenith_execution.recovery_reviews(
 current_operation text not null references zenith_execution.requests(operation_id),previous_operation text not null references zenith_execution.requests(operation_id),
 primary key(current_operation,previous_operation),version integer not null check(version>0),enabled boolean not null default false,
 previous_config_digest text not null check(previous_config_digest~'^[a-f0-9]{64}$'),previous_secret_digest text not null check(previous_secret_digest~'^[a-f0-9]{64}$'),
 target_digest text not null check(target_digest~'^[a-f0-9]{64}$'),data_review_digest text not null check(data_review_digest~'^[a-f0-9]{64}$'),
 reviewed_at timestamptz not null,valid_until timestamptz not null,check(valid_until>reviewed_at and valid_until<=reviewed_at+interval '12 hours'));
alter table zenith_execution.recovery_reviews enable row level security;
revoke all on zenith_execution.recovery_reviews from public,anon,authenticated,service_role;
create or replace function zenith_execution.guard_recovery_review() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
 if tg_op='INSERT' then if new.version=1 then return new;end if;
 elsif tg_op='UPDATE' then if (new.current_operation,new.previous_operation)=(old.current_operation,old.previous_operation) and new.version=old.version+1 then return new;end if;
 end if;raise exception 'Immutable recovery review generation';end $$;
create or replace trigger check_recovery_review before insert or update or delete on zenith_execution.recovery_reviews for each row execute function zenith_execution.guard_recovery_review();
create or replace trigger no_recovery_review_truncate before truncate on zenith_execution.recovery_reviews for each statement execute function zenith_execution.guard_recovery_review();
revoke all on function zenith_execution.guard_recovery_review() from public,anon,authenticated,service_role;
create table if not exists zenith_execution.monitor_samples(
 operation_id text not null references zenith_execution.requests(operation_id),sample_minute timestamptz not null,
 primary key(operation_id,sample_minute),receipt_digest text not null references zenith_execution.serving_evidence(receipt_digest),recorded_at timestamptz not null default clock_timestamp(),
 state text not null check(state in('matching-task-set','unconfirmed')),task_count integer,check((state='matching-task-set' and task_count between 1 and 16) or (state='unconfirmed' and task_count is null)));
alter table zenith_execution.monitor_samples enable row level security;
revoke all on zenith_execution.monitor_samples from public,anon,authenticated,service_role;
-- Retain history evidence; stdout and minute samples are separate short-lived operational data. No generic release authority can erase recent records.
create or replace function zenith_execution.log_retention() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
 if tg_op='DELETE' then
 if tg_table_name='provider_lines' then if old.at<clock_timestamp()-interval '7 days' then return old;end if;
 elsif tg_table_name='monitor_samples' then if old.recorded_at<clock_timestamp()-interval '7 days' then return old;end if;
 end if;end if;raise exception 'Release telemetry retention is still active';
end $$;
create or replace trigger observer_history before update or delete on zenith_execution.provider_lines for each row execute function zenith_execution.log_retention();
create or replace trigger observer_history before update or delete on zenith_execution.monitor_samples for each row execute function zenith_execution.log_retention();
create or replace trigger observer_no_truncate before truncate on zenith_execution.monitor_samples for each statement execute function zenith_execution.guard_observer();
revoke all on function zenith_execution.log_retention() from public,anon,authenticated,service_role;
-- Optional independent inventory & finalized billing imports. No producer, retention change, spend setting or quota release is enabled by installation.
create table if not exists zenith_execution.teardown_inventory(
 operation_id text not null references zenith_execution.requests(operation_id),inventory_digest text not null check(inventory_digest~'^[a-f0-9]{64}$'),
 primary key(operation_id,inventory_digest),target_digest text not null check(target_digest~'^[a-f0-9]{64}$'),producer text not null check(length(producer) between 1 and 128),
 complete boolean not null default false,regional_and_global boolean not null,fully_paginated boolean not null,ownership_reconciled boolean not null,
 remaining integer not null check(remaining between 0 and 100000),scan_through timestamptz not null,valid_until timestamptz not null,
 check(not complete or (regional_and_global and fully_paginated and ownership_reconciled)), check(valid_until>scan_through and valid_until<=scan_through+interval '30 minutes'));
create table if not exists zenith_execution.release_statements(
 operation_id text not null,inventory_digest text not null,foreign key(operation_id,inventory_digest) references zenith_execution.teardown_inventory(operation_id,inventory_digest),
 statement_digest text not null check(statement_digest~'^[a-f0-9]{64}$'),primary key(operation_id,statement_digest),target_digest text not null check(target_digest~'^[a-f0-9]{64}$'),
 producer text not null check(length(producer) between 1 and 128),attribution text not null check(attribution='exact-operation'),currency text not null check(currency='USD'),
 amount_milli_usd bigint not null check(amount_milli_usd between 0 and 1000000000000),period_end timestamptz not null,finalized_at timestamptz not null check(finalized_at>=period_end));
do $$ declare t text;begin foreach t in array array['teardown_inventory','release_statements'] loop
 execute format('revoke all on zenith_execution.%I from public,anon,authenticated,service_role',t);
 execute format('alter table zenith_execution.%I enable row level security',t);
 execute format('create or replace trigger observer_history before update or delete on zenith_execution.%I for each row execute function zenith_execution.guard_observer()',t);
 execute format('create or replace trigger observer_no_truncate before truncate on zenith_execution.%I for each statement execute function zenith_execution.guard_observer()',t);
end loop;end $$;

-- Private immutable rollback capsule. Plain settings are those already in the verified revision;
-- secret *locators and versions only*, never customer secret values or credentials.
create table if not exists zenith_execution.restore_capsules(
 operation_id text primary key references zenith_execution.serving_evidence(operation_id),receipt_digest text not null unique references zenith_execution.serving_evidence(receipt_digest),
 capsule_digest text not null check(capsule_digest~'^[a-f0-9]{64}$'),
 capsule jsonb not null check(jsonb_typeof(capsule)='object' and octet_length(capsule::text)<=49152));
create table if not exists zenith_execution.retained_checks(
 current_operation text not null references zenith_execution.publications(operation_id),previous_operation text not null references zenith_execution.restore_capsules(operation_id),
 receipt_digest text primary key check(receipt_digest~'^[a-f0-9]{64}$'),fingerprint text not null check(fingerprint~'^[a-f0-9]{64}$'),
 reviewed_at timestamptz not null,valid_until timestamptz not null,check(valid_until>reviewed_at and valid_until<=reviewed_at+interval '30 minutes'));
create index if not exists retained_checks_by_lineage on zenith_execution.retained_checks(current_operation,previous_operation,valid_until desc);
create table if not exists zenith_execution.retained_withdrawals(
 id bigint generated always as identity primary key,current_operation text not null references zenith_execution.publications(operation_id),previous_operation text not null references zenith_execution.restore_capsules(operation_id),
 fingerprint text not null check(fingerprint~'^[a-f0-9]{64}$'),observed_at timestamptz not null default clock_timestamp());
create index if not exists retained_withdrawals_lineage on zenith_execution.retained_withdrawals(current_operation,previous_operation,fingerprint,observed_at desc);
do $$ declare tbl text;begin foreach tbl in array array['restore_capsules','retained_checks','retained_withdrawals'] loop
 execute format('revoke all on zenith_execution.%I from public,anon,authenticated,service_role',tbl);
 execute format('alter table zenith_execution.%I enable row level security',tbl);
 execute format('create or replace trigger observer_history before update or delete on zenith_execution.%I for each row execute function zenith_execution.guard_observer()',tbl);
 execute format('create or replace trigger observer_no_truncate before truncate on zenith_execution.%I for each statement execute function zenith_execution.guard_observer()',tbl);
end loop;end $$;

-- Acquire a database generation before external reads. Only the newest read of
-- the exact pair/compatibility fingerprint can settle. Loss/timeout remains held.
create table if not exists zenith_execution.retained_read_fences(
 current_operation text not null, previous_operation text not null, fingerprint text not null check(fingerprint~'^[a-f0-9]{64}$'),
 primary key(current_operation,previous_operation,fingerprint),foreign key(current_operation,previous_operation) references zenith_execution.recovery_reviews(current_operation,previous_operation),
 generation bigint not null check(generation>0),state text not null check(state in('reading','verified','withdrawn')),started_at timestamptz not null);
alter table zenith_execution.retained_read_fences enable row level security;
revoke all on zenith_execution.retained_read_fences from public,anon,authenticated,service_role;
create or replace function zenith_execution.guard_retained_read_fence() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
 if tg_op='INSERT' then if new.generation=1 and new.state='reading' then return new;end if;
 elsif tg_op='UPDATE' and (new.current_operation,new.previous_operation,new.fingerprint)=(old.current_operation,old.previous_operation,old.fingerprint) then
  if new.generation=old.generation+1 and new.state='reading' then return new;end if;
  if new.generation=old.generation and new.started_at=old.started_at and old.state='reading' and new.state in('verified','withdrawn') then return new;end if;
 end if;raise exception 'Observation generation no longer current';
end $$;
revoke all on function zenith_execution.guard_retained_read_fence() from public,anon,authenticated,service_role;
create or replace trigger retained_read_generation before insert or update or delete on zenith_execution.retained_read_fences for each row execute function zenith_execution.guard_retained_read_fence();
create or replace trigger retained_read_no_truncate before truncate on zenith_execution.retained_read_fences for each statement execute function zenith_execution.guard_retained_read_fence();
-- Earlier receipts lack this generation and must be refreshed, never backfilled.
alter table zenith_execution.retained_checks add column if not exists read_generation bigint check(read_generation>0);
alter table zenith_execution.retained_withdrawals add column if not exists read_generation bigint check(read_generation>0);
