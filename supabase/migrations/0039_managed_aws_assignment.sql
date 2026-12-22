-- Operator custody only. This installs empty records and a private, locking read.
-- It never creates an AWS identity/account, accepts a tenant connection, or dispatches.
-- Reapplication is non-destructive: keep existing records, generations, tombstones,
-- object identity and any separately approved dedicated-reader grants.
create schema if not exists zenith_beta_managed;
revoke all on schema zenith_beta_managed from public,anon,authenticated,service_role;

create table if not exists zenith_beta_managed.profile (
  singleton boolean primary key check (singleton), version integer not null check(version > 0),
  status text not null check(status in ('active','revoked')),
  control_account text not null check(control_account ~ '^[0-9]{12}$' and control_account <> '000000000000'),
  workload_account text not null check(workload_account ~ '^[0-9]{12}$' and workload_account <> '000000000000' and workload_account <> control_account),
  region text not null check(region in ('ap-south-1','us-east-1','us-west-2','eu-west-1','eu-central-1','ap-southeast-2')),
  target_id text not null check(target_id ~ '^[a-z][a-z0-9-]{0,62}$'),
  builder_pool text not null check(builder_pool ~ '^[a-z][a-z0-9-]{0,62}$'),
  builder_image text not null check(builder_image ~ '^sha256:[a-f0-9]{64}$'),
  mirror_host text not null check(length(mirror_host) between 4 and 127 and mirror_host ~ '^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$' and position('.' in mirror_host)>0),
  mirror_ipv4 inet not null check(family(mirror_ipv4)=4 and masklen(mirror_ipv4)=32 and
    (mirror_ipv4 << inet '10.0.0.0/8' or mirror_ipv4 << inet '172.16.0.0/12' or mirror_ipv4 << inet '192.168.0.0/16')),
  workload_vpc text not null check(workload_vpc ~ '^vpc-[a-f0-9]{17}$'),
  shared_ingress_sg text not null check(shared_ingress_sg ~ '^sg-[a-f0-9]{17}$'),
  shared_endpoint_sg text not null check(shared_endpoint_sg ~ '^sg-[a-f0-9]{17}$' and shared_endpoint_sg <> shared_ingress_sg),
  s3_prefix_list text not null check(s3_prefix_list ~ '^pl-([a-f0-9]{8}|[a-f0-9]{17})$'),
  valid_from timestamptz not null,valid_until timestamptz not null,
  check(isfinite(valid_from) and isfinite(valid_until) and valid_from < valid_until and valid_until <= valid_from + interval '30 days')
);
create table if not exists zenith_beta_managed.assignment (
  workspace_id text not null,project_id text not null,environment_id text not null,
  primary key(workspace_id,project_id,environment_id),
  check(workspace_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$' and project_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$' and environment_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'),
  version integer not null check(version>0),profile_version integer not null check(profile_version>0),
  status text not null check(status in ('active','revoked')),
  vpc_id text not null check(vpc_id ~ '^vpc-[a-f0-9]{17}$'),
  subnet_a text not null check(subnet_a ~ '^subnet-[a-f0-9]{17}$'),subnet_b text not null check(subnet_b ~ '^subnet-[a-f0-9]{17}$' and subnet_b<>subnet_a),
  app_sg text not null unique check(app_sg ~ '^sg-[a-f0-9]{17}$'),
  ingress_sg text not null check(ingress_sg ~ '^sg-[a-f0-9]{17}$' and ingress_sg<>app_sg),
  endpoint_sg text not null check(endpoint_sg ~ '^sg-[a-f0-9]{17}$' and endpoint_sg<>app_sg and endpoint_sg<>ingress_sg),
  s3_prefix_list text not null check(s3_prefix_list ~ '^pl-[a-f0-9]{8,17}$'),
  target_group_id text not null unique check(target_group_id ~ '^[a-f0-9]{16}$'),
  valid_from timestamptz not null,valid_until timestamptz not null,
  check(isfinite(valid_from) and isfinite(valid_until) and valid_from < valid_until and valid_until <= valid_from + interval '7 days')
);
alter table zenith_beta_managed.profile enable row level security;
alter table zenith_beta_managed.assignment enable row level security;
revoke all on table zenith_beta_managed.profile,zenith_beta_managed.assignment from public,anon,authenticated,service_role;

-- No delete/reinsert or stale-generation replay by the normal maintenance path. A
-- withdrawn scope is terminal in v1; use a separately reviewed new environment.
create or replace function zenith_beta_managed.guard_generation() returns trigger
language plpgsql set search_path=pg_catalog as $$
begin
  if tg_op='TRUNCATE' or tg_op='DELETE' then raise exception 'Managed authority history cannot be removed'; end if;
  if tg_op='INSERT' then
    if new.version<>1 then raise exception 'Initial authority generation must be one'; end if;
  elsif tg_op='UPDATE' then
    if old.status='revoked' or new.version<>old.version+1 then raise exception 'Managed authority generation refused'; end if;
    if tg_table_name='assignment' then
      if (new.workspace_id,new.project_id,new.environment_id) is distinct from (old.workspace_id,old.project_id,old.environment_id)
      then raise exception 'Managed assignment scope cannot move'; end if;
      if (new.app_sg,new.target_group_id) is distinct from (old.app_sg,old.target_group_id) then
        raise exception 'Assigned application identity cannot be reused'; end if;
    elsif (new.control_account,new.workload_account,new.region,new.target_id,new.workload_vpc,new.shared_ingress_sg,new.shared_endpoint_sg,new.s3_prefix_list)
      is distinct from (old.control_account,old.workload_account,old.region,old.target_id,old.workload_vpc,old.shared_ingress_sg,old.shared_endpoint_sg,old.s3_prefix_list)
      then raise exception 'Moving an operator substrate requires a separately reviewed transition';
    end if;
  end if;
  if tg_table_name='assignment' then
    if new.status='active' and not exists(select 1 from zenith_beta_managed.profile s where s.singleton and s.status='active' and s.version=new.profile_version
      and (new.vpc_id,new.ingress_sg,new.endpoint_sg,new.s3_prefix_list)=(s.workload_vpc,s.shared_ingress_sg,s.shared_endpoint_sg,s.s3_prefix_list))
      then raise exception 'Assignment does not match the current private substrate'; end if;
  end if;
  return new;
end $$;
create or replace trigger profile_generation before insert or update or delete on zenith_beta_managed.profile for each row execute function zenith_beta_managed.guard_generation();
create or replace trigger assignment_generation before insert or update or delete on zenith_beta_managed.assignment for each row execute function zenith_beta_managed.guard_generation();
create or replace trigger profile_no_truncate before truncate on zenith_beta_managed.profile for each statement execute function zenith_beta_managed.guard_generation();
create or replace trigger assignment_no_truncate before truncate on zenith_beta_managed.assignment for each statement execute function zenith_beta_managed.guard_generation();
revoke all on function zenith_beta_managed.guard_generation() from public,anon,authenticated,service_role;

-- SQL-local authority; security definer permits a future dedicated worker ONLY
-- USAGE in this schema + EXECUTE on this function, not UPDATE rights for row locks.
-- No role is created or granted by this migration. Lock profile first, then scope.
create or replace function zenith_beta_managed.read_assignment(w text,p text,e text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
  profile_row zenith_beta_managed.profile%rowtype;
  assign_row zenith_beta_managed.assignment%rowtype;
  t timestamptz;
begin
  select * into profile_row from zenith_beta_managed.profile where singleton for share;
  if not found or profile_row.status<>'active' then return null; end if;
  select * into assign_row from zenith_beta_managed.assignment
    where workspace_id=w and project_id=p and environment_id=e for share;
  if not found or assign_row.status<>'active' or assign_row.profile_version<>profile_row.version or
    (assign_row.vpc_id,assign_row.ingress_sg,assign_row.endpoint_sg,assign_row.s3_prefix_list) is distinct from
    (profile_row.workload_vpc,profile_row.shared_ingress_sg,profile_row.shared_endpoint_sg,profile_row.s3_prefix_list)
    then return null; end if;
  t:=clock_timestamp();
  if t < greatest(profile_row.valid_from,assign_row.valid_from) or t >= least(profile_row.valid_until,assign_row.valid_until) then return null; end if;
  return jsonb_build_object(
    'operator',jsonb_build_object('controlPlaneAccountId',profile_row.control_account,'managedWorkloadAccountId',profile_row.workload_account,'region',profile_row.region,
      'managedTargetId',profile_row.target_id,'profileVersion',profile_row.version,'builderPool',profile_row.builder_pool,'builderImage',profile_row.builder_image,'mirrorHost',profile_row.mirror_host,'mirrorIpv4',host(profile_row.mirror_ipv4)),
    'scope',jsonb_build_object('workspaceId',w,'projectId',p,'environmentId',e),'bindingVersion',assign_row.version,
    'network',jsonb_build_object('vpcId',assign_row.vpc_id,'subnetA',assign_row.subnet_a,'subnetB',assign_row.subnet_b,'appSg',assign_row.app_sg,
      'ingressSg',assign_row.ingress_sg,'endpointSg',assign_row.endpoint_sg,'s3PrefixList',assign_row.s3_prefix_list,'targetGroupId',assign_row.target_group_id),
    'checkedAt',to_char(t at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'validUntil',to_char(least(profile_row.valid_until,assign_row.valid_until) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
end $$;
revoke all on function zenith_beta_managed.read_assignment(text,text,text) from public,anon,authenticated,service_role;
