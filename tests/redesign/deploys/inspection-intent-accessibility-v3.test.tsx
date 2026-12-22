/** @vitest-environment jsdom */
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {button,click,flush,mount,rerender,text} from "../../screens/platform/render";
import {DeploymentPage} from "@/app/(product)/p/[slug]/deploys/[deploymentId]/deployment-page";
import {releaseLinks} from "@/components/deploy/run/release-links";
import {inspectionIntent} from "@/components/deploy/run/inspection-intent";
const state=vi.hoisted(()=>({query:"",runId:"attempt",envId:"env",factsEnvId:"env",project:"project",factsProject:"project",status:"failed",
 loading:false,hasData:true,readError:false,live:"r2",previous:"r2",role:"viewer",principal:"actor",workspace:"ws",workspaceOfProject:"ws",scopeCalls:[] as {principalId:string;readOnly:boolean}[],writes:[] as string[],reads:[] as string[]}));
const route=(section:"log"|"recovery"|"summary")=>"env=env&view=details&section="+section;
const seed=()=>Object.assign(state,{query:route("recovery"),runId:"attempt",envId:"env",factsEnvId:"env",project:"project",factsProject:"project",status:"failed",loading:false,hasData:true,readError:false,live:"r2",previous:"r2",role:"viewer",principal:"actor",workspace:"ws",workspaceOfProject:"ws",scopeCalls:[],writes:[],reads:[]});
vi.mock("next/navigation",()=>({useSearchParams:()=>new URLSearchParams(state.query),useRouter:()=>({push:vi.fn(),replace:vi.fn(),prefetch:vi.fn()})}));
vi.mock("next/link",()=>({default:({children,prefetch:_prefetch,...rest}:React.ComponentProps<"a">&{prefetch?:boolean})=><a {...rest}>{children}</a>}));
vi.mock("@/components/deploy/run/use-deployment-run",()=>({useDeploymentRun:(_id:string,scope:{principalId:string;readOnly:boolean})=>(state.scopeCalls.push(scope),{deployment:state.hasData?{id:state.runId,projectId:state.project,environmentId:state.envId,status:state.status,revisionId:"r3",previousRevisionId:state.previous,createdAt:"2026-10-20T06:00:00.000Z",endedAt:"2026-10-20T06:02:00.000Z",actor:{type:"user",id:"u",name:"Demo"},steps:[],outputs:[],logs:[],changeSummary:"Edited site"}:null,error:state.readError?{status:403,message:"PRIVATE_SCOPE_DIAGNOSTIC"}:undefined,loading:state.loading,logs:[],streamOpen:false,refresh:vi.fn()})}));
vi.mock("@/components/deploy/run/use-release-facts",()=>({useReleaseFacts:()=>({environment:{id:state.factsEnvId,projectId:state.factsProject,deployedRevisionId:state.live,name:"Staging"},envName:"Staging",isProd:false,envSimulated:false,revisionNumber:3,previousNumber:2,liveNumber:2,isLiveNow:state.live==="r3",outcome:{},slug:"portfolio",projectId:state.factsProject,title:"Attempt 3"})}));
vi.mock("@/components/shell/shell-context",async orig=>{
 const scopedShell=()=>({boot:{user:{id:state.principal},workspace:{id:state.workspace},role:state.role},catalog:[]});
 return {...await orig<typeof import("@/components/shell/shell-context")>(),useShell:scopedShell,useShellOptional:scopedShell};
});
vi.mock("@/components/shell/project-context",async orig=>({...await orig<typeof import("@/components/shell/project-context")>(),useProjectDataOptional:()=>({project:{id:"project",workspaceId:state.workspaceOfProject},environments:[{id:"env",projectId:"project"}]})}));
vi.mock("@/components/shell/use-project-href",async orig=>({...await orig<typeof import("@/components/shell/use-project-href")>(),useProjectHref:()=>((path:string)=>"/p/portfolio/"+path)}));
vi.mock("@/app/(product)/p/[slug]/deploys/[deploymentId]/release-details",()=>({useRecordedRelease:()=>({}),useReleaseDetails:()=>({estimates:{},snapshotsLoading:false,snapshotsUnavailable:false,approval:undefined}),ReleaseDetailsCard:()=>null}));
vi.mock("@/app/(product)/p/[slug]/deploys/[deploymentId]/release-trace",()=>({ReleaseTrace:()=>null}));
const render=()=> <main><DeploymentPage deploymentId="attempt"/><button>Other work</button></main>;
beforeEach(()=>{seed();vi.stubGlobal("fetch",vi.fn(async(input,init)=>{
 const path=String(input),url=new URL(path,"http://fixture.invalid"),method=(init?.method??"GET").toUpperCase();if(method==="GET")state.reads.push(path);else state.writes.push(method+" "+path);
 if(method==="GET" && url.pathname==="/api/deployments/attempt/logs")return Response.json({scope:{workspaceId:state.workspace,principalId:state.principal,role:state.role,projectId:"project",environmentId:"env",deploymentId:"attempt",revisionId:"r3"},deploymentId:"attempt",view:url.searchParams.get("view"),origin:"engine-journal",providerOutput:"not-collected",runStatus:state.status,buildStep:null,limited:false,partial:false,checkedAt:new Date().toISOString(),lines:[{seq:1,ts:"2026-10-20T06:00:31.000Z",stepId:"step-ready",stream:"info",line:"A recorded fixture note"}]});
 return Response.json({error:{message:"Read not available."}},{status:404});
}));});
afterEach(()=>vi.unstubAllGlobals());
it("builds distinct exact destinations and rejects duplicate/mismatching section bindings",()=>{
 const a=releaseLinks("my team","env/a","d/3",3);
 expect(a.recovery).toBe("/p/my%20team/deploys/d%2F3?env=env%2Fa&view=details&section=recovery#deployment-recovery");
 expect(new Set([a.recovery,a.details,a.journal]).size).toBe(3);expect(a.returnToSummary).toMatch(/section=summary#deployment-summary$/);
 for(const q of ["env=unknown&view=details&section=recovery",route("recovery")+"&env=env",route("recovery")+"&section=log","env=env&section=recovery","env=env&view=details&section=unsupported"]){
  expect(inspectionIntent(new URLSearchParams(q),"env")).toBe("invalid");}
});
it("direct recovery is a focused native heading with no preselected remedy, no plan or execution; return focuses the actual summary heading",async()=>{
 const h=mount(render()),title=h.querySelector<HTMLElement>("#deployment-recovery")!;
 expect(title.matches("h1[tabindex='-1']")).toBe(true);expect(text(title)).toBe("Review recovery");expect(document.activeElement).toBe(title);
 expect(h.querySelector('input:checked')).toBeNull();expect(h.querySelector('[role=dialog]')).toBeNull();expect(state.writes).toEqual([]);
 const back=[...h.querySelectorAll("a")].find(a=>text(a)==="Back to deployment details")!;expect(back?.getAttribute("href")).toBe(releaseLinks("portfolio","env","attempt").returnToSummary);
 state.query=new URL(back.href).search.slice(1);rerender(h,render());const summary=h.querySelector<HTMLElement>("h1#deployment-summary")!;expect(summary?.textContent).toBe("Revision 3");expect(document.activeElement).toBe(summary);expect(state.writes).toEqual([]);
 const review=button(h,"Review recovery");review.focus();click(review);expect(document.activeElement?.id).toBe("deployment-recovery");expect(h.querySelector("input:checked")).toBeNull();
 click(button(h,"Back to details"));expect(document.activeElement).toBe(button(h,"Review recovery"));await flush();expect(state.writes).toEqual([]);
});
it.each(["failed","planning"])("journal intent on %s opens only the exact stored run and moves focus to its real heading",async status=>{
 state.status=status;state.query=route("log");const h=mount(render());await flush();const j=h.querySelector<HTMLElement>("h2#deployment-log")!;
 expect(j.textContent).toBe("Recorded run journal");expect(document.activeElement).toBe(j);expect(j.closest("section")?.hidden).toBe(false);
 expect(button(h,"Hide recorded run journal").getAttribute("aria-expanded")).toBe("true");
 const journal=state.reads.find(s=>s.startsWith("/api/deployments/attempt/logs?"));expect(journal).toBeTruthy();
 expect(Object.fromEntries(new URL(journal!,"http://fixture.invalid").searchParams)).toEqual({view:"deployment",workspace:"ws",principal:"actor",project:"project",env:"env",revision:"r3"});
 await flush();expect(text(h)).toContain("A recorded fixture note");expect(text(h)).toContain("1 loaded entry");
 expect(state.writes).toEqual([]);expect(h.querySelector("#deployment-recovery")).toBeNull();
});
it("an actor moving to another control while data loads is not displaced; authority loss flushes run details, not a raw diagnostic",async()=>{
 state.hasData=false;state.loading=true;const h=mount(render());button(h,"Other work").focus();
 Object.assign(state,{hasData:true,loading:false});rerender(h,render());expect(h.querySelector("h1#deployment-recovery")).toBeTruthy();expect(document.activeElement).toBe(button(h,"Other work"));
 h.querySelector<HTMLElement>("#deployment-recovery")!.focus();state.readError=true;rerender(h,render());expect(document.activeElement).toBe(h.querySelector("h1#deployment-unavailable"));
 expect(h.innerHTML).not.toContain("PRIVATE_SCOPE_DIAGNOSTIC");expect(h.querySelector("[name=recovery],#deployment-recovery")).toBeNull();await flush();expect(state.writes).toEqual([]);
});
it.each(["different run","different project","different environment","unqualified success","active run"] as const)("does not open a remediation choice for %s",scenario=>{
 if(scenario==="different run")state.runId="elsewhere";if(scenario==="different project")state.factsProject="elsewhere";if(scenario==="different environment")state.factsEnvId="elsewhere";
 if(scenario==="unqualified success")state.status="succeeded";if(scenario==="active run")state.status="planning";
 const h=mount(render());expect(h.querySelectorAll('input[type=radio],[role=dialog]')).toHaveLength(0);expect(h.querySelector('h1')?.textContent).toMatch(/unavailable|not found/i);expect(state.writes).toEqual([]);
});

it("pins history reads to current identity and never mounts a run on missing role, wrong workspace or duplicate env",()=>{
 state.query=route("recovery");const h=mount(render());expect(state.scopeCalls.at(-1)).toMatchObject({principalId:"actor",workspaceId:"ws",projectId:"project",explicitEnv:"env",readOnly:true});
 state.principal="next-actor";rerender(h,render());expect(state.scopeCalls.at(-1)?.principalId).toBe("next-actor");
 for (const bad of [{role:""}, {workspaceOfProject:"other"}, {principal:""}, {query:route("log")+"&env=env"}]){
   const count=state.scopeCalls.length;Object.assign(state,bad);rerender(h,render());
   expect(h.querySelector("#deployment-unavailable")).not.toBeNull();expect(state.scopeCalls.length).toBe(count);
   Object.assign(state,{role:"viewer",workspaceOfProject:"ws",principal:"next-actor",query:route("recovery")});rerender(h,render());
 }
 expect(state.writes).toEqual([]);
});
it("losing the current revision while in a recovery chooser discards it across A to B to A",()=>{
 state.query=route("summary");state.status="succeeded";state.live="r3";state.previous="r2";const h=mount(render());
 click(button(h,"Review rollback"));expect(h.querySelector("#deployment-recovery")).not.toBeNull();
 state.live="another";rerender(h,render());expect(h.querySelector("#deployment-recovery")).toBeNull();
 state.live="r3";rerender(h,render());expect(h.querySelector("#deployment-recovery")).toBeNull();expect(h.querySelector("input:checked")).toBeNull();
 expect(state.writes).toEqual([]);
});
