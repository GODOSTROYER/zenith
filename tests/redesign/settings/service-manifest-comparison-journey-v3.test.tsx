/**
 * The mounted, 468px production Service panel from ?service=api&tab=variables.
 * Contexts contain only synthetic project/session rows. The network double permits
 * the same-origin comparison/read contract and rejects ALL mutations and cloud calls.
 */
import {act} from "react";
import {afterEach,beforeEach,describe,it,expect,vi} from "vitest";
import ServicePanel from "@/components/panels/service";
import {Panel} from "@/components/ui/panel";
import {emptyManifest,type Environment,type Service} from "@/lib/domain/types";
import {serviceConfigComparison} from "@/lib/view/service-config-comparison";
import {captureReviewFragment} from "../capture-review-fragment";
import {click,flush,mount,rerender,text} from "../../screens/platform/render";

const {state,refresh,close,nav}=vi.hoisted(()=>({
  state:{actor:"reviewer",role:"editor" as "editor"|"viewer"|null,envId:"stage",revisionId:"recorded-7" as string|undefined},
  refresh:vi.fn(),close:vi.fn(),nav:{push:vi.fn(),replace:vi.fn(),prefetch:vi.fn()},
}));
const workspaceId="studio-ws", projectId="portfolio-project", name="portfolio-api";
const privateMarkers=["UNPRINTED-OLD-LITERAL","UNPRINTED-CURRENT-LITERAL","UNPRINTED-OLD-REF","UNPRINTED-NEW-REF","UNPRINTED-LOCAL-FILE","UNPRINTED-LOCAL-VALUE","UNPRINTED-UPSTREAM-DETAIL"];
const currentEntries:Service["env"]=[{key:"TZ",value:privateMarkers[1]},{key:"LOG_LEVEL",secretRef:"vault:"+privateMarkers[3]}];
const oldEntries:Service["env"]=[{key:"LOG_LEVEL",value:privateMarkers[0]},{key:"API_TOKEN",secretRef:"vault:"+privateMarkers[2]}];
const service=(entries:Service["env"]=currentEntries):Service=>({id:"api",name,kind:"web",source:{type:"image",image:"portfolio-api:v7"},port:3000,size:"small",replicas:1,ownership:"managed",env:entries});
const environment=():Environment=>({id:state.envId,projectId,name:state.envId==="stage"?"Staging":"Preview",class:"staging",connectionId:"aws-internal",region:"us-east-1",
  ...(state.revisionId?{deployedRevisionId:state.revisionId}:{}),baseDomain:"portfolio.example",policies:{approvalRequired:false,allowStatefulDeletion:false},createdAt:"2026-01-01T00:00:00Z"});
const currentManifest={...emptyManifest(),services:[service()]};
function context(){const env=environment(); return {project:{id:projectId,workspaceId,slug:"portfolio",name:"Portfolio",workingManifest:currentManifest},manifestHash:"a".repeat(64),
  selectedEnv:env,selectedEnvId:env.id,environments:[env],deployments:[],changesets:{},workingIssues:[],findings:[],setSelectedEnv:vi.fn(),refresh,
  revisions:state.revisionId?[{id:state.revisionId,number:7,message:"Recorded for review",author:{id:"reviewer",type:"user",name:"Reviewer"},createdAt:"2026-01-01T01:00:00Z"}]:[]};}
let project=context();
function shell(){return {boot:{workspace:{id:workspaceId},role:state.role,user:{id:state.actor},auth:{configured:true},projects:[project.project],environments:project.environments},catalog:[],refresh};}
vi.mock("@/components/shell/project-context",async original=>({...await original<object>(),useProjectData:()=>project,useProjectDataOptional:()=>project}));
vi.mock("@/components/shell/shell-context",async original=>({...await original<object>(),useShell:shell,useShellOptional:shell}));
vi.mock("next/navigation",()=>({useRouter:()=>nav,usePathname:()=>"/p/portfolio",useSearchParams:()=>new URLSearchParams("env="+state.envId+"&panel=service&service=api&tab=variables")}));
const params={service:"api",tab:"variables"};
function route(){return <Panel open onClose={close}><ServicePanel params={params} close={close}/></Panel>;}

type Mode="many"|"differ"|"same"|"new-service"|"collision"|"fail"|"foreign-echo"|"denied";
let mode:Mode="differ";
let read:ReturnType<typeof vi.fn<(input:RequestInfo|URL,init?:RequestInit)=>Promise<Response>>>;
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json"}});
function projected(){
  const recorded=mode==="many"?[service([...oldEntries,...Array.from({length:9},(_,i)=>({key:"OUTDATED_"+i,value:"former"}))])]:mode==="collision"?[service([...oldEntries,oldEntries[0]!])]:mode==="new-service"?[]:[service(mode==="same"?currentEntries:oldEntries)];
  const env=environment(), rv={id:state.revisionId!,projectId,number:7,manifest:{...emptyManifest(),services:recorded}};
  const comparison=serviceConfigComparison(projectId,env,service(),rv);
  const result={workspaceId,principalId:mode==="foreign-echo"?"other-reviewer":state.actor,projectId,environmentId:env.id,serviceId:"api",revisionId:rv.id,comparison};
  expect(JSON.stringify(result)).not.toMatch(/UNPRINTED/);
  return result;
}
function wire(input:RequestInfo|URL,init?:RequestInit):Promise<Response>{
  const u=new URL(String(input),window.location.origin),method=String(init?.method??"GET").toUpperCase();
  if(u.origin!==window.location.origin||method!=="GET") throw Error("No outside reads, action, upload or deploy in this fixture");
  if(u.pathname==="/api/secrets")return Promise.resolve(json({configured:true,workspaceId,secrets:[]}));
  if(u.pathname!=="/api/projects/"+projectId+"/service-config-comparison")throw Error("Unexpected source read "+u.pathname);
  expect(u.searchParams.get("workspaceId")).toBe(workspaceId);expect(u.searchParams.get("principalId")).toBe(state.actor);
  expect(new Headers(init?.headers).get("x-zenith-workspace")).toBe(workspaceId);expect(u.searchParams.get("environmentId")).toBe(state.envId);
  expect(u.searchParams.get("serviceId")).toBe("api");expect(u.searchParams.get("revisionId")).toBe(state.revisionId);
  return Promise.resolve(mode==="fail"||mode==="denied"?json({error:{message:privateMarkers[6],fix:"Do not display upstream details"}},mode==="fail"?503:403):json(projected()));
}
beforeEach(()=>{Object.assign(state,{actor:"reviewer",role:"editor",envId:"stage",revisionId:"recorded-7"});project=context();mode="differ";close.mockReset();refresh.mockReset();
  nav.push.mockClear();nav.replace.mockClear();read=vi.fn<(input:RequestInfo|URL,init?:RequestInit)=>Promise<Response>>(wire);vi.stubGlobal("fetch",read);});
afterEach(()=>vi.unstubAllGlobals());
const reads=()=>read.mock.calls.map(([i])=>String(i));
const relevant=()=>reads().filter(p=>p.includes("/service-config-comparison"));
const closedWithoutWrites=()=>{expect(read.mock.calls.every(([,i])=>(i?.method??"GET").toUpperCase()==="GET")).toBe(true);expect(reads().join(" ")).not.toMatch(/\/api\/revisions|\/api\/health|UNPRINTED/);expect(refresh).not.toHaveBeenCalled();};
const button=(el:ParentNode,re:RegExp)=>[...el.querySelectorAll<HTMLButtonElement>("button")].find(b=>re.test(b.getAttribute("aria-label")??text(b)));
const summary=(el:ParentNode)=>[...el.querySelectorAll<HTMLElement>("summary")].find(x=>/^Review (?:[0-9]+ )?changes?$/i.test(text(x))||/^Review (?:[0-9]+ )?changes?$/i.test(x.getAttribute("aria-label")??""));
const panel=(host:HTMLElement)=>host.querySelector<HTMLElement>('section[role="dialog"]')!;
const safe=(el:Element)=>privateMarkers.forEach(m=>expect(el.outerHTML).not.toContain(m));
function capture(id:"service-manifest-comparison"|"service-manifest-recovery",el:HTMLElement){safe(el);const wrap=document.createElement("div");wrap.append(el.cloneNode(true));captureReviewFragment(id,wrap);}
function filePicker(el:HTMLElement){return el.querySelector<HTMLInputElement>('input[type=file]')!;}
function selectFile(chooser:HTMLInputElement,readFile:()=>Promise<string>){const f=new File(["synthetic body"],privateMarkers[4]+".env",{type:"text/plain"});
  Object.defineProperty(f,"text",{value:readFile});Object.defineProperty(chooser,"files",{value:[f],configurable:true});
  act(()=>chooser.dispatchEvent(new Event("change",{bubbles:true})));}

describe("recorded manifest comparison via the real service Variables entry",()=>{
  it("opens the referenced API service; in one click exposes all added, changed and removed names, not values or reference locators",async()=>{
    const host=mount(route());await flush();const p=panel(host);expect(text(p)).toContain(name);expect(text(p)).toMatch(/project draft/i);expect(text(p)).toMatch(/Staging/i);expect(text(p)).toMatch(/revision 7/i);
    const s=summary(p);expect(s).toBeTruthy();expect(text(s!)).toMatch(/3 changes/);const d=s!.closest("details")!;expect(d.open).toBe(false);
    click(s!);expect(d.open).toBe(true);
    for(const [key,op] of [["TZ","added"],["LOG_LEVEL","changed"],["API_TOKEN","removed"]]){
      const label=[...d.querySelectorAll<HTMLElement>("code,span,dt,th")].find(x=>text(x)===key);
      expect(label,`missing ${key}`).toBeTruthy();const row=label!.closest("li,tr,div[data-change]");expect(row,`unassociated ${key}`).toBeTruthy();
      expect(text(row!)).toMatch(new RegExp(op,"i"));if(key==="LOG_LEVEL")expect(text(row!)).toMatch(/variable.*(?:ref|secret)/i);
      if(key==="API_TOKEN")expect(text(row!)).toMatch(/ref|secret/i);
    }
    expect(text(p)).toMatch(/doesn.t deploy|does not deploy|do not deploy|don.t deploy|deploy separately/i);expect(relevant()).toHaveLength(1);
    capture("service-manifest-comparison",p);closedWithoutWrites();
  });
  it("explains local-only inspection before native file choice, displays names only after selecting a file and dismisses without writing",async()=>{
    const host=mount(route());await flush();const p=panel(host),picker=filePicker(p);expect(picker).toBeTruthy();
    const choose=button(p,/inspect local .*env keys/i);expect(choose).toBeTruthy();expect(text(p)).toMatch(/keys only|key names only/i);
    const opens=vi.spyOn(picker,"click"),source=vi.fn(async()=>"LOCAL_COLOR="+privateMarkers[5]+"\n# note\nLOCAL_LOCALE=en_US\n");
    const calls=read.mock.calls.length;click(choose!);expect(opens).toHaveBeenCalledOnce();expect(source).not.toHaveBeenCalled();expect(text(p)).not.toContain("LOCAL_COLOR");
    selectFile(picker,source);await flush();expect(source).toHaveBeenCalledOnce();expect(text(p)).toContain("LOCAL_COLOR");expect(text(p)).toContain("LOCAL_LOCALE");safe(p);
    click(button(p,/dismiss preview/i)!);expect(text(p)).not.toContain("LOCAL_COLOR");expect(read.mock.calls).toHaveLength(calls);
    click(button(p.querySelector("footer")!,/^close panel$/i)!);expect(close).toHaveBeenCalledOnce();closedWithoutWrites();
  });
  it("does not resurrect file names when the open inspector changes environment while the local read is pending",async()=>{
    const host=mount(route());await flush();let finish!:(s:string)=>void;selectFile(filePicker(host),()=>new Promise<string>(r=>{finish=r;}));
    state.envId="preview";project=context();rerender(host,route());await flush();await act(async()=>finish("WRONG_ENV_KEY="+privateMarkers[5]));
    expect(text(host)).not.toContain("WRONG_ENV_KEY");expect(text(host)).toMatch(/Preview/);safe(panel(host));closedWithoutWrites();
  });
  it("changing project actor drops a completed preview and edit affordances instead of reusing the prior person's draft",async()=>{
    const host=mount(route());await flush();selectFile(filePicker(host),async()=>"LOCAL_USER_A=not-public");await flush();expect(text(host)).toContain("LOCAL_USER_A");
    state.actor="viewer-b";state.role="viewer";project=context();rerender(host,route());await flush();expect(text(host)).not.toContain("LOCAL_USER_A");
    const destructive=[...host.querySelectorAll<HTMLButtonElement>("button")].filter(b=>/^(?:edit|remove|rotate|reveal|save value|add variable)(?: |$)/i.test(b.getAttribute("aria-label")??text(b)));
    expect(destructive.every(b=>b.matches(":disabled")||b.getAttribute("aria-disabled")==="true")).toBe(true);closedWithoutWrites();
  });
  it.each(["actor","revision"] as const)("the prior local file does not follow a same-role %s change",async change=>{
    const host=mount(route());await flush();selectFile(filePicker(host),async()=>"PRIVATE_LOCAL_KEY=ignored");await flush();expect(text(host)).toContain("PRIVATE_LOCAL_KEY");
    if(change==="actor")state.actor="second-editor";else state.revisionId="recorded-8";
    project=context();rerender(host,route());await flush();expect(text(host)).not.toContain("PRIVATE_LOCAL_KEY");expect(relevant()).toHaveLength(2);closedWithoutWrites();
  });
  it("allows inspecting a larger diff by category and page without fetching again or searching the editor for removed entries",async()=>{
    mode="many";const host=mount(route());await flush();const d=summary(host)?.closest("details");expect(d).toBeTruthy();
    click(d!.querySelector("summary")!);const names=()=>[...d!.querySelectorAll("ul[aria-label] li code")].map(x=>text(x));
    expect(names()).toHaveLength(8);const next=button(d!,/^Next changes$/i);expect(next).toBeTruthy();click(next!);expect(names()).toHaveLength(4);
    const select=d!.querySelector("select")!;expect(select).toBeTruthy();act(()=>{select.value="added";select.dispatchEvent(new Event("change",{bubbles:true}));});
    expect(names()).toEqual(["TZ"]);expect(relevant()).toHaveLength(1);safe(panel(host));closedWithoutWrites();
  });
  it("keeps secret locators, formerly recorded literals, current values, and retained DOM titles outside both reading segments",async()=>{
    const host=mount(route());await flush();safe(panel(host));let s=summary(host);expect(s).toBeTruthy();click(s!);
    click(button(host,/^Secrets$/i)!);expect(host.querySelector('[data-seg=secrets]')?.getAttribute("aria-checked")).toBe("true");
    expect(text(panel(host))).toContain("LOG_LEVEL");safe(panel(host));click(button(host,/^Variables$/i)!);s=summary(host);expect(s).toBeTruthy();safe(panel(host));closedWithoutWrites();
  });
  it("identical safe entries give a real zero, without suggesting that running values or credentials were checked",async()=>{
    mode="same";const host=mount(route());await flush();expect(text(host)).toMatch(/no changes to recorded manifest entries/i);expect(summary(host)).toBeUndefined();
    expect(text(host)).not.toMatch(/everything matches|runtime verified|secrets match/i);expect(relevant()).toHaveLength(1);closedWithoutWrites();
  });
  it.each(["new-service","collision","foreign-echo","denied"] as const)("does not report a match or named diff on %s",async m=>{
    mode=m;const host=mount(route());await flush();expect(relevant()).toHaveLength(1);
    expect(text(host)).not.toMatch(/no changes to recorded manifest entries|matches this revision|review 3 changes/i);expect(summary(host)).toBeUndefined();
    expect(text(host)).toMatch(m==="new-service"?/not in|absent|not recorded|new service/i:/unavailable|not available|not checked/i);
    if(m==="denied"||m==="foreign-echo"){expect(button(host,/^reload comparison$/i)).toBeUndefined();expect(host.querySelector("[data-config-entries]")).toBeNull();expect(host.querySelector("input[type=file]")).toBeNull();}
    safe(panel(host));closedWithoutWrites();
  });
  it("retries the failed read for only the same immutable source; a fresh response actually restores names without a mutation",async()=>{
    mode="fail";const host=mount(route());await flush();expect(text(host)).toMatch(/comparison unavailable/i);expect(summary(host)).toBeUndefined();
    const retry=button(host,/^reload comparison$/i);expect(retry).toBeTruthy();capture("service-manifest-recovery",panel(host));
    const source=relevant();expect(source).toHaveLength(1);const initialOther=reads().filter(u=>!u.includes("/service-config-comparison"));
    mode="differ";click(retry!);await flush();expect(relevant()).toEqual([...source,...source]);expect(reads().filter(u=>!u.includes("/service-config-comparison"))).toEqual(initialOther);
    expect(summary(host)).toBeTruthy();safe(panel(host));closedWithoutWrites();
  });
  it("the first deployment has no recorded revision: no full-revision fetch, named diff or false match",async()=>{
    state.revisionId=undefined;project=context();const host=mount(route());await flush();expect(text(host)).toMatch(/no recorded revision/i);
    expect(summary(host)).toBeUndefined();expect(relevant()).toHaveLength(0);closedWithoutWrites();
  });
});
