-- Operator-only finite, scoped readback of reviewed RUNTIME configuration. Never stores values.
-- The API cannot approve an egress target, reveal a secret, seed grants, or substitute 'latest'.
create table if not exists public.beta_execution_config_bindings (
 workspace_id text not null, project_id text not null, environment_id text not null, service_id text not null,
 mode text not null check(mode in ('customer-owned','zenith-managed')), account_id text not null check(account_id ~ '^[0-9]{12}$' and account_id <> '000000000000'), region text not null,
 source_digest text not null check(source_digest ~ '^[a-f0-9]{64}$'),
 generation bigint not null check(generation>0), state text not null check(state in ('active','revoked')),
 bindings jsonb not null check(jsonb_typeof(bindings)='object' and octet_length(bindings::text)<=32768),
 observed_at timestamptz not null, valid_until timestamptz not null,
 primary key(workspace_id,project_id,environment_id,service_id,source_digest),
 check(valid_until>observed_at and valid_until<=observed_at+interval '24 hours')
);
-- Each immutable source can retain its own explicit, expiring permission. A new
-- source does not assume or cancel an old source's grant; retire it explicitly.
-- Replay on a previously populated prerelease schema preserves all rows.
do $config_key$ begin
 if exists(select 1 from pg_constraint where conrelid='public.beta_execution_config_bindings'::regclass and contype='p'
    and conname='beta_execution_config_bindings_pkey' and cardinality(conkey)=4) then
  alter table public.beta_execution_config_bindings drop constraint beta_execution_config_bindings_pkey;
  alter table public.beta_execution_config_bindings add primary key(workspace_id,project_id,environment_id,service_id,source_digest);
 end if;
end $config_key$;
alter table public.beta_execution_config_bindings enable row level security;
create or replace function public.zenith_beta_config_fence() returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $fn$
begin
 if tg_op='DELETE' then raise exception 'Revoke configuration bindings rather than deleting their generation'; end if;
 if (new.workspace_id,new.project_id,new.environment_id,new.service_id,new.source_digest) is distinct from
    (old.workspace_id,old.project_id,old.environment_id,old.service_id,old.source_digest) or new.generation<>old.generation+1
 then raise exception 'Configuration identity or generation mismatch'; end if;
 return new;
end $fn$;
drop trigger if exists zenith_beta_config_fence on public.beta_execution_config_bindings;
create trigger zenith_beta_config_fence before update or delete on public.beta_execution_config_bindings for each row execute function public.zenith_beta_config_fence();

-- Only metadata on explicitly named vault rows is read, and it is locked in the caller's
-- transaction. Version, precise observation time and native tuple transaction guard a deletion/recreate-at-v1. No ciphertext/value is read.
create or replace function public.zenith_read_execution_config(
 pw text, pp text, pe text, ps text, pm text, pa text, pr text, pd text
) returns table(generation bigint,state text,bindings jsonb,observed_at timestamptz,valid_until timestamptz,vault_versions jsonb)
language plpgsql volatile security definer set search_path=pg_catalog,pg_temp as $fn$
declare r public.beta_execution_config_bindings%rowtype; e record; vs jsonb:='{}'::jsonb;
begin
 select c.* into r from public.beta_execution_config_bindings c
 where (c.workspace_id,c.project_id,c.environment_id,c.service_id,c.source_digest)=(pw,pp,pe,ps,pd) for share;
 if not found then return; end if;
 -- An inactive / replaced / other-target grant must never become a valid empty configuration.
 if r.state<>'active' or (r.mode,r.account_id,r.region,r.source_digest) is distinct from (pm,pa,pr,pd)
    or r.observed_at>clock_timestamp() or r.valid_until<=clock_timestamp() then
   return query select r.generation,'unavailable'::text,'{}'::jsonb,r.observed_at,r.valid_until,vs; return;
 end if;
 for e in select s.ref,s.version,s.updated_at,s.xmin::text row_fence from public.secrets s
   where s.workspace_id=pw and exists (
    select 1 from jsonb_array_elements(case when jsonb_typeof(r.bindings->'secrets')='array' then r.bindings->'secrets' else '[]'::jsonb end) a
    where a->>'ref'=s.ref and a->>'ref'='vault:'||pp||'/'||ps||'/'||(a->>'key'))
   order by s.ref for share of s
 loop
   vs:=vs||jsonb_build_object(e.ref,jsonb_build_object('version',e.version,'rowFence',e.row_fence,'updatedAt',to_char(e.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
 end loop;
 return query select r.generation,r.state,r.bindings,r.observed_at,r.valid_until,vs;
end $fn$;
revoke all on public.beta_execution_config_bindings from public;
revoke all on function public.zenith_beta_config_fence() from public;
revoke all on function public.zenith_read_execution_config(text,text,text,text,text,text,text,text) from public;
do $acl$ declare name text; begin
 foreach name in array array['anon','authenticated','service_role'] loop
  if exists(select 1 from pg_roles where rolname=name) then
   execute format('revoke all on public.beta_execution_config_bindings from %I',name);
   execute format('revoke all on function public.zenith_beta_config_fence() from %I',name);
   execute format('revoke all on function public.zenith_read_execution_config(text,text,text,text,text,text,text,text) from %I',name);
  end if;
 end loop;
 if exists(select 1 from pg_roles where rolname='service_role') then
   grant execute on function public.zenith_read_execution_config(text,text,text,text,text,text,text,text) to service_role;
 end if;
end $acl$;

-- Changing an old Sandbox in place uses bounded NOWAIT locks on legacy global
-- catalogs. An operator may enable this for ONE single-workspace beta installation
-- only. A normal shared service must create a clean environment instead.
create table if not exists public.beta_execution_isolated_bootstrap(
 singleton boolean primary key default true check(singleton),
 workspace_id text not null, enabled boolean not null default false, generation bigint not null check(generation>0),
 observed_at timestamptz not null, valid_until timestamptz not null,
 check(valid_until>observed_at and valid_until<=observed_at+interval '24 hours')
);
alter table public.beta_execution_isolated_bootstrap enable row level security;
create or replace function public.zenith_isolated_destination_ready(pw text, confirming boolean)
returns boolean language plpgsql volatile security definer set search_path=pg_catalog,pg_temp as $fn$
declare grant_until timestamptz; isolated boolean;
begin
 if pw is null or confirming is null then return false; end if;
 select valid_until into grant_until from public.beta_execution_isolated_bootstrap
 where singleton and workspace_id=pw and enabled and observed_at<=clock_timestamp() and valid_until>clock_timestamp() for share;
 if not found then return false;end if;
 select exists(select 1 from public.workspaces where id=pw and workspace_id=pw) and
  not exists(select 1 from public.workspaces where id<>pw or workspace_id<>pw) into isolated;
 if not isolated then return false; end if;
 if confirming then
  -- Non-waiting: a competing workspace creation must never be blocked to choose a provider.
  lock table public.workspaces in share mode nowait;
  select exists(select 1 from public.workspaces where id=pw and workspace_id=pw) and not exists(select 1 from public.workspaces where id<>pw or workspace_id<>pw) into isolated;
 end if;
 return isolated and grant_until>clock_timestamp();
end $fn$;
revoke all on public.beta_execution_isolated_bootstrap from public;
revoke all on function public.zenith_isolated_destination_ready(text,boolean) from public;
do $isolated_acl$ declare role_name text; begin
 foreach role_name in array array['anon','authenticated','service_role'] loop
  if exists(select 1 from pg_roles where rolname=role_name) then
   execute format('revoke all on public.beta_execution_isolated_bootstrap from %I',role_name);
   execute format('revoke all on function public.zenith_isolated_destination_ready(text,boolean) from %I',role_name);
  end if;
 end loop;
 if exists(select 1 from pg_roles where rolname='service_role') then
  grant execute on function public.zenith_isolated_destination_ready(text,boolean) to service_role;
 end if;
end $isolated_acl$;
