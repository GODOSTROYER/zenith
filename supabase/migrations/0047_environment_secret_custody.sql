-- Private, default-off bookkeeping and sealed source custody. No public RPC, raw-reader,
-- enrollment, delivery, authorization to execute, or conversion/copy of public.secrets.
create schema if not exists zenith_env_secrets;
revoke all on schema zenith_env_secrets from public;

-- A designated installation operator must independently commission the exact subject,
-- live membership/resource fences and cryptographic custody profile. No application seed.
create table if not exists zenith_env_secrets.writer_mandates (
 workspace_id text not null,project_id text not null,environment_id text not null,service_id text not null,key_name text not null,
 actor_id text not null,lineage_id uuid not null,issuer_id uuid not null,key_generation integer not null check(key_generation>0),
 version integer not null check(version>0),recovery_epoch bigint not null check(recovery_epoch>=0),enabled boolean not null,
 workspace_fence text not null,member_fence text not null,project_fence text not null,environment_fence text not null,
 valid_from timestamptz not null,valid_until timestamptz not null,
 primary key(workspace_id,project_id,environment_id,service_id,key_name,actor_id),
 check(key_name~'^[A-Z_][A-Z0-9_]{0,62}$'),
 check(length(workspace_id) between 1 and 140 and length(project_id) between 1 and 140 and length(environment_id) between 1 and 140
 and length(service_id) between 1 and 140 and length(actor_id) between 1 and 140),
 check(workspace_fence~'^[0-9]{1,10}$' and member_fence~'^[0-9]{1,10}$' and project_fence~'^[0-9]{1,10}$' and environment_fence~'^[0-9]{1,10}$'),
 check(valid_until>valid_from and valid_until<=valid_from+interval '7 days')
);

-- Prepared controls contain neither material nor a hash of a secret. Both slot and
-- version UUIDs are native allocations, never supplied by a browser as physical refs.
create table if not exists zenith_env_secrets.intents (
 workspace_id text not null,operation_id uuid not null,project_id text not null,environment_id text not null,service_id text not null,key_name text not null,
 actor_id text not null,action text not null check(action in ('enroll','rotate','retire')),
 slot_id uuid not null,proposed_version_id uuid unique,prior_generation integer not null check(prior_generation between 0 and 2147483646),
 recovery_epoch bigint not null check(recovery_epoch>=0),lineage_id uuid not null,mandate_version integer not null check(mandate_version>0),
 mandate_fence text not null,resource_fence text not null check(resource_fence~'^[0-9]+:[0-9]+:[0-9]+$'),write_fence text not null check(write_fence~'^[0-9]+:[0-9]+$'),issuer_id uuid not null,key_generation integer not null check(key_generation>0),
 created_at timestamptz not null default clock_timestamp(),expires_at timestamptz not null,
 primary key(workspace_id,operation_id),
 foreign key(workspace_id,project_id,environment_id,service_id,key_name,actor_id) references zenith_env_secrets.writer_mandates,
 check((action='retire')=(proposed_version_id is null)),
 check(expires_at>created_at and expires_at<=created_at+interval '120 seconds'),
 unique(workspace_id,project_id,environment_id,service_id,key_name,operation_id,slot_id)
);
create table if not exists zenith_env_secrets.slots (
 workspace_id text not null,project_id text not null,environment_id text not null,service_id text not null,key_name text not null,
 slot_id uuid not null unique,generation integer not null check(generation>0),state text not null check(state in ('stored','retired')),
 current_version_id uuid,recorded_epoch bigint not null check(recorded_epoch>=0),lineage_id uuid not null,
 last_operation_id uuid not null,updated_at timestamptz not null default clock_timestamp(),
 primary key(workspace_id,project_id,environment_id,service_id,key_name),
 unique(workspace_id,project_id,environment_id,service_id,key_name,slot_id),
 check((state='stored')=(current_version_id is not null)),
 foreign key(workspace_id,project_id,environment_id,service_id,key_name,last_operation_id,slot_id)
 references zenith_env_secrets.intents(workspace_id,project_id,environment_id,service_id,key_name,operation_id,slot_id)
);
-- There is no SELECT-material application method. Only a later separately approved
-- custodian may deliver anything, and would need all of its own admission/evidence.
create table if not exists zenith_env_secrets.versions (
 workspace_id text not null,project_id text not null,environment_id text not null,service_id text not null,key_name text not null,
 slot_id uuid not null,version_id uuid primary key,generation integer not null check(generation>0),recovery_epoch bigint not null check(recovery_epoch>=0),
 operation_id uuid not null,lineage_id uuid not null,issuer_id uuid not null,key_generation integer not null check(key_generation>0),
 envelope_format text not null check(envelope_format='env-secret-custody.v1'),
 iv bytea not null check(octet_length(iv)=12),auth_tag bytea not null check(octet_length(auth_tag)=16),
 sealed_bytes bytea not null check(octet_length(sealed_bytes) between 1 and 8192),
 created_at timestamptz not null default clock_timestamp(),
 unique(workspace_id,operation_id),unique(slot_id,generation),
 unique(workspace_id,project_id,environment_id,service_id,key_name,slot_id,generation,version_id),
 foreign key(workspace_id,project_id,environment_id,service_id,key_name,slot_id)
 references zenith_env_secrets.slots(workspace_id,project_id,environment_id,service_id,key_name,slot_id) deferrable initially deferred,
 foreign key(workspace_id,project_id,environment_id,service_id,key_name,operation_id,slot_id)
 references zenith_env_secrets.intents(workspace_id,project_id,environment_id,service_id,key_name,operation_id,slot_id)
);
create table if not exists zenith_env_secrets.receipts (
 workspace_id text not null,project_id text not null,environment_id text not null,service_id text not null,key_name text not null,
 operation_id uuid not null,slot_id uuid not null,generation integer not null check(generation>0),state text not null check(state in('stored','retired')),
 version_id uuid,recorded_epoch bigint not null check(recorded_epoch>=0),actor_id text not null,recorded_at timestamptz not null default clock_timestamp(),
 primary key(workspace_id,operation_id),unique(slot_id,generation),check((state='stored')=(version_id is not null)),
 foreign key(workspace_id,project_id,environment_id,service_id,key_name,operation_id,slot_id)
 references zenith_env_secrets.intents(workspace_id,project_id,environment_id,service_id,key_name,operation_id,slot_id),
 foreign key(workspace_id,project_id,environment_id,service_id,key_name,slot_id,generation,version_id)
 references zenith_env_secrets.versions(workspace_id,project_id,environment_id,service_id,key_name,slot_id,generation,version_id) deferrable initially deferred
);
do $ties$ begin
 if not exists(select 1 from pg_constraint where conrelid='zenith_env_secrets.slots'::regclass and conname='slot_version_scoped') then
  alter table zenith_env_secrets.slots add constraint slot_version_scoped foreign key(workspace_id,project_id,environment_id,service_id,key_name,slot_id,generation,current_version_id)
  references zenith_env_secrets.versions(workspace_id,project_id,environment_id,service_id,key_name,slot_id,generation,version_id) deferrable initially deferred;
 end if;
 if not exists(select 1 from pg_constraint where conrelid='zenith_env_secrets.slots'::regclass and conname='slot_audited') then
  alter table zenith_env_secrets.slots add constraint slot_audited foreign key(workspace_id,last_operation_id) references zenith_env_secrets.receipts deferrable initially deferred;
 end if;
end $ties$;

create or replace function zenith_env_secrets.immutable_record() returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $f$
begin raise exception using errcode='23514',message='Environment secret metadata is append-only';end $f$;
create or replace function zenith_env_secrets.guard_mandate() returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $f$
begin
 if tg_op='INSERT' then if new.version=1 then return new;end if;
 elsif tg_op='UPDATE' then
  if (new.workspace_id,new.project_id,new.environment_id,new.service_id,new.key_name,new.actor_id) is not distinct from
   (old.workspace_id,old.project_id,old.environment_id,old.service_id,old.key_name,old.actor_id) and new.version=old.version+1
   and new.recovery_epoch>=old.recovery_epoch then return new;end if;
 end if;
 raise exception using errcode='23514',message='Invalid environment mandate transition';
end $f$;
create or replace function zenith_env_secrets.guard_slot() returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $f$
declare i zenith_env_secrets.intents%rowtype; prior_resources text;
begin
 if tg_op='DELETE' then raise exception using errcode='23514',message='Environment slot requires explicit retirement';end if;
 select * into i from zenith_env_secrets.intents where workspace_id=new.workspace_id and operation_id=new.last_operation_id;
 if not found or (new.project_id,new.environment_id,new.service_id,new.key_name,new.slot_id,new.current_version_id,new.generation,new.recorded_epoch,new.lineage_id)
 is distinct from (i.project_id,i.environment_id,i.service_id,i.key_name,i.slot_id,i.proposed_version_id,i.prior_generation+1,i.recovery_epoch,i.lineage_id)
 or i.recovery_epoch is distinct from platform.current_recovery_epoch() or clock_timestamp()>=i.expires_at then
  raise exception using errcode='23514',message='Environment slot has no current intent';end if;
 if tg_op='UPDATE' then select resource_fence into strict prior_resources from zenith_env_secrets.intents
  where workspace_id=old.workspace_id and operation_id=old.last_operation_id;end if;
 if tg_op='INSERT' then
  if i.prior_generation<>0 or i.action<>'enroll' then raise exception using errcode='23514',message='Environment slot has no initial enrollment';end if;
 elsif (old.workspace_id,old.project_id,old.environment_id,old.service_id,old.key_name,old.slot_id) is distinct from
  (new.workspace_id,new.project_id,new.environment_id,new.service_id,new.key_name,new.slot_id) or i.prior_generation<>old.generation
  or (i.action='rotate' and (old.state<>'stored' or old.recorded_epoch<>i.recovery_epoch or old.lineage_id<>i.lineage_id or prior_resources<>i.resource_fence))
  or (i.action='enroll' and old.state='stored' and old.recorded_epoch=i.recovery_epoch and old.lineage_id=i.lineage_id and prior_resources=i.resource_fence)
  or (i.action='retire' and old.state<>'stored') then
  raise exception using errcode='23514',message='Invalid environment slot transition';
 end if;
 new.updated_at:=clock_timestamp();
 return new;
end $f$;
create or replace function zenith_env_secrets.guard_version_receipt() returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $f$
declare i zenith_env_secrets.intents%rowtype;
begin
 select * into i from zenith_env_secrets.intents where workspace_id=new.workspace_id and operation_id=new.operation_id;
 if not found or (new.project_id,new.environment_id,new.service_id,new.key_name,new.slot_id,new.generation,new.version_id)
 is distinct from (i.project_id,i.environment_id,i.service_id,i.key_name,i.slot_id,i.prior_generation+1,i.proposed_version_id) then
  raise exception using errcode='23514',message='Environment record scope mismatch';end if;
 if tg_table_name='versions' then
  if i.action='retire' or (new.recovery_epoch,new.lineage_id,new.issuer_id,new.key_generation) is distinct from
   (i.recovery_epoch,i.lineage_id,i.issuer_id,i.key_generation) then raise exception using errcode='23514',message='Environment version mismatch';end if;
 elsif (new.actor_id,new.recorded_epoch) is distinct from (i.actor_id,i.recovery_epoch) or (new.state='retired')<>(i.action='retire') then
  raise exception using errcode='23514',message='Environment receipt mismatch';end if;
 return new;
end $f$;

-- Check the *new* version/receipt together with the actual slot at transaction end.
-- Later independent rotations never reinterpret historical rows. A partial private
-- writer call, including a stale receipt without a matching slot transition, rolls back.
create or replace function zenith_env_secrets.assert_complete_write() returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $f$
declare i zenith_env_secrets.intents%rowtype; cap text;
begin
 select * into strict i from zenith_env_secrets.intents where workspace_id=new.workspace_id and operation_id=new.operation_id;
 cap:=current_setting('zenith_env_secret.transfer_deadline_ms',true);
 if cap is null or cap!~'^[0-9]{1,15}$' or clock_timestamp()>=to_timestamp(cap::double precision/1000.0)
 or clock_timestamp()>=i.expires_at or i.recovery_epoch<>platform.current_recovery_epoch()
 or not exists(select 1 from zenith_env_secrets.writer_mandates a join public.workspaces w on w.id=a.workspace_id and w.workspace_id=w.id
  join public.members m on m.id=a.actor_id and m.workspace_id=a.workspace_id
  join public.projects p on p.id=a.project_id and p.workspace_id=a.workspace_id
  join public.environments e on e.id=a.environment_id and e.project_id=p.id and e.workspace_id=p.workspace_id
  where (a.workspace_id,a.project_id,a.environment_id,a.service_id,a.key_name,a.actor_id)=(i.workspace_id,i.project_id,i.environment_id,i.service_id,i.key_name,i.actor_id)
  and a.enabled and a.version=i.mandate_version and a.xmin::text=i.mandate_fence and a.recovery_epoch=i.recovery_epoch
  and a.valid_from<=clock_timestamp() and a.valid_until>clock_timestamp() and m.role='admin'
  and i.resource_fence=concat_ws(':',a.workspace_fence,a.project_fence,a.environment_fence)
  and (a.workspace_fence,a.member_fence,a.project_fence,a.environment_fence,a.lineage_id,a.issuer_id,a.key_generation)=
      (w.xmin::text,m.xmin::text,p.xmin::text,e.xmin::text,i.lineage_id,i.issuer_id,i.key_generation))
 or not exists(select 1 from zenith_env_secrets.receipts r join zenith_env_secrets.slots s
  on (s.workspace_id,s.project_id,s.environment_id,s.service_id,s.key_name,s.slot_id,s.generation,s.last_operation_id)
   =(r.workspace_id,r.project_id,r.environment_id,r.service_id,r.key_name,r.slot_id,r.generation,r.operation_id)
  where r.workspace_id=i.workspace_id and r.operation_id=i.operation_id and r.state=s.state
  and r.version_id is not distinct from i.proposed_version_id and s.current_version_id is not distinct from r.version_id) then
  raise exception using errcode='23514',message='Environment secret transition was not committed together';end if;
 return null;
end $f$;

do $locks$ declare t text; r text; begin
 foreach t in array array['writer_mandates','intents','slots','versions','receipts'] loop
  execute format('alter table zenith_env_secrets.%I enable row level security',t);
  execute format('drop trigger if exists no_truncate on zenith_env_secrets.%I',t);
  execute format('create trigger no_truncate before truncate on zenith_env_secrets.%I for each statement execute function zenith_env_secrets.immutable_record()',t);
  if t in ('intents','versions','receipts') then
   execute format('drop trigger if exists immutable_history on zenith_env_secrets.%I',t);
   execute format('create trigger immutable_history before update or delete on zenith_env_secrets.%I for each row execute function zenith_env_secrets.immutable_record()',t);
  end if;
  if t in ('versions','receipts') then
   execute format('drop trigger if exists exact_intent on zenith_env_secrets.%I',t);
   execute format('create trigger exact_intent before insert on zenith_env_secrets.%I for each row execute function zenith_env_secrets.guard_version_receipt()',t);
   execute format('drop trigger if exists complete_write on zenith_env_secrets.%I',t);
   execute format('create constraint trigger complete_write after insert on zenith_env_secrets.%I deferrable initially deferred for each row execute function zenith_env_secrets.assert_complete_write()',t);
  end if;
 end loop;
 drop trigger if exists native_guard on zenith_env_secrets.writer_mandates;
 create trigger native_guard before insert or update or delete on zenith_env_secrets.writer_mandates for each row execute function zenith_env_secrets.guard_mandate();
 drop trigger if exists native_guard on zenith_env_secrets.slots;
 create trigger native_guard before insert or update or delete on zenith_env_secrets.slots for each row execute function zenith_env_secrets.guard_slot();
 revoke all on all tables in schema zenith_env_secrets from public;
 revoke all on all functions in schema zenith_env_secrets from public;
 foreach r in array array['anon','authenticated','service_role'] loop
  if exists(select 1 from pg_roles where rolname=r) then
   execute format('revoke all on schema zenith_env_secrets from %I',r);
   execute format('revoke all on all tables in schema zenith_env_secrets from %I',r);
   execute format('revoke all on all functions in schema zenith_env_secrets from %I',r);
  end if;
 end loop;
end $locks$;
