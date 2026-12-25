#!/usr/bin/env node
/**
 * Read-only checks of a Supabase project's database for the private beta. Every
 * query runs in one READ ONLY transaction; nothing is changed and no secret or
 * row data is printed.
 *
 *   SUPABASE_DB_URL=... node scripts/ops/supabase-verify.mjs
 *
 * Exit: 0 every automated check passed, 1 a check failed, 2 could not connect,
 * 3 nothing failed but at least one automated check was not run.
 * Registering the hook is a dashboard setting the database cannot show, so that
 * line is always "not run".
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { connect, reason } from "./supabase-db.mjs";

export const MIGRATION_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "supabase", "migrations");
const SCHEMAS = ["public", "hosted", "agent", "platform"];
const BROWSER_ROLES = ["anon", "authenticated"];
const RPCS = [
  "public.zenith_waitlist_admitted(text)",
  "public.zenith_waitlist_set_access(text,text,text,text)",
  "public.zenith_waitlist_access_events(integer)",
  "public.zenith_waitlist_admit_preview(uuid,text,text)",
  "public.zenith_waitlist_preview(text,text,integer,uuid[])",
  "public.zenith_waitlist_admit(integer,text,text)",
  "public.zenith_waitlist_join_profile(text,text,text,jsonb,text)",
  "public.zenith_waitlist_list_filtered(text,bigint,integer,text)",
  "public.zenith_waitlist_set_open(boolean,text)",
];

export function expectedMigrations(dir = MIGRATION_DIR) {
  const files = readdirSync(dir).filter((file) => file.endsWith(".sql")).sort();
  const platform = new Map();
  for (const file of files.filter((name) => name.endsWith("_platform_core.sql"))) {
    const text = readFileSync(path.join(dir, file), "utf8");
    const row = /insert into platform\.schema_migrations \(version, name, checksum\)\s*values \((\d+), '([^']+)', '([0-9a-f]+)'\)/g;
    for (const [, version, name, checksum] of text.matchAll(row)) platform.set(Number(version), { name, checksum });
  }
  return { versions: files.map((file) => file.split("_")[0]), platform };
}

const passed = (detail) => ({ status: "passed", detail });
const failed = (detail) => ({ status: "failed", detail });
const notRun = (detail) => ({ status: "not_run", detail });
const list = (items) => items.slice(0, 12).join(", ") + (items.length > 12 ? ` and ${items.length - 12} more` : "");
const exists = async (tx, name) => (await tx`select to_regclass(${name}) is not null as found`)[0].found;

async function supabaseLedger(tx, expected) {
  if (!(await exists(tx, "supabase_migrations.schema_migrations")))
    return notRun("No supabase_migrations ledger: the migrations were not applied with `supabase db push`.");
  const applied = new Set((await tx`select version from supabase_migrations.schema_migrations`).map((row) => row.version));
  const missing = expected.versions.filter((version) => !applied.has(version));
  return missing.length ? failed(`Not applied: ${list(missing)}.`) : passed(`${expected.versions.length} migrations recorded.`);
}

async function platformLedger(tx, expected) {
  if (!expected.platform.size) return notRun("No platform migrations found in this checkout.");
  if (!(await exists(tx, "platform.schema_migrations"))) return failed("The platform schema ledger is missing.");
  const rows = await tx`select version::int as version, checksum from platform.schema_migrations`;
  const applied = new Map(rows.map((row) => [row.version, row.checksum]));
  const missing = [], changed = [];
  for (const [version, { checksum }] of expected.platform) {
    if (!applied.has(version)) missing.push(version);
    else if (applied.get(version) !== checksum) changed.push(version);
  }
  if (missing.length || changed.length)
    return failed([missing.length && `Not applied: ${list(missing)}.`, changed.length && `Checksum differs: ${list(changed)}.`].filter(Boolean).join(" "));
  return passed(`${expected.platform.size} platform versions match this checkout.`);
}

async function missingRoles(tx, names) {
  const found = new Set((await tx`select rolname from pg_roles where rolname in ${tx(names)}`).map((row) => row.rolname));
  return names.filter((name) => !found.has(name));
}

async function serverFunctions(tx) {
  const absent = await missingRoles(tx, [...BROWSER_ROLES, "service_role"]);
  if (absent.length) return notRun(`Roles missing: ${list(absent)}.`);
  const problems = [];
  for (const signature of RPCS) {
    const [row] = await tx`select to_regprocedure(${signature}) is not null as found`;
    if (!row.found) { problems.push(`${signature} is missing`); continue; }
    const [grant] = await tx`select
      has_function_privilege('service_role', to_regprocedure(${signature}), 'EXECUTE') as service,
      has_function_privilege('anon', to_regprocedure(${signature}), 'EXECUTE') as anon,
      has_function_privilege('authenticated', to_regprocedure(${signature}), 'EXECUTE') as signed_in`;
    if (!grant.service || grant.anon || grant.signed_in) problems.push(`${signature} is not server-only`);
  }
  return problems.length ? failed(list(problems) + ".") : passed(`${RPCS.length} waitlist functions exist and only the server role may run them.`);
}

async function signupHook(tx) {
  const absent = await missingRoles(tx, [...BROWSER_ROLES, "service_role", "supabase_auth_admin"]);
  if (absent.length) return notRun(`Roles missing: ${list(absent)}.`);
  const [hook] = await tx`select prosecdef, pg_get_function_result(oid) as result from pg_proc
    where oid = to_regprocedure('public.zenith_before_user_created(jsonb)')`;
  if (!hook) return failed("public.zenith_before_user_created(jsonb) is missing.");
  const problems = [];
  if (hook.prosecdef) problems.push("the hook is SECURITY DEFINER");
  if (hook.result !== "jsonb") problems.push("the hook does not return jsonb");
  const can = async (role) => (await tx`select has_function_privilege(${role}, 'public.zenith_before_user_created(jsonb)', 'EXECUTE') as ok`)[0].ok;
  if (!(await can("supabase_auth_admin"))) problems.push("supabase_auth_admin cannot run it");
  for (const role of [...BROWSER_ROLES, "service_role"]) if (await can(role)) problems.push(`${role} can run it`);
  for (const [table, column] of [["public.waitlist_entries", "email"], ["public.waitlist_entries", "status"], ["public.waitlist_settings", "singleton"], ["public.waitlist_settings", "open"]]) {
    if (!(await exists(tx, table))) { problems.push(`${table} is missing`); continue; }
    const [row] = await tx`select has_column_privilege('supabase_auth_admin', ${table}, ${column}, 'SELECT') as ok`;
    if (!row.ok) problems.push(`supabase_auth_admin cannot read ${table}.${column}`);
  }
  return problems.length ? failed(list(problems) + ".") : passed("The hook exists and only Supabase Auth may run it.");
}

/** Extension-owned relations are the extension's to protect, not this product's. */
const ownRelations = (tx, kinds) => tx`
  select n.nspname || '.' || c.relname as name, c.oid, c.relkind, c.relrowsecurity
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ${tx(SCHEMAS)} and c.relkind in ${tx(kinds)}
    and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
  order by 1`;

async function rowSecurity(tx) {
  const tables = await ownRelations(tx, ["r", "p"]);
  if (!tables.some((table) => table.name === "public.workspaces")) return failed("The product tables are missing.");
  const open = tables.filter((table) => !table.relrowsecurity).map((table) => table.name);
  return open.length ? failed(`Row level security is off: ${list(open)}.`) : passed(`On for all ${tables.length} product tables.`);
}

/**
 * What a browser role can actually do: a privilege counts only when the schema
 * is usable and row level security does not hide every row (no policy applies).
 * TRUNCATE ignores row level security, and views and sequences have none.
 */
async function browserAccess(tx, role) {
  if ((await missingRoles(tx, [role])).length) return notRun(`The ${role} role does not exist here.`);
  const relations = await ownRelations(tx, ["r", "p", "v", "m", "f", "S"]);
  if (!relations.some((relation) => relation.name === "public.workspaces")) return notRun("The product tables are missing.");
  const usable = new Set((await tx`select nspname from pg_namespace where nspname in ${tx(SCHEMAS)}
    and has_schema_privilege(${role}, oid, 'USAGE')`).map((row) => row.nspname));
  const problems = [];
  for (const relation of relations) {
    if (!usable.has(relation.name.split(".")[0])) continue;
    if (relation.relkind === "S") {
      const [row] = await tx`select has_sequence_privilege(${role}, ${relation.oid}::oid, 'USAGE, SELECT, UPDATE') as ok`;
      if (row.ok) problems.push(`${relation.name} (sequence)`);
      continue;
    }
    const [can] = await tx`select
      has_table_privilege(${role}, ${relation.oid}::oid, 'SELECT') or has_any_column_privilege(${role}, ${relation.oid}::oid, 'SELECT') as reads,
      has_table_privilege(${role}, ${relation.oid}::oid, 'INSERT, UPDATE, DELETE') or has_any_column_privilege(${role}, ${relation.oid}::oid, 'INSERT, UPDATE') as writes,
      has_table_privilege(${role}, ${relation.oid}::oid, 'TRUNCATE') as truncates`;
    let visible = true;
    if (relation.relrowsecurity) {
      const [policy] = await tx`select exists (select 1 from pg_policy p where p.polrelid = ${relation.oid}::oid and p.polpermissive
        and exists (select 1 from unnest(p.polroles) as member(id) where case when member.id = 0 then true else pg_has_role(${role}, member.id, 'USAGE') end)) as found`;
      visible = policy.found;
    }
    const granted = [can.reads && visible && "read", can.writes && visible && "write", can.truncates && "truncate"].filter(Boolean);
    if (granted.length) problems.push(`${relation.name} (${granted.join(", ")})`);
  }
  // A definer-rights function runs with its owner's access, whatever the caller's.
  const functions = await tx`select n.nspname || '.' || p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ${tx(SCHEMAS)} and p.prosecdef and p.prorettype <> 'trigger'::regtype
      and has_schema_privilege(${role}, n.oid, 'USAGE') and has_function_privilege(${role}, p.oid, 'EXECUTE')
      and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
    order by 1`;
  problems.push(...functions.map((row) => `${row.name}() (definer rights)`));
  return problems.length ? failed(`${role} has access: ${list(problems)}.`) : passed(`${role} can read or write no product table.`);
}

export async function verify(sql, expected = expectedMigrations()) {
  const checks = [
    ["migrations.supabase", "Supabase migrations applied", (tx) => supabaseLedger(tx, expected)],
    ["migrations.platform", "Platform migrations applied", (tx) => platformLedger(tx, expected)],
    ["waitlist.functions", "Waitlist functions are server-only", serverFunctions],
    ["hook.function", "Sign-up hook function and grants", signupHook],
    ["rls.enabled", "Row level security on product tables", rowSecurity],
    ["access.anon", "Anonymous role has no table access", (tx) => browserAccess(tx, "anon")],
    ["access.authenticated", "Signed-in role has no table access", (tx) => browserAccess(tx, "authenticated")],
  ];
  const results = [];
  for (const [id, title, run] of checks) {
    let outcome;
    // One transaction per check, so one that cannot run does not hide the rest.
    try { outcome = await sql.begin("isolation level repeatable read read only", run); }
    catch (error) { outcome = notRun(`Could not run (database code ${reason(error)}).`); }
    results.push({ id, title, ...outcome });
  }
  results.push({ id: "hook.registered", title: "Sign-up hook registered in Auth", manual: true,
    ...notRun("A dashboard setting: confirm Authentication > Hooks > Before User Created is public.zenith_before_user_created.") });
  return results;
}

/** @param {Record<string, string | undefined>} env @param {{ log(line: string): void, error(line: string): void }} [out] */
export async function main(env = process.env, out = console) {
  let sql;
  try { sql = connect(env.SUPABASE_DB_URL); }
  catch (error) { out.error(error.message); return 2; }
  try {
    try { await sql`select 1`; }
    catch (error) { out.error(`Not run: could not connect (code ${reason(error)}). No check was performed.`); return 2; }
    const results = await verify(sql);
    for (const result of results) out.log(`${result.status === "not_run" ? "NOT RUN" : result.status.toUpperCase()}  ${result.title}: ${result.detail}`);
    const count = (status) => results.filter((result) => result.status === status).length;
    out.log(`\n${count("passed")} passed, ${count("failed")} failed, ${count("not_run")} not run.`);
    if (count("failed")) return 1;
    return results.some((result) => result.status === "not_run" && !result.manual) ? 3 : 0;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main();
