/** Mount the actual canonical terminal deployment route. No real cloud, users,
 * browser sessions or storage: the real same-origin client sees only the finite
 * scoped response fixtures below. The sole allowed POST is an intentional plan. */
import {beforeEach,afterEach,describe,expect,it,vi} from "vitest";
import Page from "@/app/(product)/p/[slug]/deploys/[deploymentId]/page";
import {emptyManifest,type CloudConnection,type Deployment,type Environment,type Revision} from "@/lib/domain/types";
import {snapshotRequestedPlacement} from "@/lib/view/recorded-deployment-target";
import {captureReviewFragment} from "../capture-review-fragment";
import {step} from "../view/fixtures";
import {mount,click,flush,text,rerender} from "../../screens/platform/render";

const {option,nav}=vi.hoisted(()=>({
  option:{provider:"aws" as "aws"|"sandbox",role:"admin" as "admin"|"viewer",noRelease:false,missingRevision:false,noSnapshot:false,
    cancel:false,ambiguous:false,foreign:false,foreignReceipt:false,readError:false,skipStamp:false,rolledBack:false},
  nav:{replace:vi.fn(),push:vi.fn(),prefetch:vi.fn(),refresh:vi.fn()}}));
const workspace="studio-w",pid="portfolio",eid="staging",slug="portfolio",actor="operator",id="attempt-portfolio-03",revisionId="rev-3",at="2026-12-18T10:00:00.000Z",now="2026-12-18T10:06:00.000Z";
let principal=actor;
const startAt="2026-12-18T09:59:18.000Z";
const project={id:pid,workspaceId:workspace,name:"Portfolio",slug,workingManifest:emptyManifest(),origin:{type:"blank" as const},createdAt:startAt};
const revision:Revision={id:revisionId,projectId:pid,number:3,message:"Update the portfolio service",manifest:project.workingManifest,author:{type:"user",id:actor,name:"Studio operator"},createdAt:startAt};
function connection(saved:boolean):CloudConnection{
  const local=option.provider==="sandbox";
  return {id:local?"local-sandbox":saved?"studio-east":"studio-europe",workspaceId:workspace,label:local?"Local sandbox":saved?"Studio East":"Studio Europe",
    provider:option.provider,region:local?"local":saved?"us-east-1":"eu-west-1",status:"healthy",grantedPermissions:[],createdAt:startAt};
}
function environment(saved=false):Environment {
  const c=connection(saved);
  return {id:eid,projectId:pid,name:"Staging",class:"staging",connectionId:c.id,region:c.region,createdAt:startAt,baseDomain:"portfolio.example",
    policies:{approvalRequired:false,allowStatefulDeletion:false},...(option.noRelease?{}:{deployedRevisionId:"rev-2"})};
}
function run():Deployment {
  const c=connection(true),raw:Deployment={id,projectId:pid,environmentId:eid,revisionId,previousRevisionId:option.noRelease?undefined:"rev-2",status:option.rolledBack?"rolled_back":option.cancel?"cancelled":"failed",
    executor:option.provider==="aws"?"workflow":"engine",actor:{id:actor,type:"user",name:"Studio operator"},createdAt:startAt,startedAt:startAt,endedAt:at,
    changeSummary:revision.message,estCostDeltaUsd:4.8,outputs:[],
    steps:option.cancel?[step(1,"prepare","done")]:option.ambiguous?[step(1,"prepare","done"),step(2,"release","running")]:
      [step(0,"prepare","done"),step(1,"release","done"),{...step(2,"verify","failed",undefined,"Readiness check returned HTTP 503."),endedAt:at}]};
  const receipt=snapshotRequestedPlacement(raw,workspace,project,environment(true),revision,[c]);
  if(!receipt)throw Error("Expected request receipt from real snapshot admission");
  return option.noSnapshot?raw:{...raw,requestedPlacement:receipt};
}
function context(){
  const env=environment(), r2={...revision,id:"rev-2",number:2};
  return {project,environments:[env],selectedEnv:env,selectedEnvId:eid,deployments:[run()],
    revisions:[revision,...(option.missingRevision?[]:[r2])].map(r=>({id:r.id,number:r.number,message:r.message,author:r.author,createdAt:r.createdAt})),
    changesets:{[eid]:{projectedMonthlyUsd:23,cost:{currentMonthlyUsd:12,simulated:option.provider==="sandbox"}}},workingIssues:[],findings:[],refresh:nav.refresh};
}
function shell(){return {boot:{workspace:{id:workspace},user:{id:principal},auth:{configured:true},role:option.role,projects:[project],environments:[environment()],deployments:[run()],
  connections:[connection(false)],providers:[{id:option.provider,displayName:option.provider==="aws"?"AWS":"Local sandbox",available:true}]},catalog:[],refresh:nav.refresh};}
vi.mock("@/components/shell/project-context",async actual=>({...await actual<object>(),useProjectData:context,useProjectDataOptional:context}));
vi.mock("@/components/shell/shell-context",async actual=>({...await actual<object>(),useShell:shell,useShellOptional:shell}));
vi.mock("next/navigation",()=>({usePathname:()=>location.pathname,useSearchParams:()=>new URLSearchParams(location.search),useRouter:()=>nav}));
const json=(obj:unknown,status=200)=>new Response(JSON.stringify(obj),{status,headers:{"content-type":"application/json"}});
const calls:{method:string;path:string;body?:Record<string,unknown>}[]=[],unexpected:string[]=[];
function transport(input:RequestInfo|URL,init?:RequestInit){
  const u=new URL(String(input),location.origin),method=(init?.method??"GET").toUpperCase();
  const body=init?.body?JSON.parse(String(init.body)) as Record<string,unknown>:undefined;
  calls.push({method,path:u.pathname,body});
  const scope={workspaceId:workspace,projectId:pid,environmentId:eid,deploymentId:id};
  if(u.origin!==location.origin)throw Error("Unexpected outside URL");
  if(method==="GET"&&u.pathname==="/api/deployments/"+id){
    return Promise.resolve(json({scope:{...scope,environmentId:option.foreign?"other":eid},deployment:run()}));
  }
  if(method==="GET"&&u.pathname==="/api/deployments/"+id+"/retry-eligibility"){
    for(const [k,v] of Object.entries({workspace,principal,project:pid,env:eid,revision:revisionId})) expect(u.searchParams.get(k)).toBe(v);
    if(option.readError)return Promise.resolve(json({error:{message:"Private diagnostic must not appear"}},503));
    const code=option.role==="viewer"?"editor-required":option.noSnapshot?"target-unrecorded":option.provider==="aws"?"unsupported-target":"eligible";
    const checkedAt=new Date(Date.now()-(option.skipStamp?60000:0)).toISOString(),validUntil=new Date(Date.parse(checkedAt)+30000).toISOString();
    return Promise.resolve(json({scope:{...scope,principalId:principal,revisionId:option.foreignReceipt?"rev-4":revisionId,role:option.role},
      code,checkedAt,validUntil,...(code==="eligible"?{approvalRequired:false}:{})}));
  }
  if(method==="POST" && u.pathname==="/api/actions/deploy.retry" && body?.mode==="plan"){
    return Promise.resolve(json({plan:{actionId:"deploy.retry",summary:"Start another local rehearsal of the recorded revision.",details:[],warnings:[],
      costDeltaUsd:0,risk:"medium",requiresApproval:false,requiredRole:"editor"}}));
  }
  unexpected.push(method+" "+u.pathname);return Promise.resolve(json({error:{message:"No other route in local fixture"}},404));
}
beforeEach(()=>{
  vi.useFakeTimers({toFake:["Date"]});vi.setSystemTime(new Date(now));principal=actor;
  Object.assign(option,{provider:"aws",role:"admin",noRelease:false,missingRevision:false,noSnapshot:false,cancel:false,ambiguous:false,foreign:false,foreignReceipt:false,readError:false,skipStamp:false,rolledBack:false});
  calls.length=0;unexpected.length=0;nav.push.mockClear();vi.stubGlobal("fetch",vi.fn(transport));
  window.history.replaceState(null,"","/p/"+slug+"/deploys/"+id+"?env="+eid);
});
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
const load=async()=>{const el=mount(await Page({params:Promise.resolve({deploymentId:id})}));await flush();await flush();return el;};
const find=(el:ParentNode,sel:string,pattern:RegExp)=>[...el.querySelectorAll<HTMLElement>(sel)].find(x=>pattern.test(x.getAttribute("aria-label")??text(x)));
const anchor=(el:ParentNode,label:RegExp)=>{const a=find(el,"a",label) as HTMLAnchorElement|undefined;expect(a,label.source).toBeDefined();return new URL(a!.href);};
const noAction=()=>{expect(unexpected).toEqual([]);expect(calls.every(c=>c.method==="GET")).toBe(true);expect(nav.push).not.toHaveBeenCalled();};
const facts=(el:HTMLElement)=>{const summary=find(el,"summary",/show attempt facts/i);expect(summary).toBeDefined();click(summary!);return summary!.closest("details")!;};
const retry=(el:ParentNode)=>find(el,"button",/review retry of (?:recorded )?revision/i);
describe("the mounted stopped-attempt recovery entry",()=>{
  it("on AWS offers a fresh draft, links the exact historic attempt and its resource records, not a known-dead retry",async()=>{
    const el=await load();expect(text(el)).toMatch(/Attempt ID:/i);expect(text(el.querySelector("h1")!)).toBe("Stopped deployment in Staging, revision 3");
    expect(text(el)).toContain("Verification failed");expect(text(el)).toContain("Readiness check returned HTTP 503");expect(text(el)).toContain("Revision 2");
    expect(text(el)).toMatch(/exact retry.*AWS requires a new deployment plan/i);expect(retry(el)).toBeUndefined();expect(el.querySelector("dialog,[role=dialog]")).toBeNull();
    const h=anchor(el,/back to this attempt/i);expect(h.searchParams.get("deployment")).toBe(id);expect(h.searchParams.get("env")).toBe(eid);
    const draft=anchor(el,/review current draft/i);expect(draft.searchParams.get("panel")).toBe("review");expect(draft.searchParams.get("env")).toBe(eid);
    const journal=anchor(el,/open recorded run journal/i),inspect=anchor(el,/inspect this attempt/i);expect(journal.pathname).toBe("/p/"+slug+"/deploys/"+id);expect(journal.searchParams.get("section")).toBe("log");expect(journal.hash).toBe("#deployment-log");expect(inspect.pathname).toBe(journal.pathname);expect(inspect.href).not.toBe(journal.href);
    const inv=anchor(el,/environment resource records/i);expect(inv.pathname).toBe("/platform/environments/"+eid);expect(inv.hash).toBe("#resource-records");
    expect(el.querySelectorAll('a[href*="section=log"]').length).toBe(1);noAction();captureReviewFragment("recovery-stopped-aws",el);
    const item=facts(el);expect(text(item)).toMatch(/Requested for this attempt.*Studio East.*us-east-1.*Configured now.*Studio Europe.*eu-west-1/);
    expect(text(item)).toContain("$4.8/mo");expect(text(item)).toContain("$23/mo");expect(text(item)).not.toContain("$12/mo");
  });
  it("the eligible immutable local Sandbox review is explicit, scoped and never runs merely because it was opened",async()=>{
    option.provider="sandbox";const el=await load(),review=retry(el);expect(review).toBeDefined();expect(text(review!)).toMatch(/revision 3/i);
    expect(text(el)).toMatch(/saved revision|recorded revision/i);expect(el.querySelector('a[href*="panel=review"]')).not.toBeNull();
    noAction();captureReviewFragment("recovery-stopped-sandbox",el);
    click(review!);await flush();await flush();const plans=calls.filter(c=>c.method==="POST");
    expect(plans.map(x=>x.body?.mode)).toEqual(["plan"]);expect(plans[0].body?.scope).toEqual({projectId:pid,environmentId:eid});
    expect(plans[0].body?.input).toMatchObject({deploymentId:id,expectedRevisionId:revisionId});expect(nav.push).not.toHaveBeenCalled();expect(unexpected).toEqual([]);
  });
  it("distinguishes no prior record from a real pointer whose historical record cannot be read",async()=>{
    option.noRelease=true;const a=await load();expect(text(a)).toMatch(/No release recorded/i);expect(text(a)).not.toMatch(/revision 2 is live/i);
    option.noRelease=false;option.missingRevision=true;const b=await load();expect(text(b)).toMatch(/Recorded (release|revision) unavailable/i);expect(text(b)).not.toMatch(/No release recorded/i);noAction();
  });
  it("legacy AWS runs cannot borrow today’s provider, region or serving state as historical evidence",async()=>{
    option.noSnapshot=true;const el=await load(),item=facts(el);expect(text(item)).toMatch(/Requested for this attemptTarget not recorded/);expect(text(item)).toMatch(/Configured nowStudio Europe/);expect(retry(el)).toBeUndefined();
    expect(text(el)).not.toMatch(/is still live|has been cleaned up|rollback complete/i);noAction();
  });
  it("an incomplete terminal journal does not label the unrecorded phase or 503 as the cause",async()=>{
    option.ambiguous=true;const el=await load();expect(text(el)).not.toMatch(/Verification failed|HTTP 503|Deploy failed/);expect(text(el)).toMatch(/Deployment failed/);noAction();
  });
  it("a cancelled journal has no fabricated failed check",async()=>{option.cancel=true;const el=await load();expect(text(el)).toMatch(/Cancelled deployment/);expect(text(el)).not.toMatch(/Verification failed|HTTP 503/);noAction();});
  it("a rolled-back journal does not start the retry check or assert verified public service/cleanup",async()=>{option.rolledBack=true;const el=await load();expect(text(el)).toMatch(/Recorded rollback/);expect(calls.some(c=>c.path.endsWith("/retry-eligibility"))).toBe(false);expect(retry(el)).toBeUndefined();noAction();});
  it("read-only members have a real read-only journal, not buttons to repair or repeat a saved run",async()=>{
    option.role="viewer";const el=await load();expect(el.querySelector('a[href*="panel=review"]')).toBeNull();expect(retry(el)).toBeUndefined();expect(text(el)).toMatch(/workspace editor/i);
    expect(anchor(el,/open recorded run journal/i).pathname).toBe("/p/"+slug+"/deploys/"+id);noAction();
  });
  it.each(["foreignReceipt","skipStamp"] as const)("a %s eligibility reply cannot enable retry or auto-plan",async(flag)=>{
    option.provider="sandbox";option[flag]=true;const el=await load();expect(retry(el)).toBeUndefined();expect(text(el)).toMatch(/could not be confirmed|refresh eligibility|out of date/i);noAction();
  });
  it("rechecking after a broken eligibility read retries the exact safe GET only",async()=>{
    option.readError=true;const el=await load();expect(text(el)).not.toContain("Private diagnostic");const key=find(el,"button",/check again|recheck|refresh/i);expect(key).toBeDefined();
    option.readError=false;click(key!);await flush();expect(calls.filter(c=>c.path.endsWith("/retry-eligibility"))).toHaveLength(2);expect(text(el)).toMatch(/AWS requires a new deployment plan/);noAction();
  });
  it("another person cannot inherit an open local review or its old action",async()=>{
    option.provider="sandbox";const el=await load();const b=retry(el);expect(b).toBeDefined();click(b!);await flush();
    principal="viewer-two";option.role="viewer";const view=await Page({params:Promise.resolve({deploymentId:id})});rerender(el,view);await flush();await flush();
    expect(el.querySelector("dialog,[role=dialog]")).toBeNull();expect(retry(el)).toBeUndefined();expect(calls.filter(c=>c.method==="POST").map(c=>c.body?.mode)).toEqual(["plan"]);expect(nav.push).not.toHaveBeenCalled();
  });
  it("foreign deployment envelope refuses the whole recovery screen before eligibility reads",async()=>{
    option.foreign=true;const el=await load();expect(retry(el)).toBeUndefined();expect(el.querySelector('a[href*="panel=review"]')).toBeNull();expect(calls.some(c=>c.path.endsWith("/retry-eligibility"))).toBe(false);noAction();
  });
});
