/**
 * Real-PostgreSQL proof for environment lifetimes and inventory readings (migration 0035). Starts its own throwaway
 * cluster on a loopback port, applies the committed SQL and removes the cluster again. It never accepts a database URL.
 *
 *   ZENITH_FIXTURE_PG_BIN=/usr/lib/postgresql/16/bin node scripts/ops/beta-lifetime-postgres.mjs
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, chown, mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import postgres from "postgres";
import { guardrailsStatus } from "./beta-guardrails-status.mjs";

const bin = process.env.ZENITH_FIXTURE_PG_BIN;
assert(bin && path.isAbsolute(bin), "Pass an absolute PostgreSQL bin directory as ZENITH_FIXTURE_PG_BIN.");
const host = "127.0.0.1";
const user = "zenith_fixture";
const database = "lifetime_fixture";
const root = await mkdtemp(path.join(tmpdir(), "zenith-lifetime-pg-"));
const dataDir = path.join(root, "data");
// PostgreSQL refuses to run as root, so a root caller drops to the postgres account.
const asRoot = process.getuid?.() === 0;
const ids = asRoot ? ["-u", "-g"].map((flag) => Number(execFileSync("id", [flag, "postgres"], { encoding: "utf8" }))) : undefined;
if (ids) { await chown(root, ids[0], ids[1]); await chmod(root, 0o700); }
const run = (tool, args) => execFileSync(path.join(bin, tool), args, { stdio: "ignore", cwd: "/", ...(ids ? { uid: ids[0], gid: ids[1] } : {}) });
const port = await new Promise((resolve, reject) => {
  const socket = createServer();
  socket.once("error", reject);
  socket.listen(0, host, () => { const { port: free } = socket.address(); socket.close((e) => (e ? reject(e) : resolve(free))); });
});
const options = { host, port, user, ssl: false, connect_timeout: 5, onnotice: () => undefined };
const admin = postgres({ ...options, database: "postgres", max: 1 });
const db = postgres({ ...options, database, max: 2 });
const workerA = postgres({ ...options, database, max: 1 });
const workerB = postgres({ ...options, database, max: 1 });
const sweep = async (sql, limit = 100) => (await sql`select public.zenith_sweep_environment_lifetimes(${sql.json({ limit, defaultHours: 168 })}::jsonb) as r`)[0].r;
const block = async (env, age = 3600) => (await db`select public.zenith_environment_start_block('w', ${env}, ${age}) as r`)[0].r;
const record = async (reading) => (await db`select public.zenith_record_aws_inventory(${db.json({ workspaceId: "w", connectionId: "aws", outcome: "complete", observedAt: new Date().toISOString(), regions: ["ap-south-1"], counts: {}, ...reading })}::jsonb) as r`)[0].r;
const at = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();
const setExpiry = (id, value) => db`update public.environments set data = jsonb_set(data, '{expiresAt}', ${db.json(value)}::jsonb), version = version + 1 where id = ${id}`;
const totals = async () => ({ ...(await db`select (select count(*)::int from public.environment_lifetime_events) as events,
  (select count(*)::int from public.environment_teardown_reviews where state = 'open') as open,
  (select count(*)::int from public.audit_events) as audits`)[0] });

async function reset(count) {
  await db.unsafe(`truncate public.workspaces, public.connections, public.projects, public.environments, public.deployments, public.revisions,
    public.audit_events, public.workspace_versions, public.environment_lifetime_events, public.environment_teardown_reviews, public.aws_inventory_readings cascade;
    insert into public.workspaces (id,workspace_id,slug,name) values ('w','w','w','W');
    insert into public.connections (id,workspace_id,provider,status) values ('aws','w','aws','healthy'),('sandbox','w','sandbox','healthy');
    insert into public.projects (id,workspace_id,slug,name) values ('p','w','p','P');`);
  for (let i = 0; i < count; i++) {
    await db`insert into public.environments (id,workspace_id,project_id,class,connection_id,data) values (${`e${i}`},'w','p','staging','aws',${db.json({ name: `env ${i}`, region: "ap-south-1", expiresAt: at(-1) })})`;
    await db`insert into public.revisions (id,workspace_id,project_id,number) values (${`r${i}`},'w','p',${i + 1})`;
    await db`insert into public.deployments (id,workspace_id,project_id,environment_id,revision_id,status) values (${`d${i}`},'w','p',${`e${i}`},${`r${i}`},'failed')`;
  }
}

let started = false;
try {
  run("initdb", ["-D", dataDir, "-U", user, "-A", "trust", "--locale=C", "--encoding=UTF8"]);
  run("pg_ctl", ["-D", dataDir, "-l", path.join(root, "server.log"), "-o", `-h ${host} -p ${port} -k ''`, "-w", "start"]);
  started = true;
  await admin.unsafe("create role anon nologin; create role authenticated nologin; create role service_role nologin;");
  await admin.unsafe(`create database ${database}`);
  for (const f of ["0001_system_of_record.sql", "0027_product_flush_atomic.sql", "0032_reviewed_deployment_outbox.sql", "0035_environment_lifetime_and_inventory.sql", "0035_environment_lifetime_and_inventory.sql"])
    await db.unsafe(await readFile(new URL(`../../supabase/migrations/${f}`, import.meta.url), "utf8"));

  // Two workers at once, many rounds: each environment expires once, whoever gets there first.
  for (let round = 0; round < 10; round++) {
    await reset(25);
    const results = await Promise.all([sweep(workerA), sweep(workerB), sweep(workerA), sweep(workerB)]);
    assert.equal(results.reduce((n, r) => n + r.expired, 0), 25);
    assert.equal(results.reduce((n, r) => n + r.reviewsOpened, 0), 25);
    assert.deepEqual(await totals(), { events: 25, open: 25, audits: 25 });
  }
  console.log("PASS two workers racing over 25 expired environments, 10 rounds: 25 events, 25 reviews and 25 audit records each time.");

  // One worker is stopped mid-transaction while it holds the rows; the other neither waits nor repeats its work.
  await reset(3);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const slow = workerA.begin(async (tx) => { entered.resolve(await sweep(tx)); await release.promise; throw new Error("worker stopped"); }).catch((e) => e.message);
  assert.equal((await entered.promise).expired, 3);
  const during = await Promise.race([sweep(workerB), wait(4000).then(() => "blocked")]);
  assert.deepEqual(during, { assigned: 0, warned: 0, expired: 0, reviewsOpened: 0, reviewsClosed: 0 });
  release.resolve();
  assert.equal(await slow, "worker stopped");
  assert.deepEqual(await totals(), { events: 0, open: 0, audits: 0 });
  assert.equal((await sweep(workerB)).expired, 3);
  console.log("PASS a worker stopped before commit leaves nothing behind; the next pass does the work once.");

  // An admin extends after expiry: the next pass closes the review.
  await reset(1);
  assert.equal((await sweep(workerA)).reviewsOpened, 1);
  await setExpiry("e0", at(100));
  assert.deepEqual(await sweep(workerA), { assigned: 0, warned: 0, expired: 0, reviewsOpened: 0, reviewsClosed: 1 });
  assert.equal((await db`select count(*)::int as n from public.environments`)[0].n, 1);
  console.log("PASS extending closes the open review; the environment itself is never deleted.");

  // Refusals the reservation transaction reads.
  await reset(1);
  assert.equal(await block("e0"), "environment_expired");
  await setExpiry("e0", at(24));
  assert.equal(await block("e0"), "inventory_missing");
  assert.equal(await record({}), true);
  assert.equal(await block("e0"), null);
  assert.equal(await record({ regions: ["eu-west-1"] }), true);
  assert.equal(await block("e0"), "inventory_missing", "a reading of another region does not count");
  assert.equal(await record({}), true);
  assert.equal(await record({ outcome: "unreadable", reason: "access_denied", observedAt: new Date(Date.now() + 1000).toISOString() }), true);
  assert.equal(await block("e0"), "inventory_unreadable");
  assert.equal(await record({}), false, "an older complete reading does not replace a newer unreadable one");
  await db`update public.aws_inventory_readings set outcome = 'complete', observed_at = clock_timestamp() - interval '2 hours'`;
  assert.equal(await block("e0"), "inventory_stale");
  assert.equal(await block("e0", 999999999), null);
  await db`update public.aws_inventory_readings set observed_at = clock_timestamp() - interval '2 days'`;
  assert.equal(await block("e0", 999999999), "inventory_stale", "the age bound cannot be turned off");
  assert.equal(await block("nope"), "environment_missing");
  console.log("PASS a new deployment is refused when the environment expired or its inventory is missing, unreadable or stale.");

  // The operator report, from the same rows.
  await reset(1);
  assert.deepEqual((await guardrailsStatus(db)).environments.map((e) => e.state), ["expired"]);
  assert.equal((await guardrailsStatus(db)).inventory[0].state, "missing");
  await sweep(workerA);
  assert.equal((await guardrailsStatus(db)).teardownReviews.length, 1);
  await setExpiry("e0", at(100));
  await sweep(workerA);
  assert.equal(await record({}), true);
  assert.equal((await guardrailsStatus(db)).status, "CLEAR");
  await db`update public.aws_inventory_readings set orphaned = 1, report = ${db.json({ items: [{ arn: "arn:x", region: "r", class: "orphaned", why: "w" }, { arn: "arn:y", region: "r", class: "owned", why: "w" }] })}`;
  const report = await guardrailsStatus(db);
  assert.equal(report.status, "NEEDS_ATTENTION");
  assert.deepEqual(report.inventory[0].review.map((i) => i.arn), ["arn:x"]);
  await db`update public.aws_inventory_readings set orphaned = 0, observed_at = clock_timestamp() - interval '2 hours'`;
  assert.equal((await guardrailsStatus(db)).inventory[0].state, "stale");
  await db`update public.environments set data = data - 'expiresAt'`;
  assert.deepEqual((await guardrailsStatus(db)).environments.map((e) => e.state), ["no-expiry"]);
  console.log("PASS the operator report shows expiry, open reviews, and missing, stale and orphaned inventory, and is clear otherwise.");

  const roles = await db`select r.rolname, has_function_privilege(r.rolname, f.oid, 'execute') as ok from pg_roles r, pg_proc f
    where r.rolname in ('anon','authenticated','service_role') and f.proname like 'zenith_%' and f.proname in
    ('zenith_environment_expiry','zenith_environment_start_block','zenith_sweep_environment_lifetimes','zenith_record_aws_inventory')`;
  assert.equal(roles.length, 12);
  assert(roles.every((r) => r.ok === (r.rolname === "service_role")));
  console.log("PASS only service_role can call the four functions.");
} finally {
  await Promise.all([admin, db, workerA, workerB].map((c) => c.end({ timeout: 2 }).catch(() => undefined)));
  if (started) { try { run("pg_ctl", ["-D", dataDir, "-m", "immediate", "-w", "stop"]); } catch { console.error(`Could not stop the fixture cluster in ${root}.`); } }
  await rm(root, { recursive: true, force: true });
}
