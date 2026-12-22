-- Empty, operator-owned bounded customer-AWS execution policy. Installing this migration does not enable any stage.
-- A tenant, ordinary product role or Github grant may never create or modify these records.
create table if not exists zenith_beta_customer.execution_policy (
 workspace_id text not null, project_id text not null, environment_id text not null,
 generation integer not null check(generation>0), status text not null check(status in ('active','revoked')),
 custody_digest text not null check(custody_digest~'^[0-9a-f]{64}$'),
 policy jsonb not null check(jsonb_typeof(policy)='object' and octet_length(policy::text)<=16384),
 valid_from timestamptz not null,valid_until timestamptz not null,
 primary key(workspace_id,project_id,environment_id),
 foreign key(workspace_id,project_id,environment_id) references zenith_beta_customer.assignment(workspace_id,project_id,environment_id),
 check(isfinite(valid_from) and isfinite(valid_until) and valid_until>valid_from and valid_until<=valid_from+interval '7 days')
);
alter table zenith_beta_customer.execution_policy enable row level security;
revoke all on zenith_beta_customer.execution_policy from public, anon, authenticated, service_role;
create or replace function zenith_beta_customer.guard_execution_policy() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
 if tg_op='INSERT' then
   if new.generation=1 then return new; end if;
 elsif tg_op='UPDATE' then
   if old.status='active' and new.generation=old.generation+1 and (old.workspace_id,old.project_id,old.environment_id)=(new.workspace_id,new.project_id,new.environment_id) then return new; end if;
 end if;
 raise exception 'Customer execution policy generation refused';
end $$;
create or replace trigger customer_execution_generation before insert or update or delete on zenith_beta_customer.execution_policy for each row execute function zenith_beta_customer.guard_execution_policy();
create or replace trigger customer_execution_no_truncate before truncate on zenith_beta_customer.execution_policy for each statement execute function zenith_beta_customer.guard_execution_policy();
-- Separate native CURRENT principal tuple. Deliberately omits externalId and credentials; compare with the 0040 locked read in the same transaction.
create or replace function zenith_beta_customer.execution_inputs(w text,p text,e text) returns jsonb
language plpgsql security invoker set search_path=pg_catalog as $$
declare x record; t timestamptz;
begin
 select q.generation,q.custody_digest,q.policy,q.valid_from,q.valid_until,n.config,n.mode,a.platform_id into x
 from zenith_beta_customer.execution_policy q join zenith_beta_customer.assignment a using (workspace_id,project_id,environment_id)
 join platform.provider_connections n on n.workspace_id=a.workspace_id and n.id=a.platform_id
 where q.workspace_id=w and q.project_id=p and q.environment_id=e and q.status='active' and a.status='active'
   and n.status='verified' and n.revoked_at is null for share of q,a,n;
 if not found then return null; end if;
 t:=clock_timestamp(); if t<x.valid_from or t>=x.valid_until then return null; end if;
 return jsonb_build_object('generation',x.generation,'custodyDigest',x.custody_digest,'policy',x.policy,
 'native',jsonb_strip_nulls(jsonb_build_object('connectionId',x.platform_id,'mode',x.mode,'observe',x.config->>'observeRoleArn',
 'deploy',x.config->>'deployRoleArn','bootstrapBuilder',x.config->>'codeBuildRoleArn','secretWriter',x.config->>'secretWriterRoleArn')),
 'validUntil',to_char(x.valid_until at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
end $$;
revoke all on function zenith_beta_customer.guard_execution_policy(),zenith_beta_customer.execution_inputs(text,text,text) from public,anon,authenticated,service_role;

-- A row is an index to bounded independent evidence, NOT a successful stage. The verifier
-- checks signed purpose + immutable request/claim + current scope before settlement.
create table if not exists zenith_beta_customer.execution_observations (
 operation_id text not null, stage text not null check(stage in('build','publish','provision','rollout')),
 claim_id uuid not null references zenith_execution.stage_attempts(claim_id),
 workspace_id text not null,project_id text not null,environment_id text not null,deployment_id text not null,revision_id text not null,
 generation integer not null check(generation between 1 and 4),
 request_digest text not null check(request_digest~'^[0-9a-f]{64}$'),
 receipt_digest text not null check(receipt_digest~'^[0-9a-f]{64}$'), evidence jsonb not null check(jsonb_typeof(evidence)='object' and octet_length(evidence::text)<=18000),
 recorded_at timestamptz not null default clock_timestamp(),
 primary key(operation_id,stage),
 foreign key (operation_id,stage) references zenith_execution.stage_attempts(operation_id,stage),
 foreign key(workspace_id,project_id,environment_id,deployment_id,revision_id,operation_id)
 references zenith_execution.requests(workspace_id,project_id,environment_id,deployment_id,revision_id,operation_id));
-- Before this column existed, historical rows did not retain the exact original stage claim.
-- Such rows remain readable history but cannot authorize a retained rollback. Do not backfill.
alter table zenith_beta_customer.execution_observations add column if not exists immutable_claim jsonb check(jsonb_typeof(immutable_claim)='object' and octet_length(immutable_claim::text)<=5000);
alter table zenith_beta_customer.execution_observations enable row level security;
revoke all on zenith_beta_customer.execution_observations from public,anon,authenticated,service_role;
create or replace function zenith_beta_customer.guard_observation() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
 if tg_op='INSERT' then
   perform 1 from zenith_execution.requests r join zenith_execution.stage_attempts s using(operation_id)
   where r.operation_id=new.operation_id and r.mode='customer-owned' and r.state='running' and
    s.stage=new.stage and s.generation=new.generation and s.claim_id=new.claim_id and s.state in('claimed','uncertain')
    and least(r.valid_until,s.lease_until)>clock_timestamp() for share of r,s;
   if found then new.recorded_at:=clock_timestamp();return new;end if;
 end if;
 raise exception 'Customer execution observation refused';
end $$;
create or replace trigger customer_observation_immutable before insert or update or delete on zenith_beta_customer.execution_observations for each row execute function zenith_beta_customer.guard_observation();
create or replace trigger customer_observation_no_truncate before truncate on zenith_beta_customer.execution_observations for each statement execute function zenith_beta_customer.guard_observation();
revoke all on function zenith_beta_customer.guard_observation() from public,anon,authenticated,service_role;

-- A committed effect opportunity is consumed once. Client timeouts or duplicate workers only observe.
create table if not exists zenith_beta_customer.execution_effects (
 operation_id text not null,stage text not null check(stage in('build','publish','provision','rollout')),claim_id uuid not null unique references zenith_execution.stage_attempts(claim_id),
 claim_digest text not null check(claim_digest~'^[0-9a-f]{64}$'),created_at timestamptz not null default clock_timestamp(),
 primary key(operation_id,stage),foreign key(operation_id,stage) references zenith_execution.stage_attempts(operation_id,stage));
alter table zenith_beta_customer.execution_effects enable row level security;
revoke all on zenith_beta_customer.execution_effects from public,anon,authenticated,service_role;
create or replace function zenith_beta_customer.deny_retained_change() returns trigger language plpgsql set search_path=pg_catalog as $$
begin raise exception 'Explicit customer effect evidence is immutable'; end $$;
create or replace trigger customer_effect_immutable before update or delete on zenith_beta_customer.execution_effects for each row execute function zenith_beta_customer.deny_retained_change();
create or replace trigger customer_effect_no_truncate before truncate on zenith_beta_customer.execution_effects for each statement execute function zenith_beta_customer.deny_retained_change();
revoke all on function zenith_beta_customer.deny_retained_change() from public,anon,authenticated,service_role;

-- A copied operational profile must never route two tenants to the same active service, revision
-- family, registry, or HTTPS target. Release a target only by revoking the old enrollment.
create unique index if not exists customer_scope_unique_service on zenith_beta_customer.execution_policy
 ((policy->>'accountId'),(policy->>'region'),(policy->>'cluster'),(policy->>'service')) where status='active';
create unique index if not exists customer_scope_unique_family on zenith_beta_customer.execution_policy
 ((policy->>'accountId'),(policy->>'region'),(policy->>'taskFamily')) where status='active';
create unique index if not exists customer_scope_unique_registry on zenith_beta_customer.execution_policy
 ((policy->>'accountId'),(policy->>'region'),(policy->>'repositoryName')) where status='active';
create unique index if not exists customer_scope_unique_lb_target on zenith_beta_customer.execution_policy
 ((policy->>'targetGroupArn')) where status='active';
create unique index if not exists customer_scope_unique_hostname on zenith_beta_customer.execution_policy
 ((lower(policy->>'hostname'))) where status='active';

-- Identity-only preview before the old local binding is changed. This function is never execution authority.
create or replace function zenith_beta_customer.propose_bound_witness(w text,p text,e text,chosen text) returns jsonb
language plpgsql security invoker set search_path=pg_catalog as $$
declare pr record; a record; x record; at_time timestamptz; stamp text; role_key text; role_value text;
  role_suffix text; principal_name text; seen text[]:='{}'; prefix text;
begin
  if to_regclass('platform.provider_connections') is null then return null; end if;
  select * into pr from zenith_beta_customer.profile where singleton and status='active' for share;
  if not found then return null; end if;
  select * into a from zenith_beta_customer.assignment
    where workspace_id=w and project_id=p and environment_id=e and status='active' for share;
  if not found or a.profile_version<>pr.version or chosen is null or chosen<>a.product_id or a.account_id in (pr.control_account,pr.managed_account) then return null; end if;
  -- Non-secret values, not an in-memory product snapshot. No current AWS call. Explicit target (no region fallback).
  select n.config,n.mode,n.verified_at from public.connections c
    join public.projects j on j.workspace_id=w and j.id=p
    join public.environments v on v.workspace_id=j.workspace_id and v.project_id=j.id and v.id=e
    join platform.provider_connections n on n.workspace_id=c.workspace_id and n.id=a.platform_id
    where c.workspace_id=w and c.id=a.product_id and c.provider='aws' and c.status='healthy'
      and c.data->>'revokedAt' is null and c.data->>'platformConnectionId'=n.id and n.legacy_connection_id=c.id
      and c.data->>'region'=pr.region and v.class='sandbox' and v.active_deployment_id is null and v.deployed_revision_id is null and v.data->>'region'='local'
      and exists(select 1 from public.connections home where home.id=v.connection_id and home.workspace_id=w and home.provider='sandbox') and (v.data->>'managementMode' is null or v.data->>'managementMode'='manual')
      and n.provider='aws' and n.status='verified' and n.revoked_at is null and n.verified_at is not null and isfinite(n.verified_at)
      and n.mode in ('aws_assume_role','oidc_web_identity') and n.config->>'mode'=n.mode
      and n.config->>'provider'='aws' and n.config->>'region'=pr.region and n.config->>'accountId'=a.account_id
      and not(n.config ? 'endpoint')
      and (n.mode<>'aws_assume_role' or (length(n.config->>'externalId') between 2 and 1224 and n.config->>'externalId' ~ '^[A-Za-z0-9+=,.@:/_-]+$'))
    for share of c,j,v,n into x;
  if not found then return null; end if;
  if exists(select 1 from public.connections q where q.workspace_id=w and q.id<>a.product_id
      and q.data->>'platformConnectionId'=a.platform_id) then return null; end if;
  -- Validate account/role paths, canonical role-name separation and an explicit independently reviewed builder identity.
  prefix:='arn:aws:iam::'||a.account_id||':role/';
  foreach role_key in array array['observeRoleArn','deployRoleArn','codeBuildRoleArn','secretWriterRoleArn'] loop
    role_value:=x.config->>role_key;
    if role_key='secretWriterRoleArn' and not(x.config ? role_key) then continue; end if;
    if role_value is null or length(role_value)>2048 or left(role_value,length(prefix))<>prefix then return null; end if;
    role_suffix:=substr(role_value,length(prefix)+1);
    if role_suffix !~ '^([A-Za-z0-9+=,.@_-]+/)*[A-Za-z0-9+=,.@_-]{1,64}$' then return null; end if;
    principal_name:=lower(regexp_replace(role_suffix,'^.*/',''));
    if principal_name=any(seen) then return null; end if; seen:=array_append(seen,principal_name);
  end loop;
  stamp:=zenith_beta_customer.native_stamp(w,a.product_id,a.platform_id,x.verified_at,x.config);
  if stamp is distinct from a.native_stamp then return null; end if;
  at_time:=clock_timestamp();
  if x.verified_at>at_time or at_time<pr.valid_from or at_time<a.valid_from or at_time>=least(pr.valid_until,a.valid_until)
    then return null; end if;
  return jsonb_build_object('target',jsonb_build_object('kind','customer-owned','workspaceId',w,'projectId',p,'environmentId',e,
      'accountId',a.account_id,'region',pr.region,'connectionId',a.platform_id,'bindingVersion',a.version),
    'controlAccount',pr.control_account,'managedAccount',pr.managed_account,'profileVersion',pr.version,'productId',a.product_id,
    'nativeStamp',stamp,'operatorReceipt',a.operator_receipt_sha256,
    'checkedAt',to_char(at_time at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'validUntil',to_char(least(pr.valid_until,a.valid_until) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
end $$;
revoke all on function zenith_beta_customer.propose_bound_witness(text,text,text,text) from public,anon,authenticated,service_role;
create table if not exists zenith_beta_customer.destination_intents(
 workspace_id text not null,project_id text not null,environment_id text not null,previous_version bigint not null check(previous_version>0),
 choice_digest text not null check(choice_digest~'^[0-9a-f]{64}$'),policy_digest text not null check(policy_digest~'^[0-9a-f]{64}$'),
 product_id text not null,selected_by text not null,region text not null,valid_until timestamptz not null check(isfinite(valid_until)),selected_at timestamptz not null default clock_timestamp(),
 primary key(workspace_id,project_id,environment_id,previous_version),unique(choice_digest),foreign key(workspace_id,project_id,environment_id) references zenith_beta_customer.execution_policy(workspace_id,project_id,environment_id));
alter table zenith_beta_customer.destination_intents enable row level security;revoke all on zenith_beta_customer.destination_intents from public,anon,authenticated,service_role;
create or replace trigger customer_dest_immutable before update or delete on zenith_beta_customer.destination_intents for each row execute function zenith_beta_customer.deny_retained_change();
create or replace trigger customer_dest_no_truncate before truncate on zenith_beta_customer.destination_intents for each statement execute function zenith_beta_customer.deny_retained_change();
