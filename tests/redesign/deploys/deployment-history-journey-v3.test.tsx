/**
 * The real client history workspace, including native history choice/selected
 * detail + actual route reached by each generated deep link. Only the signed
 * contexts and same-origin HTTP transport are local fixtures; no mutations,
 * provider access, streaming service or real accounts. Not a live-router test.
 */
import {afterEach,beforeEach,describe,it,expect,vi} from "vitest";
import {DeploysWorkspace} from "@/app/(product)/p/[slug]/deploys/deploys-workspace";
import DetailPage from "@/app/(product)/p/[slug]/deploys/[deploymentId]/page";
import {emptyManifest,type Deployment,type Environment,type Revision} from "@/lib/domain/types";
import {snapshotRequestedPlacement} from "@/lib/view/recorded-deployment-target";
import {captureReviewFragment} from "../capture-review-fragment";
import {svc,step} from "../view/fixtures";
import {click,flush,mount,text} from "../../screens/platform/render";

type NativeCase="customer-owned"|"zenith-managed";
let nativeMode:NativeCase|undefined,nativeStatus:Deployment["status"]="awaiting_approval",wrongBoundary="",localOnly=false;
const {state,nav,refresh}=vi.hoisted(()=>({state:{unknown:false,ambiguous:false,first:false,wrongRun:false,foreignEnv:false,cancelled:false,noPrior:false},nav:{replace:vi.fn(),push:vi.fn(),prefetch:vi.fn()},refresh:vi.fn()}));
const ws="workspace-studio",pid="portfolio",eid="staging",who="operator",slug="portfolio",clock="2026-12-18T10:06:00.000Z";
const actor={id:who,name:"Studio operator",type:"user" as const};
const recent="attempt-portfolio-b",old="attempt-portfolio-a",prior="attempt-baseline";
const oldTarget={id:"customer-east",workspaceId:ws,label:"Studio East",provider:"aws" as const,status:"healthy" as const,region:"us-east-1",grantedPermissions:[],lastCheckedAt:clock,createdAt:clock};
const nowTarget={...oldTarget,id:"new-europe",label:"Studio Europe",region:"eu-west-1"};
const currentProject={id:pid,workspaceId:ws,slug,name:"Portfolio",workingManifest:emptyManifest(),createdAt:clock,origin:{type:"blank" as const}};
function environment():Environment{return {id:eid,projectId:pid,name:"Staging",class:"staging",connectionId:nowTarget.id,region:nowTarget.region,baseDomain:"portfolio.example",
  policies:{allowStatefulDeletion:false,approvalRequired:false},createdAt:clock,...(state.first?{}:{deployedRevisionId:"rev-2"})};}
function revision(n:number):Revision {return {id:"rev-"+n,projectId:pid,number:n,manifest:{...emptyManifest(),services:[svc("web",{name:"Portfolio web",replicas:1,source:{type:"image",image:"portfolio-web:v"+n}})]},
  author:actor,message:"Portfolio release "+n,createdAt:"2026-12-18T08:00:00.000Z"};}
function buildRun(id:string):Deployment {
  const base=id===prior,n=base?2:state.first?1:3,at=base?"2026-12-18T08:00:00.000Z":id===recent?"2026-12-18T10:00:00.000Z":"2026-12-18T09:40:00.000Z",begin=new Date(Date.parse(at)-42_000).toISOString();
  const phase=(seq:number,p:"prepare"|"release"|"verify",s:"done"|"failed"|"running"|"pending")=>({...step(seq,p,s,undefined,s==="failed"?"Readiness check returned HTTP 503":undefined),startedAt:begin,...(s==="done"||s==="failed"?{endedAt:at}:{})});
  const d:Deployment={id,projectId:pid,environmentId:eid,revisionId:"rev-"+n,status:base?"succeeded":state.cancelled?"cancelled":"failed",
    steps:base?[phase(0,"prepare","done"),phase(1,"release","done"),phase(2,"verify","done")]:state.ambiguous?[phase(0,"prepare","done"),phase(1,"release","running")]:
      state.cancelled?[phase(0,"prepare","done")]:[phase(0,"prepare","done"),phase(1,"release","done"),phase(2,"verify","failed")],
    changeSummary:"Update the portfolio service",createdAt:begin,startedAt:begin,endedAt:at,estCostDeltaUsd:0,actor,outputs:[],executor:"workflow",
    ...(!base&&!state.first&&!state.noPrior?{previousRevisionId:"rev-2"}:{}),...(id===recent?{retryOf:old}:{})};
  if(nativeMode && id===recent)return {...d,executionProtocol:"explicit-v1",operationId:wrongBoundary==="no-operation" ? undefined : "native-op",
    ...(wrongBoundary==="held-conflict"?{guidedReviewHeld:true}:{}),...(wrongBoundary==="workspace-row"?{workspaceId:"outside"}:{}),
    status:nativeStatus,steps:[],outputs:[{key:"host",label:"Untrusted origin",value:"https://not-serving.test",kind:"url"}],changeSummary:"Untrusted status summary"};
  if(state.unknown)return d;
  const requestedPlacement=snapshotRequestedPlacement(d,ws,currentProject,{...environment(),connectionId:oldTarget.id,region:oldTarget.region},revision(n),[oldTarget]);
  if(!requestedPlacement)throw Error("Synthetic requested placement must pass production admission");
  return {...d,requestedPlacement};
}
function current(){
  const env=environment(),runs=[buildRun(recent),buildRun(old),...(state.first?[]:[buildRun(prior)])],revisions=[...(state.first?[]:[2]),state.first?1:3].map(n=>{const r=revision(n);return {id:r.id,number:r.number,author:r.author,message:r.message,createdAt:r.createdAt};});
  return {project:currentProject,environments:[env],selectedEnv:env,selectedEnvId:env.id,deployments:runs.slice(0,1),revisions,changesets:{},workingIssues:[],findings:[],refresh,setSelectedEnv:vi.fn(),runs};
}
let context=current();
function shell(){return {boot:{workspace:{id:ws},user:{id:who,email:"operator@example.test"},role:"admin",auth:{configured:!localOnly},projects:[currentProject],environments:context.environments,
  providers:[{id:"aws",displayName:"AWS",available:true}],connections:[nowTarget],edition:{awsPrivate:true}},catalog:[],refresh};}
vi.mock("@/components/shell/project-context",async original=>({...await original<object>(),useProjectData:()=>context,useProjectDataOptional:()=>context}));
vi.mock("@/components/shell/shell-context",async original=>({...await original<object>(),useShell:shell,useShellOptional:shell}));
vi.mock("next/navigation",()=>({usePathname:()=>location.pathname,useSearchParams:()=>new URLSearchParams(location.search),useRouter:()=>nav}));
const json=(obj:unknown,code=200)=>new Response(JSON.stringify(obj),{status:code,headers:{"content-type":"application/json"}});
const unknown:string[]=[];
function transport(input:RequestInfo|URL,init?:RequestInit):Promise<Response>{
  const u=new URL(String(input),location.origin),method=(init?.method??"GET").toUpperCase();
  if(u.origin!==location.origin||method!=="GET"){unknown.push(u.pathname+" "+method);throw Error("No outside calls/writes");}
  const scope={workspaceId:ws,projectId:pid,environmentId:eid};
  if(u.pathname==="/api/environments/"+eid+"/deployments"){
    const rows=u.searchParams.get("status")==="succeeded"?context.runs.filter(r=>r.status==="succeeded"):context.runs;
    return Promise.resolve(json({scope,deployments:rows,total:rows.length}));
  }
  if(nativeMode && u.pathname==="/api/deployments/"+recent+"/verified-release"){
    const source=u.searchParams.get("source");
    for(const [k,v] of Object.entries({workspace:ws,principal:who,project:pid,env:eid,revision:"rev-3",operation:"native-op"}))expect(u.searchParams.get(k)).toBe(v);
    return Promise.resolve(json({scope:{...scope,role:"admin",principalId:who,deploymentId:recent,revisionId:"rev-3",operationId:wrongBoundary==="verified-echo"?"other-op":"native-op"},
      page:{source,after:0},result:{intent:"deploy",mode:nativeMode,state:"approval_pending",canReviewApproval:true,steps:[],serving:{state:"unverified"},recovery:"prior-not-proven",
        cleanup:{resources:"not-confirmed",billing:{state:"not-confirmed"}},monitoring:null,journal:{kind:source,state:"unavailable",entries:[],after:null}}}));

  }
  // Screen 15 extends the read-only recovery destination with one GET. This
  // scoped AWS refusal may explain the option; it must not run or plan it.
  const eligibility=/^\/api\/deployments\/([\w-]+)\/retry-eligibility$/.exec(u.pathname);
  if(eligibility){
    const run=context.runs.find(r=>r.id===eligibility[1]);
    expect(run).toBeDefined();
    for(const [k,v] of Object.entries({workspace:ws,principal:who,project:pid,env:eid,revision:run!.revisionId})) expect(u.searchParams.get(k)).toBe(v);
    return Promise.resolve(json({scope:{...scope,principalId:who,role:"admin",deploymentId:eligibility[1],revisionId:run!.revisionId},
      code:"unsupported-target",checkedAt:clock,validUntil:new Date(Date.parse(clock)+30000).toISOString()}));
  }
  const detail=/^\/api\/deployments\/([\w-]+)$/.exec(u.pathname);
  if(detail){const wanted=detail[1],d=context.runs.find(r=>r.id===(state.wrongRun?recent:wanted));
    return Promise.resolve(d?json({scope:{...scope,deploymentId:wanted},deployment:state.foreignEnv?{...d,environmentId:"another-env"}:wrongBoundary==="protocol-change"?{...d,executionProtocol:undefined}:d}):json({error:{message:"Unavailable"}},404));}
  const rev=/^\/api\/revisions\/rev-(\d+)$/.exec(u.pathname);
  if(rev)return Promise.resolve(json({revision:revision(Number(rev[1]))}));
  if(u.pathname==="/api/environments/"+eid+"/planning-estimates" && u.searchParams.get("kind")==="revision" && ["rev-1","rev-2","rev-3"].includes(u.searchParams.get("revision")??""))
    return Promise.resolve(json({error:{message:"No estimate for this recorded revision"}},404));
  if(u.pathname==="/api/projects/"+pid+"/audit"){expect(u.searchParams.get("env")).toBe(eid);return Promise.resolve(json({events:[]}));}
  const log=/^\/api\/deployments\/([\w-]+)\/logs$/.exec(u.pathname);
  if(log){const id=log[1],view=u.searchParams.get("view"),run=context.runs.find(d=>d.id===id);
    expect(run).toBeDefined();
    for(const [k,v] of Object.entries({workspace:ws,principal:who,project:pid,env:eid,revision:run!.revisionId}))expect(u.searchParams.get(k)).toBe(v);
    return Promise.resolve(json({scope:{...scope,principalId:who,role:"admin",deploymentId:id,revisionId:run!.revisionId},deploymentId:id,view,origin:"workflow-journal",providerOutput:"not-collected",runStatus:"failed",buildStep:null,
      checkedAt:clock,partial:false,limited:false,lines:[{seq:1,ts:clock,stepId:"s2",stream:"info",line:id===old?"Original attempt recorded":"Retry attempt recorded"}]}));}
  unknown.push(u.pathname);throw Error("Unexpected synthetic route: "+u.pathname);
}
let fetcher:ReturnType<typeof vi.fn<typeof transport>>;
beforeEach(()=>{nativeMode=undefined;nativeStatus="awaiting_approval";wrongBoundary="";localOnly=false;vi.useFakeTimers({toFake:["Date"]});vi.setSystemTime(new Date(clock));Object.assign(state,{unknown:false,ambiguous:false,first:false,wrongRun:false,foreignEnv:false,cancelled:false,noPrior:false});
  context=current();refresh.mockClear();unknown.length=0;window.history.replaceState(null,"","/p/"+slug+"/deploys?env="+eid);fetcher=vi.fn(transport);vi.stubGlobal("fetch",fetcher);});
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
const start=async(query?:string)=>{context=current();if(query)window.history.replaceState(null,"","/p/"+slug+"/deploys?env="+eid+"&"+query);const el=mount(<DeploysWorkspace/>);await flush();await flush();return el;};
const label=(el:Element)=>el.getAttribute("aria-label")??text(el);
const find=(el:Element,sel:string,re:RegExp)=>[...el.querySelectorAll<HTMLElement>(sel)].find(x=>re.test(label(x)));
const link=(el:Element,re:RegExp)=>find(el,"a",re) as HTMLAnchorElement|undefined;
const selected=(el:Element)=>el.querySelector<HTMLElement>('button[data-deployment][aria-pressed="true"]');
const attempts=(el:Element)=>Array.from(el.querySelectorAll<HTMLButtonElement>("button[data-deployment]"));
const region=(el:Element)=>el.querySelector('[aria-label="Selected deployment attempt"]')!;
function byId(el:Element,id:string){const row=el.querySelector<HTMLButtonElement>('button[data-deployment="'+id+'"]');if(!row)throw Error("No mounted history row "+id);return row;}
function assertReadOnly(el:HTMLElement){expect(unknown,unknown.join(", ")).toEqual([]);expect(fetcher.mock.calls.every(([_,x])=>!x?.method||x.method==="GET")).toBe(true);expect(el.querySelector('a[href^="https:"],form[action]')).toBeNull();}
function proofLinks(el:HTMLElement,id:string){
  const journal=link(el,/recorded run journal/i),review=link(el,/review recovery/i);
  expect(journal).toBeDefined();expect(review).toBeDefined();
  const u=new URL(journal!.href),r=new URL(review!.href);
  expect(u.pathname).toBe("/p/"+slug+"/deploys/"+id);expect(u.searchParams.get("env")).toBe(eid);expect(u.searchParams.get("section")).toBe("log");expect(u.hash).toBe("#deployment-log");
  expect(r.pathname).toBe(u.pathname);expect(r.searchParams.get("env")).toBe(eid);expect(r.searchParams.get("view")).toBe("details");expect(r.searchParams.get("section")).toBe("recovery");expect(r.hash).toBe("#deployment-recovery");expect(r.href).not.toBe(u.href);return {journal:u,review:r};
}
function expand(el:Element,re:RegExp){const s=find(el,"summary",re);expect(s).toBeDefined();const d=s!.closest("details")!;if(!d.open)click(s!);expect(d.open).toBe(true);return d;}
async function destination(u:URL,id:string){window.history.replaceState(null,"",u.href);const el=mount(await DetailPage({params:Promise.resolve({deploymentId:id})}));await flush();await flush();return el;}

describe("the actual selected-attempt history workspace",()=>{
  const watchStreams=()=>{const urls:string[]=[];class Source{readyState=0;constructor(url:string|URL){urls.push(String(url));} addEventListener(){} removeEventListener(){} close(){}}
    vi.stubGlobal("EventSource",Source);return urls;};
  it.each(["customer-owned","zenith-managed"] as const)("opens a %s release only in the canonical scoped record; no legacy approval, cancellation, journal, or SSE",async mode=>{
    nativeMode=mode;nativeStatus=mode==="customer-owned"?"awaiting_approval":"succeeded";const urls=watchStreams(),el=await start();
    const card=el.querySelector('[aria-label="AWS release record"]');expect(card).not.toBeNull();expect(text(byId(el,recent))).toContain("AWS release");
    expect(text(el)).not.toMatch(/Untrusted (origin|status summary)|successful deploy|Restore revision|Approve deployment|Cancel deployment|is live/i);
    expect(card!.querySelectorAll("a")).toHaveLength(1);const anchor=link(card!,/Open release details/i)!;
    expect(anchor.getAttribute("href")).toBe("/p/portfolio/deploys/"+recent+"?env=staging&view=details");
    expect(urls).toEqual([]);expect(fetcher.mock.calls.some(([u])=>/verified-release|operations|logs|events|\/revisions\//.test(String(u)))).toBe(false);
    const dest=await destination(new URL(anchor.href),recent);
    expect(text(dest.querySelector("h1")!)).toBe("Awaiting independent approval");
    expect(dest.querySelector('[aria-label="Independent deployment approval"]')).not.toBeNull();
    expect(text(dest)).toContain("Not verified for this revision.");expect(dest.querySelector('a[href^="https:"]')).toBeNull();
    expect(urls).toEqual([]);expect(fetcher.mock.calls.some(([u])=>String(u).includes("/"+recent+"/verified-release?"))).toBe(true);
    expect(fetcher.mock.calls.some(([u])=>/\/logs\?|\/operations\/|\/events|\/revisions\//.test(String(u)))).toBe(false);assertReadOnly(dest);
  });
  it.each(["workspace-row","held-conflict","no-operation","protocol-change","local-demo"])("rejects %s before exposing an explicit release or legacy controls",async bad=>{
    nativeMode="customer-owned";wrongBoundary=bad;localOnly=bad==="local-demo";const urls=watchStreams(),el=await start("deployment="+recent);
    expect(el.querySelector('[aria-label="AWS release record"]')).toBeNull();expect(link(el,/Open release details|Open local hold details/i)).toBeUndefined();
    expect(text(el)).not.toMatch(/Untrusted (origin|status summary)|Approve deployment|Cancel deployment/i);expect(urls).toEqual([]);assertReadOnly(el);
  });
  it("does not attach an independent approval or private output to a different operation’s evidence",async()=>{
    nativeMode="zenith-managed";wrongBoundary="verified-echo";const urls=watchStreams(),el=await start(),dest=await destination(new URL(link(el,/Open release details/i)!.href),recent);
    expect(text(dest)).toMatch(/evidence unavailable/i);expect(dest.querySelector('[aria-label="Independent deployment approval"]')).toBeNull();
    expect(text(dest)).not.toMatch(/Untrusted|Awaiting independent approval/);expect(urls).toEqual([]);assertReadOnly(dest);
  });

  it("puts the saved failed check, attempt identity, exact journal and historical vs current target in reach",async()=>{
    const el=await start();expect(selected(el)?.dataset.deployment).toBe(recent);const card=region(el);expect(text(card)).toMatch(/Verification failed/i);expect(text(card)).toMatch(/Readiness check returned HTTP 503/i);
    expect(el.textContent).toContain(recent);const times=Array.from(el.querySelectorAll("time")).map(t=>t.dateTime);expect(times).toContain("2026-12-18T10:00:00.000Z");
    const target=expand(el,/deployment targets/i);expect(text(target)).toContain(oldTarget.label);expect(text(target)).toContain(nowTarget.label);expect(text(target)).toContain("us-east-1");expect(text(target)).toContain("eu-west-1");
    proofLinks(el,recent);expect(link(el,/(?:View )?current Staging metrics/i)?.getAttribute("href")).toMatch(/metrics\?env=staging/);assertReadOnly(el);
    captureReviewFragment("recovery-detail-attempt",el);
  });
  it("two retries for the same revision have distinguishable history controls and never share journal/recovery destinations",async()=>{
    const el=await start();expect(attempts(el).length).toBe(3);expect(label(byId(el,recent))).not.toBe(label(byId(el,old)));
    const b=proofLinks(el,recent);click(byId(el,old));await flush();expect(selected(el)?.dataset.deployment).toBe(old);const a=proofLinks(el,old);
    expect(a.review.href).not.toBe(b.review.href);expect(a.journal.href).not.toBe(b.journal.href);assertReadOnly(el);
  });
  it("a partial terminal attempt stops without guessing failed phase, address, or historic account",async()=>{
    state.first=true;state.ambiguous=true;state.unknown=true;const el=await start();const incident=region(el);expect(incident).not.toBeNull();
    expect(text(incident)).toMatch(/failed|stopped|interrupted/i);expect(text(incident)).not.toMatch(/Build failed|Deploy failed|Verification failed|HTTP \d{3}|Revision 2 is live/i);
    const targets=expand(el,/deployment targets/i);expect(text(targets)).toMatch(/not recorded|unavailable|unknown/i);expect(text(targets)).not.toContain(oldTarget.label);
    expect(text(targets)).toContain(nowTarget.label);assertReadOnly(el);captureReviewFragment("recovery-detail-unknown",el);
  });
  it("following the real history journal link reads the selected retry’s stored journal, not the sibling or provider stream",async()=>{
    const el=await start();click(byId(el,old));await flush();const {journal}=proofLinks(el,old);
    expect(fetcher.mock.calls.some(([u])=>String(u).includes("/logs?"))).toBe(false);
    const dest=await destination(journal,old);const journalRegion=dest.querySelector('[aria-label="Recorded run journal"]');
    expect(journalRegion).not.toBeNull();expect(text(journalRegion!)).toContain("Original attempt recorded");expect(text(journalRegion!)).not.toContain("Retry attempt recorded");
    expect(fetcher.mock.calls.some(([u])=>String(u).includes("/"+recent+"/logs"))).toBe(false);assertReadOnly(dest);
  });
  it("the Recovery link actually opens review, with no draft change, provider action, or recovery start",async()=>{
    const el=await start();click(byId(el,old));await flush();const {review}=proofLinks(el,old),dest=await destination(review,old);
    expect(text(dest.querySelector("h1")!)).toMatch(/review recovery|recovery review/i);expect(dest.querySelector('h1')?.textContent).not.toBe("Deployment details");expect(dest.querySelector('input[type="radio"]:checked')).toBeNull();assertReadOnly(dest);
  });
  it("reading a completed attempt and its recorded journal never starts a live session output stream",async()=>{
    const subscribed:string[]=[];
    // An available EventSource is essential: simply omitting it would make
    // the client silently skip its stream and give a false-positive test.
    class SyntheticEventSource {static CONNECTING=0; static OPEN=1;static CLOSED=2;readyState=0;
      constructor(url:string|URL){subscribed.push(String(url));} addEventListener(){} removeEventListener(){} close(){} }
    vi.stubGlobal("EventSource",SyntheticEventSource);
    const el=await start();expect(subscribed).toEqual([]);
    const journal=proofLinks(el,recent).journal,dest=await destination(journal,recent);
    expect(dest.querySelector('[aria-label="Recorded run journal"]')).not.toBeNull();expect(subscribed).toEqual([]);
    assertReadOnly(dest);
  });
  it("a same-revision sibling returned for the exact journal link cannot leak through as the requested journal",async()=>{
    const el=await start();click(byId(el,old));await flush();const journal=proofLinks(el,old).journal;
    state.wrongRun=true;const dest=await destination(journal,old);
    expect(dest.querySelector('[aria-label="Recorded run journal"]')).toBeNull();expect(text(dest)).toMatch(/not found|unavailable|didn.t load|couldn.t (?:load|read)/i);
    expect(fetcher.mock.calls.some(([u])=>/\/logs\?/.test(String(u)))).toBe(false);assertReadOnly(dest);
  });
  it("a cancelled run cannot claim it failed verification or has an operational HTTPS address",async()=>{
    state.cancelled=true;const el=await start(),card=region(el);expect(text(card)).toMatch(/cancelled/i);expect(text(card)).not.toMatch(/verification failed|HTTP 503|is serving|is live/i);assertReadOnly(el);
  });
  it.each(["wrongRun","foreignEnv"] as const)("does not pass along a mismatched %s deep link as the requested historical attempt",async how=>{
    state[how]=true;const el=await start("deployment="+old);const links=Array.from(el.querySelectorAll<HTMLAnchorElement>("a"));
    expect(links.some(a=>/review recovery|recorded run journal/i.test(label(a))&&new URL(a.href).pathname.endsWith("/"+old))).toBe(false);
    const issue=[...el.querySelectorAll('[role="alert"],[role="status"]')].find(n=>/requested|exact|this deployment|another (?:project|environment)|deployment (?:was|is|record)/i.test(text(n)));
    expect(issue).toBeDefined();expect(text(issue!)).toMatch(/unavailable|not (?:found|available)|different|another|could not|couldn.t read|did not match/i);assertReadOnly(el);
  });
});
