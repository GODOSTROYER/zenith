/**
 * Local rehearsal of a reviewed Deploy click with real parts: PostgreSQL 16 with
 * every committed migration, PostgREST, a Temporal dev server, and separate
 * processes that are killed with SIGKILL. No worker runs, so a started workflow
 * stays open and nothing is deployed; no cloud, credential or remote host is used.
 *
 * ZENITH_REVIEWED_FIXTURE_PG_BIN=/path/to/postgres/bin node scripts/reviewed-deployment-live.mjs
 * Needs Docker with temporalio/temporal and postgrest/postgrest. Removes everything it starts.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { chown, mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Client, Connection } from "@temporalio/client";
import postgres from "postgres";

const bin = process.env.ZENITH_REVIEWED_FIXTURE_PG_BIN;
assert(bin && path.isAbsolute(bin), "Pass an absolute local PostgreSQL bin directory as ZENITH_REVIEWED_FIXTURE_PG_BIN.");
const repository = fileURLToPath(new URL("..", import.meta.url));
const host = "127.0.0.1", marker = randomBytes(6).toString("hex");
const root = await mkdtemp(path.join(tmpdir(), "zenith-review-live-"));
const asRoot = process.getuid?.() === 0;
const pgTool = (tool, args) => asRoot
  ? execFileSync("runuser", ["-u", "postgres", "--", path.join(bin, tool), ...args], { stdio: "pipe", cwd: root })
  : execFileSync(path.join(bin, tool), args, { stdio: "pipe" });
if (asRoot) await chown(root, Number(execFileSync("id", ["-u", "postgres"])), Number(execFileSync("id", ["-g", "postgres"])));
const freePort = () => new Promise((resolve, reject) => {
  const server = createServer();
  server.once("error", reject);
  server.listen(0, host, () => { const { port } = server.address(); server.close(() => resolve(port)); });
});
const [pgPort, restPort, proxyPort, temporalPort] = [await freePort(), await freePort(), await freePort(), await freePort()];
const docker = (...args) => execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const containers = [`queue-rest-${marker}`, `queue-temporal-${marker}`];
const url = `postgresql://fixture@${host}:${pgPort}/live?sslmode=disable`;
const base64url = (value) => Buffer.from(value).toString("base64url");
const secret = randomBytes(32).toString("hex");
const unsigned = `${base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${base64url(JSON.stringify({ role: "service_role", exp: Math.floor(Date.now() / 1000) + 3600 }))}`;
const serviceKey = `${unsigned}.${createHmac("sha256", secret).update(unsigned).digest("base64url")}`;
/** PostgREST serves at the root; Supabase puts it under /rest/v1. */
const proxy = createServer((req, res) => {
  const upstream = httpRequest({ host, port: restPort, method: req.method, path: req.url.replace(/^\/rest\/v1/, "") || "/", headers: req.headers }, (answer) => { res.writeHead(answer.statusCode, answer.headers); answer.pipe(res); });
  upstream.once("error", () => { res.writeHead(502); res.end(); });
  req.pipe(upstream);
});

const environment = {
  PATH: process.env.PATH, HOME: root, NODE_ENV: "test", ZENITH_DATA: path.join(root, "unused"),
  ZENITH_STORE: "postgres", ZENITH_BETA_PROFILE: "aws-private", NEXT_PUBLIC_SUPABASE_URL: `http://${host}:${proxyPort}`, SUPABASE_SERVICE_ROLE_KEY: serviceKey,
  ZENITH_PLATFORM_DB: "postgres", ZENITH_PLATFORM_DB_URL: url, ZENITH_TEMPORAL_ADDRESS: `${host}:${temporalPort}`, ZENITH_TEMPORAL_NAMESPACE: "default",
  // The operator's AWS target settings, with invented account ids. They are only compared; nothing here calls AWS.
  ZENITH_BETA_AWS_REGION: "us-east-1", ZENITH_BETA_AWS_CONTROL_ACCOUNT_ID: "111111111111", ZENITH_BETA_AWS_MANAGED_ACCOUNT_ID: "222222222222", ZENITH_BETA_AWS_MANAGED_TARGET_ID: "operator-target",
};
/** Run one product process. Resolves to its result, or to "killed". */
const step = (args, { dispatch = "on", kill, loseAck, env } = {}) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, ["--import", "tsx", "scripts/reviewed-deployment-live-step.ts", ...args, ...(kill ? [`--kill=${kill}`] : []), ...(loseAck ? ["--lose-ack"] : [])], { cwd: repository, stdio: ["ignore", "pipe", "pipe"],
    env: { ...environment, ZENITH_CLOUD_DISPATCH: dispatch, ...env } });
  let out = "", err = "";
  child.stdout.on("data", (chunk) => { out += chunk; });
  child.stderr.on("data", (chunk) => { err += chunk; });
  child.once("error", reject);
  child.once("close", (code, signal) => {
    if (kill && signal === "SIGKILL") return resolve("killed");
    const line = out.split("\n").findLast((l) => l.startsWith("RESULT "));
    if (kill || code !== 0 || !line) return reject(new Error(`${args[0]} ended with ${code ?? signal}${kill ? ` without reaching ${kill}` : ""}\n${out.slice(-1500)}\n${err.slice(-3000)}`));
    resolve(JSON.parse(line.slice(7)));
  });
});

/** Start a pass that suspends itself at `point`. Resolves once it is suspended; `resume` lets it go on and returns its result. */
const suspended = async (args, point) => {
  const child = spawn(process.execPath, ["--import", "tsx", "scripts/reviewed-deployment-live-step.ts", ...args, `--stop=${point}`], { cwd: repository, stdio: ["ignore", "pipe", "pipe"],
    env: { ...environment, ZENITH_CLOUD_DISPATCH: "on" } });
  let out = ""; child.stdout.on("data", (chunk) => { out += chunk; }); child.stderr.resume();
  const ended = new Promise((resolve) => child.once("close", resolve));
  for (let i = 0; !/^\d+ \(.*\) T/.test(await readFile(`/proc/${child.pid}/stat`, "utf8")); i++) { assert(i < 240, `did not suspend at ${point}`); await wait(250); }
  return async () => { child.kill("SIGCONT"); await ended; return JSON.parse(out.split("\n").findLast((l) => l.startsWith("RESULT ")).slice(7)); };
};
const pauseDispatch = (mode) => db`insert into platform.ops_maintenance (id, mode, reason, version, updated_by) values ('global', ${mode}, 'rehearsal', 1, 'rehearsal')
  on conflict (id) do update set mode = excluded.mode, version = platform.ops_maintenance.version + 1`;

let started = false, db, temporal;
const reservation = async () => { const rows = await db`select * from public.reviewed_deployment_outbox order by created_at desc`; assert.equal(rows.length, 1, "exactly one reservation"); return rows[0]; };
const operations = () => db`select id, status from platform.operations where workspace_id='live-w'`;
const active = async () => (await db`select active_deployment_id as id from public.environments where id='live-env'`)[0].id;
const lapse = () => db`update public.reviewed_deployment_outbox set lease_until = case when lease_until is null then null else clock_timestamp() - interval '1 second' end, next_attempt_at = clock_timestamp()`;
/** Every workflow Temporal has open. Its listing trails the start by a moment, so ask until one shows, then once more. */
const openWorkflows = async () => {
  const list = async () => { const ids = []; for await (const run of temporal.workflow.list({ query: "ExecutionStatus = 'Running'" })) ids.push(run.workflowId); return ids; };
  for (let i = 0; i < 40 && (await list()).length === 0; i++) await wait(250);
  await wait(500);
  return list();
};
const describe = async (row) => {
  const [intent] = await db`select binding, phase from platform.workflow_start_intents where operation_id=${row.operation_id}`;
  const workflowId = intent.binding.workflowId;
  const seen = await temporal.workflow.getHandle(workflowId).describe();
  const history = await temporal.workflow.getHandle(workflowId).fetchHistory();
  return { phase: intent.phase, status: seen.status.name, starts: history.events.filter((e) => e.workflowExecutionStartedEventAttributes).length, runId: seen.runId };
};
async function fixture() {
  if (db) for (const { workflowId } of await db`select binding->>'workflowId' as "workflowId" from platform.workflow_start_intents where phase <> 'prepared'`) await temporal.workflow.getHandle(workflowId).terminate("rehearsal").catch(() => undefined);
  // A fresh database per scenario: start intents and operations are append-only by design.
  await db?.end();
  const admin = postgres({ host, port: pgPort, user: "fixture", database: "postgres", max: 1, onnotice: () => {} });
  try {
    await admin.unsafe("select pg_terminate_backend(pid) from pg_stat_activity where datname='live'");
    await admin.unsafe("drop database if exists live with (force)");
    await admin.unsafe("create database live template live_template");
  } finally { await admin.end(); }
  db = postgres(url, { max: 1, onnotice: () => {} });
  const manifest = { version: 1, services: [{ id: "web", name: "web", kind: "web", source: { type: "image", image: "example.local/web:1" }, size: "small", replicas: 1, port: 3000, ownership: "managed", env: [] }], resources: [], routes: [], bindings: [] };
  await db`insert into public.workspaces (id, workspace_id, slug, name) values ('live-w','live-w','live','Live')`;
  await db`insert into public.members (id, workspace_id, email, role, data) values ('editor','live-w','editor@example.test','editor','{"name":"Editor"}'), ('admin','live-w','admin@example.test','admin','{"name":"Admin"}')`;
  await db`insert into public.connections (id, workspace_id, provider, status, data) values ('live-aws','live-w','aws','healthy',${db.json({ platformConnectionId: "platform-link", label: "AWS", region: "us-east-1", grantedPermissions: [] })})`;
  await db`insert into public.projects (id, workspace_id, slug, name, data) values ('live-p','live-w','p','P',${db.json({ workingManifest: manifest, origin: { type: "blank" } })})`;
  await db`insert into public.environments (id, workspace_id, project_id, class, connection_id, data) values ('live-env','live-w','live-p','staging','live-aws',${db.json({ name: "Beta", managementMode: "zenith_managed", policies: { approvalRequired: false, allowStatefulDeletion: false }, region: "us-east-1", baseDomain: "example.test", expiresAt: new Date(Date.now() + 100 * 3_600_000).toISOString() })})`;
  await db`insert into public.aws_inventory_readings (workspace_id, connection_id, outcome, observed_at, account_id, regions) values ('live-w','live-aws','complete',clock_timestamp(),'333333333333','{us-east-1}')`;
  // PostgREST reconnects by itself after its database was replaced.
  for (let i = 0; ; i++) {
    const response = await fetch(`${environment.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/environments?select=id`, { headers: { authorization: `Bearer ${serviceKey}` } }).catch(() => undefined);
    if (response?.ok && (await response.json()).length === 1) break;
    assert(i < 120, "PostgREST did not come back."); await wait(250);
  }
}
const scenarios = [];
const scenario = (name, body) => scenarios.push([name, body]);
/** Reserve without starting, as a click does while cloud dispatch is off. */
const reserve = async () => { const token = await step(["token"]); const result = await step(["click", token], { dispatch: "off" }); assert.equal(result.data?.status, "held", JSON.stringify(result)); return token; };
/** Approve in the ledger only, so the next pass is the one that starts it. The default policy asks for this approval. */
const approveOperation = async () => {
  const row = await reservation();
  assert.equal(row.wait_reason, "awaiting_approval"); assert.equal((await operations()).length, 1);
  assert.equal(await step(["approve-operation", row.operation_id]), "approved");
  await lapse();
};
/** Reserved, proposed and approved: one pass away from its start. */
const ready = async () => { await reserve(); await lapse(); assert.equal((await step(["pass"])).waiting, 1); await approveOperation(); };
async function startedOnce() {
  const row = await reservation();
  assert.equal(row.state, "dispatched", `${row.state}: ${row.wait_reason ?? row.reason ?? ""} (operation ${(await operations()).map((o) => o.status)})`);
  assert.equal((await operations()).length, 1, "one operation");
  assert.deepEqual({ ...(await describe(row)), runId: undefined }, { phase: "acknowledged", status: "RUNNING", starts: 1, runId: undefined });
  assert.equal((await openWorkflows()).length, 1, "one workflow in Temporal");
  assert.equal(await active(), row.deployment_id);
  return row;
}

scenario("two processes race one review: one reservation, one operation, one workflow", async () => {
  const token = await step(["token"]);
  const results = await Promise.all([step(["click", token]), step(["click", token])]);
  assert(results.some((r) => r.ok), JSON.stringify(results));
  assert.equal((await reservation()).deployment_id, results.find((r) => r.ok).data.deploymentId);
  await lapse(); await step(["pass"]);
  await approveOperation();
  const passes = await Promise.all([step(["pass"]), step(["pass"])]);
  assert.deepEqual(passes.map((r) => r.dispatched).sort(), [0, 1]);
  await startedOnce();
});
scenario("held while dispatch is off, cancelled, and nothing reached Temporal", async () => {
  await reserve();
  const row = await reservation();
  assert.equal((await step(["pass"], { dispatch: "off" })).claimed, 0);
  assert.equal((await step(["cancel", row.deployment_id], { dispatch: "off" })).ok, true);
  assert.equal((await reservation()).state, "cancelled");
  assert.equal(await active(), null);
  assert.equal((await operations()).length, 0);
  let open = 0; for await (const run of temporal.workflow.list({ query: "ExecutionStatus = 'Running'" })) open += run ? 1 : 0;
  assert.equal(open, 0);
});
scenario("the default policy: waits for an admin's approval, and starts from it", async () => {
  const result = await step(["click", await step(["token"])]);
  assert.equal(result.data?.status, "awaiting_approval", JSON.stringify(result));
  const row = await reservation();
  await lapse(); await step(["pass"]);
  assert.equal((await db`select count(*)::int as n from platform.workflow_start_intents`)[0].n, 0);
  assert.equal((await step(["approve", row.deployment_id])).data?.status, "dispatched");
  await startedOnce();
});
for (const [name, kill] of [
  ["before the claim", "before:claim_reviewed_deployments"], ["after the claim", "after:claim_reviewed_deployments"],
  ["after the start was authorized", "after:advance_reviewed_deployment:authorize"],
  ["after the start was acknowledged, before the reservation learned it", "start-acknowledged"],
]) scenario(`killed ${name}: another process finishes it, once`, async () => {
  await ready();
  assert.equal(await step(["pass"], { kill }), "killed");
  await lapse();
  assert.equal((await step(["pass"])).dispatched, 1);
  await startedOnce();
});
scenario("killed after the proposal, before it was recorded: the same operation is found again", async () => {
  await reserve(); await lapse();
  assert.equal(await step(["pass"], { kill: "before:advance_reviewed_deployment:bind" }), "killed");
  assert.equal((await operations()).length, 1); assert.equal((await reservation()).operation_id, null);
  await lapse(); await step(["pass"]);
  await approveOperation();
  assert.equal((await step(["pass"])).dispatched, 1);
  await startedOnce();
});
scenario("killed after Temporal accepted the start: the relay reads the original run back", async () => {
  await ready();
  assert.equal(await step(["pass"], { kill: "temporal-accepted" }), "killed");
  const { runId } = await describe({ operation_id: (await operations())[0].id });
  await lapse();
  assert.equal((await step(["pass"])).uncertain, 1);
  assert.equal((await step(["relay"])).delivered, 1);
  await lapse(); await step(["pass"]);
  assert.equal((await describe(await startedOnce())).runId, runId, "the same run");
});
scenario("the acknowledgement is lost and Temporal goes silent: uncertain, then the original run is read back", async () => {
  await ready();
  assert.equal((await step(["pass"], { loseAck: true })).uncertain, 1);
  const { runId } = await describe(await reservation());
  assert.equal((await step(["release", (await reservation()).deployment_id])).status, 409, "an operator cannot release a start that may still act");
  assert.equal((await step(["relay"])).delivered, 1);
  await lapse(); await step(["pass"]);
  assert.equal((await describe(await startedOnce())).runId, runId, "the same run");
});
scenario("an uncertain start is released by the operator only after its workflow ended", async () => {
  await ready();
  assert.equal((await step(["pass"], { loseAck: true })).uncertain, 1);
  const row = await reservation();
  assert.equal(await step(["lapse", row.operation_id]), "uncertain");
  const refused = await step(["release", row.deployment_id]);
  assert.equal(refused.status, 409); assert.match(refused.error, /still running in Temporal/);
  const [{ workflowId }] = await db`select binding->>'workflowId' as "workflowId" from platform.workflow_start_intents`;
  await temporal.workflow.getHandle(workflowId).terminate("rehearsal");
  assert.deepEqual(await step(["release", row.deployment_id]), { ok: true, state: "released" });
  assert.equal(await active(), null);
});
scenario("killed before settling: the next pass records the ledger's outcome and frees the environment", async () => {
  await ready();
  assert.equal((await step(["pass"])).dispatched, 1);
  const row = await startedOnce();
  assert.equal(await step(["finish", row.operation_id, "succeeded"]), "succeeded");
  await db`update platform.operations set finished_at = clock_timestamp() - interval '5 minutes' where id=${row.operation_id}`;
  await lapse();
  assert.equal(await step(["pass"], { kill: "before:advance_reviewed_deployment:settle" }), "killed");
  assert.equal(await active(), row.deployment_id);
  await lapse();
  assert.equal((await step(["pass"])).settled, 1);
  assert.deepEqual({ state: (await reservation()).state, outcome: (await reservation()).outcome, active: await active() }, { state: "settled", outcome: "succeeded", active: null });
});

scenario("the AWS inventory is too old at the start: the reservation waits, and a later pass starts it", async () => {
  await ready();
  await db`update public.aws_inventory_readings set observed_at = clock_timestamp() - interval '2 hours'`;
  assert.equal((await step(["pass"])).waiting, 1);
  assert.deepEqual({ state: (await reservation()).state, why: (await reservation()).wait_reason, operation: (await operations())[0].status }, { state: "held", why: "inventory_stale", operation: "approved" });
  assert.equal((await db`select count(*)::int as n from platform.workflow_start_intents`)[0].n, 0);
  await db`update public.aws_inventory_readings set observed_at = clock_timestamp()`;
  await lapse();
  assert.equal((await step(["pass"])).dispatched, 1);
  await startedOnce();
});
scenario("the approver loses access before the start: the operation's own approval does not start it, another admin's does", async () => {
  await reserve(); await lapse(); await step(["pass"]);
  await pauseDispatch("dispatch_paused");
  const { deployment_id: id } = await reservation();
  assert.equal((await step(["approve", id])).ok, true);
  assert.equal((await reservation()).approved_by, "admin"); assert.equal((await operations())[0].status, "approved");
  await pauseDispatch("off");
  await db`update public.members set role='editor' where id='admin'`; // the operation asks for an editor, so its approval still counts there
  await lapse(); assert.equal((await step(["pass"])).waiting, 1);
  assert.deepEqual({ state: (await reservation()).state, why: (await reservation()).wait_reason, by: (await reservation()).approved_by }, { state: "held", why: "awaiting_approval", by: null });
  assert.equal((await db`select count(*)::int as n from platform.workflow_start_intents`)[0].n, 0);
  await db`insert into public.members (id, workspace_id, email, role, data) values ('second','live-w','second@example.test','admin','{"name":"Second"}')`;
  assert.equal((await step(["approve", id, "second"])).data?.status, "dispatched");
  await startedOnce();
});

/** A consumer is suspended after its start was authorized; its lease lapses and a second consumer defers the start. */
const outlivedLease = async () => {
  await ready();
  const resume = await suspended(["pass"], "after:advance_reviewed_deployment:authorize");
  await pauseDispatch("dispatch_paused"); await lapse();
  assert.equal((await step(["pass"])).waiting, 1);
  await pauseDispatch("off");
  return resume;
};
scenario("review: a consumer that outlived its lease cannot start a cancelled deployment", async () => {
  const resume = await outlivedLease();
  const row = await reservation();
  // The member cancels; that process stops between the reservation and the ledger, which `closeLeftovers` repeats later.
  assert.equal((await db`select public.zenith_control_reviewed_deployment(${db.json({ command: "cancel", workspaceId: "live-w", deploymentId: row.deployment_id, actorId: "editor" })}) as r`)[0].r.outcome, "cancelled");
  assert.equal(await active(), null);
  await resume();
  const open = await openWorkflows();
  assert.deepEqual({ workflows: open.length, environment: await active(), reservation: (await reservation()).state }, { workflows: 0, environment: null, reservation: "cancelled" });
});
scenario("review: a cancellation after a late start does not report that nothing started", async () => {
  const resume = await outlivedLease();
  await resume();
  const { deployment_id: id } = await startedOnce(); // the late consumer claimed it again, so this start is its own
  const answer = await step(["cancel", id]);
  // It says what is true: the workflow was asked to stop, and the environment is not free while it runs.
  assert.match(answer.summary, /^Cancellation requested/, JSON.stringify(answer)); assert.equal(answer.data.status, "planning");
  assert.equal(answer.data.operationStatus, "running"); assert.equal(await active(), id); assert.equal((await reservation()).state, "dispatched");
  const [workflowId] = await openWorkflows();
  const signals = (await temporal.workflow.getHandle(workflowId).fetchHistory()).events.filter((e) => e.workflowExecutionSignaledEventAttributes || e.workflowExecutionCancelRequestedEventAttributes);
  assert.equal(signals.length, 1, "the running workflow got the cancellation");
});
scenario("review: a late start leaves a reservation that still converges", async () => {
  const resume = await outlivedLease();
  await resume();
  const { operation_id } = await reservation();
  const [{ status }] = await operations();
  if (status === "running") { await step(["finish", operation_id, "succeeded"]); await db`update platform.operations set finished_at = clock_timestamp() - interval '5 minutes' where id=${operation_id}`; }
  const passes = [];
  for (let i = 0; i < 3; i++) { await lapse(); passes.push(await step(["pass"])); }
  assert.deepEqual({ state: (await reservation()).state, active: await active() }, { state: "settled", active: null }, JSON.stringify(passes));
});
scenario("review: one unreadable interrupted deployment does not stop the repair of the others", async () => {
  await db`insert into public.members (id, workspace_id, email, role) values ('gone','live-w','gone@example.test','editor')`;
  await db`insert into public.revisions (id, workspace_id, project_id, number, created_at) values ('r-1','live-w','live-p',1,now())`;
  const add = (id, by, age) => db`insert into public.deployments (id, workspace_id, project_id, environment_id, revision_id, status, created_at, data) values (${id},'live-w','live-p','live-env','r-1','planning',now() - ${age}::interval,
    ${db.json({ executor: "workflow", steps: [], outputs: [], changeSummary: "x", estCostDeltaUsd: 0, actor: { type: "user", id: by, name: by } })})`;
  await add("d-gone", "gone", "30 minutes"); await add("d-editor", "editor", "20 minutes");
  await step(["propose-unbound", "d-gone", "gone", "r-1"]);
  await db`delete from public.members where id='gone'`;
  const outcome = await step(["pass"]).then(JSON.stringify, (e) => e.message.slice(-600));
  assert.equal((await db`select status from public.deployments where id='d-editor'`)[0].status, "failed", outcome);
});

/** The consumer found no teardown; one was approved before its claim. Nothing starts, and the reservation ends once that teardown began. */
async function teardownWon(id) {
  const row = await reservation();
  assert.deepEqual({ state: row.state, why: row.wait_reason, authorized: row.start_authorized_at }, { state: "held", why: "teardown_active", authorized: null });
  assert.equal((await db`select count(*)::int as n from platform.workflow_start_intents`)[0].n, 0);
  await db`update platform.operations set status='running', started_at=clock_timestamp(), lease_holder='rehearsal', lease_until=clock_timestamp() + interval '1 hour' where id=${id}`;
  await lapse(); assert.equal((await step(["pass"])).waiting, 1);
  await db`update platform.operations set status='succeeded', finished_at=clock_timestamp(), lease_holder=null, lease_until=null where id=${id}`;
  await lapse(); assert.equal((await step(["pass"])).released, 1);
  assert.deepEqual({ state: (await reservation()).state, reason: (await reservation()).reason, active: await active() }, { state: "released", reason: "target_changed", active: null });
  assert.deepEqual((await operations()).map((o) => o.status).sort(), ["cancelled", "succeeded"]);
}
scenario("a teardown approved after the start was authorized: the ledger refuses the claim", async () => {
  await ready();
  const id = await step(["propose-teardown"]);
  const resume = await suspended(["pass"], "after:advance_reviewed_deployment:authorize");
  await db`update platform.operations set status='approved' where id=${id}`;
  assert.equal((await resume()).waiting, 1);
  await teardownWon(id);
});
scenario("a teardown being approved while the start claims: the claim waits for that transaction and sees it", async () => {
  await ready();
  const id = await step(["propose-teardown"]);
  const approver = postgres(url, { max: 1, onnotice: () => {} });
  try {
    let pass;
    await approver.begin(async (tx) => {
      await tx`update platform.operations set status='approved' where id=${id}`;
      pass = step(["pass"]);
      for (let i = 0; !(await db`select 1 from pg_stat_activity where datname='live' and wait_event_type='Lock' and query like '%infrastructure.destroy%for share%'`).length; i++) { assert(i < 240, "the claim did not wait"); await wait(250); }
    });
    assert.equal((await pass).waiting, 1);
  } finally { await approver.end(); }
  await teardownWon(id);
});
scenario("the claim commits before a teardown is approved: the deployment starts, once", async () => {
  await ready();
  await step(["propose-teardown"]);
  assert.equal((await step(["pass"])).dispatched, 1);
  const row = await reservation();
  assert.equal(row.state, "dispatched");
  assert.equal((await openWorkflows()).length, 1);
});

const failures = [];
try {
  pgTool("initdb", ["-D", path.join(root, "data"), "-U", "fixture", "-A", "trust", "--locale=C", "--encoding=UTF8"]);
  pgTool("pg_ctl", ["-D", path.join(root, "data"), "-l", path.join(root, "server.log"), "-o", `-h ${host} -p ${pgPort} -k '' -c max_connections=200`, "-w", "start"]);
  started = true;
  const admin = postgres({ host, port: pgPort, user: "fixture", database: "postgres", max: 1, onnotice: () => {} });
  await admin.unsafe("create database live_template");
  await admin.end();
  execFileSync("bash", ["scripts/ci/apply-supabase-migrations.sh"], { cwd: repository, stdio: "pipe", env: { ...process.env, SUPABASE_DB_URL: url.replace("/live?", "/live_template?") } });
  // The connection as a passed verification leaves it, with both stored checks. Every scenario's database starts with it.
  await step(["seed-connection", "platform-link"], { env: { ZENITH_PLATFORM_DB_URL: url.replace("/live?", "/live_template?") } });
  proxy.listen(proxyPort, host);
  docker("run", "-d", "--name", containers[1], "-p", `${host}:${temporalPort}:7233`, "temporalio/temporal:latest", "server", "start-dev", "--ip", "0.0.0.0", "--headless");
  docker("run", "-d", "--name", containers[0], "--network", "host", "-e", `PGRST_DB_URI=${url}`, "-e", "PGRST_DB_SCHEMAS=public", "-e", "PGRST_DB_ANON_ROLE=anon",
    "-e", `PGRST_JWT_SECRET=${secret}`, "-e", `PGRST_SERVER_PORT=${restPort}`, "-e", `PGRST_SERVER_HOST=${host}`, "postgrest/postgrest:latest");
  for (let i = 0; !temporal; i++) {
    try { const connection = await Connection.connect({ address: `${host}:${temporalPort}`, connectTimeout: 2000 }); temporal = new Client({ connection }); await connection.workflowService.getSystemInfo({}); await connection.workflowService.describeNamespace({ namespace: "default" }); }
    catch (error) { temporal = undefined; if (i > 60) throw error; await wait(500); }
  }
  environment.ZENITH_CONTROL_SIGNING_JWK = await step(["key"]);
  const only = process.argv[2];
  for (const [name, body] of scenarios) {
    if (only && !name.includes(only)) continue;
    const began = Date.now();
    try { await fixture(); await body(); console.log(`PASS ${name} (${((Date.now() - began) / 1000).toFixed(1)}s)`); }
    catch (error) { failures.push(name); console.log(`FAIL ${name}\n${error.stack}`); }
  }
  const [{ v }] = await db`select current_setting('server_version') as v`;
  console.log(`PostgreSQL ${v}, Temporal server ${(await temporal.connection.workflowService.getSystemInfo({})).serverVersion}`);
} finally {
  await db?.end().catch(() => undefined);
  await temporal?.connection.close().catch(() => undefined);
  proxy.close(); proxy.closeAllConnections();
  for (const name of containers) try { docker("rm", "-f", name); } catch { /* never started */ }
  if (started) try { pgTool("pg_ctl", ["-D", path.join(root, "data"), "-m", "immediate", "-w", "stop"]); } catch { /* already stopped */ }
  await rm(root, { recursive: true, force: true });
}
if (failures.length) { console.error(`${failures.length} scenario(s) failed`); process.exit(1); }
