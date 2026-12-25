-- Operator admission of one exact email, and its revocation. Apply after 0033.
-- Every request is recorded with the operator's identity. A request ID is applied
-- once: repeating it returns the first answer and changes nothing.
create table if not exists public.waitlist_access_events (
  id bigint generated always as identity primary key,
  request_id text not null unique check (length(request_id) between 1 and 128),
  action text not null check (action in ('admit', 'revoke')),
  email text not null check (length(email) between 3 and 254),
  actor_id text not null check (length(actor_id) between 1 and 200),
  changed boolean not null,
  -- The queue entry after an admission, or as it was before a revocation.
  entry jsonb,
  created_at timestamptz not null default clock_timestamp()
);

alter table public.waitlist_access_events enable row level security;
revoke all on table public.waitlist_access_events
  from public, anon, authenticated, supabase_auth_admin, service_role;
revoke all on sequence public.waitlist_access_events_id_seq
  from public, anon, authenticated, supabase_auth_admin, service_role;
-- Append-only for the application.
grant select, insert on table public.waitlist_access_events to service_role;
grant usage, select on sequence public.waitlist_access_events_id_seq to service_role;

create or replace function public.zenith_waitlist_set_access(
  p_action text, p_email text, p_actor_id text, p_request_id text
) returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  target text := lower(btrim(p_email));
  previous public.waitlist_access_events%rowtype;
  saved public.waitlist_access_events%rowtype;
  subject public.waitlist_entries%rowtype;
  did_change boolean := false;
begin
  if p_action is null or p_action not in ('admit', 'revoke')
     or target is null or length(target) not between 3 and 254
     or target ~ '[[:space:]]' or target !~ '^[^@]+@[^@]+\.[^@]+$'
     or p_actor_id is null or length(p_actor_id) not between 1 and 200
     or p_request_id is null or length(p_request_id) not between 1 and 128 then
    raise exception using errcode = '22023', message = 'Invalid waitlist access request.';
  end if;

  -- The same lock as queue joins and batch admissions.
  perform pg_advisory_xact_lock(20260926, 9);
  select * into previous from public.waitlist_access_events where request_id = p_request_id;
  if found then
    if previous.action <> p_action or previous.email <> target or previous.actor_id <> p_actor_id then
      raise exception using errcode = 'ZW409', message = 'Waitlist request ID was already used for another change.';
    end if;
    return jsonb_build_object('action', previous.action, 'email', previous.email,
      'changed', previous.changed, 'replayed', true, 'createdAt', previous.created_at);
  end if;

  if p_action = 'admit' then
    insert into public.waitlist_entries (email, occupation, use_case)
    values (target, '', '') on conflict (email) do nothing;
    update public.waitlist_entries
      set status = 'admitted', admitted_at = clock_timestamp(), admitted_by = p_actor_id
      where email = target and status <> 'admitted';
    did_change := found;
    select * into subject from public.waitlist_entries where email = target;
  else
    -- Removed, not returned to the queue, so a later batch approval cannot
    -- admit the address again. The event keeps the removed entry.
    delete from public.waitlist_entries where email = target and status = 'admitted'
      returning * into subject;
    did_change := found;
  end if;

  insert into public.waitlist_access_events (request_id, action, email, actor_id, changed, entry)
  values (p_request_id, p_action, target, p_actor_id, did_change,
    case when subject.id is null then null else to_jsonb(subject) end)
  returning * into saved;
  return jsonb_build_object('action', saved.action, 'email', saved.email,
    'changed', saved.changed, 'replayed', false, 'createdAt', saved.created_at);
end;
$$;

create or replace function public.zenith_waitlist_access_events(p_limit integer default 50)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'requestId', e.request_id, 'action', e.action, 'email', e.email,
      'actorId', e.actor_id, 'changed', e.changed, 'createdAt', e.created_at
    ) order by e.id desc), '[]'::jsonb)
  from (
    select * from public.waitlist_access_events
    order by id desc limit least(greatest(coalesce(p_limit, 50), 1), 100)
  ) e;
$$;

revoke all on function public.zenith_waitlist_set_access(text, text, text, text),
  public.zenith_waitlist_access_events(integer) from public, anon, authenticated;
grant execute on function public.zenith_waitlist_set_access(text, text, text, text),
  public.zenith_waitlist_access_events(integer) to service_role;

-- The product reads and writes its public-schema tables with the server key only.
-- Row level security already hides every row from browser roles; drop the
-- project's default table and sequence privileges for them as well.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;

notify pgrst, 'reload schema';
