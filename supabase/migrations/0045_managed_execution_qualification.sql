-- Empty on purpose. Only a separately approved operator can attest an actual pool and budget/cleanup owner.
-- Enrollment is not a user-selected destination, a local held lease, or evidence that a guest was launched.
create schema if not exists zenith_beta_managed;
create table if not exists zenith_beta_managed.execution_profile (
 workspace_id text not null, project_id text not null, environment_id text not null, primary key(workspace_id,project_id,environment_id),
 version integer not null check(version>0), status text not null check(status in('active','revoked')),
 target_digest text not null check(target_digest ~ '^[0-9a-f]{64}$'), qualification jsonb not null check(jsonb_typeof(qualification)='object' and octet_length(qualification::text)<=8192),
 valid_from timestamptz not null, valid_until timestamptz not null,
 check(isfinite(valid_from) and isfinite(valid_until) and valid_until>valid_from and valid_until<=valid_from+interval '7 days'),
 foreign key(workspace_id,project_id,environment_id) references zenith_beta_managed.assignment(workspace_id,project_id,environment_id)
);
alter table zenith_beta_managed.execution_profile enable row level security;
revoke all on zenith_beta_managed.execution_profile from public,anon,authenticated,service_role;
create or replace function zenith_beta_managed.guard_execution_profile() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
 if tg_op='DELETE' or tg_op='TRUNCATE' then raise exception 'Cannot remove execution qualification history'; end if;
 if tg_op='INSERT' and new.version<>1 then raise exception 'Initial qualification version must be one'; end if;
 if tg_op='UPDATE' and (old.status='revoked' or new.version<>old.version+1 or (new.workspace_id,new.project_id,new.environment_id) is distinct from (old.workspace_id,old.project_id,old.environment_id))
 then raise exception 'Qualification generation refused'; end if;
 return new;
end $$;
create or replace trigger managed_execution_profile_guard before insert or update or delete on zenith_beta_managed.execution_profile for each row execute function zenith_beta_managed.guard_execution_profile();
create or replace trigger managed_execution_profile_no_truncate before truncate on zenith_beta_managed.execution_profile for each statement execute function zenith_beta_managed.guard_execution_profile();
revoke all on function zenith_beta_managed.guard_execution_profile() from public,anon,authenticated,service_role;
create or replace function zenith_beta_managed.read_execution_profile(w text,p text,e text) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare r zenith_beta_managed.execution_profile%rowtype; t timestamptz;
begin
 select * into r from zenith_beta_managed.execution_profile where (workspace_id,project_id,environment_id)=(w,p,e) for share;
 if not found or r.status<>'active' then return null; end if; t:=clock_timestamp();
 if r.valid_from>t or r.valid_until<=t then return null; end if;
 return jsonb_build_object('version',r.version,'targetDigest',r.target_digest,'qualification',r.qualification,'validUntil',to_char(r.valid_until at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
end $$;
revoke all on function zenith_beta_managed.read_execution_profile(text,text,text) from public,anon,authenticated,service_role;

-- Append-only, private independent observation receipts. No provider flags, serving pointer, credentials, or writer grants.
create table if not exists zenith_beta_managed.execution_observation(
 operation_id text not null,stage text not null check(stage in ('build','publish','provision','rollout')),
 claim_id uuid not null,generation integer not null check(generation>0),scope_digest text not null check(scope_digest~'^[0-9a-f]{64}$'),
 receipt_digest text not null check(receipt_digest~'^[0-9a-f]{64}$'), evidence jsonb not null check(jsonb_typeof(evidence)='object' and octet_length(evidence::text)<=8192),
 primary key(operation_id,stage), foreign key(operation_id,stage) references zenith_execution.stage_attempts(operation_id,stage)
);
alter table zenith_beta_managed.execution_observation enable row level security;
revoke all on zenith_beta_managed.execution_observation from public,anon,authenticated,service_role;
create or replace function zenith_beta_managed.preserve_execution_observation() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
 if tg_op<>'INSERT' then raise exception 'Cannot modify execution evidence'; end if;
 if not exists(select 1 from zenith_execution.stage_attempts s join zenith_execution.requests r on r.operation_id=s.operation_id
  where (s.operation_id,s.stage,s.generation,s.claim_id)=(new.operation_id,new.stage,new.generation,new.claim_id)
   and s.state in ('claimed','uncertain') and r.mode='zenith-managed' and r.state in ('running','reconciliation_required')
   and least(s.lease_until,r.valid_until)>clock_timestamp() for share of s,r) then raise exception 'Missing exact current execution stage'; end if;
 return new;
end $$;
create or replace trigger managed_execution_observation_guard before insert or update or delete on zenith_beta_managed.execution_observation for each row execute function zenith_beta_managed.preserve_execution_observation();
create or replace trigger managed_execution_observation_no_truncate before truncate on zenith_beta_managed.execution_observation for each statement execute function zenith_beta_managed.preserve_execution_observation();
revoke all on function zenith_beta_managed.preserve_execution_observation() from public,anon,authenticated,service_role;


-- An egress endpoint/SG can never be silently reassigned from another tenant, even after withdrawal.
-- Empty until an operator enrolls an exact endpoint for a ready relay; no DNS or AWS infrastructure is created.
create table if not exists zenith_beta_managed.execution_egress_slots(
 region text not null, endpoint_id text not null, endpoint_sg text not null, workspace_id text not null,project_id text not null,environment_id text not null,
 host text not null, port integer not null, primary key(region,endpoint_id), unique(region,endpoint_sg)
);
alter table zenith_beta_managed.execution_egress_slots enable row level security;
revoke all on zenith_beta_managed.execution_egress_slots from public,anon,authenticated,service_role;
create or replace function zenith_beta_managed.bind_egress_slots() returns trigger language plpgsql set search_path=pg_catalog as $$
declare item jsonb; a zenith_beta_managed.execution_egress_slots%rowtype;
begin
 if jsonb_typeof(coalesce(new.qualification->'egressRelays','[]'::jsonb))<>'array' or jsonb_array_length(coalesce(new.qualification->'egressRelays','[]'::jsonb))>2 then raise exception 'Invalid egress count';end if;
 for item in select * from jsonb_array_elements(coalesce(new.qualification->'egressRelays','[]'::jsonb)) loop
  if coalesce(item->>'endpointId','')!~'^vpce-[a-f0-9]{17}$' or coalesce(item->>'endpointSg','')!~'^sg-[a-f0-9]{17}$' or coalesce(item->>'port','') not in ('443','5432') then raise exception 'Invalid egress identity';end if;
  insert into zenith_beta_managed.execution_egress_slots values(item->>'region',item->>'endpointId',item->>'endpointSg',new.workspace_id,new.project_id,new.environment_id,item->>'host',(item->>'port')::integer) on conflict do nothing;
  select * into a from zenith_beta_managed.execution_egress_slots where region=item->>'region' and endpoint_id=item->>'endpointId' and endpoint_sg=item->>'endpointSg' for share;
  if not found or (a.workspace_id,a.project_id,a.environment_id,a.host,a.port) is distinct from (new.workspace_id,new.project_id,new.environment_id,item->>'host',(item->>'port')::integer) then raise exception 'Private relay already assigned'; end if;
 end loop; return new;
end $$;
create or replace trigger managed_execution_egress_bind before insert or update on zenith_beta_managed.execution_profile for each row execute function zenith_beta_managed.bind_egress_slots();
create or replace function zenith_beta_managed.freeze_egress_slot() returns trigger language plpgsql set search_path=pg_catalog as $$
begin raise exception 'Cannot reassign management of private relay slot';end $$;
create or replace trigger freeze_egress_slot_change before update or delete on zenith_beta_managed.execution_egress_slots for each row execute function zenith_beta_managed.freeze_egress_slot();
create or replace trigger freeze_egress_slot_truncate before truncate on zenith_beta_managed.execution_egress_slots for each statement execute function zenith_beta_managed.freeze_egress_slot();
revoke all on function zenith_beta_managed.bind_egress_slots(),zenith_beta_managed.freeze_egress_slot() from public,anon,authenticated,service_role;
