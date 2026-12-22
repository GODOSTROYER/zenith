import { Suspense, act, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ProjectLayout from "@/app/(product)/p/[slug]/layout";
import { ShellProvider, useShell } from "@/components/shell/shell-context";
import { useProjectData } from "@/components/shell/project-context";
import { mount, text, button, click } from "../../screens/platform/render";
import { useJson } from "@/lib/client/api";

vi.mock("next/navigation",()=>({usePathname:()=>"/p/atlas/settings",useSearchParams:()=>new URLSearchParams(),useRouter:()=>({})}));
// Isolate chrome only: actual Next route layout, both real providers, fetch hook,
// error/retry component and recovered focus treatment are mounted.
vi.mock("@/components/shell/project-frame",()=>({ProjectFrame:({children}:{children:ReactNode})=><main>{children}</main>,
  ProjectFrameFallback:()=> <span role="status">Loading</span>}));
const RAW="PRIVATE_UPSTREAM_MARKER";
const reply=(status:number,body:unknown={},etag?:string)=>new Response(status===304?null:JSON.stringify(body),{status,headers:etag?{etag}:{}});
const denied=(status:number)=>reply(status,{error:{message:RAW,fix:"https://private.example.test/marker"}});
const boot=(ws="workspace-A",subject="actor-A")=>({workspace:{id:ws},projects:[],environments:[],deployments:[],connections:[],providers:[],members:[],role:"admin",user:{id:subject},auth:{configured:true}});
const project=(workspaceId:string,name:string)=>({project:{id:"project-"+workspaceId,workspaceId,name,slug:"atlas"},
  environments:[{id:"env-"+workspaceId,projectId:"project-"+workspaceId,name:"Preview"}],workingIssues:[],changesets:{},revisions:[],findings:[]});
const B="/api/bootstrap", P="/api/projects/atlas";
const routes=new Map<string,(()=>Promise<Response>|Response)[]>();
const calls:{url:string;headers:Record<string,string>}[]=[];
const queue=(path:string,...runs:(()=>Promise<Response>|Response)[])=>routes.set(path,[...(routes.get(path)??[]),...runs]);
const paths=()=>calls.map(c=>c.url);
const pending=<T,>()=>{let resolve!:(v:T)=>void;const promise=new Promise<T>(r=>{resolve=r;});return {resolve,promise};};
let latestShell:ReturnType<typeof useShell>;
// Next supplies the resolved route segment to this hydrated client layout.
const segment={slug:"atlas"}; const params=Object.assign(Promise.resolve(segment),{status:"fulfilled",value:segment});
function Inside(){ const p=useProjectData();return <><h1 data-settings-recovered-heading tabIndex={-1}>Settings</h1><input aria-label="Visible project name" value={p.project.name} readOnly/></>;}
function Outer(){latestShell=useShell();return <Suspense fallback={null}><ProjectLayout params={params}><Inside/></ProjectLayout></Suspense>;}
async function settle(){await act(async()=>{await new Promise(r=>setTimeout(r,12));});}
async function mountRoute(){const el=mount(<ShellProvider><Outer/></ShellProvider>);for(let i=0;i<60&&!el.querySelector("h1,button,input");i++)await settle();return el;}
beforeEach(()=>{routes.clear();calls.length=0;vi.stubGlobal("fetch",vi.fn(async(u:string,opt?:RequestInit)=>{
  const url=String(u);calls.push({url,headers:(opt?.headers??{}) as Record<string,string>});expect(opt?.method??"GET").toBe("GET");
  const run=routes.get(url)?.shift();if(!run)throw new Error("Unexpected or duplicate read: "+url);return run();
}));});
afterEach(()=>{vi.unstubAllGlobals();});

it("failed workspace bootstrap blocks editable Settings and project reads; double-click reload joins one read then restores the heading",async()=>{
  const deferred=pending<Response>();
  queue(B,()=>denied(503),()=>deferred.promise);queue(P,()=>reply(200,project("workspace-A","Allowed")));
  const el=await mountRoute();
  expect(text(el)).toContain("Settings couldn’t load");expect(text(el)).not.toContain(RAW);
  expect([...el.querySelectorAll("button")]).toHaveLength(1);expect(paths()).toEqual([B]);
  const reload=button(el,"Reload settings");reload.focus();click(reload);click(reload);await settle();
  expect(paths()).toEqual([B,B]);expect(text(el)).toContain("Reloading settings");expect(el.querySelector("input")).toBeNull();
  deferred.resolve(reply(200,boot()));await settle();
  expect(paths()).toEqual([B,B,P]);expect(el.querySelector("input")?.value).toBe("Allowed");
  expect(document.activeElement).toBe(el.querySelector("h1"));expect(text(el)).toContain("Settings reloaded.");
});

it("a project-only retry reads only that project, and a repeat failure preserves the same focused recovery control",async()=>{
  queue(B,()=>reply(200,boot()));queue(P,()=>denied(502),()=>denied(503),()=>reply(200,project("workspace-A","Recovered")));
  const el=await mountRoute(),control=button(el,"Reload settings");control.focus();click(control);await settle();
  expect(paths()).toEqual([B,P,P]);expect(text(el)).toContain("Still unavailable");expect(document.activeElement).toBe(control);expect(text(el)).not.toContain(RAW);
  click(control);await settle();expect(paths()).toEqual([B,P,P,P]);expect(el.querySelector("input")?.value).toBe("Recovered");
});

it("access loss removes the data and the prior ETag; rediscovery cannot render an unauthorized representation after a repeated 304",async()=>{
  queue(B,()=>reply(200,boot(),"A-etag"),()=>denied(403),()=>reply(304),()=>reply(304),()=>reply(200,boot("workspace-B","actor-B")));
  queue(P,()=>reply(200,project("workspace-A","Private A")),()=>reply(200,project("workspace-B","Private B")));
  const el=await mountRoute();expect(el.querySelector("input")?.value).toBe("Private A");
  await act(async()=>{await latestShell.reload!();});await settle();
  expect(el.querySelector("input")).toBeNull();expect(el.querySelector('a[href="/overview"]')).not.toBeNull();expect(text(el)).not.toContain(RAW);
  expect(el.querySelector("button")).toBeNull();
  await act(async()=>{await latestShell.reload!();});await settle();
  expect(calls.filter(x=>x.url===B).at(-2)?.headers["if-none-match"]).toBeUndefined();
  expect(calls.filter(x=>x.url===B)).toHaveLength(4);expect(el.querySelector("input")).toBeNull();
  click(button(el,"Reload settings"));await settle();expect(el.querySelector("input")?.value).toBe("Private B");
  expect(paths()).toEqual([B,P,B,B,B,B,P]);
});

it("a late stream from a different authenticated workspace cannot repopulate the same project slug",async()=>{
  const streams:EventTarget[]=[];
  class ES extends EventTarget { constructor(readonly url:string){super();streams.push(this);} close(){} }
  vi.stubGlobal("EventSource",ES);
  queue(B,()=>reply(200,boot()),()=>reply(200,boot("workspace-B","actor-B")));
  queue(P,()=>reply(200,project("workspace-A","Private A")),()=>reply(200,project("workspace-B","Private B")));
  const el=await mountRoute();expect(el.querySelector("input")?.value).toBe("Private A");
  const old=streams[0];expect(old).toBeTruthy();
  await act(async()=>{await latestShell.reload!();});await settle();
  expect(el.querySelector("input")?.value).toBe("Private B");expect(streams.length).toBe(2);
  await act(async()=>{old.dispatchEvent(new MessageEvent("project",{data:JSON.stringify(project("workspace-A","Late A")),lastEventId:"1"}));});
  expect(el.querySelector("input")?.value).toBe("Private B");expect(paths()).toEqual([B,P,B,P]);
});

it("a project response for the wrong workspace cannot strand Settings on a skeleton or reveal its name",async()=>{
  queue(B,()=>reply(200,boot()));queue(P,()=>reply(200,project("workspace-X","Private wrong scope")));
  const el=await mountRoute();
  expect(el.querySelector('a[href="/overview"]')).not.toBeNull();expect(el.querySelector("input")).toBeNull();expect(text(el)).not.toContain("Private wrong scope");
});
it("401 offers sign-in instead of re-contacting an account or replaying the read",async()=>{
  queue(B,()=>denied(401));const el=await mountRoute();
  expect(el.querySelector('a[href="/login"]')).not.toBeNull();expect(el.querySelector("button")).toBeNull();
  expect(el.querySelector("input")).toBeNull();expect(paths()).toEqual([B]);expect(text(el)).not.toContain(RAW);
});

it("two awaited retries share the in-flight read and do not run the mutation-refresh queue", async()=>{
  const slow=pending<Response>();queue("/api/retry-fixture",()=>slow.promise);let probe:ReturnType<typeof useJson<{ok:boolean}>>;
  function Read(){probe=useJson("/api/retry-fixture");return <div/>;}
  mount(<Read/>);const one=probe!.reload!(),two=probe!.reload!();
  expect(one).toBe(two);slow.resolve(reply(200,{ok:true}));
  await act(async()=>{expect(await one).toBe(true);expect(await two).toBe(true);});
  expect(paths()).toEqual(["/api/retry-fixture"]);
});
