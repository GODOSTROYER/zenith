/** Independent product-boundary rehearsal. Two actual per-workspace GitHub bindings
 * authorize the same private fixture repo, but never one another's draft or AWS
 * deployment. No network, Temporal, real credentials or cloud calls are permitted.
 * This first section proves the shipped explicit *hold*, not hosted readiness. */
import {afterAll,afterEach,beforeAll,beforeEach,expect,vi} from "vitest";
import type {PlatformDbHandle} from "@/lib/controlplane/db";
import type {GithubImmutableSourceDeps} from "@/lib/sources/github/runtime";
import type {SourceInspection} from "@/lib/sources/github/inspect";
import {emptyManifest} from "@/lib/domain/types";
import {tempDataDir} from "../../_support/data-dir";
import {gzip,writeTar} from "../../_support/tar";
import {api,INSTALL_TOKEN,json,keys} from "../../sources/fixtures";
tempDataDir("zenith-beta-two-mode-gate-",{fast:true});process.env.ZENITH_STORE="file";
const hoisted=vi.hoisted(()=>({id:"",invited:new Set<string>(),sql:undefined as PlatformDbHandle|undefined,github:undefined as Pick<GithubImmutableSourceDeps,"env"|"fetchImpl">|undefined}));
export const state=hoisted;
function person(id:string){return {id,name:id,email:id+"@fixture.invalid"};}
vi.mock("@/lib/server/boot",()=>({ensureBoot:async()=>{}}));
vi.mock("@/lib/supabase/env",async original=>({...await original<typeof import("@/lib/supabase/env")>(),SUPABASE_URL:"http://local-auth.test",SUPABASE_PUBLIC_KEY:"fixture-public",isSupabaseConfigured:()=>true}));
vi.mock("@supabase/ssr",()=>({createServerClient:()=>({auth:{getClaims:async()=>({data:{claims:{sub:hoisted.id,aal:"aal2",exp:Date.now()/1000+600,amr:[{method:"totp",timestamp:Date.now()/1000}]}},error:null}),getUser:async()=>({data:{user:{...person(hoisted.id),email_confirmed_at:new Date(0).toISOString(),factors:[{factor_type:"totp",status:"verified"}]}},error:null})}})}));
vi.mock("@/lib/supabase/route",()=>({sessionUserFromRequest:async()=>person(hoisted.id)}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({auth:{admin:{getUserById:async(id:string)=>({data:{user:{...person(id),created_at:new Date(0).toISOString(),email_confirmed_at:new Date(0).toISOString()}},error:null})}}})}));
vi.mock("@/lib/waitlist/repository",()=>({waitlistRepository:async()=>({admitted:async(email:string)=>hoisted.invited.has(email)})}));
vi.mock("@/lib/hosted/access/identity",()=>({verifyRequestIdentity:async()=>({subject:hoisted.id,email:person(hoisted.id).email,emailVerified:true})}));
vi.mock("@/lib/controlplane/db/open",async original=>({...await original<typeof import("@/lib/controlplane/db/open")>(),platformDb:async()=>hoisted.sql!}));
// ONLY replace the external GitHub transport. Source parsing, scope, archive and
// context checks execute the same factory as the shipping system.addService route.
vi.mock("@/lib/sources/github/inspect",async original=>{const real=await original<typeof import("@/lib/sources/github/inspect")>();return {...real,createGithubSourceInspector:(d:Parameters<typeof real.createGithubSourceInspector>[0])=>real.createGithubSourceInspector({...d,...hoisted.github})};});

export const {NextRequest}=await import("next/server");
const {localGateDb}=await import("./held-intake.fixture");
export const {db,resetDb}=await import("@/lib/db/store");
export const {createGithubSourceStore}=await import("@/lib/sources/github/store");
const {captureGithubWebhookFence}=await import("@/lib/sources/github/webhook-store");
const {createGithubSourceInspector}=await import("@/lib/sources/github/inspect");
const {POST:attach}=await import("@/app/api/platform/v1/github/project-source/route");
const {GET:rehearsalGet,POST:rehearsalPost}=await import("@/app/api/beta/release-rehearsal/route");
const {POST:action}=await import("@/app/api/actions/[actionId]/route");
export const {v1View}=await import("@/lib/resources/upgrade");
const {serviceNameFor}=await import("@/lib/view/setup-github");
const {reviewToken}=await import("@/lib/actions/defs/reviewed-deploy");
await import("@/lib/actions/defs/project");await import("@/lib/actions/defs/system/services");await import("@/lib/actions/defs/deploy");

export const origin="https://beta.fixture.test", repo="acme/app",sha="9".repeat(40),createdAt=new Date(0).toISOString();
export const lanes=(["customer-owned","zenith-managed"] as const).map((kind,i)=>({kind,w:"scope-"+i,p:"portfolio-"+i,e:"staging-"+i,actor:"owner-"+i,viewer:"viewer-"+i,c:"connection-"+i}));
export type Lane=(typeof lanes)[number];
const originalFiles:Record<string,string>={"Dockerfile":'FROM node:22-alpine\nWORKDIR /app\nCOPY . .\nEXPOSE 8080\nCMD ["node","server.js"]\n',"package.json":JSON.stringify({name:"example-web",scripts:{start:"node server.js"},dependencies:{express:"4.0.0"}}),"server.js":"// Inert fixture file; never executed by this suite.\n"};
export let fixtureArchive:Buffer=Buffer.alloc(0);
export let fixtureWebBinary:Buffer|undefined;
type TreeFiles=Record<string,string|Buffer>;
const history=new Map<string,{files:TreeFiles;archive:Buffer}>();
let tip=sha;
const archived=(files:TreeFiles)=>gzip(writeTar(Object.entries(files).map(([name,bytes])=>({path:"fixture-root/"+name,bytes:Buffer.from(bytes),mode:name==="app"?0o755:0o644}))));
/** Change only the fixture's GitHub leaf. No write to the product/source/witness store. */
export function switchFixtureRepo(files:TreeFiles,release:"B"|"C"="B"){
 const prior=release==="B"?sha:"8".repeat(40),commitSha=(release==="B"?"8":"7").repeat(40);if(process.env.NODE_ENV!=="test"||!Buffer.isBuffer(files.app))throw Error("Expected a test-owned immutable executable.");
 const archive=archived(files),old=history.get(commitSha);
 if(old){
  if(tip!==commitSha||!old.archive.equals(archive))throw Error("Immutable test source cannot be overwritten");
 }else{
  if(history.size!==(release==="B"?1:2)||tip!==prior)throw Error("Unexpected fixture source transition.");
  history.set(commitSha,{files,archive});tip=commitSha;
 }
 return {archive,elf:files.app,commitSha};
}
let external:ReturnType<typeof vi.fn>;
export const transportCalls=()=>external.mock.calls.length;
export function installPrivateSourceFixture(options?:{openDatabase:()=>Promise<PlatformDbHandle>;closeDatabase:()=>Promise<void>;executionFiles?:()=>Promise<Record<string,string|Buffer>>;freshCustomer?:boolean}){
 let files:Record<string,string|Buffer>={...originalFiles};
 let archive:Buffer=Buffer.alloc(0);
 let material:Awaited<ReturnType<typeof keys>>;
 beforeAll(async()=>{state.sql=await (options?.openDatabase??localGateDb)();material=await keys();files=options?.executionFiles?await options.executionFiles():{...originalFiles};archive=archived(files);history.clear();history.set(sha,{files,archive});tip=sha;fixtureArchive=archive;fixtureWebBinary=Buffer.isBuffer(files.app)?files.app:undefined;},90000);
 afterAll(async()=>{try{if(options)await options.closeDatabase();else await state.sql?.close();}finally{await material?.close();}});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
beforeEach(()=>{
 vi.stubEnv("ZENITH_PLATFORM_ORIGIN",origin);vi.stubEnv("ZENITH_BETA_PROFILE","aws-private");vi.stubEnv("ZENITH_WAITLIST_GATE_ENABLED","1");vi.stubEnv("ZENITH_HOSTED_MODE","0");vi.stubEnv("ZENITH_WAITLIST_ADMIN_IDS","");
 state.invited=new Set(lanes.flatMap(l=>[l.actor,l.viewer].map(s=>person(s).email)));state.id=lanes[0].actor;
 const base=api();state.github={env:{ZENITH_GITHUB_APP_ID:"42",ZENITH_GITHUB_APP_PRIVATE_KEY_FILE:material.config.privateKeyFile},fetchImpl:async(url,init)=>{
  const at=String(url);
  if(at==="https://api.github.com/repos/"+repo+"/commits/main")return new Response(tip);
  for(const [ref,tree] of history){
   if(at==="https://api.github.com/repos/"+repo+"/commits/"+ref)return new Response(ref);
   if(at==="https://codeload.github.com/"+repo+"/tar.gz/"+ref)return new Response(new Uint8Array(tree.archive));
   if(at==="https://api.github.com/repos/"+repo+"/git/trees/"+ref)return json({truncated:false,tree:Object.keys(tree.files).map((path,i)=>({path,type:"blob",mode:path==="app"?"100755":"100644",sha:String(i+1).repeat(40)}))});
  }
  return base(url,init);
 }};
 external=vi.fn(()=>{throw Error("External transport forbidden in beta evidence suite");});vi.stubGlobal("fetch",external);
 // Only the *existing customer* starts with a previously connected account. The
 // other workspace starts truly empty: its project, environment and connection
 // IDs must all be allocated by the signed, shipping project.create route.
 const [customer]=lanes;
 resetDb({workspaces:lanes.map(l=>({id:l.w,slug:l.w,name:l.w,createdAt})),members:lanes.flatMap(l=>[{...person(l.actor),workspaceId:l.w,role:"admin" as const},{...person(l.viewer),workspaceId:l.w,role:"viewer" as const}]),
   projects:options?.freshCustomer?[]:[{id:customer.p,workspaceId:customer.w,name:"Portfolio",slug:customer.p,workingManifest:emptyManifest(),createdAt,origin:{type:"blank" as const}}],
   connections:options?.freshCustomer?[]:[{id:customer.c,workspaceId:customer.w,provider:"aws" as const,label:"My test AWS account",region:"ap-south-1",status:"healthy" as const,grantedPermissions:[],platformConnectionId:"native-"+customer.c,createdAt}],
   environments:options?.freshCustomer?[]:[{id:customer.e,projectId:customer.p,name:"Staging",class:"staging" as const,connectionId:customer.c,region:"ap-south-1",baseDomain:customer.p+".fixture.invalid",managementMode:"zenith_managed" as const,target:{provider:"aws",region:"ap-south-1",selectedAt:createdAt},policies:{approvalRequired:false,allowStatefulDeletion:false},createdAt}]});
});
}
export function request(l:Lane,name:string,body:object){return new NextRequest(origin+name,{method:"POST",headers:{"content-type":"application/json",origin,"x-zenith-workspace":l.w},body:JSON.stringify(body)});}
const attachRepo=(l:Lane,id:string)=>attach(request(l,"/api/platform/v1/github/project-source",{projectId:l.p,bindingId:id,expectedVersion:0,ref:"main",root:"",contextDir:""}),{params:Promise.resolve({})});
export const act=(l:Lane,id:string,input:object,mode:"plan"|"execute"="execute")=>action(request(l,"/api/actions/"+id,{mode,scope:{projectId:l.p,environmentId:l.e},input}),{params:Promise.resolve({actionId:id})});
export const project=(l:Lane)=>db().projects.find(p=>p.id===l.p)!;
export const env=(l:Lane)=>db().environments.find(e=>e.id===l.e)!;
async function createFirstProject(l:Lane){
 const id="project.create",scope={},input={name:"Portfolio",startGithubImport:true,expectedWorkspaceId:l.w,expectedPrincipalId:l.actor};
 const call=(mode:"plan"|"execute",args=input)=>action(request(l,"/api/actions/"+id,{mode,scope,input:args}),{params:Promise.resolve({actionId:id})});
 const existing=()=>db().projects.filter(p=>p.workspaceId===l.w),savedConnections=()=>db().connections.filter(c=>c.workspaceId===l.w);
 expect(existing()).toHaveLength(0);expect(savedConnections()).toHaveLength(0);
 state.id=l.viewer;
 const denied=await call("execute"),deniedBody=await denied.json();
 expect(deniedBody.result?.ok===true).toBe(false);expect(existing()).toHaveLength(0);expect(savedConnections()).toHaveLength(0);
 state.id=l.actor;
 const preview=await call("plan"),planned=await preview.json();expect(preview.status,JSON.stringify(planned)).toBe(200);expect(planned.plan.blocked).toBeFalsy();
 expect(existing()).toHaveLength(0);expect(savedConnections()).toHaveLength(0);
 const create=await call("execute"),res=await create.json();expect(create.status,JSON.stringify(res)).toBe(200);
 expect(res).toMatchObject({result:{ok:true,data:{workspaceId:l.w,principalId:l.actor,slug:"portfolio"}}});
 expect(existing()).toHaveLength(1);expect(savedConnections()).toHaveLength(1);
 const saved=existing()[0],e=db().environments.filter(e=>e.projectId===saved.id),c=savedConnections()[0];
 expect(e).toHaveLength(1);expect(e[0]).toMatchObject({id:res.result.data.environmentId,name:"sandbox",class:"sandbox",region:"local",connectionId:c.id,policies:{approvalRequired:false}});
 expect(e[0].managementMode).toBeUndefined();expect(e[0].target).toBeUndefined();expect(e[0].activeDeploymentId).toBeUndefined();
 expect(c).toMatchObject({workspaceId:l.w,provider:"sandbox",region:"local",status:"healthy"});expect(saved.id).toEqual(res.result.data.projectId);
 l.p=saved.id;l.e=e[0].id;l.c=c.id;
}
async function authorizeRepo(l:Lane){
 const sql=state.sql!,s=createGithubSourceStore(sql);const fence=await captureGithubWebhookFence(sql,"42",7);
 await s.bind({workspaceId:l.w,actorId:l.actor,appId:"42",installationId:7,repositoryId:99,owner:"acme",repo:"app",expectedVersion:0,installationGeneration:fence.generation});
 const grant=await s.getState(l.w,{repositoryId:99});expect(grant?.revoked).toBe(false);if(!grant)throw Error("Fixture grant absent");return grant;
}
export function draft(l:Lane,g:{bindingId:string;binding:{version:number}},i:SourceInspection){
 if(!i.buildSource)throw Error("Expected independently inspected Dockerfile");return{projectId:l.p,name:serviceNameFor(i.repo,""),kind:"web",repo:"https://github.com/"+repo,ref:i.commitSha,dockerfile:i.buildSource.dockerfile,
 githubImport:{bindingId:g.bindingId,branch:"main",root:"",sourceVersion:1,bindingVersion:g.binding.version,proof:{contextDir:i.buildSource.contextDir,contextDigest:i.buildSource.contextDigest}}};}

/** These product HTTP+synthetic identity/source calls are identical in both checkpoints. */
export async function stageProductInputs(useDetectedRuntime=false,freshCustomer=false){
   const SQL=state.sql!,inspect=createGithubSourceInspector({db:async()=>SQL});
   const issued=[];
   for(const l of lanes){
     state.id=l.actor;if(l.kind==="zenith-managed"||freshCustomer)await createFirstProject(l);const grant=await authorizeRepo(l);
     // The new database rehearsal is restricted to an explicit local origin;
     // an otherwise-valid public product session cannot turn it into a hosted worker.
     const sc={workspaceId:l.w,principalId:l.actor,projectId:l.p,environmentId:l.e},ctx={params:Promise.resolve({})};
     const peek=await rehearsalGet(new NextRequest(origin+"/api/beta/release-rehearsal?"+new URLSearchParams(sc)),ctx);
     expect(peek.status).toBe(404);expect(await peek.json()).toMatchObject({ok:false,dispatchEnabled:false});
     const hold=await rehearsalPost(request(l,"/api/beta/release-rehearsal",{...sc,operation:"reserve",expectedMode:l.kind,reviewDigest:"b".repeat(64)}),ctx);
     expect(hold.status).toBe(404);expect(await hold.json()).toMatchObject({ok:false,dispatchEnabled:false});
     // A signed member with an AWS environment still needs beta admission.
     state.invited.delete(person(state.id).email);const denied=await attachRepo(l,grant.bindingId);expect(denied.status).toEqual(403);state.invited.add(person(state.id).email);
     state.id=l.viewer;expect((await attachRepo(l,grant.bindingId)).status).toEqual(403);state.id=l.actor;
     const attached=await attachRepo(l,grant.bindingId);expect(attached.status).toEqual(200);expect(await attached.json()).toMatchObject({source:{bindingId:grant.bindingId,ref:"main"},version:1});
     const observed=await inspect({workspaceId:l.w,owner:"acme",repo:"app",ref:"main",accessKind:"installed"});
     expect(observed).toMatchObject({commitSha:sha,viaBinding:true,bindingId:grant.bindingId,execution:"static_only"});expect(observed.plan.services.some(x=>x.kind==="web")).toBe(true);
     const staged=await act(l,"system.addService",{...draft(l,grant,observed),...(useDetectedRuntime?{port:observed.plan.services[0].port,healthPath:observed.plan.services[0].healthPath}:{})});const saved=await staged.json();expect(staged.status,JSON.stringify(saved)).toEqual(200);expect(saved).toMatchObject({result:{ok:true}});
     expect(v1View(project(l).workingManifest).services).toMatchObject([{source:{type:"git",ref:sha,contextDigest:observed.buildSource!.contextDigest}}]);
     expect(db().deployments).toHaveLength(0);
     if(l.kind==="customer-owned"&&!freshCustomer){
       const input={projectId:l.p,environmentId:l.e,reviewedToken:reviewToken(project(l),env(l))};
       const review=await act(l,"deploy.apply",input,"plan");expect(review.status).toBe(200);const plan=await review.json();expect(plan.plan.blocked).toMatch(/AWS apply is not enabled/i);
       const attempted=await act(l,"deploy.apply",input);const body=await attempted.json();
       expect(body?.result?.ok===true).toBe(false);expect(JSON.stringify(body)).toMatch(/AWS apply is not enabled|blocked/i);expect(JSON.stringify([plan,body])).not.toContain(INSTALL_TOKEN);
     }else{
       // Do not request an ordinary Sandbox simulation: this user's intent
       // is Managed AWS, which requires its own later explicit review.
       expect(env(l)).toMatchObject({class:"sandbox",region:"local",connectionId:l.c});expect(env(l).managementMode).toBeUndefined();
     }
     expect(db().deployments).toHaveLength(0);expect(db().revisions).toHaveLength(0);expect(env(l).activeDeploymentId).toBeFalsy();
     issued.push({l,grant,observed});
   }
  return issued;
}
