/**
 * The original signed workspace route, real chrome/menu and portal. jsdom
 * contains no CSS layout: the only substituted browser capability below is
 * visibility and nonzero rectangles, for semantic interaction/capture. Pixel
 * placement is independently measured using compiled CSS in Chromium.
 */
import { act, type ReactNode } from "react";
import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import OverviewPage from "@/app/(product)/overview/page";
import ProductLayout from "@/app/(product)/layout";
import NewProjectPage from "@/app/(product)/projects/new/page";
import GuideReplayPage from "@/app/(product)/guide/page";
import { ApiError } from "@/lib/client/api";
import { captureReviewFragment } from "../capture-review-fragment";
import { click,flush,mount,rerender,text } from "../../screens/platform/render";

const {nav,admission} = vi.hoisted(()=>({nav:{push:vi.fn(),replace:vi.fn(),refresh:vi.fn(),prefetch:vi.fn(),back:vi.fn()},admission:vi.fn(async()=>{})}));
vi.mock("next/navigation",()=>({useRouter:()=>nav,usePathname:()=>location.pathname,useSearchParams:()=>new URLSearchParams(location.search),
  redirect:(href:string)=>{throw Error("TEST_REDIRECT:"+href);}}));
vi.mock("@/lib/waitlist/enforcement",()=>({requireProductPageAccess:admission}));
vi.mock("@/lib/server/workspace",()=>({currentWorkspaceEntryIdentity:async()=>({workspace,principalId:actor,loginRequired:!actor})}));
vi.mock("@/lib/db/store",()=>({runInStoreScope:<T,>(fn:()=>T)=>fn(),db:()=>({projects:[],environments:[],connections:[],revisions:[],deployments:[]})}));
vi.mock("@/components/shell/shell-context",async orig=>({...await orig<object>(),ShellProvider:({children}:{children:ReactNode})=>children,useShell:()=>shell(),useShellOptional:()=>shell()}));
const w="studio-workspace",primaryActor="reviewer-a";
let workspace:{id:string;name:string;slug:string;createdAt:string},role:"admin"|"viewer"|"editor"|null,actor:string|null,bootError:ApiError|null,offline:boolean,holdPatch:boolean,accountReadStatus:number;
let noAnchors:Set<string>,heldPatches:(()=>void)[],gets:{actor:string|null;workspace:string|null}[],writes:Record<string,unknown>[],unexpected:string[];
type Progress={status:string;step:number;dismissed?:string[]};let durable:Map<string,Record<string,Progress>>;
const shell=()=>({boot:{workspace,user:actor?{id:actor,name:"Alex",email:"alex@example.test"}:null,role,auth:{configured:true},projects:[],providers:[],members:[],workspaces:[{...workspace,role}],connections:[],deployments:[],environments:[],catalog:[],settings:{}},error:bootError,loading:false,catalog:[],refresh:nav.refresh,reload:async()=>true});
const resp=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{"Content-Type":"application/json"}});
async function wire(raw:RequestInfo|URL,init?:RequestInit){
 const url=new URL(String(raw),"http://localhost"),method=init?.method??"GET";
 if(url.pathname!=="/api/account/guide"){unexpected.push(method+" "+url.pathname);return resp({error:"Unexpected non-guide operation."},501);}
 if(method==="GET"){
   const p=url.searchParams.get("expectedPrincipalId"),ws=url.searchParams.get("workspaceId");gets.push({actor:p,workspace:ws});
   if(accountReadStatus!==200)return resp({error:"SYNTHETIC_PRIVATE_SCOPE_DIAGNOSTIC"},accountReadStatus);
   if(!p||!ws||offline)return resp({error:"Unable to read preference."},503);
   return resp({workspaceId:ws,principalId:p,progress:durable.get(p+"|"+ws)??{}});
 }
 if(method==="PATCH"){
   const input=JSON.parse(String(init?.body)),p=input.expectedPrincipalId as string,ws=input.workspaceId as string;
   writes.push(input);if(!p||!ws||typeof input.intentId!=="string")return resp({error:"Scope missing."},400);
   if(holdPatch)await new Promise<void>(r=>heldPatches.push(r));
   if(offline)return resp({error:"Unable to record preference."},503);
   const progress={...durable.get(p+"|"+ws),[String(input.tour)]:input.progress as Progress};durable.set(p+"|"+ws,progress);
   return resp({workspaceId:ws,principalId:p,tour:input.tour,intentId:input.intentId,progress});
 }
 unexpected.push(method+" "+url.pathname);return resp({},501);
}
const box=(e:HTMLElement):DOMRect=>{
 const key=e.dataset.tour;
 // Only the desktop nav is laid out; a hidden mobile-only tab is not a tour target.
 const hidden=!!e.closest('[hidden],[class~="lg:hidden"]')||!!(key&&noAnchors.has(key));
 if(hidden)return new DOMRect(0,0,0,0);
 if(key==="workspace-usage")return new DOMRect(670,10,80,50);
 if(key==="workspace-settings")return new DOMRect(760,10,90,50);
 if(key==="avatar-menu")return new DOMRect(1360,15,40,40);
 if(e.getAttribute("role")==="dialog")return new DOMRect(580,460,340,210);
 if(e.hasAttribute("data-empty-copy"))return new DOMRect(200,260,430,395);
 return new DOMRect(240,470,180,44);
};
beforeEach(()=>{
 workspace={id:w,name:"Studio",slug:"studio",createdAt:"2026-10-10T09:00:00.000Z"};role="admin";actor=primaryActor;bootError=null;offline=false;holdPatch=false;accountReadStatus=200;
 noAnchors=new Set();heldPatches=[];gets=[];writes=[];unexpected=[];durable=new Map();localStorage.clear();sessionStorage.clear();history.replaceState(null,"","/overview");
 vi.clearAllMocks();vi.stubGlobal("fetch",vi.fn(wire));vi.stubGlobal("innerWidth",1440);vi.stubGlobal("innerHeight",900);
 vi.spyOn(HTMLElement.prototype,"getBoundingClientRect").mockImplementation(function(this:HTMLElement){return box(this);});
 vi.spyOn(HTMLElement.prototype,"getClientRects").mockImplementation(function(this:HTMLElement){const rect=box(this),xs=rect.width?[rect]:[];return Object.assign(xs,{item:(i:number)=>xs[i]??null}) as unknown as DOMRectList;});
});
afterEach(()=>{expect(unexpected,unexpected.join(";")).toEqual([]);vi.restoreAllMocks();vi.unstubAllGlobals();});
const query=(root:ParentNode,selector:string,match:RegExp)=>[...root.querySelectorAll<HTMLElement>(selector)].find(e=>match.test(e.getAttribute("aria-label")??text(e)));
const coach=()=>document.querySelector<HTMLElement>('[role="dialog"]');
async function viewport(){return await ProductLayout({children:await OverviewPage()});}
async function enter(){const el=mount(await viewport());await settle();return el;}
async function settle(){await flush();await flush();}
async function replay(el:HTMLElement){
 const launch=query(el,"button",/^Workspace tour$/i);expect(launch,"reviewer can explicitly request the workspace guide").toBeDefined();launch!.focus();click(launch!);await settle();await vi.waitFor(()=>expect(coach()).not.toBeNull());return launch!;
}
function ctl(root:ParentNode,re:RegExp){const b=query(root,"button",re);expect(b,re.source).toBeDefined();return b!;}
const capture=(id:"workspace-tour-optional"|"workspace-tour-viewer"|"workspace-tour-usage")=>{
 expect(document.querySelector('main#main')).not.toBeNull();expect(document.body.contains(coach())).toBe(true);
 const heading=coach()!.querySelector("h2");expect(heading?.tabIndex).toBe(-1);expect(document.activeElement).toBe(heading);
 captureReviewFragment(id,document.body);
};
function readOnly(){
 expect(unexpected).toEqual([]);expect(nav.push).not.toHaveBeenCalled();expect(writes.every(a=>["workspace","access","projects","tips","canvas"].includes(String(a.tour)))).toBe(true);
 expect(writes.every(a=>typeof a.expectedPrincipalId==="string"&&typeof a.workspaceId==="string")).toBe(true);
}
describe("genuine first-workspace tour and replay",()=>{
 it("does not auto-open, steal focus, or write on the initial signed route, even with older in-progress account data",async()=>{
   durable.set(primaryActor+"|"+w,{workspace:{status:"in_progress",step:1}});const el=await enter();
   expect(coach()).toBeNull();expect(query(el,"button",/^Workspace tour$/i)).toBeTruthy();expect(document.activeElement).toBe(document.body);
   expect(writes).toEqual([]);expect(gets.length).toBeGreaterThanOrEqual(1);expect(gets.every(g=>g.actor===primaryActor&&g.workspace===w)).toBe(true);readOnly();
   // The final app now exposes the optional launcher when its real desktop anchors are available.
   captureReviewFragment("workspace-onboarding-start",el);
 });
 it("preserves all actual first-project choices while an explicitly opened guide identifies its real import target",async()=>{
   const el=await enter();await replay(el);const panel=coach()!;expect(text(panel)).toMatch(/Workspace tour/i);expect(text(panel)).toMatch(/Import starts a draft/i);
   expect(panel.getAttribute("aria-modal")).not.toBe("true");expect(panel.contains(document.activeElement)).toBe(true);expect(panel.querySelector("h2")?.contains(document.activeElement)).toBe(true);
   const action=query(el,"a",/Start GitHub import/i);expect(action?.getAttribute("href")).toBe("/projects/new?source=github");expect(panel.contains(action!)).toBe(false);
   expect(query(el,"a",/Create an empty project/i)?.getAttribute("href")).toBe("/projects/new");expect(query(el,"a",/Browse sample projects/i)?.getAttribute("href")).toBe("/samples");
   expect(ctl(panel,/Next: Usage/i)).toBeTruthy();expect(text(panel)).toMatch(/1 of 3/i);expect(writes).toEqual([]);readOnly();capture("workspace-tour-optional");
 });
 it("advances over actual Usage and Settings tabs without navigation, setup, cloud calls, or invented charges",async()=>{
   const el=await enter(),opener=await replay(el);click(ctl(coach()!,/^Next: Usage$/i));await settle();
   const usage=el.querySelector<HTMLAnchorElement>('nav a[data-tour="workspace-usage"]');expect(usage?.getAttribute("href")).toBe("/usage");
   expect(text(coach()!)).toMatch(/usage/i);expect(text(coach()!)).toMatch(/2 of 3/i);capture("workspace-tour-usage");click(ctl(coach()!,/^Next: Settings$/i));await settle();
   const settings=el.querySelector<HTMLAnchorElement>('nav a[data-tour="workspace-settings"]');expect(settings?.getAttribute("href")).toBe("/workspace");expect(text(coach()!)).toMatch(/3 of 3/i);
   click(ctl(coach()!,/^Got it$/i));await settle();expect(coach()).toBeNull();expect(document.activeElement).toBe(opener);
   expect(writes.some(a=>(a.progress as Progress)?.status==="done")).toBe(true);expect(location.pathname).toBe("/overview");readOnly();
 });
 it("skips an unavailable target in both the count and the next label; never targets a hidden mobile duplicate",async()=>{
   noAnchors.add("workspace-usage");const el=await enter();await replay(el);expect(text(coach()!)).toMatch(/1 of 2/i);expect(query(coach()!,"button",/^Next: Usage$/i)).toBeUndefined();
   click(ctl(coach()!,/^Next: Settings$/i));await settle();expect(text(coach()!)).toMatch(/2 of 2/i);expect(ctl(coach()!,/^Got it$/i)).toBeDefined();readOnly();
 });
 it("has a one-step, workspace-accurate viewer note; it never recommends project Share or grants import",async()=>{
   role="viewer";const el=await enter();await replay(el);const panel=coach()!;expect(text(panel)).toMatch(/Project access comes from your workspace/i);expect(text(panel)).toMatch(/admin/i);expect(text(panel)).not.toMatch(/open Share|Share on the project/i);
   expect(query(el,"a",/start github import/i)).toBeUndefined();expect(ctl(panel,/^Got it$/i)).toBeDefined();expect(query(panel,"button",/^Next/)).toBeUndefined();expect(writes).toEqual([]);capture("workspace-tour-viewer");readOnly();
 });
 it("explains the real editor action without presenting admin-only import as something they can do",async()=>{
   role="editor";const el=await enter();await replay(el);expect(text(coach()!)).toMatch(/Start with an empty project/i);expect(query(el,"a",/^Create a project$/i)?.getAttribute("href")).toBe("/projects/new");
   expect(query(el,"a",/Start GitHub import/i)).toBeUndefined();readOnly();
 });
 it.each(["Escape","button"])("closing for now restores the explicit opener without changing the account's completion or skip (%s)",async mode=>{
   const el=await enter(),opener=await replay(el);
   if(mode==="Escape")act(()=>{document.activeElement?.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));});
   else click(ctl(coach()!,/close for now/i));
   await settle();expect(coach()).toBeNull();expect(document.activeElement).toBe(opener);expect(writes).toEqual([]);
   await replay(el);expect(text(coach()!)).toMatch(/1 of 3/i);readOnly();
 });
 it("distinguishes durable Skip from a temporary close; stale account data cannot reopen the guide; replay is still possible",async()=>{
   offline=true;const el=await enter();await replay(el);click(ctl(coach()!,/^Skip tour$/i));await settle();expect(coach()).toBeNull();
   // Return via the genuine mounted page, then let the same online actor refresh
   // preferences from an older response. This must never re-open the coach.
   durable.set(primaryActor+"|"+w,{workspace:{status:"in_progress",step:1}});offline=false;act(()=>window.dispatchEvent(new Event("online")));await settle();
   rerender(el,await viewport());await settle();expect(coach()).toBeNull();
   expect(writes.some(a=>a.expectedPrincipalId===primaryActor&&(a.progress as Progress)?.status==="skipped")).toBe(true);
   await replay(el);expect(text(coach()!)).toMatch(/Import starts a draft/i);readOnly();
 });
 it("replays from the actual account-menu link and admitted /guide redirect even after a saved skip",async()=>{
   durable.set(primaryActor+"|"+w,{workspace:{status:"skipped",step:0}});const el=await enter();
   click(ctl(el,/Account menu:/i));await settle();const replayMenu=query(document.body,"a",/restart workspace tour/i);expect(replayMenu?.getAttribute("href")).toBe("/guide");expect(writes).toEqual([]);
   replayMenu!.addEventListener("click",e=>e.preventDefault(),{once:true});click(replayMenu!);await settle();await vi.waitFor(()=>expect(document.querySelector('[role="menu"]')).toBeNull());
   expect(()=>GuideReplayPage()).toThrow("TEST_REDIRECT:/overview?tour=workspace");
   // Perform the observed canonical redirect (no network/Next browser in jsdom).
   history.replaceState(null,"","/overview?tour=workspace");rerender(el,await viewport());await settle();
   expect(coach()).not.toBeNull();expect(text(coach()!)).toMatch(/Import starts a draft/i);expect(location.search).not.toContain("tour");expect(writes).toEqual([]);readOnly();
 });
 it("leaves the actionable import link unblocked; activating it is not proof an import/deployment completed",async()=>{
   const el=await enter();await replay(el);const target=query(el,"a",/^Start GitHub import$/i)!;expect(target.getAttribute("href")).toBe("/projects/new?source=github");
   // Prevent native JSDOM navigation only, not the real click/capture/guide acknowledgement.
   target.addEventListener("click",event=>event.preventDefault(),{once:true});click(target);await settle();
   const destination=new URL((target as HTMLAnchorElement).href);history.replaceState(null,"",destination.pathname+destination.search);
   rerender(el,await ProductLayout({children:await NewProjectPage({searchParams:Promise.resolve({source:destination.searchParams.get("source")??undefined})})}));await settle();
   expect(el.querySelector("input")).not.toBeNull();expect(text(el)).toMatch(/Project name/i);expect(coach()?text(coach()!):"").not.toMatch(/Import starts a draft/i);
   history.replaceState(null,"","/overview");rerender(el,await viewport());await settle();
   expect(writes.some(a=>(a.progress as Progress)?.status==="done")).toBe(false);expect(coach()).toBeNull();readOnly();
 });
 it("never keeps a previous admin coach, focus target or delayed preference acknowledgement through A→B→A",async()=>{
   const el=await enter();await replay(el);holdPatch=true;click(ctl(coach()!,/^Next: Usage$/i));await settle();
   actor="reviewer-b";role="viewer";rerender(el,await viewport());await settle();expect(coach()).toBeNull();expect(query(el,"a",/^Start GitHub import$/i)).toBeUndefined();
   const b=await replay(el);expect(text(coach()!)).toMatch(/Project access comes from your workspace/i);click(ctl(coach()!,/close for now/i));await settle();expect(document.activeElement).toBe(b);
   actor=primaryActor;role="admin";rerender(el,await viewport());await settle();expect(coach()).toBeNull();
   await act(async()=>{for(const finish of heldPatches.splice(0))finish();});await settle();expect(coach()).toBeNull();expect(writes.every(q=>q.expectedPrincipalId===primaryActor)).toBe(true);readOnly();
 });
 it.each([401,403,404])("does not rebuild a coach from a stale admin bootstrap when the scoped preference read itself returns %i",async status=>{
   accountReadStatus=status;const el=await enter();
   expect(gets.length).toBeGreaterThanOrEqual(1);expect(coach()).toBeNull();expect(query(el,"button",/^Workspace tour$/i)).toBeFalsy();
   expect(text(el)).not.toContain("SYNTHETIC_PRIVATE_SCOPE_DIAGNOSTIC");expect(writes).toEqual([]);readOnly();
 });
 it.each([401,403])("withdraws the guide and eligible opener when authentication becomes %i",async status=>{
   const el=await enter();await replay(el);bootError=new ApiError("TEST_RAW_PRIVATE_DIAGNOSTIC",status);rerender(el,await viewport());await settle();
   expect(coach()).toBeNull();expect(query(el,"button",/^Workspace tour$/i)).toBeFalsy();expect(text(el)).not.toMatch(/TEST_RAW_PRIVATE_DIAGNOSTIC/);
   expect(document.activeElement?.getAttribute("data-tour")).not.toBe("first-github-import");readOnly();
 });
});
