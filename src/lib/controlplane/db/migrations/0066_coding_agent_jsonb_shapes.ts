/**
 * Native postgres.js JSONB parameters used to encode serialized JSON a second
 * time. Recover only that known encoding, without guessing missing budget data
 * or touching immutable source/approval records.
 *
 * Legacy rows the repair cannot recover (malformed JSON string, a non-object
 * field, missing or invalid `spendMicroUsd`) are found by the same read-only
 * query the operator pre-flight uses (`MIGRATION_0066_PREFLIGHT_SQL`, run by
 * `npx tsx scripts/platform/preflight-0066.ts`). What happens to them is an
 * explicit operator choice, read from the setting `zenith.migration_0066_bad_rows`:
 *   - unset, '' or 'abort' (default): the migration stops atomically, nothing
 *     changes, and the error names the count, the first run ids and the fix;
 *   - 'quarantine': each bad row is copied verbatim (`to_jsonb(row)`) with its
 *     problems into `platform.coding_agent_runs_quarantine_0066` (created only
 *     then) and removed from `coding_agent_runs`. Refused if any foreign key
 *     still references a bad row: dependants are never cascaded.
 * See docs/platform/operations/GITHUB-SOURCE-MIGRATIONS.md.
 *
 * This is a contract migration: older writers produce values rejected by the
 * validated guards. Drain them before explicitly admitting version 66.
 */

/** The session/database setting that opts in to quarantining unrecoverable rows. */
export const MIGRATION_0066_BAD_ROWS_SETTING = "zenith.migration_0066_bad_rows";
export const MIGRATION_0066_QUARANTINE_TABLE = "platform.coding_agent_runs_quarantine_0066";
export const MIGRATION_0066_PREFLIGHT_COMMAND = "npx tsx scripts/platform/preflight-0066.ts";

/**
 * Read-only: one row per (run, field) finding. `action` is 'repair' (a
 * double-encoded object the migration decodes in place) or 'refuse' (a row the
 * migration will not repair). Never selects field values, only their shape.
 * Requires PostgreSQL 16+ (`pg_input_is_valid`). Order: run_id, field order.
 */
export const MIGRATION_0066_PREFLIGHT_SQL = `select run_id, workspace_id, field, action, problem, detail, ord from (
  with fields as (
    select r.id as run_id, r.workspace_id, f.ord, f.field, f.value
    from platform.coding_agent_runs r
    cross join lateral (values (1,'source',r.source),(2,'limits',r.limits),(3,'usage',r.usage),(4,'checkpoint',r.checkpoint),(5,'result',r.result)) as f(ord,field,value)
    where f.value is not null
  ), parsed as (
    select fields.*, jsonb_typeof(value)='string' as encoded,
      case when jsonb_typeof(value)='string' then pg_input_is_valid(value #>> '{}','jsonb') else true end as parses
    from fields
  ), shaped as (
    select parsed.*, case when not parses then null when encoded then (value #>> '{}')::jsonb else value end as candidate
    from parsed
  )
  select run_id, workspace_id, ord, field, 'repair' as action, 'double_encoded' as problem,
    'double-encoded JSON string; migration 66 decodes it in place' as detail
  from shaped where encoded and parses and jsonb_typeof(candidate)='object'
  union all
  select run_id, workspace_id, ord, field, 'refuse', 'malformed_json', 'malformed legacy JSON string'
  from shaped where not parses
  union all
  select run_id, workspace_id, ord, field, 'refuse', 'not_object',
    format('%s value; runs require an object', jsonb_typeof(candidate))
  from shaped where parses and jsonb_typeof(candidate) is distinct from 'object'
  union all
  select run_id, workspace_id, ord, field, 'refuse',
    case when jsonb_typeof(candidate->'spendMicroUsd')='number' then 'spend_invalid' else 'spend_missing' end,
    case when jsonb_typeof(candidate->'spendMicroUsd')='number'
      then format('%s.spendMicroUsd is not a nonnegative safe integer', field)
      else format('%s.spendMicroUsd is %s; will not assume a zero budget', field, coalesce('a JSON '||jsonb_typeof(candidate->'spendMicroUsd'),'missing'))
    end
  from shaped
  where field in ('limits','usage') and jsonb_typeof(candidate)='object'
    and not case when jsonb_typeof(candidate->'spendMicroUsd')='number' then
      (candidate->>'spendMicroUsd')::numeric between 0 and 9007199254740991
      and (candidate->>'spendMicroUsd')::numeric=trunc((candidate->>'spendMicroUsd')::numeric)
    else false end
) as findings
order by run_id, ord, action, problem`;

export const migration0066CodingAgentJsonbShapes = {
  version: 66,
  name: "coding_agent_jsonb_shapes",
  sql: `
do $coding_agent_jsonb_shapes$
declare
  mode text;
  bad_rows bigint;
  bad_ids text[];
  first_rows text;
  example text;
  msg text;
  fk record;
  dep_column text;
  has_dependants boolean;
  quarantined record;
begin
  -- Cumulative Supabase snapshots replay historical DDL. The validated guards
  -- prevent recurrence, so a recorded repair must not relock/rescan every run.
  if exists(select 1 from platform.schema_migrations where version=66) then return; end if;
  mode := coalesce(nullif(btrim(current_setting('${MIGRATION_0066_BAD_ROWS_SETTING}', true)),''),'abort');
  if mode not in ('abort','quarantine') then
    raise exception using errcode='22023', message=format('Migration 66: ${MIGRATION_0066_BAD_ROWS_SETTING} must be ''abort'' or ''quarantine'' (got %L). Nothing was changed.',left(mode,40));
  end if;
  -- Writers are drained (contract admission); also hold them off while classifying.
  lock table platform.coding_agent_runs in share row exclusive mode;
  select count(*), array_agg(run_id order by run_id) into bad_rows, bad_ids
  from (select distinct run_id from (${MIGRATION_0066_PREFLIGHT_SQL}) as preflight where action='refuse') as bad;
  if bad_rows>0 and mode='abort' then
    select string_agg(format('%s (%s)',left(run_id,80),problems),'; ' order by run_id) into first_rows
    from (
      select run_id, string_agg(field||': '||detail,', ' order by ord,problem) as problems
      from (${MIGRATION_0066_PREFLIGHT_SQL}) as preflight
      where action='refuse' group by run_id order by run_id limit 20
    ) as bad;
    select field||': '||detail into example from (${MIGRATION_0066_PREFLIGHT_SQL}) as preflight
    where action='refuse' and run_id=bad_ids[1] order by ord,problem limit 1;
    -- The application surfaces at most 300 characters of a database error, so the
    -- message leads with the count, one example and the way forward; the run ids
    -- follow while they fit. DETAIL and HINT carry the rest (psql, server log).
    msg := format('Migration 66 changed nothing: %s coding-agent run(s) are unrepairable, e.g. %s %s. See ${MIGRATION_0066_PREFLIGHT_COMMAND}; or opt in: SET ${MIGRATION_0066_BAD_ROWS_SETTING} = ''quarantine''. Ids:',
      bad_rows,left(bad_ids[1],32),example);
    for i in 1..least(cardinality(bad_ids),5) loop
      exit when length(msg)+length(bad_ids[i])+2>300;
      msg := msg||case when i=1 then ' ' else ', ' end||bad_ids[i];
    end loop;
    raise exception using errcode='23514', constraint='coding_agent_runs_spend_metadata_check', message=msg,
      detail=format('First %s refused run(s): %s.',least(bad_rows,20),first_rows),
      hint=format('Back up first. List every row with \`${MIGRATION_0066_PREFLIGHT_COMMAND} [--json]\`. Repair the rows from authoritative evidence, '
        || 'or explicitly quarantine them: ALTER DATABASE %I SET ${MIGRATION_0066_BAD_ROWS_SETTING} = ''quarantine'', re-run the migration, '
        || 'then ALTER DATABASE %I RESET ${MIGRATION_0066_BAD_ROWS_SETTING}. See docs/platform/operations/GITHUB-SOURCE-MIGRATIONS.md.',
        current_database(),current_database());
  end if;
  if bad_rows>0 then
    -- Never cascade: a dependant row referencing a bad run refuses the quarantine.
    for fk in select c.conname,c.conrelid,c.conkey,c.confkey from pg_constraint c
      where c.contype='f' and c.confrelid='platform.coding_agent_runs'::regclass loop
      if cardinality(fk.confkey)<>1 or fk.confkey[1] is distinct from
        (select attnum from pg_attribute where attrelid='platform.coding_agent_runs'::regclass and attname='id') then
        raise exception using errcode='23503', message=format('Migration 66 will not quarantine coding-agent runs: foreign key %I on %s references them by a key it cannot check. Nothing was changed.',fk.conname,fk.conrelid::regclass);
      end if;
      select attname into dep_column from pg_attribute where attrelid=fk.conrelid and attnum=fk.conkey[1];
      execute format('select exists(select 1 from %s d where d.%I = any($1))',fk.conrelid::regclass,dep_column) into has_dependants using bad_ids;
      if has_dependants then
        raise exception using errcode='23503', message=format('Migration 66 will not quarantine coding-agent runs that %s still references (foreign key %I); it never cascades. Resolve the dependants first. Nothing was changed.',fk.conrelid::regclass,fk.conname);
      end if;
    end loop;
    create table if not exists ${MIGRATION_0066_QUARANTINE_TABLE} (
      id             bigint generated always as identity primary key,
      workspace_id   text not null,
      run_id         text not null,
      raw_row        jsonb not null,
      problems       jsonb not null,
      quarantined_at timestamptz not null default clock_timestamp()
    );
    create index if not exists coding_agent_runs_quarantine_0066_ws on ${MIGRATION_0066_QUARANTINE_TABLE}(workspace_id, run_id);
    alter table ${MIGRATION_0066_QUARANTINE_TABLE} enable row level security;
    if exists(select 1 from pg_roles where rolname='anon') then revoke all on table ${MIGRATION_0066_QUARANTINE_TABLE} from anon; end if;
    if exists(select 1 from pg_roles where rolname='authenticated') then revoke all on table ${MIGRATION_0066_QUARANTINE_TABLE} from authenticated; end if;
    if exists(select 1 from pg_roles where rolname='service_role') then
      revoke all on table ${MIGRATION_0066_QUARANTINE_TABLE} from service_role;
      grant select on table ${MIGRATION_0066_QUARANTINE_TABLE} to service_role;
    end if;
    for quarantined in
      select r.id, r.workspace_id, to_jsonb(r) as raw_row, b.problems
      from platform.coding_agent_runs r
      join (
        select run_id, jsonb_agg(jsonb_build_object('field',field,'problem',problem,'detail',detail) order by ord,problem) as problems
        from (${MIGRATION_0066_PREFLIGHT_SQL}) as preflight
        where action='refuse'
        group by run_id
      ) as b on b.run_id=r.id
      order by r.id
    loop
      insert into ${MIGRATION_0066_QUARANTINE_TABLE}(workspace_id,run_id,raw_row,problems)
        values (quarantined.workspace_id,quarantined.id,quarantined.raw_row,quarantined.problems);
      delete from platform.coding_agent_runs where id=quarantined.id;
    end loop;
    raise notice 'Migration 66 quarantined % coding-agent run(s) into ${MIGRATION_0066_QUARANTINE_TABLE}.', bad_rows;
  end if;
  -- Every remaining row is recoverable: decode exactly the double-encoded fields.
  update platform.coding_agent_runs set
    source=case when jsonb_typeof(source)='string' then (source #>> '{}')::jsonb else source end,
    limits=case when jsonb_typeof(limits)='string' then (limits #>> '{}')::jsonb else limits end,
    usage=case when jsonb_typeof(usage)='string' then (usage #>> '{}')::jsonb else usage end,
    checkpoint=case when jsonb_typeof(checkpoint)='string' then (checkpoint #>> '{}')::jsonb else checkpoint end,
    result=case when jsonb_typeof(result)='string' then (result #>> '{}')::jsonb else result end
  where jsonb_typeof(source)='string' or jsonb_typeof(limits)='string' or jsonb_typeof(usage)='string'
    or jsonb_typeof(checkpoint)='string' or jsonb_typeof(result)='string';
  if not exists(select 1 from pg_constraint where conrelid='platform.coding_agent_runs'::regclass and conname='coding_agent_runs_jsonb_objects_check') then
    alter table platform.coding_agent_runs add constraint coding_agent_runs_jsonb_objects_check check (
      jsonb_typeof(source)='object' and jsonb_typeof(limits)='object' and jsonb_typeof(usage)='object' and jsonb_typeof(checkpoint)='object'
      and (result is null or jsonb_typeof(result)='object')
    );
  end if;
  if not exists(select 1 from pg_constraint where conrelid='platform.coding_agent_runs'::regclass and conname='coding_agent_runs_spend_metadata_check') then
    alter table platform.coding_agent_runs add constraint coding_agent_runs_spend_metadata_check check (
      case when jsonb_typeof(limits->'spendMicroUsd')='number' then
        (limits->>'spendMicroUsd')::numeric between 0 and 9007199254740991
        and (limits->>'spendMicroUsd')::numeric=trunc((limits->>'spendMicroUsd')::numeric)
      else false end
      and case when jsonb_typeof(usage->'spendMicroUsd')='number' then
        (usage->>'spendMicroUsd')::numeric between 0 and 9007199254740991
        and (usage->>'spendMicroUsd')::numeric=trunc((usage->>'spendMicroUsd')::numeric)
      else false end
    );
  end if;
end
$coding_agent_jsonb_shapes$;
`,
} as const;
