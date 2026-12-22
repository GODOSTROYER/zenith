-- Installs EMPTY operator-owned review authority only. No profile, grants, paid operation or dispatch is installed.
-- A customer, the product service role, or a successful STS identity check cannot approve this binding.
create schema if not exists zenith_beta_customer;
revoke all on schema zenith_beta_customer from public, anon, authenticated, service_role;
create table if not exists zenith_beta_customer.profile (
  singleton boolean primary key check(singleton), version integer not null check(version>0),
  status text not null check(status in ('active','revoked')),
  control_account text not null check(control_account ~ '^[0-9]{12}$' and control_account<>'000000000000'),
  managed_account text not null check(managed_account ~ '^[0-9]{12}$' and managed_account<>'000000000000' and managed_account<>control_account),
  region text not null check(region in ('us-east-1','us-west-2','eu-west-1','eu-central-1','ap-south-1','ap-southeast-2')),
  valid_from timestamptz not null, valid_until timestamptz not null,
  check(isfinite(valid_from) and isfinite(valid_until) and valid_until>valid_from and valid_until<=valid_from+interval '30 days')
);
create table if not exists zenith_beta_customer.assignment (
  workspace_id text not null,project_id text not null,environment_id text not null,
  primary key(workspace_id,project_id,environment_id),
  check(workspace_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$' and project_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$' and environment_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'),
  version integer not null check(version>0),profile_version integer not null check(profile_version>0),
  status text not null check(status in ('active','revoked')),
  product_id text not null check(product_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'),
  platform_id text not null check(platform_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'),
  account_id text not null check(account_id ~ '^[0-9]{12}$' and account_id<>'000000000000'),
  -- The two independent records are not interchangeable: current config equality is *not* proof of permissions.
  native_stamp text not null check(native_stamp ~ '^[a-f0-9]{64}$'),
  operator_receipt_sha256 text not null check(operator_receipt_sha256 ~ '^[a-f0-9]{64}$'),
  valid_from timestamptz not null,valid_until timestamptz not null,
  check(isfinite(valid_from) and isfinite(valid_until) and valid_until>valid_from and valid_until<=valid_from+interval '30 days')
);
alter table zenith_beta_customer.profile enable row level security;
alter table zenith_beta_customer.assignment enable row level security;
revoke all on all tables in schema zenith_beta_customer from public, anon, authenticated, service_role;

-- No row can be reset to generation 1, moved to another customer, or revived after revocation.
create or replace function zenith_beta_customer.guard_generation() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
  if tg_op in ('DELETE','TRUNCATE') then raise exception 'Customer binding history cannot be removed'; end if;
  if tg_op='INSERT' then
    if new.version<>1 then raise exception 'Initial generation must be one'; end if;
  elsif tg_op='UPDATE' then
    if old.status='revoked' or new.version<>old.version+1 then raise exception 'Customer binding generation refused'; end if;
    if tg_table_name='assignment' then
      if (new.workspace_id,new.project_id,new.environment_id) is distinct from (old.workspace_id,old.project_id,old.environment_id) then raise exception 'Customer binding scope cannot move'; end if;
    end if;
  end if;
  return new;
end $$;
create or replace trigger customer_profile_generation before insert or update or delete on zenith_beta_customer.profile for each row execute function zenith_beta_customer.guard_generation();
create or replace trigger customer_assignment_generation before insert or update or delete on zenith_beta_customer.assignment for each row execute function zenith_beta_customer.guard_generation();
create or replace trigger customer_profile_no_truncate before truncate on zenith_beta_customer.profile for each statement execute function zenith_beta_customer.guard_generation();
create or replace trigger customer_assignment_no_truncate before truncate on zenith_beta_customer.assignment for each statement execute function zenith_beta_customer.guard_generation();

-- Internal stable comparison over *all* stored native config, not a portable credential or signature.
create or replace function zenith_beta_customer.native_stamp(w text,pid text,nid text,verified timestamptz,config jsonb)
returns text language sql stable strict set search_path=pg_catalog as $$
 select encode(sha256(convert_to(jsonb_build_array('zenith.customer-native.v1',w,pid,nid,
   to_char(verified at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),config)::text,'UTF8')),'hex')
$$;

-- Used in the same trusted transaction as release-intake. Lock original identity rows, do not grant SQL access.
-- Unknown points in time, absent private schemas, policy changes or role rotations are holds.
create or replace function zenith_beta_customer.read_witness(w text,p text,e text) returns jsonb
language plpgsql security invoker set search_path=pg_catalog as $$
declare pr record; a record; x record; at_time timestamptz; stamp text; role_key text; role_value text;
  role_suffix text; principal_name text; seen text[]:='{}'; prefix text;
begin
  if to_regclass('platform.provider_connections') is null then return null; end if;
  select * into pr from zenith_beta_customer.profile where singleton and status='active' for share;
  if not found then return null; end if;
  select * into a from zenith_beta_customer.assignment
    where workspace_id=w and project_id=p and environment_id=e and status='active' for share;
  if not found or a.profile_version<>pr.version or a.account_id in (pr.control_account,pr.managed_account) then return null; end if;
  -- Non-secret values, not an in-memory product snapshot. No current AWS call. Explicit target (no region fallback).
  select n.config,n.mode,n.verified_at from public.connections c
    join public.projects j on j.workspace_id=w and j.id=p
    join public.environments v on v.workspace_id=j.workspace_id and v.project_id=j.id and v.id=e and v.connection_id=c.id
    join platform.provider_connections n on n.workspace_id=c.workspace_id and n.id=a.platform_id
    where c.workspace_id=w and c.id=a.product_id and c.provider='aws' and c.status='healthy'
      and c.data->>'revokedAt' is null and c.data->>'platformConnectionId'=n.id and n.legacy_connection_id=c.id
      and c.data->>'region'=pr.region and v.data->>'managementMode'='zenith_managed'
      and v.data->>'region'=pr.region and v.data#>>'{target,region}'=pr.region and v.data#>>'{target,provider}'='aws'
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
-- Uniform custody check for BOTH held modes. The only result is one boolean. Table SHARE
-- locks include empty profiles (row locks cannot protect absence); NOWAIT fails closed
-- during operator DML. The caller's transaction retains both locks until it ends.
-- SECURITY DEFINER avoids granting a reader table-level DML just to take these locks.
create or replace function zenith_beta_customer.custody_parity(selected_mode text) returns boolean
language plpgsql volatile security definer set search_path=pg_catalog as $$
declare c record; m record; has_c boolean; has_m boolean; t timestamptz;
begin
  if selected_mode is null or selected_mode not in ('customer-owned','zenith-managed')
    or current_setting('transaction_isolation')<>'read committed'
    or to_regclass('zenith_beta_managed.profile') is null
    or to_regclass('zenith_beta_customer.profile') is null then return false; end if;
  begin
    lock table only zenith_beta_customer.profile in share mode nowait;
    lock table only zenith_beta_managed.profile in share mode nowait;
  exception when lock_not_available then return false;
  end;
  select control_account,managed_account,status,valid_from,valid_until into c from zenith_beta_customer.profile where singleton;has_c:=found;
  select control_account,workload_account,status,valid_from,valid_until into m from zenith_beta_managed.profile where singleton;has_m:=found;
  -- Even an expired or revoked counterpart can name an account that still contains operator resources.
  if has_c and has_m and ((c.control_account,c.managed_account) is distinct from (m.control_account,m.workload_account)) then return false;end if;
  t:=clock_timestamp();
  if selected_mode='customer-owned' then return coalesce(has_c and c.status='active' and t>=c.valid_from and t<c.valid_until,false);
  else return coalesce(has_m and m.status='active' and t>=m.valid_from and t<m.valid_until,false);end if;
end $$;
revoke all on all functions in schema zenith_beta_customer from public, anon, authenticated, service_role;
