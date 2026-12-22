/**
 * Explicit local-only lock rehearsal. Runs no service unless the caller supplies
 * a local PostgreSQL binary directory. Never consumes a DB URL, credentials,
 * production configuration or an existing data directory.
 *
 * ZENITH_REVIEWED_FIXTURE_PG_BIN=/path/to/postgres/bin node scripts/reviewed-deployment-postgres.mjs [--with-queue]
 * The optional flag adds a fixture-only queue/lease evaluator on the same disposable cluster.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import postgres from "postgres";

const bin = process.env.ZENITH_REVIEWED_FIXTURE_PG_BIN;
assert(bin && path.isAbsolute(bin), "Pass an absolute local PostgreSQL bin directory as ZENITH_REVIEWED_FIXTURE_PG_BIN.");
const marker = randomBytes(12).toString("hex");
const host = "127.0.0.1";
const dbUser = `zenith_fixture_${marker}`;
const database = "reviewed_hold_fixture";
const root = await mkdtemp(path.join(tmpdir(), "zenith-review-pg-"));
const dataDir = path.join(root, "data");
const pgCtl = path.join(bin, "pg_ctl");
const port = await new Promise((resolve, reject) => {
  const socket = createServer();
  socket.once("error", reject);
  socket.listen(0, host, () => {
    const endpoint = socket.address();
    socket.close(error => error ? reject(error) : resolve(endpoint.port));
  });
});

const options = { host, port, user: dbUser, max: 1, ssl: false, connect_timeout: 4 };
const admin = postgres({ ...options, database: "postgres" });
const db = postgres({ ...options, database });
const clientA = postgres({ ...options, database, connection: { application_name: "reviewed-fixture-a" } });
const clientB = postgres({ ...options, database, connection: { application_name: "reviewed-fixture-b" } });
const token = "a".repeat(64);
const req = (overrides = {}) => ({
  workspaceId: "fixture-w", projectId: "fixture-p", environmentId: "fixture-env", actorId: "fixture-actor",
  reviewedToken: token, witness: { projectVersion: 1, environmentVersion: 1, connectionVersion: 1,
    connectionId: "fixture-aws-link", previousRevisionId: null, estimatedCostDeltaUsd: 9 }, ...overrides,
});
const invoke = async (s, payload) => (await s`select public.zenith_hold_reviewed_deployment(${s.json(payload)}::jsonb) as result`)[0].result;
const count = async () => (await db`select count(*)::int as total from public.reviewed_deployment_outbox`)[0].total;
async function fixture() {
  await db.unsafe(`truncate public.workspaces, public.members, public.connections, public.projects, public.environments,
    public.revisions, public.revision_manifests, public.deployments, public.reviewed_deployment_outbox, public.workspace_versions cascade;
    insert into public.workspaces (id,workspace_id,slug,name) values ('fixture-w','fixture-w','f','Fixture');
    insert into public.members (id,workspace_id,role,email,data) values ('fixture-actor','fixture-w','editor','editor@example.test','{"name":"Fixture Editor"}');
    insert into public.connections (id,workspace_id,provider,status,data) values
      ('fixture-aws-link','fixture-w','aws','healthy','{"platformConnectionId":"fixture-platform"}');
    insert into public.projects (id,workspace_id,slug,name,data) values
      ('fixture-p','fixture-w','f','Fixture','{"workingManifest":{"version":1,"services":[],"resources":[],"routes":[],"bindings":[]}}');
    insert into public.environments (id,workspace_id,project_id,class,connection_id,data) values
      ('fixture-env','fixture-w','fixture-p','staging','fixture-aws-link','{"managementMode":"zenith_managed","policies":{"approvalRequired":true}}');`);
}
async function blockedUntilCommit(firstKind, nextReq) {
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const first = clientA.begin(async tx => {
    await tx.unsafe("set local lock_timeout='8s'; set local statement_timeout='15s'");
    const pid = (await tx`select pg_backend_pid() as pid`)[0].pid;
    let response;
    if (firstKind === "edit") {
      await tx`update public.projects set version=version+1, data=jsonb_set(data,'{workingManifest,services}','[{"id":"new-web"}]') where id='fixture-p'`;
    } else response = await invoke(tx, req());
    entered.resolve({pid, response});
    await release.promise;
  });
  first.catch(entered.reject);
  const { pid, response } = await entered.promise;
  const next = invoke(clientB, nextReq);
  void next.catch(() => undefined);
  // Independent monitor connection; make sure B cannot finish before A commits.
  let blocked;
  try {
    for (let i = 0; i < 95; i++) {
      const row = (await db`select pg_blocking_pids(pid) as blockers, wait_event_type as "waitType"
        from pg_stat_activity where datname=${database} and application_name='reviewed-fixture-b' and state='active'`)[0];
      if (row?.blockers?.includes(pid) && row.waitType === "Lock") { blocked = true; break; }
      await wait(35);
    }
    assert.equal(blocked, true, "observed independent socket B waiting on transaction A's row lock");
  } finally {
    release.resolve();
  }
  await first;
  return [response, await next];
}
let started = false;
try {
  execFileSync(path.join(bin, "initdb"), ["-D", dataDir, "-U", dbUser, "-A", "trust", "--locale=C", "--encoding=UTF8"], { stdio: "pipe" });
  execFileSync(pgCtl, ["-D", dataDir, "-l", path.join(root, "server.log"), "-o",
    `-h ${host} -p ${port} -k '' -c zenith.disposable_fixture=${marker}`, "-w", "start"], { stdio: "pipe" });
  started = true;
  const [server] = await admin`select current_setting('zenith.disposable_fixture', true) as marker,
    current_setting('data_directory') as directory, host(inet_server_addr()) as address, inet_server_port() as port`;
  assert.deepEqual(server, { marker, directory: await realpath(dataDir), address: host, port },
    "Refusing any operation outside the new marked loopback fixture.");
  await admin.unsafe(`do $$ begin
    if not exists (select from pg_roles where rolname='anon') then create role anon nologin; end if;
    if not exists (select from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
    if not exists (select from pg_roles where rolname='service_role') then create role service_role nologin; end if;
  end $$;`);
  await admin.unsafe(`create database ${database}`);
  for (const f of ["0001_system_of_record.sql","0027_product_flush_atomic.sql","0032_reviewed_deployment_outbox.sql","0034_cancel_reviewed_hold.sql","0035_held_manifest_preflight.sql"]) {
    await db.unsafe(await readFile(new URL(`../supabase/migrations/${f}`, import.meta.url), "utf8"));
  }
  const version = (await db`show server_version`)[0].server_version;
  await fixture();
  const [a, b] = await blockedUntilCommit("hold", req());
  assert.equal(a.outcome, "held");
  assert.deepEqual(b, { ...a, replayed: true });
  assert.equal(await count(), 1);
  console.log("PASS duplicate confirmations on independent sockets: B waited for A, then received the same IDs.");

  await fixture();
  const [, contender] = await blockedUntilCommit("hold", req({ reviewedToken: "b".repeat(64) }));
  assert.deepEqual(contender, { outcome: "environment_busy" });
  assert.equal(await count(), 1);
  console.log("PASS competing intents on independent sockets: B waited for A; only A reserved the environment.");

  await fixture();
  const [, stale] = await blockedUntilCommit("edit", req());
  assert.deepEqual(stale, { outcome: "stale_review" });
  assert.equal(await count(), 0);
  console.log("PASS concurrent draft edit on independent sockets: B waited, then refused its stale review.");

  await fixture();
  await assert.rejects(() => clientA.begin(async tx => {
    assert.equal((await invoke(tx, req())).outcome, "held");
    throw new Error("fixture rollback before commit");
  }), /fixture rollback/);
  assert.deepEqual((await db`select active_deployment_id from public.environments`)[0], { active_deployment_id: null });
  assert.equal(await count(), 0);
  assert.equal((await invoke(clientB, req())).replayed, false);
  console.log("PASS transaction interrupted before commit: no held command or environment lease survived; retry created one.");
  console.log(`4/4 on disposable PostgreSQL ${version} at loopback only.`);
  if (process.argv.slice(2).includes("--with-queue")) {
    const { checkLocalQueue } = await import("./ops/fixtures/reviewed-queue/independent-sessions.mjs");
    await checkLocalQueue({ db, clientA, clientB, fixture, invoke, req });
    const { checkHeldPreflightRaces } = await import("./ops/fixtures/reviewed-queue/held-preflight-races.mjs");
    await checkHeldPreflightRaces({ db, clientA, clientB, fixture, invoke, req });
  }
} finally {
  await Promise.allSettled([clientA.end({timeout:1}), clientB.end({timeout:1}), db.end({timeout:1})]);
  await admin.end({timeout:1});
  if (started) execFileSync(pgCtl, ["-D", dataDir, "-m", "fast", "-w", "stop"], { stdio: "pipe" });
  await rm(root, { recursive:true, force:true });
}
