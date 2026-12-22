-- Distinct from held-validation 0036. No policy, enrollment, worker, credential or cloudy side effect is installed.
create schema if not exists zenith_execution;
revoke all on schema zenith_execution from public,anon,authenticated,service_role;
create table if not exists zenith_execution.budgets(
 dimension text not null check(dimension in('global','workspace')), key text not null check(key<>''), primary key(dimension,key),
 check(dimension<>'global' or key='all'), version integer not null check(version>0), enabled boolean not null default false,
 build_slots integer not null check(build_slots between 1 and 1000), runtime_tasks integer not null check(runtime_tasks between 2 and 10000),
 exposure_milli_usd bigint not null check(exposure_milli_usd between 1 and 100000000000), valid_until timestamptz not null check(isfinite(valid_until)));
create table if not exists zenith_execution.policies(
 workspace_id text not null,project_id text not null,environment_id text not null,mode text not null check(mode in('customer-owned','zenith-managed')),
 primary key(workspace_id,project_id,environment_id,mode),version integer not null check(version>0), enabled boolean not null default false,
 provider_policy_digest text not null check(provider_policy_digest ~ '^[a-f0-9]{64}$'),target_digest text not null check(target_digest ~ '^[a-f0-9]{64}$'),
 upper_cost_milli_usd bigint not null check(upper_cost_milli_usd between 1 and 100000000000), worker_identity text not null check(worker_identity ~ '^[a-zA-Z0-9_.:-]{1,128}$'),
 temporal_namespace text not null check(temporal_namespace ~ '^[a-zA-Z0-9_.-]{1,128}$'),endpoint_digest text not null check(endpoint_digest ~ '^[a-f0-9]{64}$'),
 task_queue text not null check(task_queue='zenith-execution'),valid_until timestamptz not null check(isfinite(valid_until)));
create table if not exists zenith_execution.enrollments(
 workspace_id text not null,actor_id text not null,primary key(workspace_id,actor_id),version integer not null check(version>0),
 enabled boolean not null default false,valid_until timestamptz not null check(isfinite(valid_until)));
create or replace function zenith_execution.operator_generation() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
 if tg_op in('DELETE','TRUNCATE') then raise exception 'Operator history must be retained'; end if;
 if tg_op='INSERT' and new.version<>1 then raise exception 'Invalid initial authority'; end if;
 if tg_op='UPDATE' and (new.version<>old.version+1 or
    (to_jsonb(new)-array['version','enabled','build_slots','runtime_tasks','exposure_milli_usd','valid_until','provider_policy_digest','target_digest','upper_cost_milli_usd','worker_identity','temporal_namespace','endpoint_digest'])
    is distinct from (to_jsonb(old)-array['version','enabled','build_slots','runtime_tasks','exposure_milli_usd','valid_until','provider_policy_digest','target_digest','upper_cost_milli_usd','worker_identity','temporal_namespace','endpoint_digest']))
    then raise exception 'Invalid authority generation'; end if;
 return new;
end $$;
do $$ declare t text; begin
 foreach t in array array['budgets','policies','enrollments'] loop
 execute format('create or replace trigger operator_generation before insert or update or delete on zenith_execution.%I for each row execute function zenith_execution.operator_generation()',t);
 execute format('create or replace trigger no_truncate before truncate on zenith_execution.%I for each statement execute function zenith_execution.operator_generation()',t);
 end loop;
end $$;

create table if not exists zenith_execution.requests(
 operation_id text primary key,workspace_id text not null,project_id text not null,environment_id text not null,deployment_id text unique not null references public.deployments(id),
 revision_id text not null references public.revisions(id),requested_by text not null,request_id uuid not null,
 unique(workspace_id,project_id,environment_id,deployment_id,revision_id,operation_id), unique(workspace_id,requested_by,request_id),
 unique(workspace_id,environment_id,requested_by,review_digest),
 foreign key(workspace_id,operation_id) references platform.operations(workspace_id,id),
 mode text not null check(mode in('customer-owned','zenith-managed')),region text not null,service_id text not null,commit_sha text not null check(commit_sha ~ '^[a-f0-9]{40}$'),
 review_digest text not null check(review_digest ~ '^[a-f0-9]{64}$'),source_digest text not null check(source_digest ~ '^[a-f0-9]{64}$'),
 manifest_digest text not null check(manifest_digest ~ '^[a-f0-9]{64}$'),target_digest text not null check(target_digest ~ '^[a-f0-9]{64}$'),
 requirements_digest text not null check(requirements_digest ~ '^[a-f0-9]{64}$'),config_digest text not null check(config_digest ~ '^[a-f0-9]{64}$'),
 secret_set_digest text not null check(secret_set_digest ~ '^[a-f0-9]{64}$'),policy_digest text not null check(policy_digest ~ '^[a-f0-9]{64}$'),
 provider_policy_digest text not null check(provider_policy_digest ~ '^[a-f0-9]{64}$'),
 intent text not null default 'deploy' check(intent in('deploy','rollback')),
 rollback_from_deployment_id text, restore_revision_id text, restore_operation_id text,
 retained_artifact_digest text check(retained_artifact_digest ~ '^sha256:[a-f0-9]{64}$'), retained_approval_digest text check(retained_approval_digest ~ '^[a-f0-9]{64}$'),
 check((intent='deploy' and rollback_from_deployment_id is null and restore_revision_id is null and restore_operation_id is null and retained_artifact_digest is null and retained_approval_digest is null) or
 (intent='rollback' and previous_revision_id is not null and restore_revision_id is not null and restore_revision_id<>previous_revision_id and restore_operation_id is not null and restore_operation_id<>operation_id and rollback_from_deployment_id is not null and retained_artifact_digest is not null and retained_approval_digest is not null)),
 approval_count int not null default 0 check(approval_count between 0 and 32), reviewer_role text check(reviewer_role in('admin','editor')), check((approval_count=0)=(reviewer_role is null)),
 previous_revision_id text, project_version bigint not null check(project_version>0),environment_version bigint not null check(environment_version>0),
 valid_until timestamptz not null check(isfinite(valid_until)), review_until timestamptz not null check(isfinite(review_until) and review_until<=valid_until), upper_cost_milli_usd bigint not null check(upper_cost_milli_usd>0),
 state text not null default 'queued' check(state in('approval_pending','queued','starting','running','reconciliation_required','cancelled','verified')),
 artifact_digest text check(artifact_digest ~ '^sha256:[a-f0-9]{64}$'),relay_after timestamptz not null default clock_timestamp(),created_at timestamptz not null default clock_timestamp(),updated_at timestamptz not null default clock_timestamp());
create unique index if not exists one_execution_writer on zenith_execution.requests(workspace_id,environment_id) where state in('approval_pending','queued','starting','running','reconciliation_required');
-- This private receipt records current named enrollment and membership versions, not another approval decision.
-- The decision itself remains the canonical single-use platform.approvals record and is consumed by its existing claim routine.
create table if not exists zenith_execution.approval_receipts(
 operation_id text not null references zenith_execution.requests(operation_id), approval_id text not null unique references platform.approvals(id),
 actor_id text not null,review_token text not null check(review_token~'^[a-f0-9]{64}$'),member_version bigint not null check(member_version>0),enrollment_version integer not null check(enrollment_version>0),
 primary key(operation_id,actor_id));
create or replace function zenith_execution.keep_approval_receipt() returns trigger language plpgsql set search_path=pg_catalog as $$
begin raise exception 'Retain the reviewed identity record'; end $$;
create or replace trigger immutable_approval_receipt before update or delete on zenith_execution.approval_receipts for each row execute function zenith_execution.keep_approval_receipt();
create or replace trigger keep_approval_history before truncate on zenith_execution.approval_receipts for each statement execute function zenith_execution.keep_approval_receipt();
create table if not exists zenith_execution.stage_attempts(
 operation_id text not null references zenith_execution.requests(operation_id),stage text not null check(stage in ('build','publish','provision','rollout','verify')),
 primary key(operation_id,stage),generation integer not null check(generation between 1 and 5),
 provenance text not null default 'provider' check(provenance in('provider','retained')),
 check(provenance<>'retained' or (stage in('build','publish') and state='observed')),
 claim_id uuid not null unique, state text not null check(state in('claimed','uncertain','observed')),lease_until timestamptz not null check(isfinite(lease_until)),
 receipt_digest text check(receipt_digest ~ '^[a-f0-9]{64}$'),created_at timestamptz not null default clock_timestamp(),
 check((state='observed')=(receipt_digest is not null)));
create or replace function zenith_execution.retain_execution() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
 if tg_op in('DELETE','TRUNCATE') then raise exception 'Release history cannot be removed'; end if;
 if tg_table_name='requests' then
   if tg_op='INSERT' then if new.state<>(case when new.approval_count>0 then 'approval_pending'::text else 'queued'::text end) or new.artifact_digest is not null then raise exception 'New release is only queued'; end if;return new;end if;
   if (to_jsonb(new)-array['state','artifact_digest','updated_at','relay_after']) is distinct from (to_jsonb(old)-array['state','artifact_digest','updated_at','relay_after'])
    or (old.artifact_digest is not null and new.artifact_digest is distinct from old.artifact_digest)
    or (old.artifact_digest is null and new.artifact_digest is not null and not exists(select 1 from zenith_execution.stage_attempts s where s.operation_id=old.operation_id and s.stage='publish' and s.state='observed'))
    or (new.state='verified' and not exists(select 1 from zenith_execution.stage_attempts s where s.operation_id=old.operation_id and s.stage='verify' and s.state='observed'))
    or not (new.state=old.state or (old.state='queued' and new.state in('starting','cancelled','reconciliation_required'))
    or (old.state='approval_pending' and new.state in('queued','cancelled','reconciliation_required'))
    or (old.state='starting' and new.state in('running','reconciliation_required')) or (old.state='running' and new.state in('verified','reconciliation_required'))
    or (old.state='reconciliation_required' and new.state in('running','verified'))
    or (old.state='reconciliation_required' and new.state='cancelled' and not exists(select 1 from zenith_execution.stage_attempts a where a.operation_id=old.operation_id)
    and not exists(select 1 from platform.workflow_start_intents wi where wi.workspace_id=old.workspace_id and wi.operation_id=old.operation_id)
    and exists(select 1 from platform.operations o where o.workspace_id=old.workspace_id and o.id=old.operation_id and o.started_at is null and o.lease_scope is null and o.status in('cancelled','expired')))) then raise exception 'Immutable release or invalid transition'; end if;
 elsif tg_op='INSERT' and new.provenance='retained' and not exists(select 1 from zenith_execution.requests r where r.operation_id=new.operation_id and r.intent='rollback'
  and r.state='running' and r.retained_artifact_digest is not null and r.retained_approval_digest is not null and new.state='observed' and new.stage in('build','publish')) then
  raise exception 'Not a reviewed retained-image operation';
 elsif tg_op='UPDATE' and ((to_jsonb(new)-array['state','receipt_digest']) is distinct from (to_jsonb(old)-array['state','receipt_digest'])
     or old.state='observed' or not ((old.state='claimed' and new.state in('uncertain','observed')) or (old.state='uncertain' and new.state='observed'))) then
   raise exception 'Stage fence cannot be replayed or replaced';
 end if;
 return new;
end $$;
do $$ declare t text; begin foreach t in array array['requests','stage_attempts'] loop
 execute format('create or replace trigger retain_record before insert or update or delete on zenith_execution.%I for each row execute function zenith_execution.retain_execution()',t);
 execute format('create or replace trigger no_truncate before truncate on zenith_execution.%I for each statement execute function zenith_execution.retain_execution()',t);
 end loop;end $$;
-- Legacy intent DML is intentionally available to the service role. A retained explicitRelease
-- start/readback is authority-bearing, however, and must originate in the same private-writer tier
-- that can acquire its request/claim. Never authorize it using the legacy table grant alone.
create or replace function zenith_execution.guard_explicit_start_issuer() returns trigger
language plpgsql security invoker set search_path=pg_catalog as $$
begin
 if new.binding->>'kind'='explicitRelease' or exists (
    select 1 from platform.operations o where o.workspace_id=new.workspace_id and o.id=new.operation_id
    and o.proposal->'input'->>'executionProtocol'='explicit-v1') then
   if not has_schema_privilege(current_user,'zenith_execution','USAGE') then
     raise exception 'Private release issuer required' using errcode='42501'; end if;
   if not has_table_privilege(current_user,'zenith_execution.requests','UPDATE') or
      not has_table_privilege(current_user,'zenith_execution.stage_attempts','INSERT') then
     raise exception 'Private release issuer required' using errcode='42501'; end if;
 end if;
 return new;
end $$;
create or replace trigger guard_explicit_start_issuer before insert or update on platform.workflow_start_intents
 for each row execute function zenith_execution.guard_explicit_start_issuer();
revoke all on all tables in schema zenith_execution from public,anon,authenticated,service_role;
revoke all on all functions in schema zenith_execution from public,anon,authenticated,service_role;
do $$ declare t text; begin foreach t in array array['budgets','policies','enrollments','requests','stage_attempts','approval_receipts'] loop
 execute format('alter table zenith_execution.%I enable row level security',t); end loop;end $$;
