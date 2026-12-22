/**
 * Real product SQL against disposable in-memory PGlite. Concurrent requests
 * enter one embedded database, which serializes statements; the suite proves
 * outcome semantics and atomic rollback, not inter-session PostgreSQL timing.
 */
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { tempDataDir } from "../../_support/data-dir";

tempDataDir("zenith-reviewed-product-test-");
process.env.ZENITH_STORE = "postgres";
process.env.ZENITH_BETA_PROFILE = "aws-private";
const { HOLD_REVIEWED_DEPLOYMENT_RPC, holdReviewedAwsDeployment, writeReviewedDeployHold } = await import("@/lib/db/pg/reviewed-deployment");
const { loadSnapshot, loadedProductRowVersion, resetPgClient } = await import("@/lib/db/postgres-store");
const { runWithSnapshot } = await import("@/lib/db/request-snapshot");
const { reviewToken } = await import("@/lib/actions/defs/reviewed-deploy");

type Request = import("@/lib/db/pg/reviewed-deployment").ReviewedDeployHoldRequest;
const sql = (file: string) => readFileSync(new URL(`../../../supabase/migrations/${file}`, import.meta.url), "utf8");
const draft = {
  version: 1, services: [{id:"web",name:"web",kind:"web",source:{type:"image",image:"example.local/portfolio:1"},size:"small",replicas:1,port:3000,ownership:"managed",env:[]}],
  resources: [], routes: [], bindings: [],
};
const scope = { workspaceId: "demo-ws", projectId: "portfolio", environmentId: "beta" };
const ctx = { ...scope, actor: { type: "user" as const, id: "editor", name: "Editor" } };
const token = "a".repeat(64);
const request = (change?: Partial<Request>): Request => ({
  ...scope, actorId:"editor", reviewedToken:token, witness:{
    projectVersion:1, environmentVersion:1, connectionVersion:1,
    connectionId:"linked-aws", previousRevisionId:null, estimatedCostDeltaUsd:12.5,
  }, ...change,
});

let pg: PGlite;
let captured: Request[] = [];
const rows = async <T>(statement: string, parameters: unknown[] = []): Promise<T[]> => (await pg.query<T>(statement, parameters)).rows;
const sqlRpc = async (p: Request) =>
  (await rows<{ result: unknown }>(`select public.${HOLD_REVIEWED_DEPLOYMENT_RPC}($1::jsonb) as result`, [JSON.stringify(p)]))[0].result;
const reserve = (p: Request = request()) => writeReviewedDeployHold(p, sqlRpc);

/** Same query shape as PostgREST; every call terminates at the in-memory fixture. */
function storeClient(): SupabaseClient {
  const tables = new Set(["members","workspaces","invites","connections","projects","environments","revisions",
    "deployments","findings","navigator_runs","alert_rules","alert_events","alert_outbox","settings","workspace_versions"]);
  const get = (table: string) => {
    if (!tables.has(table)) throw new Error(`Unexpected fixture table: ${table}`);
    let filter = "", params: unknown[] = [];
    const query = {
      select() { return this; },
      in(column: string, values: string[]) {
        if (!["id","workspace_id","project_id"].includes(column)) throw new Error("Unexpected fixture scope.");
        filter = ` where ${column} = any($1::text[])`; params = [values]; return this;
      },
      eq(column: string, value: string) { return this.in(column, [value]); },
      maybeSingle: async () => ({ data: (await rows(`select * from public.${table}${filter}`, params))[0] ?? null, error: null }),
      then<T>(resolve: (response: {data: unknown[]; error: null}) => T) {
        return rows(`select * from public.${table}${filter}`, params).then(data => resolve({data,error:null}));
      },
    };
    return query;
  };
  return { from: get, async rpc(name: string, args: { p_request: Request }) {
    if (name === "zenith_cancel_reviewed_hold") return { data: await cancel(args.p_request as unknown as Record<string, unknown>),error:null };
    expect(name).toBe(HOLD_REVIEWED_DEPLOYMENT_RPC);
    captured.push(args.p_request);
    return {data: await sqlRpc(args.p_request), error:null};
  } } as unknown as SupabaseClient;
}

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec("create role service_role nologin; create role anon nologin; create role authenticated nologin;");
  await pg.exec(sql("0001_system_of_record.sql"));
  await pg.exec(sql("0027_product_flush_atomic.sql"));
  await pg.exec(sql("0032_reviewed_deployment_outbox.sql"));
  await pg.exec(sql("0032_reviewed_deployment_outbox.sql"));
  await pg.exec(sql("0034_cancel_reviewed_hold.sql"));
  await pg.exec(sql("0034_cancel_reviewed_hold.sql"));
  await pg.exec(sql("0035_held_manifest_preflight.sql"));
  await pg.exec(sql("0035_held_manifest_preflight.sql"));
});
afterAll(async () => { resetPgClient(); await pg.close(); });

beforeEach(async () => {
  captured = [];
  await pg.exec(`truncate public.workspaces, public.members, public.connections, public.projects, public.environments, public.revisions,
    public.revision_manifests, public.deployments, public.reviewed_deployment_outbox, public.workspace_versions cascade;
    insert into public.workspaces (id, workspace_id, slug, name) values ('demo-ws', 'demo-ws', 'demo-ws', 'Demo');
    insert into public.members (id, workspace_id, email, role, data) values
      ('editor', 'demo-ws', 'editor@example.test', 'editor', '{"name":"Editor"}'), ('admin', 'demo-ws', 'admin@example.test', 'admin', '{}');
    insert into public.connections (id, workspace_id, provider, status, data) values
      ('linked-aws', 'demo-ws', 'aws', 'healthy', '{"platformConnectionId":"local-link","label":"AWS","region":"us-east-1"}');
  `);
  await pg.query("insert into public.projects (id, workspace_id, slug, name, data) values ('portfolio','demo-ws','portfolio','Portfolio',$1)",
    [JSON.stringify({ workingManifest:draft, origin:{type:"blank"} })]);
  await pg.exec(`insert into public.environments (id, workspace_id, project_id, class, connection_id, data)
    values ('beta', 'demo-ws', 'portfolio', 'staging', 'linked-aws',
    '{"name":"Beta","managementMode":"zenith_managed","policies":{"approvalRequired":true,"allowStatefulDeletion":false},"region":"us-east-1","baseDomain":"example.test"}')`);
});
async function addOtherTargets() {
  await pg.exec(`insert into public.connections (id, workspace_id, provider, status, data) values
    ('alternate-aws', 'demo-ws', 'aws', 'healthy', '{"platformConnectionId":"alternate-link","label":"Another AWS account","region":"us-east-1"}'),
    ('managed-target', 'demo-ws', 'zenith', 'healthy', '{"label":"Zenith Managed","region":"us-east-1"}')`);
}

const tableCounts = async () => (await rows<{ revisions: number; manifests: number; runs: number; outbox: number }>(
  `select (select count(*)::int from public.revisions) as revisions, (select count(*)::int from public.revision_manifests) as manifests,
          (select count(*)::int from public.deployments) as runs, (select count(*)::int from public.reviewed_deployment_outbox) as outbox`
))[0];

describe("product reviewed deployment transaction (held)", () => {
  it("restricts the RPC to the server role and writes one complete held command, not a dispatch", async () => {
    const signature = "public.zenith_hold_reviewed_deployment(jsonb)";
    const [privileges] = await rows<{ anon:boolean; signedIn:boolean; service:boolean; direct:boolean }>(
      `select has_function_privilege('anon', $1, 'EXECUTE') as anon,
       has_function_privilege('authenticated', $1, 'EXECUTE') as "signedIn",
       has_function_privilege('service_role', $1, 'EXECUTE') as service,
       has_table_privilege('service_role', 'public.reviewed_deployment_outbox', 'UPDATE') as direct`, [signature]);
    expect(privileges).toEqual({ anon:false, signedIn:false, service:true, direct:false });

    await pg.exec("set role service_role");
    const outcome = await reserve().finally(() => pg.exec("reset role"));
    expect(outcome).toMatchObject({ outcome:"held", state:"held", replayed:false, revisionNumber:1 });
    if (outcome.outcome !== "held") return;
    expect(await tableCounts()).toEqual({ revisions:1, manifests:1, runs:1, outbox:1 });
    expect(await rows("select active_deployment_id, deployed_revision_id, version::int from public.environments")).toEqual([
      { active_deployment_id:outcome.deploymentId, deployed_revision_id:null, version:2 },
    ]);
    expect(await rows("select revision_id, manifest from public.revision_manifests")).toEqual([{ revision_id:outcome.revisionId, manifest:draft }]);
    expect((await rows<{data:object; status:string}>("select data,status from public.deployments"))[0]).toMatchObject({
      status:"planning", data:{executor:"workflow",guidedReviewHeld:true, actor:{id:"editor",name:"Editor"},
        steps:[],outputs:[],estCostDeltaUsd:12.5},
    });
    expect((await rows<{data:object}>("select data from public.deployments"))[0].data).not.toHaveProperty("operationId");
    expect(await rows("select state, requires_approval, requested_by, platform_connection_id from public.reviewed_deployment_outbox")).toEqual([
      {state:"held",requires_approval:true,requested_by:"editor",platform_connection_id:"local-link"},
    ]);
    expect(await rows("select version::int, touched_projects from public.workspace_versions")).toEqual([{version:1,touched_projects:["portfolio"]}]);
  });

  it("does not substitute another AWS or Zenith Managed connection for the reviewed customer target", async () => {
    await addOtherTargets();
    const witness = request().witness!;

    for (const connectionId of ["alternate-aws", "managed-target"]) {
      expect(await reserve(request({ witness: { ...witness, connectionId } }))).toEqual({ outcome: "stale_review" });
    }

    // Even a fresh review of the same selected connection must stop when it is
    // disconnected. The other targets are healthy in the same workspace and region.
    await pg.exec("update public.connections set status='disconnected', version=2 where id='linked-aws'");
    expect(await reserve(request({ witness: { ...witness, connectionVersion: 2 } }))).toEqual({ outcome: "target_unavailable" });
    expect(await tableCounts()).toEqual({ revisions: 0, manifests: 0, runs: 0, outbox: 0 });
    expect(await rows("select connection_id, active_deployment_id from public.environments")).toEqual([
      { connection_id: "linked-aws", active_deployment_id: null },
    ]);
  });

  it("replays the original held receipt without moving it to a newly selected connection", async () => {
    await addOtherTargets();
    const original = await reserve();
    expect(original).toMatchObject({ outcome: "held", replayed: false });

    // Simulate changed product state, not a request to dispatch or move a workload.
    await pg.exec("update public.environments set connection_id='alternate-aws', version=version+1 where id='beta'");
    expect(await reserve(request({ witness: null }))).toEqual({ ...original, replayed: true });
    expect(await reserve(request({ reviewedToken: "c".repeat(64), witness: {
      ...request().witness!, connectionId: "alternate-aws", environmentVersion: 3,
    } }))).toEqual({ outcome: "environment_busy" });

    expect(await rows("select state, connection_id, platform_connection_id from public.reviewed_deployment_outbox")).toEqual([
      { state: "held", connection_id: "linked-aws", platform_connection_id: "local-link" },
    ]);
    expect(await tableCounts()).toEqual({ revisions: 1, manifests: 1, runs: 1, outbox: 1 });
  });

  it("converges on one receipt for concurrent duplicate confirmations", async () => {
    const repeated = await Promise.all([reserve(),reserve(),reserve()]);
    expect(repeated.filter(r => r.outcome === "held" && !r.replayed)).toHaveLength(1);
    expect(repeated.filter(r => r.outcome === "held" && r.replayed)).toHaveLength(2);
    const runs = repeated.flatMap(r => r.outcome === "held" ? [r.deploymentId] : []);
    expect(new Set(runs).size).toBe(1);
    expect(await tableCounts()).toEqual({ revisions:1, manifests:1, runs:1, outbox:1 });
  });

  it("admits no second writer for the same environment when distinct reviews arrive together", async () => {
    const competing = request({ reviewedToken:"b".repeat(64), actorId:"admin" });
    expect((await Promise.all([reserve(),reserve(competing)])).map(r => r.outcome).sort()).toEqual(["environment_busy","held"]);
    // A stale display projection must not release a held command.
    await pg.exec("update public.environments set active_deployment_id=null, version=version+1 where id='beta'");
    expect(await reserve(competing)).toEqual({outcome:"environment_busy"});
    expect(await tableCounts()).toEqual({ revisions:1, manifests:1, runs:1, outbox:1 });
  });

  it("allocates monotonic revision numbers for different environments of one project", async () => {
    await pg.exec(`insert into public.environments (id,workspace_id,project_id,class,connection_id,data)
      select 'other',workspace_id,project_id,class,connection_id,data from public.environments where id='beta'`);
    const results = await Promise.all([reserve(), reserve(request({environmentId:"other",reviewedToken:"b".repeat(64)}))]);
    expect(results.flatMap(r => r.outcome === "held" ? [r.revisionNumber] : []).sort()).toEqual([1,2]);
    expect(await tableCounts()).toEqual({ revisions:2, manifests:2, runs:2, outbox:2 });
  });

  it("recovers the exact persisted identity after losing the response and changing the draft", async () => {
    let committed: unknown;
    const missing = await writeReviewedDeployHold(request(), async payload => {
      committed = await sqlRpc(payload);
      throw new Error("fixture: response was lost after commit");
    });
    expect(missing).toEqual({outcome:"unconfirmed"});
    await pg.exec("update public.projects set version=version+1, data=data || '{\"draftEdited\":true}' where id='portfolio'");
    expect(await reserve(request({witness:null}))).toEqual({...committed as object,replayed:true});
    expect(await reserve(request({actorId:"admin",witness:null}))).toEqual({outcome:"environment_busy"});
    expect(await tableCounts()).toEqual({ revisions:1, manifests:1, runs:1, outbox:1 });
  });

  it.each([
    ["draft", "update public.projects set version=version+1, data=jsonb_set(data, '{workingManifest,services,0,port}', '8080')"],
    ["serving revision", "update public.environments set deployed_revision_id='moved', version=version+1"],
    ["policy", "update public.environments set data=jsonb_set(data, '{policies,approvalRequired}', 'false'), version=version+1"],
    ["connection", "update public.connections set status='disconnected', version=version+1"],
  ])("rejects a previously reviewed %s once another transaction changes it", async (_name, update) => {
    await pg.exec(update);
    expect(await reserve()).toEqual({outcome:"stale_review"});
    expect(await tableCounts()).toEqual({ revisions:0, manifests:0, runs:0, outbox:0 });
  });

  it("rechecks current member authority and requires a live usable product target", async () => {
    await pg.exec("update public.members set role='viewer' where id='editor'");
    expect(await reserve()).toEqual({outcome:"denied"});
    await pg.exec("update public.members set role='editor' where id='editor'; update public.connections set status='disconnected', version=2;");
    expect(await reserve(request({witness:{...request().witness!, connectionVersion:2}}))).toEqual({outcome:"target_unavailable"});
    expect(await reserve(request({witness:null}))).toEqual({outcome:"stale_review"});
    expect(await tableCounts()).toEqual({ revisions:0, manifests:0, runs:0, outbox:0 });
  });

  it("rolls back prior writes and the busy marker if a later ledger write fails", async () => {
    await pg.exec(`create function public.test_refuse_outbox() returns trigger language plpgsql as $$
      begin raise exception 'synthetic outbox storage error'; end $$;
      create trigger test_refuse_outbox before insert on public.reviewed_deployment_outbox
      for each row execute function public.test_refuse_outbox();`);
    try {
      expect(await reserve()).toEqual({outcome:"unconfirmed"});
      expect(await tableCounts()).toEqual({ revisions:0, manifests:0, runs:0, outbox:0 });
      expect(await rows("select active_deployment_id, version::int from public.environments")).toEqual([{active_deployment_id:null,version:1}]);
      expect(await rows("select 1 from public.workspace_versions")).toEqual([]);
    } finally {
      await pg.exec("drop trigger test_refuse_outbox on public.reviewed_deployment_outbox; drop function public.test_refuse_outbox();");
    }
    expect(await reserve()).toMatchObject({outcome:"held",replayed:false});
  });

  it("does not allow the ordinary product flush to overwrite the new lease from an older snapshot", async () => {
    const result = await reserve();
    expect(result.outcome).toBe("held");
    const writes = [{ table:"environments", key:{id:"beta"}, baseline:1, row:{active_deployment_id:null, version:2} }];
    await expect(pg.query("select public.zenith_product_flush($1::jsonb, '[]'::jsonb)", [JSON.stringify(writes)]))
      .rejects.toMatchObject({code:"PZ409"});
    expect((await rows<{active_deployment_id:string}>("select active_deployment_id from public.environments"))[0].active_deployment_id)
      .toBe(result.outcome === "held" ? result.deploymentId : "");
  });

  it("builds a server-side product snapshot witness and refuses to reserve from unsaved changes", async () => {
    const client = storeClient();
    resetPgClient(client);
    const first = await loadSnapshot(client, { id:"editor", email:"editor@example.test" });
    const checked = await runWithSnapshot(first, async () => {
      expect(loadedProductRowVersion("projects","portfolio","demo-ws")).toBe(1);
      first.data.projects[0].workingManifest.services[0].port = 8000;
      expect(loadedProductRowVersion("projects","portfolio","demo-ws")).toBeUndefined();
      const notPersisted = reviewToken(first.data.projects[0], first.data.environments[0]);
      return holdReviewedAwsDeployment(ctx, notPersisted, 12.5);
    });
    expect(checked.outcome).toBe("stale_review");
    expect(captured[0].witness).toBeNull();
    const fresh = await loadSnapshot(client, { id:"editor", email:"editor@example.test" });
    const held = await runWithSnapshot(fresh, () => holdReviewedAwsDeployment(ctx,
      reviewToken(fresh.data.projects[0], fresh.data.environments[0]), 12.5));
    expect(held).toMatchObject({outcome:"held",replayed:false});
    expect(captured[1]).toMatchObject({ actorId:"editor",witness:{ projectVersion:1,environmentVersion:1,connectionVersion:1 } });
    expect(captured[1]).not.toHaveProperty("manifest");
  });
});

// Exercise the registered action and bridge exports from scoped product
// snapshots. PostgREST transport is substituted; every RPC below runs real SQL.
const cancel = async (input: Record<string,unknown>) => (await rows<{result:Record<string,unknown>}>(
  "select public.zenith_cancel_reviewed_hold($1::jsonb) as result", [JSON.stringify(input)]))[0].result;

describe("held reservation action and pre-dispatch cancellation", () => {
  it("uses the real plan/execute entrypoints, releases only a held writer and never dispatches", async () => {
    const {getAction} = await import("@/lib/actions/core");
    await import("@/lib/actions/defs/reserve-reviewed");
    const action = getAction("deploy.reserveReviewed"), stop = getAction("deploy.cancel");
    const client = storeClient(); resetPgClient(client);
    const fresh = async <T>(fn:()=>Promise<T>|T) => runWithSnapshot(await loadSnapshot(client,{id:"editor",email:"editor@example.test"}),fn);
    const input = {projectId:scope.projectId,environmentId:scope.environmentId};
    const prior = process.env.ZENITH_REVIEWED_HOLDS;
    try {
      delete process.env.ZENITH_REVIEWED_HOLDS;
      await expect(fresh(()=>action.plan(ctx,input))).rejects.toThrow(/not enabled/);
      process.env.ZENITH_REVIEWED_HOLDS="1";
      const plan = await fresh(()=>action.plan(ctx,input));
      expect(plan.blocked).toBeUndefined(); expect(plan.reviewedDeployment?.token).toMatch(/^[a-f0-9]{64}$/);
      const token = plan.reviewedDeployment!.token;
      const heldInput = {...input,reviewedToken:token};
      expect(await fresh(()=>action.execute(ctx,input))).toMatchObject({ok:false});
      const held = await fresh(()=>action.execute(ctx,heldInput));
      expect(held).toMatchObject({ok:true,data:{outcome:"held",replayed:false}});
      expect(await fresh(()=>action.execute(ctx,heldInput))).toMatchObject({ok:true,data:{outcome:"held",replayed:true}});
      // The ordinary Apply stays closed. A reservation is not an alternate workflow start.
      expect(await fresh(()=>getAction("deploy.apply").execute(ctx,heldInput))).toMatchObject({ok:false});
      const {deploymentId} = held.data as {deploymentId:string};
      expect(await fresh(()=>stop.plan(ctx,{deploymentId}))).toMatchObject({summary:"Cancel the held reservation."});
      expect(await fresh(()=>stop.execute(ctx,{deploymentId}))).toMatchObject({ok:true,data:{status:"cancelled",replayed:false}});
      expect(await fresh(()=>stop.execute(ctx,{deploymentId}))).toMatchObject({ok:true,data:{status:"cancelled",replayed:true}});
      expect(await fresh(()=>action.execute(ctx,heldInput))).toMatchObject({ok:false,data:{status:"cancelled",deploymentId}});
      expect(await rows("select status, data ? 'operationId' as dispatched from public.deployments")).toEqual([{status:"cancelled",dispatched:false}]);
      expect(await rows("select active_deployment_id,deployed_revision_id from public.environments")).toEqual([{active_deployment_id:null,deployed_revision_id:null}]);
      expect(await tableCounts()).toEqual({revisions:1,manifests:1,runs:1,outbox:1});
    } finally { if(prior === undefined) delete process.env.ZENITH_REVIEWED_HOLDS; else process.env.ZENITH_REVIEWED_HOLDS=prior; }
  });

  it("requires the requesting editor or a current workspace admin and an exact scope", async () => {
    const h = await reserve(); if(h.outcome !== "held") throw Error("fixture hold failed");
    const input = {...scope,actorId:"editor",deploymentId:h.deploymentId,revisionId:h.revisionId};
    await pg.exec("insert into public.members(id,workspace_id,email,role,data) values('peer','demo-ws','peer@example.test','editor','{}')");
    for (const wrong of [{workspaceId:"foreign"},{environmentId:"wrong"},{projectId:"wrong"},{revisionId:"other"},{actorId:"peer"},{actorId:"missing"}])
      expect(await cancel({...input,...wrong})).toEqual({outcome:"denied"});
    await pg.exec("update public.members set role='viewer' where id='editor'");
    expect(await cancel(input)).toEqual({outcome:"denied"});
    expect(await cancel({...input,actorId:"admin"})).toMatchObject({outcome:"cancelled"});
    expect(await rows("select cancelled_by from public.reviewed_deployment_outbox")).toEqual([{cancelled_by:"admin"}]);
  });

  it.each([
    ["operation evidence","update public.deployments set data=data || '{\"operationId\":\"op\"}'"],
    ["uncertain outcome","update public.deployments set data=data || '{\"unknownOutcome\":true}'"],
    ["running projection","update public.deployments set status='applying'"],
    ["different environment lease","update public.environments set active_deployment_id='new-writer'"],
    ["different serving revision","update public.environments set deployed_revision_id='other'"],
  ])("preserves capacity if there is %s",async(_name,change)=>{
    const h=await reserve(); if(h.outcome!=="held") throw Error("fixture hold failed");
    await pg.exec(change);
    expect(await cancel({...scope,actorId:"admin",deploymentId:h.deploymentId,revisionId:h.revisionId})).toEqual({outcome:"reconciliation_required"});
    expect(await rows("select state,cancelled_at from public.reviewed_deployment_outbox")).toEqual([{state:"held",cancelled_at:null}]);
  });

  it("refuses cold execution evidence and fences new execution events on held or cancelled receipts",async()=>{
    const h=await reserve(); if(h.outcome!=="held") throw Error("fixture hold failed");
    const stop={...scope,actorId:"editor",deploymentId:h.deploymentId,revisionId:h.revisionId};
    const writeEvent=()=>pg.query("insert into public.deployment_events(workspace_id,deployment_id,seq,body) values ('demo-ws',$1,1,'{}')",[h.deploymentId]);
    await expect(writeEvent()).rejects.toMatchObject({code:"23514"});
    // Seed history from *before* this migration existed: application roles
    // cannot disable this trigger. Re-enable it before exercising production RPCs.
    await pg.exec("alter table public.deployment_events disable trigger zenith_guard_held_execution_events");
    try { await writeEvent(); } finally { await pg.exec("alter table public.deployment_events enable trigger zenith_guard_held_execution_events"); }
    expect(await cancel(stop)).toEqual({outcome:"reconciliation_required"});
    expect(await rows("select state from public.reviewed_deployment_outbox")).toEqual([{state:"held"}]);
  });

  it("replaying a cancellation cannot release the writer of the next genuine review",async()=>{
    const h=await reserve(); if(h.outcome!=="held") throw Error("fixture hold failed");
    const old={...scope,actorId:"editor",deploymentId:h.deploymentId,revisionId:h.revisionId};
    expect(await cancel(old)).toMatchObject({outcome:"cancelled",replayed:false});
    const newer=await reserve(request({reviewedToken:"e".repeat(64),witness:{...request().witness!,environmentVersion:3}}));
    if(newer.outcome!=="held") throw Error("fixture replacement failed");
    expect(await cancel(old)).toMatchObject({outcome:"cancelled",replayed:true});
    expect(await rows("select active_deployment_id from public.environments")).toEqual([{active_deployment_id:newer.deploymentId}]);
  });

  it("restricts cancellation to server authority, with no table write granted",async()=>{
    const [p]=await rows("select has_function_privilege('anon','public.zenith_cancel_reviewed_hold(jsonb)','execute') as anon,has_function_privilege('authenticated','public.zenith_cancel_reviewed_hold(jsonb)','execute') as member,has_function_privilege('service_role','public.zenith_cancel_reviewed_hold(jsonb)','execute') as service,has_table_privilege('service_role','public.reviewed_deployment_outbox','UPDATE') as direct");
    expect(p).toEqual({anon:false,member:false,service:true,direct:false});
  });
});

const preflight = async (action: string, request: Record<string, unknown>) =>
  (await rows<{result: {outcome: string; deploymentId?: string; attempt?: number; replayed?: boolean; evidence?: Record<string, unknown>}}>(
    "select public.zenith_held_manifest_preflight($1,$2::jsonb) as result", [action,JSON.stringify(request)]))[0].result;
const reader = {workspaceId:"demo-ws",workerId:"review-fixture-a"};
describe("capability-free manifest validation worker", () => {
  it("runs the actual --once process through loopback RPC to SQL, with no provider, changes or secrets in its receipt", async () => {
    const {createServer}=await import("node:http");
    const {execFile}=await import("node:child_process");
    const {promisify}=await import("node:util");
    const {fileURLToPath}=await import("node:url");
    const held=await reserve();
    expect(held.outcome).toBe("held");
    const calls: string[]=[];
    const server=createServer(async(req,res)=>{
      try {
        if(req.method!=="POST" || req.url!=="/rest/v1/rpc/zenith_held_manifest_preflight" ||
          req.headers.authorization!=="Bearer disposable-test-token") throw Error("unexpected request");
        let body=""; for await (const bytes of req) body+=bytes.toString();
        const {p_action,p_request}=JSON.parse(body);
        calls.push(p_action);
        res.setHeader("content-type","application/json");
        res.end(JSON.stringify(await preflight(p_action,p_request)));
      } catch { res.writeHead(400); res.end(); }
    });
    await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
    try {
      const address=server.address(); if(!address || typeof address==="string") throw Error("Fixture has no loopback port.");
      const cli=fileURLToPath(new URL("../../../scripts/ops/held-manifest-preflight.mjs",import.meta.url));
      const {stdout}=await promisify(execFile)(process.execPath,[cli,"--once"], {env:{ ...process.env,
        ZENITH_REVIEWED_HOLDS:"1",ZENITH_BETA_PROFILE:"aws-private",SUPABASE_URL:"http://127.0.0.1:"+address.port,
        SUPABASE_SERVICE_ROLE_KEY:"disposable-test-token",ZENITH_PREFLIGHT_WORKSPACE:"demo-ws",
        NO_PROXY:"127.0.0.1",no_proxy:"127.0.0.1",
      }});
      expect(JSON.parse(stdout)).toEqual({stage:"held-manifest-preflight",outcome:"validated",dispatch:false});
      expect(calls).toEqual(["claim","finish"]);
      expect(await rows("select state,result from public.held_manifest_preflights")).toEqual([
        {state:"validated",result:{services:1,resources:0,reason:"snapshot_shape"}}]);
      expect(await rows("select state from public.reviewed_deployment_outbox")).toEqual([{state:"held"}]);
      expect(await rows("select status,data->'steps' as steps from public.deployments")).toEqual([{status:"planning",steps:[]}]);
      expect(await rows("select deployed_revision_id as serving from public.environments")).toEqual([{serving:null}]);
    } finally { await new Promise<void>((resolve)=>server.close(()=>resolve())); }
  });

  it("fences stale leases and foreign workspaces, retries lost leases, and replays only the identical completed lease",async()=>{
    await reserve();
    const a=await preflight("claim",reader);
    expect(a).toMatchObject({outcome:"claimed",attempt:1});
    expect(await preflight("claim",{...reader,workspaceId:"foreign"})).toEqual({outcome:"idle"});
    expect(await preflight("claim",{...reader,workerId:"b"})).toEqual({outcome:"idle"});
    const finish=(workerId:string,attempt:number,workspaceId=reader.workspaceId)=>preflight("finish",{workerId,workspaceId,attempt,deploymentId:a.deploymentId});
    expect(await finish("b",1)).toEqual({outcome:"not_owned"});
    await pg.exec("update public.held_manifest_preflights set lease_until=clock_timestamp()-interval '1 second'");
    expect(await finish(reader.workerId,1)).toEqual({outcome:"not_owned"});
    const second=await preflight("claim",{...reader,workerId:"b"}); expect(second).toMatchObject({outcome:"claimed",attempt:2,deploymentId:a.deploymentId});
    expect(await finish(reader.workerId,1)).toEqual({outcome:"not_owned"});
    expect(await finish("b",2,"foreign")).toEqual({outcome:"not_owned"});
    expect(await finish("b",2)).toMatchObject({outcome:"validated",replayed:false,evidence:{services:1}});
    expect(await finish("b",2)).toMatchObject({outcome:"validated",replayed:true});
    expect(await preflight("claim",reader)).toEqual({outcome:"idle"});
  });

  it("cancellation wins over a validation lease and no late worker releases or promotes anything",async()=>{
    const hold=await reserve(); if(hold.outcome!=="held") throw Error("expected hold");
    const a=await preflight("claim",reader); expect(a.outcome).toBe("claimed");
    expect(await cancel({...scope,actorId:"editor",deploymentId:hold.deploymentId,revisionId:hold.revisionId})).toMatchObject({outcome:"cancelled"});
    expect(await preflight("finish",{...reader,attempt:a.attempt,deploymentId:a.deploymentId})).toEqual({outcome:"not_owned"});
    expect(await preflight("claim",reader)).toEqual({outcome:"idle"});
    expect(await rows("select state from public.held_manifest_preflights")).toEqual([{state:"cancelled"}]);
    expect(await rows("select deployed_revision_id as serving,active_deployment_id as writer from public.environments")).toEqual([{serving:null,writer:null}]);
  });

  it("exhausts abandoned leases after three attempts without declaring deployment or validation success",async()=>{
    await reserve(); let id:string|undefined;
    for(let attempt=1;attempt<=3;attempt++){
      const a=await preflight("claim",reader); id=a.deploymentId; expect(a).toMatchObject({outcome:"claimed",attempt});
      await pg.exec("update public.held_manifest_preflights set lease_until=clock_timestamp()-interval '1 second'");
    }
    expect(await preflight("claim",reader)).toEqual({outcome:"retry_limit"});
    expect(await preflight("finish",{...reader,attempt:3,deploymentId:id})).toEqual({outcome:"not_owned"});
    expect(await preflight("claim",reader)).toEqual({outcome:"idle"});
    expect(await rows("select state,result from public.held_manifest_preflights")).toEqual([{state:"needs_review",result:{reason:"retry_limit"}}]);
  });
  it("fails closed on an invalid pinned snapshot and on client/anon RPC access",async()=>{
    await reserve(); const a=await preflight("claim",reader);
    await pg.exec("update public.revision_manifests set manifest='{}'");
    expect(await preflight("finish",{...reader,deploymentId:a.deploymentId,attempt:a.attempt})).toMatchObject({outcome:"needs_review",evidence:{reason:"snapshot_or_scope"}});
    expect(await rows("select has_function_privilege('authenticated','public.zenith_held_manifest_preflight(text,jsonb)','execute') as rpc, has_table_privilege('anon','public.held_manifest_preflights','SELECT') as direct")).toEqual([{rpc:false,direct:false}]);
  });
});
