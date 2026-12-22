-- Native, held-only release intake. Applies no live rollout and seeds ZERO policies.
-- Operator migrations 0037..0040 supply separate source/target evidence. This file
-- deliberately has no dependency on those future functions at migration time.
alter table public.reviewed_deployment_outbox add column if not exists intake_mode text not null default 'customer-owned';
alter table public.reviewed_deployment_outbox alter column connection_id drop not null,
 alter column platform_connection_id drop not null, alter column connection_version drop not null;
do $$ begin
 if not exists(select 1 from pg_catalog.pg_constraint where conrelid='public.reviewed_deployment_outbox'::regclass and conname='reviewed_deployment_intake_mode') then
 alter table public.reviewed_deployment_outbox add constraint reviewed_deployment_intake_mode check (
 (intake_mode='customer-owned' and connection_id is not null and platform_connection_id is not null and connection_version is not null)
 or (intake_mode='zenith-managed' and connection_id is null and platform_connection_id is null and connection_version is null)); end if; end $$;
create unique index if not exists reviewed_deployment_intake_identity on public.reviewed_deployment_outbox(workspace_id,project_id,environment_id,deployment_id,revision_id,intake_mode,requested_by,review_token);

-- Only the out-of-band migration/operator identity sets these. No default or implicit unlimited budget.
create table if not exists public.beta_release_limits (
 dimension text not null check (dimension in ('global','workspace')),
 key text not null check (length(key) between 1 and 160),
 version bigint not null check (version between 1 and 9007199254740991),
 enabled boolean not null default false,
 build_slots integer not null check (build_slots between 1 and 10000),
 runtime_tasks integer not null check (runtime_tasks between 2 and 100000),
 exposure_milli_usd bigint not null check (exposure_milli_usd between 1 and 1000000000000),
 per_release_milli_usd bigint not null check (per_release_milli_usd between 1 and exposure_milli_usd),
 valid_until timestamptz not null check (isfinite(valid_until)),
 primary key(dimension,key), check(dimension<>'global' or key='all')
);
create or replace function public.zenith_require_beta_limit_version() returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
 if tg_op='DELETE' then raise exception 'Retire a beta limit by disabling and increasing its version.' using errcode='23514'; end if;
 if (new.dimension,new.key) is distinct from (old.dimension,old.key) or new.version<>old.version+1 then
 raise exception 'An operator limit update needs the next version.' using errcode='23514'; end if;return new;
end $$;
drop trigger if exists beta_release_limit_version on public.beta_release_limits;
create trigger beta_release_limit_version before update or delete on public.beta_release_limits for each row execute function public.zenith_require_beta_limit_version();

-- This is a child of the ORIGINAL product receipt, not a second deployment or synthetic history.
-- RESTRICT preserves replay/unknown evidence if someone tries to destroy the parent environment.
create table if not exists public.beta_release_intake (
 deployment_id text primary key references public.reviewed_deployment_outbox(deployment_id) on delete restrict,
 workspace_id text not null, project_id text not null, environment_id text not null, revision_id text not null,
 requested_by text not null, mode text not null check(mode in ('customer-owned','zenith-managed')),
 review_digest text not null check(review_digest ~ '^[0-9a-f]{64}$'),
 manifest_digest text not null check(manifest_digest ~ '^[0-9a-f]{64}$'),
 target_digest text not null check(target_digest ~ '^[0-9a-f]{64}$'),
 source_digest text not null check(source_digest ~ '^[0-9a-f]{64}$'),
 release_basis text not null check(release_basis ~ '^[0-9a-f]{64}$'),
 commit_sha text not null check(commit_sha ~ '^[0-9a-f]{40}$'),
 service_id text not null check(length(service_id) between 1 and 160), region text not null check(region ~ '^[a-z]{2}(-[a-z]+)+-[0-9]+$'),
 dispatch_id uuid not null default gen_random_uuid() unique,
 state text not null default 'reserved' check(state in('reserved','leased','reconciliation_required','validated_held','rejected','cancelled')),
 generation bigint not null default 0 check(generation between 0 and 3),
 worker_id text, lease_token uuid, lease_until timestamptz,
 expiry timestamptz not null check(isfinite(expiry)), created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(), artifact_digest text check (artifact_digest is null),
 build_slots integer not null default 1 check(build_slots=1), runtime_tasks integer not null default 2 check(runtime_tasks=2),
 upper_cost_milli_usd bigint not null check(upper_cost_milli_usd between 1 and 1000000000000),
 global_policy_version bigint not null, workspace_policy_version bigint not null,
 foreign key(workspace_id,project_id,environment_id,deployment_id,revision_id,mode,requested_by,review_digest) references public.reviewed_deployment_outbox(workspace_id,project_id,environment_id,deployment_id,revision_id,intake_mode,requested_by,review_token) on delete restrict,
 unique(workspace_id,project_id,environment_id,deployment_id,revision_id),
 unique(workspace_id,project_id,environment_id,requested_by,review_digest),
 check((state='leased' and worker_id is not null and lease_token is not null and lease_until is not null and isfinite(lease_until))
  or (state<>'leased' and worker_id is null and lease_token is null and lease_until is null))
);
create index if not exists beta_intake_counted on public.beta_release_intake(workspace_id,state) where state not in('cancelled','rejected');
create or replace function public.zenith_fence_beta_release_intake() returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
 if tg_op='DELETE' then raise exception 'Preserve the beta intake tombstone.' using errcode='23514'; end if;
 if to_jsonb(new)-array['state','generation','worker_id','lease_token','lease_until','updated_at'] <>
    to_jsonb(old)-array['state','generation','worker_id','lease_token','lease_until','updated_at'] then
  raise exception 'A reviewed release identity is immutable.' using errcode='23514'; end if;
 if not ((old.state='reserved' and new.state in('leased','rejected','cancelled'))
  or (old.state='leased' and new.state in('validated_held','reconciliation_required','rejected'))
  or (old.state='reconciliation_required' and new.state in('reserved','cancelled','rejected'))
  or (old.state='validated_held' and new.state='cancelled')) then
  raise exception 'Invalid held intake transition.' using errcode='23514'; end if;
 if new.generation <> old.generation + (case when new.state='leased' then 1 else 0 end) then
  raise exception 'Invalid lease generation.' using errcode='23514'; end if;
 return new;
end $$;
drop trigger if exists beta_release_intake_transition on public.beta_release_intake;
create trigger beta_release_intake_transition before update or delete on public.beta_release_intake for each row execute function public.zenith_fence_beta_release_intake();

-- Legacy cancellation must never clear an active/uncertain child or leak quota. This
-- trigger runs in the same transaction as the canonical cancellation receipt and environment writer release.
create or replace function public.zenith_guard_beta_parent_cancel() returns trigger language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare child text;
begin
 if new.state='cancelled' and old.state='held' then
  select state into child from public.beta_release_intake where deployment_id=old.deployment_id for update;
  if child in ('leased','reconciliation_required') then
   raise exception 'Reconcile the held worker before cancellation.' using errcode='23514';
  elsif child in('reserved','validated_held') then
   update public.beta_release_intake set state='cancelled',updated_at=clock_timestamp() where deployment_id=old.deployment_id;
  end if;
 end if;return new;
end $$;
drop trigger if exists beta_release_parent_cancel on public.reviewed_deployment_outbox;
create trigger beta_release_parent_cancel before update of state on public.reviewed_deployment_outbox for each row execute function public.zenith_guard_beta_parent_cancel();
alter table public.beta_release_limits enable row level security;
alter table public.beta_release_intake enable row level security;
revoke all on table public.beta_release_limits,public.beta_release_intake from public,anon,authenticated,service_role;
revoke all on function public.zenith_guard_beta_parent_cancel(),public.zenith_fence_beta_release_intake(),public.zenith_require_beta_limit_version() from public,anon,authenticated,service_role;

-- An AWS pricing preference or legacy managed Kubernetes connection is not consent to a new AWS
-- destination. This independent choice is recorded ONLY on a validated admin confirmation, and
-- the environment data stores the corresponding immutable choice digest. The migration seeds none.
create table if not exists public.beta_managed_destination_intent (
 workspace_id text not null,project_id text not null,environment_id text not null,
 choice_digest text not null check(choice_digest ~ '^[a-f0-9]{64}$'),
 assignment_digest text not null check(assignment_digest ~ '^[a-f0-9]{64}$'),
 managed_target_id text not null check(managed_target_id ~ '^[a-z][a-z0-9-]{0,62}$'),
 region text not null check(region ~ '^[a-z]{2}(-[a-z]+)+-[0-9]+$'),
 binding_version bigint not null check(binding_version between 1 and 2147483647),
 environment_version bigint not null check(environment_version between 1 and 9007199254740991),
 selected_by text not null check(length(selected_by) between 1 and 160),
 selected_at timestamptz not null default clock_timestamp(),
 primary key(workspace_id,project_id,environment_id,choice_digest),
 foreign key(workspace_id) references public.workspaces(id) on delete restrict
);
alter table public.beta_managed_destination_intent enable row level security;
revoke all on table public.beta_managed_destination_intent from public,anon,authenticated,service_role;
create or replace function public.zenith_keep_managed_destination_choice() returns trigger
 language plpgsql set search_path=pg_catalog,pg_temp as $$begin
 raise exception 'Managed AWS destination decisions are immutable.' using errcode='23514';
end$$;
drop trigger if exists beta_keep_managed_destination_choice on public.beta_managed_destination_intent;
create trigger beta_keep_managed_destination_choice before update or delete on public.beta_managed_destination_intent
 for each row execute function public.zenith_keep_managed_destination_choice();

-- A stale product payload must not restore a previous decision after changing away and back.
-- Ordinary (non-placement) writes retain the current marker; rows without this opt-in are unaffected.
alter table public.beta_managed_destination_intent add column if not exists confirmation_xid xid8
 not null default pg_current_xact_id();
create or replace function public.zenith_pin_managed_destination_intent() returns trigger
 language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare marker jsonb:=new.data->'betaReleaseTarget';
begin
 if marker is null then return new; end if;
 if tg_op='INSERT' then new.data:=new.data-'betaReleaseTarget';return new;end if;
 if marker is not distinct from old.data->'betaReleaseTarget' and
  (new.id,new.workspace_id,new.project_id,new.class,new.connection_id,new.data->>'region',new.data->>'managementMode',
   new.data->>'connectionGeneration',new.data#>>'{target,provider}',new.data#>>'{target,region}') is not distinct from
  (old.id,old.workspace_id,old.project_id,old.class,old.connection_id,old.data->>'region',old.data->>'managementMode',
   old.data->>'connectionGeneration',old.data#>>'{target,provider}',old.data#>>'{target,region}') then return new;
 end if;
 if (new.id,new.workspace_id,new.project_id) is distinct from (old.id,old.workspace_id,old.project_id)
  or new.connection_id is not null or new.data->>'managementMode' is distinct from 'fully_managed'
  or new.data#>>'{target,provider}' is distinct from 'aws' or new.data#>>'{target,region}' is distinct from new.data->>'region'
  or new.version is distinct from old.version+1 or not exists (
   select 1 from public.beta_managed_destination_intent c where
   (c.workspace_id,c.project_id,c.environment_id,c.choice_digest,c.environment_version,c.confirmation_xid)=
   (new.workspace_id,new.project_id,new.id,marker->>'choiceDigest',old.version,pg_current_xact_id())
   and c.region=new.data->>'region' and marker=jsonb_build_object('kind','zenith-managed','provider','aws','region',c.region,
    'managedTargetId',c.managed_target_id,'bindingVersion',c.binding_version,'choiceDigest',c.choice_digest)
  ) then new.data:=new.data-'betaReleaseTarget';end if;
 return new;
end $$;
revoke all on function public.zenith_pin_managed_destination_intent() from public,anon,authenticated,service_role;
drop trigger if exists beta_pin_managed_destination_intent on public.environments;
create trigger beta_pin_managed_destination_intent before insert or update on public.environments
 for each row execute function public.zenith_pin_managed_destination_intent();
alter table public.beta_managed_destination_intent add column if not exists previous_destination text not null default 'unconnected-aws'
 check(previous_destination in('unconnected-aws','local-sandbox'));
alter table public.beta_managed_destination_intent add column if not exists previous_region text not null default 'local'
 check(length(previous_region) between 1 and 64);
