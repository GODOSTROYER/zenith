/**
 * Actual page→release-inspection→recorded journal flow, through the actual
 * browser read hook. Mock only the authenticated project/actor, navigation and
 * bounded same-origin HTTP responses. All event contents are synthetic.
 */
import {act} from "react";
import {beforeEach,afterEach,describe,expect,it,vi} from "vitest";
import Page from "@/app/(product)/p/[slug]/deploys/[deploymentId]/page";
import {emptyManifest,type Deployment,type Environment,type Revision} from "@/lib/domain/types";
import type {DeploymentLogView} from "@/lib/view/deployment-log-journal";
import {step} from "../view/fixtures";
import {stepRowId} from "@/lib/bridge/steps";
import {captureReviewFragment} from "../capture-review-fragment";
import {mount,click,flush,text,rerender} from "../../screens/platform/render";
const {o,nav}=vi.hoisted(()=>({o:{startError:0,olderError:0,mismatch:false,partial:false,empty:false,active:false,holdOlder:false,overlap:false},nav:{replace:vi.fn(),push:vi.fn(),prefetch:vi.fn(),refresh:vi.fn()}}));
const ws="ws-studio",pid="portfolio",envId="staging",slug="portfolio",rid="rev-3",attempt="attempt-portfolio-03",sibling="attempt-portfolio-03b",at="2026-12-18T10:00:00.000Z",stamp="2026-12-18T10:06:00.000Z",older="older_slice_02";
let person="operator",activeId=attempt;
const user={id:"record-owner",name:"Builder",type:"user" as const};
const project={id:pid,slug,name:"Portfolio",workspaceId:ws,workingManifest:emptyManifest(),createdAt:at};
const env:Environment={id:envId,projectId:pid,name:"Staging",class:"staging",connectionId:"recorded-connection",region:"us-east-1",baseDomain:"portfolio.example",policies:{allowStatefulDeletion:false,approvalRequired:false},createdAt:at};
const revision:Revision={id:rid,number:3,projectId:pid,message:"Portfolio deployment",manifest:emptyManifest(),author:user,createdAt:at};
function run(id:string):Deployment{return {id,projectId:pid,environmentId:envId,revisionId:rid,status:o.active?"verifying":"failed",changeSummary:"Portfolio deployment",estCostDeltaUsd:0,actor:user,outputs:[],executor:"workflow",createdAt:"2026-12-18T09:59:00.000Z",startedAt:"2026-12-18T09:59:00.000Z",...(o.active?{}:{endedAt:at}),
  steps:[step(0,"prepare","done"),{...step(1,"prepare","skipped"),id:stepRowId("build"),title:"Build"},step(2,"release","done"),{...step(3,"verify",o.active?"running":"failed",undefined,o.active?undefined:"Readiness check returned HTTP 503."),...(o.active?{}:{endedAt:at})}]};}
const ctx=()=>({project,environments:[env],selectedEnv:env,selectedEnvId:envId,deployments:[run(activeId)],revisions:[revision],changesets:{},workingIssues:[],findings:[],refresh:nav.refresh});
const shell=()=>({boot:{workspace:{id:ws},user:{id:person},role:"admin",auth:{configured:true},projects:[project],environments:[env],providers:[],connections:[],deployments:[run(activeId)]},catalog:[],refresh:nav.refresh});
vi.mock("@/components/shell/project-context",async m=>({...await m<object>(),useProjectData:()=>ctx(),useProjectDataOptional:()=>ctx()}));
vi.mock("@/components/shell/shell-context",async m=>({...await m<object>(),useShell:()=>shell(),useShellOptional:()=>shell()}));
vi.mock("next/navigation",()=>({usePathname:()=>location.pathname,useSearchParams:()=>new URLSearchParams(location.search),useRouter:()=>nav}));
const json=(v:unknown,s=200)=>new Response(JSON.stringify(v),{status:s,headers:{"content-type":"application/json"}});
const qs=(id:string,view:DeploymentLogView,cursor?:string)=>{
  const line=(seq:number,msg:string,stepId="s2")=>({seq,ts:new Date(Date.parse(at)-(10-seq)*1000).toISOString(),stepId,stream:"info",line:msg,...(stepId==="s3"&&!o.active?{fromFailedStep:true}:{})});
  const lines=view==="build"||o.empty?[]:cursor?[line(o.overlap?8:1,"Configuration recorded before deployment"),line(2,"Earlier prepare record")]:[
    line(8,person!=="operator"?"Another authorized session read this run":id===attempt?"Deployment began":"Second attempt began"),line(9,"Release step recorded"),line(10,"Readiness check returned HTTP 503.","s3")];
  return {deploymentId:id,view,origin:"workflow-journal",providerOutput:"not-collected",runStatus:o.active?"verifying":"failed",buildStep:"skipped",
    scope:{workspaceId:ws,principalId:person,role:"admin",projectId:pid,environmentId:envId,deploymentId:o.mismatch?sibling:id,revisionId:rid},
    checkedAt:stamp,partial:o.partial,limited:view==="deployment"&&(!cursor||o.partial),
    ...(cursor?{cursor}:view==="deployment"&&!o.empty?{nextCursor:older}:{}),lines};
};
const calls:{path:string;view:string|null;cursor:string|null;method:string}[]=[],unknown:string[]=[];
let settleOlder:(()=>void)|undefined,streams=0;
function transport(input:RequestInfo|URL,init?:RequestInit):Promise<Response>{
  const u=new URL(String(input),location.origin),method=(init?.method??"GET").toUpperCase(),view=u.searchParams.get("view"),cursor=u.searchParams.get("cursor");
  calls.push({path:u.pathname,view,cursor,method});
  if(u.origin!==location.origin||method!=="GET"){unknown.push(u.pathname+":"+method);return Promise.resolve(json({},403));}
  if(u.pathname==="/api/revisions/"+rid)return Promise.resolve(json({revision}));
  if(u.pathname==="/api/projects/"+pid+"/audit")return Promise.resolve(json({events:[]}));
  if(u.pathname==="/api/environments/"+envId+"/planning-estimates")return Promise.resolve(json({error:{message:"No saved estimate"}},404));
  const data=u.pathname.match(/^\/api\/deployments\/([\w-]+)$/);if(data){const id=data[1];return Promise.resolve(json({scope:{workspaceId:ws,projectId:pid,environmentId:envId,deploymentId:id},deployment:run(id)}));}
  const logs=u.pathname.match(/^\/api\/deployments\/([\w-]+)\/logs$/);if(logs){
    expect(["deployment","build"]).toContain(view);expect([null,older]).toContain(cursor);
    for(const [k,v] of Object.entries({workspace:ws,principal:person,project:pid,env:envId,revision:rid}))expect(u.searchParams.get(k)).toBe(v);
    const failed=cursor?o.olderError:o.startError, result=failed?json({error:{message:"PRIVATE_DIAGNOSTIC"}},failed):json(qs(logs[1],view as DeploymentLogView,cursor??undefined));
    if(cursor&&o.holdOlder)return new Promise(resolve=>{settleOlder=()=>resolve(result);});
    return Promise.resolve(result);
  }
  unknown.push(u.pathname);return Promise.resolve(json({},404));
}
beforeEach(()=>{person="operator";activeId=attempt;Object.assign(o,{startError:0,olderError:0,mismatch:false,partial:false,empty:false,active:false,holdOlder:false,overlap:false});calls.length=0;unknown.length=0;settleOlder=undefined;streams=0;
  vi.useFakeTimers({toFake:["Date"]});vi.setSystemTime(new Date(stamp));
  vi.stubGlobal("EventSource",class {constructor(){streams++;throw Error("No live stream in the read-only journal");}});
  vi.stubGlobal("fetch",vi.fn(transport));});
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
function setPath(id:string,deep=true){activeId=id;window.history.replaceState(null,"","/p/"+slug+"/deploys/"+id+"?env="+envId+"&view=details"+(deep?"&section=log#deployment-log":""));}
const load=async(deep=true)=>{setPath(attempt,deep);const el=mount(await Page({params:Promise.resolve({deploymentId:attempt})}));await flush();await flush();return el;};
const journal=(el:Element)=>el.querySelector<HTMLElement>('section[aria-label="Recorded run journal"]')!;
const match=(root:ParentNode,selector:string,re:RegExp)=>[...root.querySelectorAll<HTMLElement>(selector)].find(e=>re.test(e.getAttribute("aria-label")??text(e)));
function control(root:ParentNode,name:RegExp){const el=match(root,"button",name);expect(el,name.source).toBeDefined();return el!;}
const boundRead=()=>{expect(unknown,unknown.join(";")).toEqual([]);expect(calls.every(c=>c.method==="GET")).toBe(true);expect(streams).toBe(0);expect(nav.push).not.toHaveBeenCalled();};
const journalCalls=()=>calls.filter(c=>c.path.endsWith("/logs"));
function query(el:HTMLElement,value:string){const field=el.querySelector<HTMLInputElement>('input[aria-label="Search loaded entries"]');expect(field).not.toBeNull();
  const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")?.set;act(()=>{setter!.call(field,value);field!.dispatchEvent(new Event("input",{bubbles:true}));});}
function capture(id:"recorded-journal-incident"|"recorded-journal-empty"|"recorded-journal-partial",el:HTMLElement){
  // Matching the V2 journal-only frame, preserve the genuine browser scroll target and its entire journal panel; no invented markup.
  const parent=journal(el).closest<HTMLElement>('section[aria-labelledby="deployment-log"]');expect(parent).not.toBeNull();
  const wrap=document.createElement("div");wrap.appendChild(parent!.cloneNode(true));captureReviewFragment(id,wrap);
}
describe("actual recorded journal and its bounded read journey",()=>{
  it("opens the precisely selected failure journal, labelled as a UTC Zenith snapshot, not live provider output",async()=>{
    const el=await load(),panel=journal(el);expect(panel).not.toBeNull();expect(document.activeElement?.id).toBe("deployment-log");
    expect(text(panel)).toContain("Readiness check returned HTTP 503.");expect(text(panel)).toMatch(/failed step/i);expect(text(panel)).toMatch(/UTC/);expect(text(panel)).toMatch(/provider.*not (?:collected|included)|not .*provider|not.*application logs/i);
    expect(panel.querySelector('input[aria-label="Search loaded entries"]')).not.toBeNull();expect(text(panel)).not.toMatch(/Follow|Nothing logged yet|live: connected/i);
    expect(journalCalls()).toHaveLength(1);expect(journalCalls()[0]).toMatchObject({path:"/api/deployments/"+attempt+"/logs",view:"deployment",cursor:null});boundRead();capture("recorded-journal-incident",el);
  });
  it("opening the genuine details toggle initiates a read once, and only after the user opens it",async()=>{
    const el=await load(false);expect(journalCalls()).toHaveLength(0);click(control(el,/show recorded run journal/i));await flush();await flush();
    expect(journalCalls()).toHaveLength(1);expect(text(journal(el))).toContain("Readiness check returned HTTP 503.");boundRead();
  });
  it("search only covers loaded rows; deliberate older search reveals prior evidence without changing the attempt or the filter",async()=>{
    const el=await load(),panel=journal(el);query(panel,"Configuration");await act(async()=>{await new Promise(r=>setTimeout(r,350));});expect(text(panel)).toMatch(/no.*match/i);
    expect(journalCalls()).toHaveLength(1);click(control(panel,/load older entries/i));await flush();await flush();
    expect(text(panel)).toContain("Configuration recorded before deployment");expect(panel.querySelector<HTMLInputElement>('input[aria-label="Search loaded entries"]')?.value).toBe("Configuration");
    expect(journalCalls().map(c=>c.cursor)).toEqual([null,older]);boundRead();
  });
  it("build notes of a finished skipped build do not promise future logs or send a provider request",async()=>{
    const el=await load(),panel=journal(el);click(control(panel,/build(?:-step)? notes/i));await flush();await flush();
    expect(text(panel)).toMatch(/skipped/i);expect(text(panel)).not.toMatch(/Nothing logged yet|waiting for (?:new )?(?:events|logs)|Readiness check returned HTTP 503/);
    expect(journalCalls().map(c=>c.view)).toEqual(["deployment","build"]);boundRead();capture("recorded-journal-empty",el);
  });
  it("source is not globally exhausted just because no more of this bounded file can be fetched",async()=>{
    o.partial=true;const el=await load(),panel=journal(el);click(control(panel,/load older entries/i));await flush();await flush();
    expect(text(panel)).toMatch(/partial|outside|bounded|older .* (may|not|unavailable)|retention|some entries could not be included/i);expect(match(panel,"button",/load older entries/i)).toBeFalsy();boundRead();capture("recorded-journal-partial",el);
  });
  it("refreshes only the scoped first snapshot without preparing a deploy or replaying a cursor",async()=>{
    const el=await load(),panel=journal(el);click(control(panel,/load older entries/i));await flush();click(control(panel,/refresh journal/i));await flush();await flush();
    expect(journalCalls().map(c=>c.cursor)).toEqual([null,older,null]);boundRead();
  });
  it("a transient read failure is retryable as a GET without leaking its diagnostics",async()=>{
    o.startError=503;const el=await load(),panel=journal(el);expect(text(panel)).not.toContain("PRIVATE_DIAGNOSTIC");expect(text(panel)).not.toContain("Readiness check returned HTTP 503");
    o.startError=0;click(control(panel,/refresh journal/i));await flush();await flush();expect(journalCalls()).toHaveLength(2);expect(text(panel)).toContain("Readiness check returned HTTP 503.");boundRead();
  });
  it.each([401,403,404])("status %s cannot leave an earlier journal visible as a successful fresh result",async(status)=>{
    const el=await load(),panel=journal(el);expect(text(panel)).toContain("Readiness check returned HTTP 503.");o.startError=status;
    click(control(panel,/refresh journal/i));await flush();await flush();expect(text(panel)).not.toContain("Readiness check returned HTTP 503.");expect(text(panel)).not.toContain("PRIVATE_DIAGNOSTIC");boundRead();
  });
  it("rejects even valid-looking journal rows when the signed-in scope echoes a sibling attempt",async()=>{
    o.mismatch=true;const el=await load(),panel=journal(el);expect(text(panel)).not.toContain("Readiness check returned HTTP 503.");expect(match(panel,"button",/load older entries/i)).toBeFalsy();boundRead();
  });
  it("late old-page responses cannot pollute a newly selected attempt, even for the same revision",async()=>{
    const el=await load();o.holdOlder=true;click(control(journal(el),/load older entries/i));await flush();expect(settleOlder).toBeTypeOf("function");
    setPath(sibling);const view=await Page({params:Promise.resolve({deploymentId:sibling})});rerender(el,view);await flush();await flush();expect(text(journal(el))).toContain("Second attempt began");
    settleOlder!();await flush();expect(text(journal(el))).not.toContain("Configuration recorded before deployment");boundRead();
  });
  it("a transient older read preserves already verified rows and retries the same cursor without restarting the deployment",async()=>{
    o.olderError=503;const el=await load(),panel=journal(el);click(control(panel,/load older entries/i));await flush();await flush();
    expect(text(panel)).toContain("Readiness check returned HTTP 503.");expect(text(panel)).not.toContain("PRIVATE_DIAGNOSTIC");
    o.olderError=0;click(control(panel,/retry older entries/i));await flush();await flush();expect(text(panel)).toContain("Earlier prepare record");
    expect(journalCalls().map(c=>c.cursor)).toEqual([null,older,older]);boundRead();
  });
  it("an expired cursor keeps usable current records but no longer offers the same invalid continuation",async()=>{
    o.olderError=409;const el=await load(),panel=journal(el);click(control(panel,/load older entries/i));await flush();await flush();
    expect(text(panel)).toContain("Readiness check returned HTTP 503.");expect(text(panel)).toMatch(/refresh.*journal/i);
    expect(match(panel,"button",/load older entries|retry older entries/i)).toBeFalsy();o.olderError=0;
    click(control(panel,/refresh journal/i));await flush();await flush();expect(match(panel,"button",/load older entries/i)).toBeDefined();boundRead();
  });
  it("an inaccessible older page is not permission to keep showing the previous record",async()=>{
    o.olderError=403;const el=await load(),panel=journal(el);click(control(panel,/load older entries/i));await flush();await flush();
    expect(text(panel)).not.toContain("Readiness check returned HTTP 503.");expect(text(panel)).not.toContain("PRIVATE_DIAGNOSTIC");boundRead();
  });
  it("overlapping or wrongly ordered page evidence cannot introduce new historic entries",async()=>{
    o.overlap=true;const el=await load(),panel=journal(el);click(control(panel,/load older entries/i));await flush();await flush();
    expect(text(panel)).not.toContain("Earlier prepare record");expect(text(panel)).not.toContain("Configuration recorded before deployment");boundRead();
  });
  it("switching principals drops the old page and discards an in-flight earlier read, even for the same attempt",async()=>{
    const el=await load();o.holdOlder=true;click(control(journal(el),/load older entries/i));await flush();expect(settleOlder).toBeTypeOf("function");
    person="second-operator";rerender(el,await Page({params:Promise.resolve({deploymentId:attempt})}));await flush();await flush();
    expect(text(journal(el))).toContain("Another authorized session read this run");settleOlder!();await flush();
    expect(text(journal(el))).not.toContain("Configuration recorded before deployment");boundRead();
  });
  it("an active run's manually opened record also avoids creating a streaming connection",async()=>{
    o.active=true;const el=await load();expect(journal(el)).not.toBeNull();expect(text(journal(el))).not.toMatch(/auto-follow|live connected/i);expect(streams).toBe(0);boundRead();
  });
});
