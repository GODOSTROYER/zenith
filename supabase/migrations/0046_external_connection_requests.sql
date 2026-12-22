-- Metadata-only review queue. Never consumed by the release, credential, 0042 or provider subsystems.
-- Private direct SQL only: no REST exposure, tenant writer, SECURITY DEFINER entry or seeded reviewers.
create schema if not exists zenith_external_review;
revoke all on schema zenith_external_review from public, anon, authenticated, service_role;

create or replace function zenith_external_review.valid_keys(profile text, keys text[])
returns boolean language sql immutable strict set search_path=pg_catalog,pg_temp as $fn$
 select case when profile in ('postgres-direct','postgres-session-pooler') then cardinality(keys)=1 and keys[1] in ('DATABASE_URL','POSTGRES_URL')
 when profile='supabase-auth' then cardinality(keys)=2 and exists(select 1 from unnest(array['','PUBLIC_','VITE_','NEXT_PUBLIC_']) as prefix
   where prefix||'SUPABASE_URL'=any(keys) and (prefix||'SUPABASE_ANON_KEY'=any(keys) or prefix||'SUPABASE_PUBLISHABLE_KEY'=any(keys)))
 else false end and array_position(keys,null::text) is null
$fn$;

-- The pre-existing AWS custody reader requires READ COMMITTED. All present authority
-- rows are locked by their native readers. This final predicate is evaluated IN the single
-- INSERT/UPDATE statement to compare even absent vault/config metadata on one PG snapshot.
-- No secret payload, host, connection locator, provider grant, or new lease is ever read.
create or replace function zenith_external_review.metadata_current(w text,p text,e text,s text,g jsonb)
returns boolean language sql volatile strict set search_path=pg_catalog,pg_temp as $fn$
 select (g->>'epoch')::integer=platform.current_recovery_epoch()
 and (select b.xmin::text from public.beta_execution_config_bindings b
      where (b.workspace_id,b.project_id,b.environment_id,b.service_id,b.source_digest)=(w,p,e,s,g->>'source'))
      is not distinct from g->>'configFence'
 and coalesce((select b.state='active' and b.observed_at<=clock_timestamp() and b.valid_until>clock_timestamp() from public.beta_execution_config_bindings b
      where (b.workspace_id,b.project_id,b.environment_id,b.service_id,b.source_digest)=(w,p,e,s,g->>'source')),false)=(g->>'configCurrent')::boolean
 and not exists(select 1 from jsonb_array_elements(g->'secretGuards') v where
     (select k.xmin::text from public.secrets k where k.workspace_id=w and k.ref='vault:'||p||'/'||s||'/'||(v->>'key')) is distinct from v->>'fence')
$fn$;

create table if not exists zenith_external_review.reviewer_mandates (
 workspace_id text not null, project_id text not null, environment_id text not null, service_id text not null,
 profile text not null check(profile in ('postgres-direct','postgres-session-pooler','supabase-auth')),
 reviewer_id text not null, purpose text not null default 'record-review-only' check(purpose='record-review-only'),
 version bigint not null check(version>0), enabled boolean not null,
 valid_from timestamptz not null, valid_until timestamptz not null,
 primary key(workspace_id,project_id,environment_id,service_id,profile,reviewer_id),
 check(isfinite(valid_from) and isfinite(valid_until) and valid_until>valid_from and valid_until<=valid_from+interval '7 days')
);

create table if not exists zenith_external_review.requests (
 workspace_id text not null, project_id text not null, environment_id text not null, service_id text not null,
 profile text not null check(profile in ('postgres-direct','postgres-session-pooler','supabase-auth')),
 request_id uuid not null, requested_by text not null, selected_keys text[] not null,
 missing_keys text[] not null default '{}', draft_only_keys text[] not null default '{}',
 setup text not null check(setup in ('metadata-missing','metadata-present-unverified')),
 input_digest text not null check(input_digest ~ '^[0-9a-f]{64}$'),
 evidence_digest text not null check(evidence_digest ~ '^[0-9a-f]{64}$'),
 state text not null check(state in ('requested','withdrawn','operator-reviewed')),
 version bigint not null check(version in (1,2)), updated_by text not null, mandate_version bigint, withdrawal_reason text check(withdrawal_reason in ('by-requester','requester-no-longer-admin','older-than-seven-days')),
 requested_at timestamptz not null default clock_timestamp(), updated_at timestamptz not null default clock_timestamp(),
 primary key(workspace_id,request_id),
 check(zenith_external_review.valid_keys(profile,selected_keys)),
 check(cardinality(missing_keys)<=2 and cardinality(draft_only_keys)<=2 and missing_keys<@selected_keys and draft_only_keys<@selected_keys
   and not missing_keys && draft_only_keys and array_position(missing_keys,null::text) is null and array_position(draft_only_keys,null::text) is null),
 check(setup<>'metadata-present-unverified' or (cardinality(missing_keys)=0 and cardinality(draft_only_keys)=0)),
 check((state='requested' and version=1 and updated_by=requested_by and mandate_version is null and withdrawal_reason is null)
   or (state='withdrawn' and version=2 and mandate_version is null and withdrawal_reason is not null and ((updated_by=requested_by and withdrawal_reason='by-requester') or (updated_by<>requested_by and withdrawal_reason in ('requester-no-longer-admin','older-than-seven-days'))))
   or (state='operator-reviewed' and version=2 and updated_by<>requested_by and mandate_version>0 and mandate_version is not null and withdrawal_reason is null)),
 check(isfinite(requested_at) and isfinite(updated_at) and updated_at>=requested_at)
);
create unique index if not exists external_review_one_open on zenith_external_review.requests(workspace_id,project_id,environment_id,service_id,profile) where state='requested';
create index if not exists external_review_latest on zenith_external_review.requests(workspace_id,project_id,environment_id,service_id,profile,requested_at desc,request_id);
create table if not exists zenith_external_review.history (
 workspace_id text not null, request_id uuid not null, version bigint not null, state text not null
  check(state in ('requested','withdrawn','operator-reviewed')), changed_at timestamptz not null, changed_by text not null, withdrawal_reason text,
 primary key(workspace_id,request_id,version), foreign key(workspace_id,request_id) references zenith_external_review.requests(workspace_id,request_id)
);

create or replace function zenith_external_review.guard_mandate() returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $fn$
begin
 if tg_op='DELETE' or (tg_op='UPDATE' and (row(new.workspace_id,new.project_id,new.environment_id,new.service_id,new.profile,new.reviewer_id,new.purpose)
   is distinct from row(old.workspace_id,old.project_id,old.environment_id,old.service_id,old.profile,old.reviewer_id,old.purpose) or new.version<>old.version+1))
   or (tg_op='INSERT' and new.version<>1) then raise exception 'External reviewer scope or generation changed';end if;
 return new;
end $fn$;
drop trigger if exists guard_mandate on zenith_external_review.reviewer_mandates;
create trigger guard_mandate before insert or update or delete on zenith_external_review.reviewer_mandates for each row execute function zenith_external_review.guard_mandate();

create or replace function zenith_external_review.guard_request() returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $fn$
begin
 if tg_op='DELETE' then raise exception 'External review history is immutable';end if;
 if tg_op='INSERT' then if new.state<>'requested' or new.version<>1 then raise exception 'Invalid initial review state';end if;
  new.requested_at:=clock_timestamp();new.updated_at:=new.requested_at;return new;
 end if;
 if old.state<>'requested' or new.state not in ('operator-reviewed','withdrawn') or new.version<>old.version+1
   or (to_jsonb(new)-array['state','version','updated_by','updated_at','mandate_version','withdrawal_reason']) is distinct from (to_jsonb(old)-array['state','version','updated_by','updated_at','mandate_version','withdrawal_reason'])
   then raise exception 'Invalid external review transition';end if;
 if new.state='withdrawn' then
  perform 1 from public.members m where m.workspace_id=new.workspace_id and m.id=new.updated_by and m.role='admin' for share;
  if not found then raise exception 'External review withdrawal unavailable';end if;
  if new.requested_by=new.updated_by then new.withdrawal_reason:='by-requester';
  elsif not exists(select 1 from public.members m where m.workspace_id=new.workspace_id and m.id=new.requested_by and m.role='admin') then new.withdrawal_reason:='requester-no-longer-admin';
  elsif old.requested_at<=clock_timestamp()-interval '7 days' then new.withdrawal_reason:='older-than-seven-days';
  else raise exception 'External review withdrawal unavailable';end if;
 end if;
 if new.state='operator-reviewed' then
  perform 1 from zenith_external_review.reviewer_mandates m where (m.workspace_id,m.project_id,m.environment_id,m.service_id,m.profile,m.reviewer_id,m.version)=
    (new.workspace_id,new.project_id,new.environment_id,new.service_id,new.profile,new.updated_by,new.mandate_version)
    and m.purpose='record-review-only' and m.enabled and m.valid_from<=clock_timestamp() and m.valid_until>clock_timestamp() for share;
  if not found or new.updated_by=new.requested_by then raise exception 'External review mandate unavailable';end if;
 end if;
 new.updated_at:=clock_timestamp();return new;
end $fn$;
drop trigger if exists guard_request on zenith_external_review.requests;
create trigger guard_request before insert or update or delete on zenith_external_review.requests for each row execute function zenith_external_review.guard_request();

create or replace function zenith_external_review.append_history() returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $fn$
begin insert into zenith_external_review.history(workspace_id,request_id,version,state,changed_at,changed_by,withdrawal_reason) values(new.workspace_id,new.request_id,new.version,new.state,new.updated_at,new.updated_by,new.withdrawal_reason);return null;end $fn$;
drop trigger if exists append_history on zenith_external_review.requests;
create trigger append_history after insert or update on zenith_external_review.requests for each row execute function zenith_external_review.append_history();
create or replace function zenith_external_review.guard_history() returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $fn$
begin if tg_op<>'INSERT' or pg_trigger_depth()<2 then raise exception 'External review history is append-only';end if;return new;end $fn$;
drop trigger if exists guard_history on zenith_external_review.history;
create trigger guard_history before insert or update or delete on zenith_external_review.history for each row execute function zenith_external_review.guard_history();

-- Table-wide ordinary DML may not silently erase this audit trail either. A separately
-- commissioned retention procedure would be a new, explicit administrative capability.
create or replace function zenith_external_review.no_truncate() returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $fn$
begin raise exception 'External review history cannot be truncated';end $fn$;
drop trigger if exists no_truncate on zenith_external_review.requests;
create trigger no_truncate before truncate on zenith_external_review.requests for each statement execute function zenith_external_review.no_truncate();
drop trigger if exists no_truncate on zenith_external_review.history;
create trigger no_truncate before truncate on zenith_external_review.history for each statement execute function zenith_external_review.no_truncate();
drop trigger if exists no_truncate on zenith_external_review.reviewer_mandates;
create trigger no_truncate before truncate on zenith_external_review.reviewer_mandates for each statement execute function zenith_external_review.no_truncate();

alter table zenith_external_review.reviewer_mandates enable row level security;
alter table zenith_external_review.requests enable row level security;
alter table zenith_external_review.history enable row level security;
revoke all on all tables in schema zenith_external_review from public, anon, authenticated, service_role;
revoke all on all functions in schema zenith_external_review from public, anon, authenticated, service_role;
