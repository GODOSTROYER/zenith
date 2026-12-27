/**
 * Explicit local-only lock rehearsal. Runs no service unless the caller supplies
 * a local PostgreSQL binary directory. Never consumes a DB URL, credentials,
 * production configuration or an existing data directory.
 *
 * ZENITH_REVIEWED_FIXTURE_PG_BIN=/path/to/postgres/bin node scripts/reviewed-deployment-postgres.mjs
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chown, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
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
// PostgreSQL refuses to run as root; the fixture then uses the system's own postgres account.
const asRoot = process.getuid?.() === 0;
const run = (tool, args) => asRoot
  ? execFileSync("runuser", ["-u", "postgres", "--", path.join(bin, tool), ...args], { stdio: "pipe", cwd: root })
  : execFileSync(path.join(bin, tool), args, { stdio: "pipe" });
if (asRoot) {
  const id = (flag) => Number(execFileSync("id", [flag, "postgres"], { encoding: "utf8" }));
  await chown(root, id("-u"), id("-g"));
}
const port = await new Promise((resolve, reject) => {
  const socket = createServer();
  socket.once("error", reject);
  socket.listen(0, host, () => {
    const endpoint = socket.address();
    socket.close(error => error ? reject(error) : resolve(endpoint.port));
  });
});

const options = { host, port, user: dbUser, max: 1, ssl: false, connect_timeout: 4, onnotice: () => {} };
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
const rpc = async (s, name, payload) => (await s`select ${s(`public.${name}`)}(${s.json(payload)}::jsonb) as result`)[0].result;
const claim = (s, extra = {}) => rpc(s, "zenith_claim_reviewed_deployments", { holder: "fixture", dispatch: true, ...extra });
const advance = (s, row, step, extra = {}) => rpc(s, "zenith_advance_reviewed_deployment", { deploymentId: row.deploymentId, fence: row.fence, step, ...extra });
const control = (s, row, command, extra = {}) => rpc(s, "zenith_control_reviewed_deployment", { workspaceId: "fixture-w", deploymentId: row.deploymentId, actorId: "fixture-admin", command, ...extra });
const approve = (s, row) => control(s, row, "approve");
const only = (rows) => { assert.equal(rows.length, 1, "exactly one claimed row"); return rows[0]; };
const active = async (env = "fixture-env") => (await db`select active_deployment_id as id from public.environments where id=${env}`)[0].id;
const state = async () => (await db`select state, outcome, reason from public.reviewed_deployment_outbox order by created_at`).map(r => ({ ...r }));
/** The lease lapses, as it does after the process holding it is killed. */
const holderDies = () => db`update public.reviewed_deployment_outbox set lease_until = clock_timestamp() - interval '1 second' where lease_until is not null`;
/** A deployment needs an unexpired environment and a current inventory of its AWS account (migration 0035). */
const EXPIRES = "2099-01-01T00:00:00.000Z";
const inventoried = (workspace, connection) => db`insert into public.aws_inventory_readings (workspace_id, connection_id, outcome, observed_at, regions) values (${workspace}, ${connection}, 'complete', clock_timestamp(), '{us-east-1}')`;
const count = async () => (await db`select count(*)::int as total from public.reviewed_deployment_outbox`)[0].total;
async function fixture() {
  await db.unsafe(`update public.reviewed_deployment_limits set max_workspaces=3, max_running_environments=5, max_running_environments_per_workspace=2,
      max_active_deployments=5, max_active_deployments_per_workspace=2, max_builds=1, max_builds_per_workspace=1, hold_ttl_seconds=86400;
    truncate public.workspaces, public.members, public.connections, public.projects, public.environments,
    public.revisions, public.revision_manifests, public.deployments, public.reviewed_deployment_outbox, public.deployment_events, public.workspace_versions, public.aws_inventory_readings cascade;
    insert into public.workspaces (id,workspace_id,slug,name) values ('fixture-w','fixture-w','f','Fixture');
    insert into public.members (id,workspace_id,role,email,data) values ('fixture-actor','fixture-w','editor','editor@example.test','{"name":"Fixture Editor"}'),
      ('fixture-admin','fixture-w','admin','admin@example.test','{"name":"Fixture Admin"}');
    insert into public.connections (id,workspace_id,provider,status,data) values
      ('fixture-aws-link','fixture-w','aws','healthy','{"platformConnectionId":"fixture-platform"}');
    insert into public.projects (id,workspace_id,slug,name,data) values
      ('fixture-p','fixture-w','f','Fixture','{"workingManifest":{"version":1,"services":[],"resources":[],"routes":[],"bindings":[]}}');
    insert into public.environments (id,workspace_id,project_id,class,connection_id,data) values
      ('fixture-env','fixture-w','fixture-p','staging','fixture-aws-link','{"managementMode":"zenith_managed","region":"us-east-1","policies":{"approvalRequired":true},"expiresAt":"${EXPIRES}"}');`);
  await inventoried("fixture-w", "fixture-aws-link");
}
/** Another environment, in another workspace or in the first one, whose project builds from Git. */
async function addTarget(name, { workspace = name, git = true } = {}) {
  const manifest = { version: 1, services: git ? [{ id: "web", ownership: "managed", source: { type: "git", repo: "acme/web", ref: "main" } }] : [], resources: [], routes: [], bindings: [] };
  await db`insert into public.members (id,workspace_id,role,email,data) values ('fixture-actor',${workspace},'editor','editor@example.test','{"name":"E"}') on conflict do nothing`;
  await db`insert into public.connections (id,workspace_id,provider,status,data) values (${`${name}-link`},${workspace},'aws','healthy',${db.json({ platformConnectionId: `${name}-platform` })})`;
  await db`insert into public.projects (id,workspace_id,slug,name,data) values (${`${name}-p`},${workspace},${name},${name},${db.json({ workingManifest: manifest })})`;
  await db`insert into public.environments (id,workspace_id,project_id,class,connection_id,data) values (${`${name}-env`},${workspace},${`${name}-p`},'staging',${`${name}-link`},${db.json({ managementMode: "zenith_managed", region: "us-east-1", policies: { approvalRequired: false }, expiresAt: EXPIRES })})`;
  await inventoried(workspace, `${name}-link`);
  return req({ workspaceId: workspace, projectId: `${name}-p`, environmentId: `${name}-env`, witness: { ...req().witness, connectionId: `${name}-link` } });
}
const written = async () => ({ ...(await db`select (select count(*)::int from public.revisions) as revisions, (select count(*)::int from public.revision_manifests) as manifests,
  (select count(*)::int from public.deployments) as deployments, (select count(*)::int from public.reviewed_deployment_outbox) as reservations,
  (select count(*)::int from public.environments where active_deployment_id is not null) as busy`)[0] });
async function blockedUntilCommit(firstKind, nextReq) {
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const first = clientA.begin(async tx => {
    await tx.unsafe("set local lock_timeout='8s'; set local statement_timeout='15s'");
    const pid = (await tx`select pg_backend_pid() as pid`)[0].pid;
    let response;
    if (firstKind === "edit") {
      await tx`update public.projects set version=version+1, data=jsonb_set(data,'{workingManifest,services}','[{"id":"new-web"}]') where id='fixture-p'`;
    } else response = await invoke(tx, firstKind === "hold" ? req() : firstKind);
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
  run("initdb", ["-D", dataDir, "-U", dbUser, "-A", "trust", "--locale=C", "--encoding=UTF8"]);
  run("pg_ctl", ["-D", dataDir, "-l", path.join(root, "server.log"), "-o",
    `-h ${host} -p ${port} -k '' -c zenith.disposable_fixture=${marker}`, "-w", "start"]);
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
  for (const f of ["0001_system_of_record.sql","0027_product_flush_atomic.sql","0032_reviewed_deployment_outbox.sql","0034_reviewed_deployment_lifecycle.sql","0035_environment_lifetime_and_inventory.sql"]) {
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
  await fixture();
  const gitA = await addTarget("alpha"), gitB = await addTarget("beta");
  const [slot, noSlot] = await blockedUntilCommit(gitA, gitB);
  assert.equal(slot.outcome, "held");
  assert.deepEqual(noSlot, { outcome: "quota_exceeded", limit: "builds", maximum: 1 });
  assert.deepEqual(await written(), { revisions: 1, manifests: 1, deployments: 1, reservations: 1, busy: 1 });
  console.log("PASS two workspaces racing for the last build slot: the second waited for the first, was refused, and wrote nothing.");

  await fixture();
  await db`update public.reviewed_deployment_limits set max_running_environments_per_workspace=1`;
  assert.equal((await invoke(clientA, await addTarget("gamma", { workspace: "fixture-w", git: false }))).outcome, "held");
  assert.deepEqual(await invoke(clientB, req()), { outcome: "quota_exceeded", limit: "workspace_environments", maximum: 1 });
  await db`update public.reviewed_deployment_limits set max_running_environments_per_workspace=2, max_workspaces=1`;
  assert.deepEqual(await invoke(clientB, await addTarget("delta", { git: false })), { outcome: "quota_exceeded", limit: "workspaces", maximum: 1 });
  assert.deepEqual(await written(), { revisions: 1, manifests: 1, deployments: 1, reservations: 1, busy: 1 });
  console.log("PASS environment and workspace quotas: refused with the limit named and no partial write.");

  await fixture();
  const first = await invoke(clientA, req());
  assert.equal(first.deploymentId, `dpl-${createHash("sha256").update(JSON.stringify(["fixture-w", "fixture-p", "fixture-env", token])).digest("hex")}`);
  assert.deepEqual(await claim(clientA, { dispatch: false }), []);
  const winners = (await Promise.all([claim(clientA), claim(clientB)])).flat();
  const row = only(winners);
  assert.deepEqual([row.state, row.fence, row.deploymentId], ["claimed", 1, first.deploymentId]);
  console.log("PASS two consumers claiming at once: one lease, one fence. With dispatch held, neither gets one.");

  assert.deepEqual(await advance(clientA, row, "authorize"), { outcome: "refused", reason: "not_ready" });
  assert.deepEqual(await advance(clientA, row, "bind", { operationId: "op-1" }), { outcome: "bound" });
  assert.deepEqual(await advance(clientA, row, "bind", { operationId: "op-2" }), { outcome: "refused", reason: "operation_mismatch" });
  assert.deepEqual(await advance(clientA, row, "authorize"), { outcome: "refused", reason: "awaiting_approval" });
  assert.deepEqual(await control(clientB, row, "approve", { actorId: "fixture-actor" }), { outcome: "denied" });
  assert.equal((await approve(clientB, row)).outcome, "approved");
  await holderDies();
  assert.equal((await advance(clientA, row, "authorize")).outcome, "lost");
  const second = only(await claim(clientB));
  assert.deepEqual([second.fence, second.operationId, second.startAuthorized], [2, "op-1", false]);
  for (const step of ["bind", "authorize", "dispatched", "uncertain", "settle", "release", "wait"])
    assert.equal((await advance(clientA, row, step, { operationId: "op-1", reason: "late", result: "failed" })).outcome, "lost");
  assert.deepEqual(await advance(clientB, second, "authorize"), { outcome: "authorized" });
  console.log("PASS a consumer killed after its claim: the next one gets a higher fence and the same operation, and the late one can write nothing.");

  assert.deepEqual(await control(clientA, second, "cancel"), { outcome: "started", state: "claimed", operationId: "op-1" });
  assert.deepEqual(await advance(clientB, second, "release", { reason: "x" }), { outcome: "refused", reason: "start_authorized" });
  await holderDies();
  const third = only(await claim(clientA));
  assert.equal(third.startAuthorized, true);
  assert.equal((await advance(clientA, third, "uncertain", { reason: "start_unconfirmed", retrySeconds: 0 })).outcome, "uncertain");
  assert.equal(await active(), first.deploymentId);
  assert.deepEqual(await invoke(clientB, req({ reviewedToken: "c".repeat(64) })), { outcome: "environment_busy" });
  const polled = only(await claim(clientB, { dispatch: false }));
  assert.equal(polled.state, "uncertain");
  assert.equal((await advance(clientB, polled, "dispatched", { retrySeconds: 0 })).outcome, "dispatched");
  console.log("PASS killed after authorizing the start: the environment stays taken, the row is only read back, and a confirmed start continues.");

  const settling = only(await claim(clientA, { dispatch: false }));
  assert.equal((await advance(clientA, settling, "settle", { result: "succeeded", reason: "operation_succeeded" })).outcome, "settled");
  assert.deepEqual(await state(), [{ state: "settled", outcome: "succeeded", reason: "operation_succeeded" }]);
  assert.deepEqual({ ...(await db`select active_deployment_id, deployed_revision_id from public.environments`)[0] }, { active_deployment_id: null, deployed_revision_id: first.revisionId });
  const [record] = await db`select status, data from public.deployments`;
  assert.equal(record.status, "succeeded");
  assert.equal("guidedReviewHeld" in record.data, false);
  assert.deepEqual(await claim(clientB), []);
  assert.deepEqual(await invoke(clientB, req({ witness: null })), { ...first, replayed: true, state: "settled" });
  console.log("PASS settle from the operation: receipt, deployment and environment move together; the old review only reads its receipt.");

  await fixture();
  const cancelled = await invoke(clientA, req());
  assert.equal(only(await claim(clientA)).fence, 1);
  assert.deepEqual(await control(clientB, cancelled, "cancel", { workspaceId: "other-w" }), { outcome: "denied" });
  assert.equal((await control(clientB, cancelled, "cancel")).outcome, "cancelled");
  assert.equal((await advance(clientA, { ...cancelled, fence: 1 }, "bind", { operationId: "op-9" })).outcome, "lost");
  assert.equal(await active(), null);
  assert.deepEqual(await state(), [{ state: "cancelled", outcome: null, reason: "cancelled_by_member" }]);
  const again = await invoke(clientB, req({ reviewedToken: "d".repeat(64), witness: { ...req().witness, environmentVersion: 3 } }));
  assert.equal(again.outcome, "held");
  assert.notEqual(again.deploymentId, cancelled.deploymentId);
  console.log("PASS cancel beats a claimed consumer before the start is authorized, and the environment can be reserved again.");

  await db`update public.members set role='viewer' where id='fixture-actor'`;
  const revoked = only(await claim(clientA));
  await advance(clientA, revoked, "bind", { operationId: "op-10" });
  await approve(clientB, revoked);
  assert.deepEqual(await advance(clientA, revoked, "authorize"), { outcome: "refused", reason: "authority_revoked" });
  await db`update public.members set role='editor' where id='fixture-actor'`;
  await db`update public.connections set status='disconnected'`;
  assert.deepEqual(await advance(clientA, revoked, "authorize"), { outcome: "refused", reason: "target_changed" });
  assert.equal((await advance(clientA, revoked, "release", { reason: "target_changed" })).outcome, "released");
  assert.equal(await active(), null);
  console.log("PASS access or target withdrawn after the review: the start is refused and the reservation released.");

  await fixture();
  await invoke(clientA, req());
  await db`update public.reviewed_deployment_outbox set created_at = created_at - interval '2 days'`;
  assert.equal(only(await claim(clientA, { dispatch: false })).expired, true);
  console.log("PASS a reservation past its hold window is handed out for release even while dispatch is held.");

  await fixture();
  const doubtful = await invoke(clientA, req());
  const stuck = only(await claim(clientA));
  await advance(clientA, stuck, "bind", { operationId: "op-11" }); await approve(clientB, stuck); await advance(clientA, stuck, "authorize");
  assert.deepEqual(await control(clientB, doubtful, "operator_release", { note: "checked" }), { outcome: "refused", reason: "in_progress", state: "claimed" });
  await advance(clientA, stuck, "uncertain", { reason: "start_unconfirmed" });
  assert.deepEqual(await control(clientB, doubtful, "operator_release"), { outcome: "refused", reason: "note_required", state: "uncertain" });
  assert.equal((await control(clientB, doubtful, "operator_release", { note: "no workflow found" })).outcome, "released");
  assert.equal(await active(), null);
  console.log("PASS an operator can close an uncertain deployment, with a reason, once nobody holds it.");

  await fixture();
  await db`insert into public.revisions (id,workspace_id,project_id,number,data) values ('old','fixture-w','fixture-p',1,'{}'), ('foreign','other-w','other-p',1,'{}')`;
  await db`insert into public.revision_manifests (revision_id,workspace_id,manifest) values ('old','fixture-w','{"version":1,"services":[],"resources":[]}'), ('foreign','other-w','{"version":1}')`;
  await db`update public.environments set deployed_revision_id='current'`;
  await db`update public.reviewed_deployment_limits set max_active_deployments=0, max_running_environments=0`;
  const back = (extra) => req({ kind: "rollback", revisionId: "old", witness: { ...req().witness, previousRevisionId: "current" }, ...extra });
  assert.deepEqual(await invoke(clientA, back({ revisionId: "foreign" })), { outcome: "denied" });
  assert.deepEqual(await invoke(clientA, back({ revisionId: undefined })), { outcome: "invalid_input" });
  const undo = await invoke(clientA, back());
  assert.deepEqual([undo.outcome, undo.revisionId, undo.revisionNumber], ["held", "old", 1]);
  assert.equal((await written()).revisions, 2);
  console.log("PASS a rollback reserves an existing revision of the same project, even with every quota used up.");

  await fixture();
  await invoke(clientA, req());
  for (const role of ["anon", "authenticated", "service_role"]) {
    await assert.rejects(() => clientB.begin(async tx => { await tx.unsafe(`set local role ${role}`); await tx`select * from public.reviewed_deployment_outbox`; }), { code: "42501" });
    await assert.rejects(() => clientB.begin(async tx => { await tx.unsafe(`set local role ${role}`); await tx`update public.reviewed_deployment_limits set max_builds=9`; }), { code: "42501" });
  }
  for (const name of ["claim_reviewed_deployments", "advance_reviewed_deployment", "control_reviewed_deployment", "read_reviewed_deployments", "set_reviewed_deployment_limits", "read_deployment_places", "free_deployment_place"]) {
    await assert.rejects(() => clientB.begin(async tx => { await tx.unsafe("set local role authenticated"); await rpc(tx, `zenith_${name}`, {}); }), { code: "42501" });
  }
  const seen = await rpc(clientB, "zenith_read_reviewed_deployments", { workspaceId: "other-w" });
  assert.deepEqual(seen.reservations, []);
  console.log("PASS no role reads or writes the tables directly, browser roles run no function, and a read is scoped to its workspace.");

  const findings = [];
  const review = async (name, body) => { try { await fixture(); await body(); console.log(`PASS review: ${name}`); } catch (error) { findings.push(name); console.log(`FAIL review: ${name}\n${error.message}`); } };
  /** Reserve, bind and approve, change something, then ask for the last check before the start. */
  const authorizedAfter = async (change) => {
    await db`update public.environments set data = jsonb_set(data, '{policies,allowStatefulDeletion}', 'true')`;
    await invoke(clientA, req());
    const row = only(await claim(clientA));
    await advance(clientA, row, "bind", { operationId: "op-r" }); await approve(clientB, row);
    await change();
    return (await advance(clientA, row, "authorize")).outcome;
  };
  await review("protection against deleting stored data, switched on after the review, stops the start", async () =>
    assert.equal(await authorizedAfter(() => db`update public.environments set data = jsonb_set(data, '{policies,allowStatefulDeletion}', 'false'), version = version + 1`), "refused"));
  await review("a region changed after the review stops the start", async () =>
    assert.equal(await authorizedAfter(() => db`update public.environments set data = data || '{"region":"eu-west-1"}'::jsonb, version = version + 1`), "refused"));
  await review("an approval stops counting when its approver loses access before the start", async () =>
    assert.equal(await authorizedAfter(() => db`delete from public.members where id = 'fixture-admin'`), "refused"));
  await review("a rollback is never refused by the build limit, so it may be a second build; a new deployment is", async () => {
    assert.equal((await invoke(clientA, await addTarget("alpha"))).outcome, "held");
    await db`insert into public.revisions (id,workspace_id,project_id,number,data) values ('old','fixture-w','fixture-p',1,'{}')`;
    await db`insert into public.revision_manifests (revision_id,workspace_id,manifest) values ('old','fixture-w',${db.json({ version: 1, services: [{ id: "web", ownership: "managed", source: { type: "git" } }] })})`;
    await db`update public.environments set deployed_revision_id='current' where id='fixture-env'`;
    assert.equal((await invoke(clientA, req({ kind: "rollback", revisionId: "old", witness: { ...req().witness, previousRevisionId: "current" } }))).outcome, "held");
    assert.equal((await db`select count(*)::int as n from public.reviewed_deployment_outbox where requires_build and state = 'held'`)[0].n, 2);
    assert.deepEqual(await invoke(clientB, await addTarget("beta")), { outcome: "quota_exceeded", limit: "builds", maximum: 1 });
  });
  /** One deployment on the first environment, run to its end; then another environment asks for the workspace's only place. */
  const ran = async (result, settle = {}) => {
    await db`update public.reviewed_deployment_limits set max_running_environments_per_workspace=1`;
    await invoke(clientA, req()); const row = only(await claim(clientA));
    await advance(clientA, row, "bind", { operationId: "op-f" }); await approve(clientB, row); await advance(clientA, row, "authorize");
    assert.equal((await advance(clientA, row, "dispatched")).outcome, "dispatched");
    const again = only(await claim(clientA, { deploymentId: row.deploymentId }));
    assert.equal((await advance(clientA, again, "settle", { result, reason: `operation_${result}`, ...settle })).outcome, "settled");
    return addTarget("gamma", { workspace: "fixture-w", git: false });
  };
  const full = { outcome: "quota_exceeded", limit: "workspace_environments", maximum: 1 };
  const places = (s, extra = {}) => rpc(s, "zenith_read_deployment_places", extra);
  const free = (s, place) => rpc(s, "zenith_free_deployment_place", place);
  await review("a first deployment that ran and failed keeps its place until its resources are gone", async () => {
    const next = await ran("failed");
    assert.deepEqual(await invoke(clientB, next), full);
    const [place, ...others] = await places(clientA);
    assert.deepEqual([place.environmentId, others], ["fixture-env", []]);
    assert.deepEqual(await free(clientA, place), { outcome: "freed" });
    assert.deepEqual(await places(clientA), []);
    assert.equal((await invoke(clientB, next)).outcome, "held");
  });
  await review("a confirmed teardown of a running environment gives its place back, and the environment runs nothing", async () => {
    const next = await ran("succeeded");
    assert.deepEqual(await invoke(clientB, next), full);
    assert.deepEqual(await free(clientA, only(await places(clientA))), { outcome: "freed" });
    assert.equal((await db`select deployed_revision_id as id from public.environments where id='fixture-env'`)[0].id, null);
    assert.equal((await invoke(clientB, next)).outcome, "held");
  });
  await review("a deployment that never started gives its place back at once", async () => {
    assert.equal((await invoke(clientB, await ran("failed", { notStarted: true }))).outcome, "held");
  });
  await review("an uncertain deployment that an operator closed keeps its place", async () => {
    await db`update public.reviewed_deployment_limits set max_running_environments_per_workspace=1`;
    const held = await invoke(clientA, req()); const row = only(await claim(clientA));
    await advance(clientA, row, "bind", { operationId: "op-u" }); await approve(clientB, row); await advance(clientA, row, "authorize");
    await advance(clientA, row, "uncertain", { reason: "start_unconfirmed" });
    assert.equal((await control(clientB, held, "operator_release", { note: "no workflow found" })).outcome, "released");
    assert.deepEqual(await invoke(clientB, await addTarget("gamma", { workspace: "fixture-w", git: false })), full);
  });
  await review("a deployment reserved while a teardown is confirmed keeps its place, on independent sockets", async () => {
    await ran("failed");
    const place = only(await places(clientA));
    const environmentVersion = place.environmentVersion;
    const entered = Promise.withResolvers(), release = Promise.withResolvers();
    const reserving = clientA.begin(async (tx) => {
      assert.equal((await invoke(tx, req({ reviewedToken: "e".repeat(64), witness: { ...req().witness, environmentVersion } }))).outcome, "held");
      entered.resolve(); await release.promise;
    });
    reserving.catch(entered.reject);
    await entered.promise;
    const freeing = free(clientB, place);
    await wait(150); release.resolve(); await reserving;
    assert.deepEqual(await freeing, { outcome: "changed" });
    assert.deepEqual(await places(clientA), []);
    assert.equal((await db`select count(*)::int as n from public.reviewed_deployment_outbox where resources_cleared is null`)[0].n, 2);
  });
  if (findings.length) throw new Error(`${findings.length} review scenario(s) failed`);
  console.log(`All scenarios passed on disposable PostgreSQL ${version} at loopback only.`);
} finally {
  await Promise.allSettled([clientA.end({timeout:1}), clientB.end({timeout:1}), db.end({timeout:1})]);
  await admin.end({timeout:1});
  if (started) run("pg_ctl", ["-D", dataDir, "-m", "fast", "-w", "stop"]);
  await rm(root, { recursive:true, force:true });
}
