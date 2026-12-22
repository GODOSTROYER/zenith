/**
 * First-time workspace → actual pages. Only the authenticated server store,
 * shell context, navigation and local transport are fixtures. No real repository,
 * credentials, cloud, production data or external network is used.
 */
import { act, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OverviewPage from "@/app/(product)/overview/page";
import ProductLayout from "@/app/(product)/layout";
import NewProjectPage from "@/app/(product)/projects/new/page";
import GithubPage from "@/app/(focused-import)/p/[slug]/setup/github/page";
import { emptyManifest, type Project } from "@/lib/domain/types";
import { ApiError } from "@/lib/client/api";
import { mount, rerender, click, type, flush, text } from "../../screens/platform/render";
import { captureReviewFragment } from "../capture-review-fragment";

const {nav,admit} = vi.hoisted(() => ({nav:{push:vi.fn(),refresh:vi.fn(),replace:vi.fn(),prefetch:vi.fn(),back:vi.fn()},admit:vi.fn(async()=>{})}));
vi.mock("next/navigation",()=>({useRouter:()=>nav,usePathname:()=>route,useSearchParams:()=>new URLSearchParams()}));
vi.mock("@/lib/waitlist/enforcement",()=>({requireProductPageAccess:admit}));
vi.mock("@/lib/server/workspace",()=>({currentWorkspaceEntryIdentity:async()=>({workspace:serverWorkspace??undefined,principalId:serverPerson,loginRequired:loginRequired})}));
vi.mock("@/lib/db/store",()=>({runInStoreScope:<T,>(fn:()=>T)=>fn(),db:()=>({projects,connections:[],revisions:[],deployments:[],environments:[]})}));
vi.mock("@/components/shell/shell-context",async orig=>({...await orig<object>(),ShellProvider:({children}:{children:ReactNode})=>children,useShell:()=>shell(),useShellOptional:()=>shell()}));
const ws="studio-workspace",uid="design-reviewer",now="2026-10-10T17:40:00.000Z";
const workspace={id:ws,name:"Studio",slug:"studio",createdAt:now};
let route:string,serverWorkspace:typeof workspace|null,projects:Project[],role:"admin"|"editor"|"viewer"|null,person:string|null,whichWs:string,hasBoot:boolean,loading:boolean;
let statusError:ApiError|null,readiness:number,configured:boolean,resumeRows:{id:string;slug:string}[],resumeWorkspace:string,creating:boolean,held:boolean,serverPerson:string|undefined,loginRequired:boolean,createUncertain:boolean,releaseReady:undefined|(()=>void);
const recheck=vi.fn(async()=>true),refresh=vi.fn();let calls:{method:string;href:string;body?:Record<string,unknown>}[]=[],unexpected:string[]=[];
const shell=()=>({boot:hasBoot?{workspace:{...workspace,id:whichWs},user:person?{id:person,name:"Alex",email:"alex@example.test"}:null,role,auth:{configured:true},projects,settings:{},catalog:[],members:[],workspaces:[],connections:[],providers:[],environments:[],deployments:[]}:null,catalog:[],loading,error:statusError,reload:recheck,refresh});
const http=(x:unknown,status=200)=>new Response(JSON.stringify(x),{status,headers:{"Content-Type":"application/json"}});
const project=(id:string,name:string,setup=false,workspaceId=ws):Project=>({id,workspaceId,slug:name.toLowerCase().replaceAll(" ","-"),name,createdAt:now,workingManifest:emptyManifest(),origin:{type:"blank",...(setup?{setup:"github" as const}:{})}});
async function wire(raw:RequestInfo|URL, init?:RequestInit){
  const url=new URL(String(raw),"http://localhost"),method=init?.method??"GET",path=url.pathname;
  const body=typeof init?.body==="string"?JSON.parse(init.body):undefined;calls.push({method,href:url.pathname+url.search,body});
  if(method==="GET"&&path==="/api/account/guide")return http({progress:{}});
  if(method==="GET"&&path==="/api/platform/v1/github/import-readiness"){
    if(held)await new Promise<void>(resolve=>{releaseReady=resolve;});
    return readiness!==200?http({error:"PRIVATE_DIAGNOSTIC"},readiness):http({workspaceId:ws,principalId:uid,appConfigured:configured});
  }
  if(method==="GET"&&path==="/api/platform/v1/github/resumable-projects")return http({workspaceId:resumeWorkspace,principalId:uid,projects:resumeRows});
  if(method==="POST"&&path==="/api/actions/project.create"&&creating&&createUncertain)return http({error:"PRIVATE_WRITE_DIAGNOSTIC"},503);
  if(method==="POST"&&path==="/api/actions/project.create"&&creating)return http({result:{ok:true,summary:"Project created",data:{projectId:"proj-portfolio",slug:"portfolio",workspaceId:ws,principalId:uid,environmentId:"portfolio-staging"}}});
  if(method==="GET"&&path==="/api/projects/portfolio/github-import-scope")return http({project:{id:"proj-portfolio",workspaceId:ws,name:"Portfolio",slug:"portfolio"},environmentIds:["portfolio-staging"],role:"admin",authConfigured:true});
  if(method==="GET"&&path==="/api/platform/v1/github/binding")return http({appConfigured:true,bindings:[],nextCursor:null});
  unexpected.push(method+" "+path);return http({error:"Unexpected synthetic request."},501);
}
beforeEach(()=>{
  route="/overview";serverWorkspace={...workspace};projects=[];role="admin";person=uid;whichWs=ws;hasBoot=true;loading=false;statusError=null;configured=true;readiness=200;resumeRows=[];resumeWorkspace=ws;creating=false;held=false;serverPerson=uid;loginRequired=false;createUncertain=false;releaseReady=undefined;calls=[];unexpected=[];
  localStorage.clear();vi.clearAllMocks();vi.stubGlobal("fetch",vi.fn(wire));
});
afterEach(()=>{expect(unexpected).toEqual([]);vi.unstubAllGlobals();});
const link=(el:ParentNode,match:RegExp)=>[...el.querySelectorAll<HTMLAnchorElement>("a[href]")].find(a=>match.test(a.getAttribute("aria-label")??text(a)));
const ctl=(el:ParentNode,match:RegExp)=>[...el.querySelectorAll<HTMLButtonElement>("button")].find(b=>match.test(b.getAttribute("aria-label")??text(b)));
const posts=()=>calls.filter(c=>c.method!=="GET");
const clean=()=>{expect(posts()).toEqual([]);expect(nav.push).not.toHaveBeenCalled();};
async function overview(chrome=false){const page=await OverviewPage();const el=mount(chrome?await ProductLayout({children:page}):page);await flush();await flush();return el;}
async function nameForm(el:HTMLElement){const a=link(el,/start GitHub import/i);expect(a?.getAttribute("href")).toBe("/projects/new?source=github");
  const url=new URL(a!.href);route=url.pathname;rerender(el,await NewProjectPage({searchParams:Promise.resolve({source:url.searchParams.get("source")??undefined})}));await flush();
  const name=el.querySelector<HTMLInputElement>("input");expect(name).not.toBeNull();return name!;}
function submit(el:HTMLElement){const form=el.querySelector("form");expect(form).not.toBeNull();act(()=>{form!.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}));});}
const candidates=()=>{const p=project("proj-portfolio","Portfolio",true);projects=[project("proj-manual","Personal notes"),p];resumeRows=[{id:p.id,slug:p.slug}];};
describe("first workspace, real routed onboarding and resume",()=>{
  it("shows one GitHub primary, an accurate first step, manual alternative and safe sample destination",async()=>{
    const el=await overview(true),main=el.querySelector("main")!;
    expect(el.querySelector('nav[aria-label="Workspace"] a[aria-current="page"]')?.getAttribute("href")).toBe("/overview");
    expect(link(main,/start GitHub import/i)?.getAttribute("href")).toBe("/projects/new?source=github");
    expect(link(main,/create an empty project/i)?.getAttribute("href")).toBe("/projects/new");
    expect(link(main,/browse sample projects/i)?.getAttribute("href")).toBe("/samples");
    expect(text(main)).toMatch(/name (?:a|your|the) project/i);expect(text(main)).toMatch(/repository|\brepo\b/i);expect(text(main)).toMatch(/branch/i);expect(text(main)).toMatch(/review/i);expect(text(main)).toMatch(/deploy/i);
    expect(calls.filter(c=>!c.href.startsWith("/api/account/guide"))).toEqual([]);clean();
    // The final quiet desktop capture, including the optional guided-tour launcher,
    // is produced once by workspace-tour-journey-v3 with real, visible desktop anchors.
  });
  it.each(["signed in","sign-in required","identity unavailable"])("only a confirmed member with no workspace is sent into setup: %s",async state=>{
    serverWorkspace=null;serverPerson=state==="signed in"?uid:undefined;loginRequired=state==="sign-in required";
    // Browser shell deliberately still holds the previous admin; server admission wins.
    const el=await overview();expect(link(el,/start github import/i)).toBeFalsy();
    if(state==="signed in"){expect(link(el,/Set up Zenith/i)?.getAttribute("href")).toBe("/onboarding");}
    else{expect(link(el,/Set up Zenith/i)).toBeFalsy();expect(link(el,/sign in/i)?.getAttribute("href")).toBe(loginRequired?"/login?next=%2Foverview":undefined);}
    expect(calls).toEqual([]);clean();
  });
  it("admin follows the actual name form with zero repo reads/creates until user submit, then checks only App availability and creates once",async()=>{
    const el=await overview(),name=await nameForm(el);expect(calls).toEqual([]);expect(text(el)).toMatch(/name your project|project name/i);
    type(name,"Portfolio");creating=true;submit(el);await flush();await flush();
    expect(posts()).toHaveLength(1);expect(posts()[0].href).toBe("/api/actions/project.create");
    expect(posts()[0].body?.input).toMatchObject({name:"Portfolio",expectedWorkspaceId:ws,expectedPrincipalId:uid,startGithubImport:true});
    const read=calls.filter(c=>c.method==="GET");expect(read).toHaveLength(1);const u=new URL(read[0].href,"http://localhost");expect(u.pathname).toBe("/api/platform/v1/github/import-readiness");expect(u.searchParams.get("workspace")).toBe(ws);expect(u.searchParams.get("principal")).toBe(uid);
    expect(nav.push).toHaveBeenCalledExactlyOnceWith("/p/portfolio/setup/github");submit(el);await flush();expect(posts()).toHaveLength(1);
  });
  it.each([["not configured",200,false],["read failed",503,true]])("retains the typed project and creates nothing when %s",async(_name,code,on)=>{
    readiness=Number(code);configured=Boolean(on);const el=await overview(),name=await nameForm(el);type(name,"My portfolio");submit(el);await flush();await flush();
    expect(name.value).toBe("My portfolio");expect(text(el)).not.toContain("PRIVATE_DIAGNOSTIC");expect(text(el)).toMatch(/not (?:created|configured)|could not be checked|isn.t configured|no project/i);
    expect(calls.filter(c=>c.method==="GET")).toHaveLength(1);clean();
  });
  it("cancels an outstanding import preflight without late creation or navigation",async()=>{
    const el=await overview(),name=await nameForm(el);held=true;type(name,"My portfolio");submit(el);await flush();
    const cancel=ctl(el,/^Cancel$/i);expect(cancel).toBeTruthy();click(cancel!);await act(async()=>releaseReady?.());await flush();
    expect(posts()).toEqual([]);expect(nav.push.mock.calls).toEqual([["/overview"]]);
  });
  it("does not repeat a possibly successful create when the response is lost",async()=>{
    const el=await overview(),name=await nameForm(el);creating=true;createUncertain=true;type(name,"Portfolio");submit(el);await flush();await flush();
    expect(text(el)).toMatch(/could not be confirmed|couldn.t confirm/i);expect(text(el)).not.toContain("PRIVATE_WRITE_DIAGNOSTIC");
    expect(name.value).toBe("Portfolio");const writes=posts();expect(writes).toHaveLength(1);
    submit(el);await flush();expect(posts()).toEqual(writes);expect(nav.push).not.toHaveBeenCalled();const home=ctl(el,/check projects in overview/i);expect(home).toBeTruthy();
    click(home!);expect(nav.push).toHaveBeenCalledExactlyOnceWith("/overview");
  });
  it("holds a late create if the signed-in person changes while checking App availability",async()=>{
    const el=await overview(),name=await nameForm(el);held=true;type(name,"Portfolio");submit(el);await flush();
    person="second-member";rerender(el,await NewProjectPage({searchParams:Promise.resolve({source:"github"})}));await flush();
    await act(async()=>releaseReady?.());await flush();expect(posts()).toEqual([]);expect(nav.push).not.toHaveBeenCalled();
  });
  it("editor has the real manual path, sample browse and no unauthorized GitHub action",async()=>{
    role="editor";const el=await overview();expect(link(el,/^Create a project$/i)?.getAttribute("href")).toBe("/projects/new");expect(link(el,/start GitHub import/i)).toBeFalsy();
    const url=new URL(link(el,/^Create a project$/i)!.href);rerender(el,await NewProjectPage({searchParams:Promise.resolve({source:url.searchParams.get("source")??undefined})}));await flush();
    expect(text(el)).toMatch(/project name/i);expect(text(el)).not.toMatch(/choose the repository and branch/i);expect(calls).toEqual([]);clean();
  });
  it("viewer can request access guidance and browse actual sample blueprints without a connection or a write",async()=>{
    role="viewer";const el=await overview();expect(link(el,/start github import|create an empty project/i)).toBeFalsy();const how=ctl(el,/How to get access/i);expect(how).toBeTruthy();
    click(how!);await flush();expect(document.body.textContent).toMatch(/admin|workspace owner/i);const done=ctl(document.body,/^Done$|^Close$/);if(done)click(done);await flush();
    const browse=link(el,/browse sample projects/i);expect(browse?.getAttribute("href")).toBe("/samples");route="/samples";
    const samples=(await import("@/app/samples/page")).default;rerender(el,await samples());await flush();expect(el.querySelector("h1")?.textContent).toMatch(/sample projects/i);
    const sample=[...el.querySelectorAll("summary")].find(s=>/API \+ worker/i.test(text(s)));expect(sample).toBeTruthy();click(sample!);expect(sample!.closest("details")?.open).toBe(true);
    expect(link(el,/back to workspace/i)?.getAttribute("href")).toBe("/overview");expect(calls).toEqual([]);clean();
  });
  it("distinguishes unavailable workspace access from pending and reloads only on explicit intent",async()=>{
    hasBoot=false;loading=true;const el=await overview();expect(text(el)).toMatch(/checking|loading/i);expect(link(el,/start github import|create a project/i)).toBeFalsy();
    loading=false;statusError=new ApiError("PRIVATE_DIAGNOSTIC",503);rerender(el,await OverviewPage());await flush();
    expect(text(el)).not.toMatch(/PRIVATE_DIAGNOSTIC|checking your workspace access/i);expect(link(el,/browse sample projects/i)?.getAttribute("href")).toBe("/samples");
    const retry=ctl(el,/retry|reload|try again/i);expect(retry).toBeTruthy();expect(recheck).not.toHaveBeenCalled();
    captureReviewFragment("workspace-onboarding-unavailable",el);click(retry!);await flush();expect(recheck).toHaveBeenCalledTimes(1);clean();
  });
  it("a signed-out and a denied session cannot create or start a grant with a lingering admin role",async()=>{
    person=null;const el=await overview();expect(link(el,/start github import|create an empty project/i)).toBeFalsy();
    expect(link(el,/sign in/i)?.getAttribute("href")).toBe("/login?next=%2Foverview");hasBoot=false;statusError=new ApiError("PRIVATE_DIAGNOSTIC",403);
    rerender(el,await OverviewPage());await flush();expect(text(el)).not.toContain("PRIVATE_DIAGNOSTIC");
    expect(link(el,/start github import|create a project/i)).toBeFalsy();expect(ctl(el,/retry|reload/i)).toBeFalsy();clean();
  });
  it("an explicit interrupted project resumes the same scoped import, never another create or a grant",async()=>{
    candidates();const el=await overview(true),main=el.querySelector("main")!;const a=link(main,/Resume GitHub import/i);
    expect(a?.getAttribute("href")).toBe("/p/portfolio/setup/github");expect([...main.querySelectorAll('a[href*="/setup/github"]')]).toHaveLength(1);
    expect(text(main)).toContain("Personal notes");expect(text(main)).toContain("Portfolio");
    const reads=calls.filter(c=>c.href.startsWith("/api/platform/v1/github/resumable-projects"));expect(reads).toHaveLength(1);
    const u=new URL(reads[0].href,"http://localhost");expect(u.searchParams.get("workspace")).toBe(ws);expect(u.searchParams.get("principal")).toBe(uid);clean();
    captureReviewFragment("workspace-onboarding-resume",el);
    route=new URL(a!.href).pathname;rerender(el,await GithubPage({params:Promise.resolve({slug:route.split("/")[2]})}));await flush();await flush();
    await vi.waitFor(()=>expect(calls.some(c=>c.href.startsWith("/api/platform/v1/github/binding"))).toBe(true));expect(text(el)).toContain("Portfolio");
    expect(calls.some(c=>c.href.startsWith("/api/projects/portfolio/github-import-scope"))).toBe(true);clean();
  });
  it.each(["signed out","lost role","changed workspace","changed member"])("immediately drops all prior project rows on %s while the old server page is still displayed",async change=>{
    candidates();const el=await overview();expect(text(el)).toContain("Portfolio");expect(link(el,/resume github import/i)).toBeTruthy();
    if(change==="signed out")statusError=new ApiError("STALE_PRIVATE_DIAGNOSTIC",401);if(change==="lost role")statusError=new ApiError("STALE_PRIVATE_DIAGNOSTIC",403);
    if(change==="changed workspace")whichWs="foreign-space";if(change==="changed member")person="other-member";
    // The SSR payload remains that of the first principal until fresh navigation.
    rerender(el,await OverviewPage());await flush();
    expect(text(el)).not.toMatch(/Portfolio|Personal notes|STALE_PRIVATE_DIAGNOSTIC/);
    expect(el.querySelector('a[href^="/p/"]')).toBeNull();expect(link(el,/resume github import/i)).toBeFalsy();clean();
  });
  it.each(["editor","viewer"] as const)("still exposes real authorized rows, but no resume, to a verified %s",async currentRole=>{
    candidates();role=currentRole;const el=await overview();expect(text(el)).toContain("Personal notes");expect(text(el)).toContain("Portfolio");expect(link(el,/resume github import/i)).toBeFalsy();
    expect(calls.some(c=>c.href.includes("resumable-projects"))).toBe(false);clean();
  });
  it.each(["manual","different project","unknown workspace","revoked role","foreign shell","foreign project"])("does not infer or present resume for %s",async condition=>{
    candidates();if(condition==="manual")projects=projects.map(p=>({...p,origin:{type:"blank"}}));
    if(condition==="different project")resumeRows=[{id:"proj-manual",slug:"portfolio"}];
    if(condition==="unknown workspace")resumeWorkspace="other";if(condition==="revoked role")role="viewer";if(condition==="foreign shell")whichWs="other";
    if(condition==="foreign project")projects=projects.map(p=>({...p,workspaceId:"other"}));
    const el=await overview();expect(link(el,/Resume GitHub import/i)).toBeFalsy();clean();
  });
});
