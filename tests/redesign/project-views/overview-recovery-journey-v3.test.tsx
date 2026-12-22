/**
 * Production project Overview entrypoint. Only the already-authorized Shell/Project
 * contexts and the server transport are synthetic. The actual project selection,
 * hooks, links, failure/cancellation UI, and all recorded/evidence branches run.
 * No external URL, application action, provider access, or real logging endpoint.
 */
import {act} from "react";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import OverviewPage from "@/app/(product)/p/[slug]/overview/page";
import {emptyManifest,type Deployment,type Environment,type Revision} from "@/lib/domain/types";
import {captureReviewFragment} from "../capture-review-fragment";
import {svc,step,route,bind} from "../view/fixtures";
import {click,flush,mount,rerender,text} from "../../screens/platform/render";

const {state,nav,refresh}=vi.hoisted(()=>({
  state:{envId:"stage",first:false,stopped:"failed" as "failed"|"cancelled",noAttempt:false,unknownRevision:false,noSteps:false,mismatchStatus:false},
  nav:{replace:vi.fn(),push:vi.fn(),prefetch:vi.fn()},refresh:vi.fn(),
}));
const ws="workspace-studio",pid="project-portfolio",principal="founder",ts="2026-12-18T10:00:00.000Z",before="2026-12-18T09:59:30.000Z",clock="2026-12-18T10:06:00.000Z";
const actor={type:"user" as const,id:principal,name:"Studio operator"};
const manifest={...emptyManifest(),services:[svc("web",{name:"Portfolio web",replicas:1,port:3000,source:{type:"image",image:"portfolio-web:v2"}})],
  routes:[route("public","portfolio.example")],bindings:[bind("public-web","public","web","http")]};
function env():Environment{return {id:state.envId,projectId:pid,connectionId:"cloud",region:"us-east-1",name:state.envId==="stage"?"Staging":"Preview",class:"staging",
  ...(state.first?{}:{deployedRevisionId:"rev-2"}),baseDomain:"portfolio.example",policies:{allowStatefulDeletion:false,approvalRequired:false},createdAt:before};}
function rev(n:number):Revision{return {id:"rev-"+n,projectId:pid,number:n,manifest,message:n===2?"Portfolio baseline":"Update portfolio web",author:actor,createdAt:before};}
function meta(n:number){const r=rev(n);return {id:r.id,number:r.number,message:r.message,createdAt:r.createdAt,author:r.author,deployedTo:n===2?["stage"]:[]};}
function attempt():Deployment {
  const n=state.first?1:3;
  const done=(seq:number,phase:"prepare"|"release")=>({...step(seq,phase,"done"),startedAt:before,endedAt:ts});
  return {id:"attempt-"+state.envId+"-"+n,environmentId:state.envId,projectId:pid,revisionId:"rev-"+n,status:state.stopped,createdAt:before,startedAt:before,endedAt:ts,
    changeSummary:"Update portfolio website",estCostDeltaUsd:0,actor,executor:"workflow",
    ...(state.first?{}:{previousRevisionId:"rev-2"}),
    steps:state.noSteps?[]:state.stopped==="cancelled"?[done(0,"prepare")]:[done(0,"prepare"),done(1,"release"),
      {...step(2,"verify","failed",undefined,"Readiness check returned HTTP 503"),startedAt:before,endedAt:ts}],
    ...(state.stopped==="failed"?{error:state.mismatchStatus?"Earlier component reported HTTP 401; PRIVATE-EXAMPLE-DETAIL":"Readiness check returned HTTP 503"}:{}),outputs:[]};
}
function saved():Deployment{return {...attempt(),id:"saved-"+state.envId+"-2",status:"succeeded",revisionId:"rev-2",steps:[step(1,"verify","done")],outputs:[],
  createdAt:"2026-12-18T08:00:00.000Z",error:undefined,previousRevisionId:undefined};}
function context(){const e=env(),a=attempt(),otherA={...a,id:"other-project-attempt",projectId:"other-project",createdAt:clock},
  otherB={...a,id:"other-env-attempt",environmentId:"other-env",createdAt:clock};
  return {project:{id:pid,workspaceId:ws,slug:"portfolio",name:"Portfolio",workingManifest:manifest},selectedEnv:e,selectedEnvId:e.id,
    environments:[e],deployments:[...(state.noAttempt?[]:[a]),otherA,otherB],revisions:[...(state.first?[]:[meta(2)]),...(state.unknownRevision?[]:[meta(state.first?1:3)])],changesets:{},refresh,setSelectedEnv:vi.fn()};}
let project=context();
function shell(){return {boot:{workspace:{id:ws},user:{id:principal},role:"admin",auth:{configured:true},connections:[{id:"cloud",workspaceId:ws,provider:"aws",label:"Studio AWS",status:"healthy"}],
  providers:[{id:"aws",displayName:"AWS",available:true}],environments:project.environments,projects:[project.project]},refresh};}
vi.mock("@/components/shell/project-context",async original=>({...await original<object>(),useProjectData:()=>project,useProjectDataOptional:()=>project}));
vi.mock("@/components/shell/shell-context",async original=>({...await original<object>(),useShell:shell,useShellOptional:shell}));
vi.mock("next/navigation",()=>({usePathname:()=>"/p/portfolio/overview",useRouter:()=>nav,useSearchParams:()=>new URLSearchParams("env="+state.envId)}));
type SourceMode="ok"|"forbidden"|"missing"|"failed"|"pending"|"other";
type Monitor="fresh"|"stale"|"absent"|"failed"|"pending"|"other"|"other-principal";
let history:SourceMode="ok",revision:SourceMode="ok",monitor:Monitor="fresh",monitorCount=0;
let releasePending:(answer:Response)=>void,monitorPending:(answer:Response)=>void;
let bad:string[]=[];
let read:ReturnType<typeof vi.fn<(input:RequestInfo|URL,init?:RequestInit)=>Promise<Response>>>;
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json"}});
const failure=(code:number)=>json({error:{message:"PRIVATE-EXAMPLE-DETAIL",fix:"Internal provider condition"}},code);
function refused(msg:string):never{bad.push(msg);throw Error(msg);}
function monitorBody(eid:string,count:number){
  const scope={workspaceId:ws,principalId:monitor==="other-principal"?"other-person":principal,projectId:pid,environmentId:monitor==="other"?"another-env":eid};
  const checked=monitor==="stale"?"2026-12-15T12:00:00.000Z":"2026-12-18T10:05:55.000Z";
  return {...scope,inputKind:monitor==="absent"?null:"simulated",observedAt:clock,evaluatedAt:monitor==="absent"?null:checked,openCount:monitor==="absent"?null:count,simulatedCount:monitor==="absent"?null:count};
}
function wire(i:RequestInfo|URL,init?:RequestInit):Promise<Response>{
  const u=new URL(String(i),location.origin),method=(init?.method??"GET").toUpperCase();
  if(u.origin!==location.origin||method!=="GET")return refused("No external or mutating operation in Overview");
  if(u.pathname==="/api/revisions/rev-2"){
    if(revision==="pending")return new Promise(resolve=>{releasePending=resolve;});
    return Promise.resolve(revision==="ok"||revision==="other"?json({revision:{...rev(2),...(revision==="other"?{projectId:"other-project"}:{})}}):failure(revision==="forbidden"?403:revision==="missing"?404:503));
  }
  const dep=/^\/api\/environments\/(stage|preview)\/deployments$/.exec(u.pathname);
  if(dep){
    expect(u.searchParams.get("recorded")).toBe("rev-2");expect(u.searchParams.get("limit")).toBe("1");
    return Promise.resolve(history==="ok"||history==="other"?json({scope:{workspaceId:ws,projectId:pid,environmentId:dep[1],revisionId:"rev-2"},
      deployments:[{...saved(),...(history==="other"?{id:"foreign-record",environmentId:"other-env"}:{})}]}):failure(403));
  }
  if(/^\/api\/health\/(stage|preview)$/.test(u.pathname)){
    expect(u.searchParams.get("rev")).toBe("rev-2");
    return Promise.resolve(json({environmentId:u.pathname.split("/").at(-1),revisionId:"rev-2",provider:{id:"aws",displayName:"AWS"},state:"unavailable",simulated:false,source:null,generatedBy:null,message:"No reported runtime observation",services:{}}));
  }
  if(/^\/api\/environments\/(stage|preview)\/dashboard-observability$/.test(u.pathname)){
    expect(u.searchParams.get("revision")).toBe("rev-2");expect(u.searchParams.get("kind")).toBe("metrics");
    return Promise.resolve(json({state:"unconfigured",source:null,environmentId:u.pathname.split("/")[3],revisionId:"rev-2",serviceId:"web",range:"1h",rows:[]}));
  }
  if(u.pathname==="/api/projects/"+pid+"/overview-alert-records"){
    const e=u.searchParams.get("env");expect(e).toBeTruthy();expect(u.searchParams.get("workspace")).toBe(ws);expect(u.searchParams.get("principal")).toBe(principal);
    if(monitor==="pending")return new Promise(resolve=>{monitorPending=resolve;});
    return Promise.resolve(monitor==="failed"?failure(503):json(monitorBody(e!,monitorCount)));
  }
  return refused("Unexpected Overview read: "+u.pathname+" "+u.search);
}
beforeEach(()=>{vi.useFakeTimers({toFake:["Date"]});vi.setSystemTime(new Date(clock));Object.assign(state,{envId:"stage",first:false,stopped:"failed",noAttempt:false,unknownRevision:false,noSteps:false,mismatchStatus:false});
  history="ok";revision="ok";monitor="fresh";monitorCount=0;bad=[];project=context();read=vi.fn(wire);vi.stubGlobal("fetch",read);});
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
const start=async()=>{project=context();const el=mount(<OverviewPage/>);await flush();await flush();return el;};
const find=(el:Element,q:string,name:RegExp)=>[...el.querySelectorAll<HTMLElement>(q)].find(x=>name.test(x.getAttribute("aria-label")??text(x)));
const runLog=(el:Element)=>find(el,"a",/run log/i) as HTMLAnchorElement|undefined;
function assertLog(el:Element,n:number,e=state.envId){const a=runLog(el);expect(a).toBeDefined();const u=new URL(a!.href,location.origin);
  expect(u.pathname).toBe("/p/portfolio/deploys/attempt-"+e+"-"+n);expect(u.searchParams.get("env")).toBe(e);expect(u.searchParams.get("section")).toBe("log");expect(u.hash).toBe("#deployment-log");}
function noSideEffects(el:HTMLElement){expect(bad).toEqual([]);expect(el.querySelector('a[href^="https:"],a[href^="http:"],form')).toBeNull();
  expect(read.mock.calls.every(([_,init])=>!init?.method||init.method==="GET")).toBe(true);
  expect(read.mock.calls.some(([i])=>/\/api\/actions|\/api\/projects\/[^/]+\/alerts(?:\?|$)|\/log\?/.test(String(i)))).toBe(false);}
const card=(el:Element)=>el.querySelector('[aria-label="Release status"]')!;
const monitoring=(el:Element)=>find(el,"header a",/alert|monitor/i)!;
const unavailable=/unavailable|not available|could(?:n.t| not)|can(?:not|.t)|not reported|unconfirmed/i;

describe("a stopped attempt on the actual Overview route",()=>{
  it("shows the real revision, independent records, exact scoped journal and timestamp, not a live address",async()=>{
    const el=await start();assertLog(el,3);expect(text(card(el))).toMatch(/Verification failed/i);expect(text(card(el))).toMatch(/Revision 3/);expect(text(card(el))).toMatch(/Revision 2/);
    expect(text(card(el))).toMatch(/HTTP 503/i);expect(text(card(el))).toMatch(/serving.*(?:not verified|unverified|not confirmed)|(?:not verified|unverified).*serving/i);
    const t=card(el).querySelector("time");expect(t).not.toBeNull();expect([ts,before]).toContain(t?.getAttribute("datetime"));
    expect(text(card(el))).toMatch(/6m ago|6 min(?:ute)?s? ago|7m ago|7 min(?:ute)?s? ago/i);
    expect(text(card(el))+" "+t?.getAttribute("title")).toMatch(/UTC|Z\b/);
    const hist=find(card(el),"a",/recorded.*revision 2|revision 2.*recorded/i) as HTMLAnchorElement|undefined;
    expect(hist&&new URL(hist.href).pathname).toBe("/p/portfolio/deploys/saved-stage-2");
    expect(el.textContent).not.toMatch(/Revision 2 is (still )?live|site (?:is )?down|TLS failed|all clear/i);
    expect(text(el.querySelector("table")!)).toMatch(/desired (?:instances|replicas)|instances.*desired/i);
    expect(text(el.querySelector("tbody tr")!)).toMatch(/not reported|not checked|no runtime|no health reading|unavailable/i);
    noSideEffects(el);captureReviewFragment("recovery-overview-failed",el);
  });
  it("first failed release has no prior record, log is usable, and there is no old revision/history/health lookup",async()=>{
    state.first=true;const el=await start();assertLog(el,1);expect(text(card(el))).toMatch(/Verification failed/i);expect(text(card(el))).toMatch(/no (?:prior |previous )?(?:release|revision) recorded|none recorded/i);
    expect(card(el).querySelector('a[aria-label*="recorded Revision"]')).toBeNull();
    expect(read.mock.calls.map(([i])=>String(i)).some(x=>/\/api\/revisions\/|\/deployments\?recorded=|\/api\/health\//.test(x))).toBe(false);
    noSideEffects(el);captureReviewFragment("recovery-overview-first-failure",el);
  });
  it("first cancellation with incomplete history does not invent a Verify pass, failure or prior release",async()=>{
    state.first=true;state.stopped="cancelled";const el=await start();assertLog(el,1);expect(text(card(el))).toMatch(/cancell?ed/i);
    expect(text(card(el))).not.toMatch(/Verification failed|HTTP 503|all .*passed/i);expect(text(card(el))).toMatch(/no record|not recorded/i);noSideEffects(el);
  });
  it.each(["failed","forbidden","missing","other"] as const)("preserves current scoped attempt when the old revision read is %s",async how=>{
    revision=how;const el=await start();assertLog(el,3);
    expect(text(card(el))).not.toMatch(/none recorded|no (?:release|revision) recorded/i);expect(text(el)).toMatch(unavailable);
    expect(text(el)).not.toMatch(/PRIVATE-EXAMPLE-DETAIL|Internal provider condition|portfolio\.example|\$0\.00/i);
    expect(el.querySelector("table")).toBeNull();noSideEffects(el);
  });
  it("reloads only a temporarily unavailable release without restarting the stopped attempt or monitoring",async()=>{
    revision="failed";const el=await start();assertLog(el,3);
    const action=find(el,"button",/reload recorded release/i);expect(action).toBeDefined();
    const counts=()=>read.mock.calls.map(([i])=>new URL(String(i),location.origin).pathname);
    const revCount=()=>counts().filter(p=>p==="/api/revisions/rev-2").length;
    const alertCount=()=>counts().filter(p=>p.endsWith("overview-alert-records")).length;
    const beforeRevision=revCount(),beforeAlerts=alertCount();revision="ok";click(action!);await flush();await flush();
    expect(revCount()).toBe(beforeRevision+1);expect(alertCount()).toBe(beforeAlerts);expect(el.querySelector("table")).not.toBeNull();assertLog(el,3);noSideEffects(el);
  });
  it("loading historical revision does not block the journal; after its exact scoped reply data fills in",async()=>{
    revision="pending";const el=await start();assertLog(el,3);expect(text(el)).toMatch(/loading|checking|looking up|reading recorded release/i);
    expect(el.querySelector("table")).toBeNull();await act(async()=>releasePending(json({revision:rev(2)})));await flush();
    expect(el.querySelector("table")).not.toBeNull();assertLog(el,3);noSideEffects(el);
  });
  it.each(["failed","other"] as const)("a %s historical run cannot supply a recorded-run link or replace the stopped run",async how=>{
    history=how;const el=await start();assertLog(el,3);expect(card(el).querySelector('a[aria-label*="recorded Revision"]')).toBeNull();
    expect(text(card(el))).toContain("Revision 2");expect(el.innerHTML).not.toMatch(/foreign-record|other-project-attempt|other-env-attempt/);noSideEffects(el);
  });
  it("missing attempt revision/stages do not invent revision or completed build/deploy/verify evidence",async()=>{
    state.first=true;state.noSteps=true;state.unknownRevision=true;
    const el=await start();assertLog(el,1);const stopped=card(el);expect(text(stopped)).toMatch(/revision (?:number )?(?:unknown|unavailable|not recorded)/i);
    expect(text(stopped.querySelector("ol")!)).not.toMatch(/Complete|Passed/i);noSideEffects(el);
  });
  it("never selects an attempt from another project/environment, even if newer",async()=>{
    state.first=true;state.noAttempt=true;const el=await start();expect(runLog(el)).toBeUndefined();
    expect(el.innerHTML).not.toMatch(/other-project-attempt|other-env-attempt/);expect(text(el)).not.toMatch(/Verification failed/i);noSideEffects(el);
  });
});

describe("monitoring is independent of the stopped deployment",()=>{
  it("establishes zero only from a distinct, freshly evaluated and scoped read",async()=>{
    const el=await start();expect(text(monitoring(el))).toMatch(/(?:monitoring alerts|alerts)[^:]*:\s*0|0 (?:open |monitoring )?alerts|no open alert records/i);
    assertLog(el,3);expect(text(card(el))).toMatch(/Verification failed/);noSideEffects(el);
  });
  it.each(["absent","stale","failed","other","other-principal"] as const)("does not equate %s evaluation with zero",async how=>{
    monitor=how;const el=await start();const label=text(monitoring(el));expect(label).not.toMatch(/:\s*0\b|no (?:open |active )?alerts|0 (?:open |active )?alerts/i);
    expect(label).toMatch(how==="stale"?/stale|out of date|last (?:check|evaluat)|not current/i:how==="absent"?/not (?:checked|evaluated)|never|no (?:alert |recorded )?evaluation/i:/unavailable|not available|not (?:reported|checked)/i);
    assertLog(el,3);noSideEffects(el);
  });
  it("pending evaluation and a late result for the previous env cannot paint an all-clear or another scope's count",async()=>{
    monitor="pending";const el=await start();const first=monitorPending;const initial=text(monitoring(el));expect(initial).toMatch(/checking|loading/i);expect(initial).not.toMatch(/:\s*0/);
    state.envId="preview";project=context();rerender(el,<OverviewPage/>);await flush();const second=monitorPending;
    expect(first).not.toBe(second);await act(async()=>first(json(monitorBody("stage",9))));await flush();
    expect(text(monitoring(el))).not.toMatch(/\b9\b|:\s*0/);assertLog(el,3,"preview");
    await act(async()=>second(json(monitorBody("preview",2))));await flush();
    expect(text(monitoring(el))).toMatch(/\b2\b/);expect(text(monitoring(el))).not.toMatch(/\b9\b/);noSideEffects(el);
  });
  it("does not expose aggregate provider text as the authoritative failed-step HTTP code",async()=>{
    state.mismatchStatus=true;const el=await start();const c=card(el);expect(text(c)).toMatch(/HTTP 503/);
    expect(c.outerHTML).not.toMatch(/PRIVATE-EXAMPLE-DETAIL|HTTP 401/);assertLog(el,3);noSideEffects(el);
  });
});
