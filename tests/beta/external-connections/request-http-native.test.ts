/** Real Next route, product middleware and private 0046 SQL. Only signed identity provider, topology transport,
 * invite gate and DB handles are synthetic/local. The browser has no operator or provider operation. */
import {afterAll,beforeAll,describe,expect,it,vi} from "vitest";
import {randomUUID} from "node:crypto";
import {NextRequest} from "next/server";
import {tempDataDir} from "../../_support/data-dir";
tempDataDir("external-order-http-",{fast:true});process.env.ZENITH_STORE="file";
const fx=vi.hoisted(()=>({id:"",aal:"aal2",confirmed:true,live:true,factor:true,origin:"https://fixture.test",boot:vi.fn(),db:vi.fn(),topology:vi.fn()}));
vi.mock("@/lib/server/boot",()=>({ensureBoot:fx.boot}));
vi.mock("@/lib/beta/execution-ingress",()=>({executionIngress:()=>({origin:fx.origin,stage:"review"})}));
vi.mock("@/lib/supabase/env",async original=>({...await original<typeof import("@/lib/supabase/env")>(),isSupabaseConfigured:()=>true,SUPABASE_URL:"http://127.0.0.1:54321",SUPABASE_PUBLIC_KEY:"fixture"}));
vi.mock("@/lib/supabase/route",()=>({sessionUserFromRequest:async()=>fx.id?{id:fx.id,email:"operator@fixture.invalid",name:"Reviewer"}:null}));
vi.mock("@/lib/hosted/access/identity",()=>({verifyRequestIdentity:async()=>({subject:fx.id,email:"operator@fixture.invalid",emailVerified:fx.confirmed})}));
vi.mock("@supabase/ssr",()=>({createServerClient:()=>({auth:{getClaims:async()=>({data:{claims:{sub:fx.id,aal:fx.aal,exp:Date.now()/1000+600}}}),
  getUser:async()=>({data:{user:fx.live?{id:fx.id,email_confirmed_at:"2026-01-01",factors:fx.factor?[{factor_type:"totp",status:"verified"}]:[]}:null}})}})}));
vi.mock("@/lib/waitlist/enforcement",()=>({requireProductRequestAccess:async()=>{}}));
vi.mock("@/lib/controlplane/db/open",async orig=>({...await orig<typeof import("@/lib/controlplane/db/open")>(),platformDb:fx.db}));
vi.mock("@/lib/controlplane/db/repos/workflow-start-deploy-authority",async orig=>({...await orig<typeof import("@/lib/controlplane/db/repos/workflow-start-deploy-authority")>(),assertDefaultMcpProductTopology:fx.topology}));
vi.mock("@/lib/auth/mfa-policy",async orig=>({...await orig<typeof import("@/lib/auth/mfa-policy")>(),workspaceMfaControl:async()=>({privilegedActionsRequireAal2:true,requireForAllMutations:false,maxAgeSeconds:null})}));
import {openPlatformDb,type PlatformDbHandle} from "@/lib/controlplane/db";
import {resetDb} from "@/lib/db/store";import {route as wrapped} from "@/lib/server/context";
import * as api from "@/app/api/projects/[id]/external-connection-requests/route";
import {previewExternalConnectionOperatorReview,recordExternalConnectionOperatorReview} from "@/lib/beta/external-connections/requests/operator";
import {base,who,other,ops,installRequestFixture,nativeRef} from "./request.fixture";
const origin="https://fixture.test",path="/api/projects/portfolio/external-connection-requests",w=who.workspaceId,ctx={params:Promise.resolve({id:base.projectId})};
const input={environmentId:base.environmentId,serviceId:base.serviceId,profile:base.profile};
const bound=()=>({"x-zenith-workspace":w}),t=120_000;
const get=(v:string,extra="",headers:Record<string,string>={})=>api.GET(new NextRequest(origin+path+"?"+new URLSearchParams({...input,view:v})+extra,{headers:{...bound(),...headers}}),ctx);
const post=(b:unknown,h:Record<string,string>={},href=origin+path)=>api.POST(new NextRequest(href,{method:"POST",headers:{...bound(),origin,"content-type":"application/json",...h},body:typeof b==="string"?b:JSON.stringify(b)}),ctx);
let sql:PlatformDbHandle;
const gate=(v:string)=>vi.stubEnv("ZENITH_BETA_EXTERNAL_CONNECTION_REQUESTS",v);
const ledger=async()=>Number((await sql.query<{n:number}>("select count(*)::int n from zenith_external_review.history"))[0].n);
const cloudCounts=async()=>Promise.all(["zenith_execution.requests","public.beta_execution_config_bindings","platform.operations"].map(async table=>(await sql.query("select 1 from "+table)).length));
const body=async(key="DATABASE_URL")=>{
 const r=await get("proposal","&key="+key);expect(r.status).toBe(200);const data=await r.json();
 return {...input,operation:"submit",selectedKeys:[key],proposalToken:data.proposal.proposalToken,requestId:randomUUID()};
};
beforeAll(async()=>{gate("request");vi.stubEnv("ZENITH_PLATFORM_ORIGIN",origin);fx.id=who.actorId;
 sql=await openPlatformDb({kind:"pglite",migrate:false});await installRequestFixture(sql);fx.db.mockResolvedValue(sql);
 resetDb({workspaces:[{id:w,slug:"ws",name:"Workspace",createdAt:new Date(0).toISOString()}],members:
  [[who.actorId,"admin"],[other,"admin"],["reader","viewer"],["editor","editor"]].map(([id,role])=>({id,workspaceId:w,name:"Person",email:"operator@fixture.invalid",role:role as "admin"|"editor"|"viewer"}))});
},t);
afterAll(async()=>{await sql?.close();vi.unstubAllEnvs();});
describe("scoped external review orders: signed web → actual 0046 storage",()=>{
 it("requires a distinct current human, live session, exact origin and AAL2 for writes; methods cannot invoke the operator",async()=>{
  const ini=await body(),n=await ledger();for(const person of ["reader","editor","missing",""]){fx.id=person;expect((await post(ini)).status).toBe(404);}fx.id=who.actorId;
  fx.confirmed=false;expect((await post(ini)).status).toBe(404);fx.confirmed=true;fx.live=false;expect((await post(ini)).status).toBe(404);fx.live=true;
  fx.aal="aal1";let r=await post(ini);expect(r.status).toBe(403);expect(await r.json()).toEqual({ok:false,code:"verification_required"});fx.aal="aal2";
  fx.factor=false;expect((await post(ini)).status).toBe(403);fx.factor=true;
  const wrongHeaders:Record<string,string>[]=[{origin:""},{origin:"https://other.test"},{"sec-fetch-site":"cross-site"},{authorization:"Bearer fixture"},{"x-zenith-actor":"operator"},{"x-zenith-workspace":"other"}];for(const h of wrongHeaders)expect((await post(ini,h)).status).toBe(404);
  for(const extra of [{operation:"approve"},{actorId:who.actorId},{url:"https://other.test"},{secretRef:"vault:example"},{connect:true},{reviewed:true}])expect((await post({...ini,...extra})).status).toBe(400);
  expect((await get("status","&workspaceId="+w)).status).toBe(400);expect((await get("keys","&view=status")).status).toBe(400);
  expect((await post(JSON.stringify(ini).replace('"operation":"submit"','"operation":"submit","operation":"submit"'))).status).toBe(400);
  expect((await post({over:"x".repeat(3000)})).status).toBe(400);expect((await post(ini,{"content-type":"text/plain"})).status).toBe(400);
  expect((await post(ini,{},origin+path+"?actor=ops")).status).toBe(400);expect((await post(ini,{},origin+path+"-alternate")).status).toBe(404);
  const fake=vi.fn(async()=>({ok:true}));const wrong=wrapped({externalConnectionRecordWrite:true,workspaceRole:"admin",errorResponse:()=>new Response(null,{status:403})},fake);
  r=await wrong(new NextRequest(origin+"/api/projects/portfolio/settings",{method:"POST",headers:{origin}}),ctx);expect(r.status).toBe(403);expect(fake).not.toHaveBeenCalled();
  expect(await ledger()).toBe(n);expect(fx.boot).not.toHaveBeenCalled();expect(await cloudCounts()).toEqual([0,0,0]);
 },t);
 it("status/proposal is read-only; A→stale, exact idempotent submit/replay, owner withdrawal when filing is paused, no credential/grant",async()=>{
  const n=await ledger();expect((await (await get("keys")).json()).eligibleKeySets).toEqual([["DATABASE_URL"],["POSTGRES_URL"]]);
  const stale=await body();await sql.query("update public.projects set name=name where id=$1",[base.projectId]);expect((await post(stale)).status).toBe(409);
  const q=await body();gate("review");expect((await get("proposal","&key=DATABASE_URL")).status).toBe(409);expect((await post(q)).status).toBe(409);expect(await ledger()).toBe(n);
  gate("request");let r=await post(q);expect(r.status).toBe(200);const out=await r.json();
  expect(out).toMatchObject({view:"status",scope:{workspaceId:w,principalId:who.actorId,projectId:base.projectId},request:{state:"requested",requestId:q.requestId,canWithdraw:true,version:1,effect:"none"}});
  expect(JSON.stringify(out)).not.toMatch(/proposalToken|evidenceDigest|ciphertext|vault:|arn:|@/);
  expect((await (await post(q)).json()).request).toEqual(out.request);expect(await ledger()).toBe(n+1);
  const held=await (await get("status","&requestId="+q.requestId)).json();expect(held.request.requestId).toBe(q.requestId);
  fx.id=other;expect((await (await get("status","&requestId="+q.requestId)).json()).request.canWithdraw).toBe(false);
  const withdraw={...input,operation:"withdraw",requestId:q.requestId,expectedVersion:1};expect((await post(withdraw)).status).toBe(404);fx.id=who.actorId;
  gate("review");r=await post(withdraw);expect((await r.json()).request).toMatchObject({state:"withdrawn",canWithdraw:false,version:2});gate("request");
  expect((await (await post(q)).json()).request.state).toBe("withdrawn");expect((await post(withdraw)).status).toBe(409);
  expect((await (await get("status","&requestId="+randomUUID())).json()).request).toBeNull();expect(await ledger()).toBe(n+2);expect(await cloudCounts()).toEqual([0,0,0]);
 },t);
 it("projects complete key metadata plus absent 0042 as unqualified and permits a new order, never self-review or a public operator approval",async()=>{
  const key="DATABASE_URL",ref=nativeRef(key);
  await sql.query("update public.projects set data=jsonb_set(data,'{workingManifest,services,0,env}',$2::text::jsonb) where id=$1",[base.projectId,JSON.stringify([{key,secretRef:ref}])]);
  await sql.query("insert into public.secrets(workspace_id,ref,iv,auth_tag,ciphertext) values($1,$2,'dummy','dummy','NEVER_READ_FIXTURE')",[w,ref]);
  const probe=await get("proposal","&key="+key),pr=await probe.json();expect(pr.proposal).toMatchObject({setup:"metadata-missing",keyStates:[{key,state:"metadata-present"}]});expect(JSON.stringify(pr)).not.toContain("NEVER_READ_FIXTURE");
  const a=await body(),newRow=await post(a);expect(newRow.status).toBe(200);
  const op={...base,workspaceId:w,requestId:a.requestId,expectedVersion:1},opReq=()=>new NextRequest(origin+"/private-review-test",{method:"POST",headers:{origin}});
  vi.stubEnv("ZENITH_OPS_ADMIN_IDS",[who.actorId,ops].join(","));
  for(const id of [who.actorId,ops])await sql.query(`insert into zenith_external_review.reviewer_mandates(workspace_id,project_id,environment_id,service_id,profile,reviewer_id,version,enabled,valid_from,valid_until)
   values($1,$2,$3,$4,$5,$6,1,true,now()-interval '1 minute',now()+interval '1 hour')`,[w,base.projectId,base.environmentId,base.serviceId,base.profile,id]);
  expect(await previewExternalConnectionOperatorReview(sql,opReq(),op)).toMatchObject({ok:false});fx.id=ops;
  const p=await previewExternalConnectionOperatorReview(sql,opReq(),op);if(!p.ok)throw Error("independent review denied");
  expect(await recordExternalConnectionOperatorReview(sql,opReq(),{...op,operatorReviewToken:p.operatorReviewToken})).toMatchObject({ok:true,state:"operator-reviewed"});
  fx.id=who.actorId;const reviewed=await (await get("status","&requestId="+a.requestId)).json();expect(reviewed.request).toMatchObject({state:"operator-reviewed",canWithdraw:false});
  const diff=await body("POSTGRES_URL");const b=await post(diff);expect((await b.json()).request).toMatchObject({requestId:diff.requestId,selectedKeys:["POSTGRES_URL"],state:"requested"});expect(await cloudCounts()).toEqual([0,0,0]);
 },t);
});
