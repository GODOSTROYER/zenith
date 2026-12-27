-- Environment lifetime and AWS inventory readings for the private beta.
--
-- An environment's expiry lives in `environments.data.expiresAt` (a canonical UTC instant, like every other
-- environment setting). This migration adds what a second process needs to act on it safely:
--
--   environment_lifetime_events    one row per environment, expiry and stage (assigned, warning, expired): the primary
--                                  key is what makes the sweep idempotent
--   environment_teardown_reviews   an open request for a PERSON to review teardown. Nothing here deletes, plans or
--                                  approves anything; the existing teardown review and approval still apply
--   aws_inventory_readings         the latest tagged-resource inventory of each connection
--
-- `zenith_environment_start_block` is read inside the transaction that reserves a deployment. It answers why a new
-- deployment must not start, or null. Teardown and rollback do not consult it.

create table if not exists public.environment_lifetime_events (
  workspace_id text not null,
  project_id text not null,
  environment_id text not null references public.environments(id) on delete cascade,
  expires_at timestamptz not null,
  stage text not null check (stage in ('assigned', 'warning_48h', 'warning_12h', 'expired')),
  created_at timestamptz not null default clock_timestamp(),
  primary key (environment_id, expires_at, stage)
);

create table if not exists public.environment_teardown_reviews (
  id text primary key,
  workspace_id text not null,
  project_id text not null,
  environment_id text not null references public.environments(id) on delete cascade,
  expires_at timestamptz not null,
  state text not null default 'open' check (state in ('open', 'closed')),
  closed_reason text check (closed_reason in ('extended')),
  opened_at timestamptz not null default clock_timestamp(),
  closed_at timestamptz,
  check ((state = 'closed') = (closed_at is not null and closed_reason is not null))
);
create unique index if not exists environment_teardown_reviews_open
  on public.environment_teardown_reviews (environment_id) where state = 'open';
create index if not exists environment_teardown_reviews_workspace
  on public.environment_teardown_reviews (workspace_id, state, opened_at);

create table if not exists public.aws_inventory_readings (
  workspace_id text not null,
  connection_id text not null references public.connections(id) on delete cascade,
  outcome text not null check (outcome in ('complete', 'unreadable')),
  observed_at timestamptz not null,
  recorded_at timestamptz not null default clock_timestamp(),
  account_id text check (account_id is null or account_id ~ '^[0-9]{12}$'),
  regions text[] not null default '{}',
  owned integer not null default 0 check (owned >= 0),
  expired integer not null default 0 check (expired >= 0),
  orphaned integer not null default 0 check (orphaned >= 0),
  unknown integer not null default 0 check (unknown >= 0),
  reason text check (reason is null or length(reason) <= 200),
  report jsonb not null default '{}',
  primary key (workspace_id, connection_id)
);

alter table public.environment_lifetime_events enable row level security;
alter table public.environment_teardown_reviews enable row level security;
alter table public.aws_inventory_readings enable row level security;
revoke all on table public.environment_lifetime_events, public.environment_teardown_reviews, public.aws_inventory_readings
  from public, anon, authenticated, service_role;
grant select on table public.environment_teardown_reviews, public.aws_inventory_readings to service_role;

-- The stored expiry. A value nobody can read is treated as already passed, never as "no expiry".
create or replace function public.zenith_environment_expiry(p_data jsonb)
returns timestamptz
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_data->'expiresAt' is null or p_data->'expiresAt' = 'null'::jsonb then return null; end if;
  if p_data->>'expiresAt' !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$' then return '-infinity'::timestamptz; end if;
  return (p_data->>'expiresAt')::timestamptz;
exception when others then
  return '-infinity'::timestamptz;
end;
$$;

-- Why a NEW deployment to this environment must not start, or null when these two guards allow it.
create or replace function public.zenith_environment_start_block(p_workspace text, p_environment text, p_inventory_max_age_seconds integer default 3600)
returns text
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  environment public.environments%rowtype;
  reading public.aws_inventory_readings%rowtype;
  expiry timestamptz;
  moment timestamptz := clock_timestamp();
begin
  select * into environment from public.environments where workspace_id = p_workspace and id = p_environment;
  if not found then return 'environment_missing'; end if;
  expiry := public.zenith_environment_expiry(environment.data);
  if expiry is null then return 'lifetime_missing'; end if;
  if expiry <= moment then return 'environment_expired'; end if;
  select * into reading from public.aws_inventory_readings
    where workspace_id = p_workspace and connection_id = environment.connection_id;
  if not found then return 'inventory_missing'; end if;
  if reading.outcome <> 'complete' then return 'inventory_unreadable'; end if;
  -- An age bound that is missing or out of range must not switch the check off.
  if reading.observed_at > moment + interval '5 minutes'
     or reading.observed_at <= moment - make_interval(secs => least(greatest(coalesce(p_inventory_max_age_seconds, 3600), 60), 86400)) then
    return 'inventory_stale';
  end if;
  -- A reading answers only for the regions it covered. Without the environment's own region, this one says nothing about it.
  if coalesce(environment.data->>'region', environment.data#>>'{target,region}') is null
     or not reading.regions @> array_remove(array[environment.data->>'region', environment.data#>>'{target,region}'], null) then
    return 'inventory_missing';
  end if;
  return null;
end;
$$;

-- One bounded housekeeping pass over AWS environments. Safe with any number of workers: rows another worker holds are
-- skipped, and a repeated stage hits the primary key and writes nothing.
create or replace function public.zenith_sweep_environment_lifetimes(p_request jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  batch integer := coalesce((p_request->>'limit')::integer, 100);
  default_hours integer := coalesce((p_request->>'defaultHours')::integer, 168);
  moment timestamptz := clock_timestamp();
  item record;
  expiry timestamptz;
  stage_name text;
  label text;
  has_deployment boolean;
  added integer;
  assigned integer := 0;
  warned integer := 0;
  expired_count integer := 0;
  opened integer := 0;
  closed integer := 0;
begin
  if batch not between 1 and 1000 or default_hours not between 1 and 8760 then
    raise exception using errcode = '22023', message = 'Invalid environment lifetime sweep request.';
  end if;

  -- Close reviews that a person has already answered: the environment was given more time.
  for item in
    select r.id, r.workspace_id, r.project_id, r.environment_id
      from public.environment_teardown_reviews r
      join public.environments e on e.id = r.environment_id
     where r.state = 'open' and public.zenith_environment_expiry(e.data) > moment
     order by r.opened_at limit batch for update of r skip locked
  loop
    update public.environment_teardown_reviews
       set state = 'closed', closed_reason = 'extended', closed_at = moment where id = item.id;
    closed := closed + 1;
  end loop;

  for item in
    select e.id, e.workspace_id, e.project_id, e.data
      from public.environments e
      join public.connections c on c.id = e.connection_id and c.workspace_id = e.workspace_id
     where (c.provider = 'aws' or e.data#>>'{target,provider}' = 'aws')
       and (public.zenith_environment_expiry(e.data) is null
         or (public.zenith_environment_expiry(e.data) <= moment + interval '48 hours'
           and not exists (
             select 1 from public.environment_lifetime_events l
              where l.environment_id = e.id
                and l.expires_at = public.zenith_environment_expiry(e.data)
                and l.stage = case
                  when public.zenith_environment_expiry(e.data) <= moment then 'expired'
                  when public.zenith_environment_expiry(e.data) <= moment + interval '12 hours' then 'warning_12h'
                  else 'warning_48h' end)))
     order by public.zenith_environment_expiry(e.data) nulls first, e.id
     limit batch for update of e skip locked
  loop
    label := coalesce(nullif(left(item.data->>'name', 80), ''), item.id);
    expiry := public.zenith_environment_expiry(item.data);
    if expiry is null then
      -- An environment from before lifetimes existed gets the default from now, never "forever".
      expiry := date_trunc('milliseconds', moment + make_interval(hours => default_hours));
      update public.environments
         set data = jsonb_set(data, '{expiresAt}', to_jsonb(to_char(expiry at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))),
             version = version + 1, updated_at = moment
       where id = item.id;
      stage_name := 'assigned';
    elsif expiry <= moment then stage_name := 'expired';
    elsif expiry <= moment + interval '12 hours' then stage_name := 'warning_12h';
    else stage_name := 'warning_48h';
    end if;

    insert into public.environment_lifetime_events (workspace_id, project_id, environment_id, expires_at, stage, created_at)
      values (item.workspace_id, item.project_id, item.id, expiry, stage_name, moment)
      on conflict do nothing;
    get diagnostics added = row_count;
    if added = 0 then continue; end if;

    if stage_name = 'assigned' then assigned := assigned + 1;
    elsif stage_name = 'expired' then
      expired_count := expired_count + 1;
      -- Any deployment record can mean resources exist, including one that failed or whose result is unknown.
      select exists (select 1 from public.deployments d where d.environment_id = item.id) into has_deployment;
      if has_deployment then
        insert into public.environment_teardown_reviews (id, workspace_id, project_id, environment_id, expires_at, opened_at)
          values ('tdr-' || gen_random_uuid()::text, item.workspace_id, item.project_id, item.id, expiry, moment)
          on conflict do nothing;
        get diagnostics added = row_count;
        opened := opened + added;
      end if;
    else warned := warned + 1;
    end if;

    insert into public.audit_events (id, workspace_id, ts, project_id, environment_id, actor_type, action_id, result, data)
      values (gen_random_uuid()::text, item.workspace_id, moment, item.project_id, item.id, 'system',
        'env.lifetime.' || stage_name, 'ok', jsonb_build_object(
          'actor', jsonb_build_object('type', 'system', 'id', 'environment-lifetime', 'name', 'Environment lifetime'),
          'input', jsonb_build_object('environmentId', item.id, 'expiresAt',
            case when isfinite(expiry) then to_char(expiry at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end),
          'summary', case stage_name
            when 'assigned' then format('"%s" had no lifetime, so it now expires in %s hours.', label, default_hours)
            when 'warning_48h' then format('"%s" expires within 48 hours. An admin can extend it.', label)
            when 'warning_12h' then format('"%s" expires within 12 hours. An admin can extend it.', label)
            else format('"%s" has expired. New deployments are refused%s Nothing was deleted.', label,
              case when has_deployment then ' and a teardown review is open for an admin.' else '.' end) end));

    insert into public.workspace_versions as v (workspace_id, version, touched_projects, updated_at)
      values (item.workspace_id, 1, jsonb_build_array(item.project_id), moment)
      on conflict (workspace_id) do update
        set version = v.version + 1, touched_projects = excluded.touched_projects, updated_at = excluded.updated_at;
  end loop;

  return jsonb_build_object('assigned', assigned, 'warned', warned, 'expired', expired_count,
    'reviewsOpened', opened, 'reviewsClosed', closed);
end;
$$;

-- Keep only the newest reading per connection. An older observation that arrives late never replaces a newer one.
create or replace function public.zenith_record_aws_inventory(p_reading jsonb)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  w text := p_reading->>'workspaceId';
  c text := p_reading->>'connectionId';
  observed timestamptz := (p_reading->>'observedAt')::timestamptz;
  written integer;
begin
  if observed is null or observed > clock_timestamp() + interval '5 minutes' then
    raise exception using errcode = '22023', message = 'An inventory reading needs a current observation time.';
  end if;
  if octet_length(p_reading::text) > 1048576 then
    raise exception using errcode = '22023', message = 'The inventory reading is too large.';
  end if;
  if not exists (select 1 from public.connections where id = c and workspace_id = w and provider = 'aws') then
    return false;
  end if;
  insert into public.aws_inventory_readings as r (workspace_id, connection_id, outcome, observed_at, recorded_at, account_id,
      regions, owned, expired, orphaned, unknown, reason, report)
    values (w, c, p_reading->>'outcome', observed, clock_timestamp(), p_reading->>'accountId',
      array(select jsonb_array_elements_text(coalesce(p_reading->'regions', '[]'::jsonb))),
      coalesce((p_reading#>>'{counts,owned}')::integer, 0), coalesce((p_reading#>>'{counts,expired}')::integer, 0),
      coalesce((p_reading#>>'{counts,orphaned}')::integer, 0), coalesce((p_reading#>>'{counts,unknown}')::integer, 0),
      left(p_reading->>'reason', 200), coalesce(p_reading->'report', '{}'::jsonb))
    on conflict (workspace_id, connection_id) do update
      set outcome = excluded.outcome, observed_at = excluded.observed_at, recorded_at = excluded.recorded_at,
          account_id = excluded.account_id, regions = excluded.regions, owned = excluded.owned, expired = excluded.expired,
          orphaned = excluded.orphaned, unknown = excluded.unknown, reason = excluded.reason, report = excluded.report
      where r.observed_at <= excluded.observed_at;
  get diagnostics written = row_count;
  return written > 0;
end;
$$;

revoke all on function public.zenith_environment_expiry(jsonb) from public, anon, authenticated;
revoke all on function public.zenith_environment_start_block(text, text, integer) from public, anon, authenticated;
revoke all on function public.zenith_sweep_environment_lifetimes(jsonb) from public, anon, authenticated;
revoke all on function public.zenith_record_aws_inventory(jsonb) from public, anon, authenticated;
grant execute on function public.zenith_environment_expiry(jsonb) to service_role;
grant execute on function public.zenith_environment_start_block(text, text, integer) to service_role;
grant execute on function public.zenith_sweep_environment_lifetimes(jsonb) to service_role;
grant execute on function public.zenith_record_aws_inventory(jsonb) to service_role;
