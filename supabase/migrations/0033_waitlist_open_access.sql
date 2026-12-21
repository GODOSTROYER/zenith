-- One global switch for the waitlist. open = false (the default, and what a
-- missing row means) keeps the waitlist on. open = true admits every account
-- without changing the queue, so switching back restores the previous rules.

create table if not exists public.waitlist_settings (
  singleton boolean primary key default true check (singleton),
  open boolean not null default false,
  updated_at timestamptz not null default clock_timestamp(),
  updated_by text not null check (length(updated_by) between 1 and 200)
);
alter table public.waitlist_settings enable row level security;
revoke all on table public.waitlist_settings from public, anon, authenticated;
grant select, insert, update on table public.waitlist_settings to service_role;

-- The Auth hook runs as supabase_auth_admin with invoker security.
grant select (singleton, open) on public.waitlist_settings to supabase_auth_admin;
drop policy if exists waitlist_settings_auth_read on public.waitlist_settings;
create policy waitlist_settings_auth_read on public.waitlist_settings
  for select to supabase_auth_admin using (true);

create or replace function public.zenith_waitlist_settings()
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(
    (select jsonb_build_object('open', s.open, 'updatedAt', s.updated_at, 'updatedBy', s.updated_by)
       from public.waitlist_settings s where s.singleton),
    jsonb_build_object('open', false, 'updatedAt', null, 'updatedBy', null));
$$;

create or replace function public.zenith_waitlist_set_open(p_open boolean, p_actor_id text)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_open is null or p_actor_id is null or length(p_actor_id) not between 1 and 200 then
    raise exception using errcode = '22023', message = 'Invalid waitlist setting.';
  end if;
  insert into public.waitlist_settings as s (singleton, open, updated_at, updated_by)
  values (true, p_open, clock_timestamp(), p_actor_id)
  on conflict (singleton) do update
    set open = excluded.open, updated_at = excluded.updated_at, updated_by = excluded.updated_by
    where s.open is distinct from excluded.open;
  return public.zenith_waitlist_settings();
end;
$$;

revoke all on function public.zenith_waitlist_settings(),
  public.zenith_waitlist_set_open(boolean, text) from public, anon, authenticated;
grant execute on function public.zenith_waitlist_settings(),
  public.zenith_waitlist_set_open(boolean, text) to service_role;

-- Same rules as 0028, plus the switch: while open, a verified-by-Auth email is
-- enough to create an account. The application still makes its own decision.
create or replace function public.zenith_before_user_created(event jsonb)
returns jsonb
language plpgsql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  candidate_email text;
begin
  if jsonb_typeof(event -> 'user' -> 'email') = 'string' then
    candidate_email := lower(btrim(event -> 'user' ->> 'email'));
  end if;

  if candidate_email is not null and candidate_email <> ''
     and event -> 'user' -> 'app_metadata' ->> 'provider' in ('google', 'github') then
    return '{}'::jsonb;
  end if;

  if candidate_email is not null and candidate_email <> '' and exists (
    select 1 from public.waitlist_entries
    where email = candidate_email and status = 'admitted'
  ) then
    return '{}'::jsonb;
  end if;

  if candidate_email is not null and candidate_email <> '' and exists (
    select 1 from public.waitlist_settings where singleton and open
  ) then
    return '{}'::jsonb;
  end if;

  return jsonb_build_object('error', jsonb_build_object(
    'http_code', 403,
    'message', 'ZENITH_WAITLIST_REQUIRED: Join the Zenith waitlist before signing in.'
  ));
end;
$$;
revoke all on function public.zenith_before_user_created(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.zenith_before_user_created(jsonb)
  to supabase_auth_admin;

notify pgrst, 'reload schema';
