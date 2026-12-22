import {expect,it,vi,beforeEach,afterEach} from "vitest";
import type {ReactNode} from "react";
import {FirstProject} from "@/app/(product)/overview/first-project";
import {WorkspaceTabs} from "@/components/shell/workspace-tabs";
import {AVATAR_MENU} from "@/components/shell/destinations";
import GuidePage from "@/app/(product)/guide/page";
import {GuideContext,type GuideControls} from "@/components/guide/guide-context";
import {TOURS,tourForWorkspaceEntry} from "@/components/guide/content/tours";
import {EXPLAIN} from "@/components/guide/content/explain";
import {workspaceAccessGuidance} from "@/components/guide/content/workspace-access";
import {stepView} from "@/components/guide/guide-engine";
import {mount,click,button} from "../../screens/platform/render";

const {state,redirectTo}=vi.hoisted(()=>({state:{role:"admin" as "viewer"|"editor"|"admin"|null},redirectTo:vi.fn()}));
vi.mock("next/navigation",()=>({usePathname:()=>"/overview",redirect:redirectTo}));
vi.mock("next/link",()=>({default:({children,href,...props}:{children:ReactNode;href:string;prefetch?:boolean})=>{
  const attrs={...props};delete attrs.prefetch;return <a href={href} {...attrs}>{children}</a>;
}}));
vi.mock("@/components/shell/shell-context",()=>({useShellOptional:()=>({loading:false,boot:{workspace:{id:"sample-ws"},auth:{configured:true,localDemo:false},user:{id:"sample-user"},role:state.role}})}));
beforeEach(()=>{state.role="admin";redirectTo.mockClear();});
afterEach(()=>{vi.unstubAllGlobals();});
const fakeGuide=(active=true):GuideControls=>({startTour:vi.fn(),activeTour:null,canStartWorkspaceTour:active,startExplain:vi.fn(),exitExplain:vi.fn(),explaining:false});
const show=(context:GuideControls|null,scope="sample-ws")=>mount(<GuideContext.Provider value={context}><FirstProject expectedWorkspaceId={scope}/></GuideContext.Provider>);
const go=(el:Element)=>Array.from(el.querySelectorAll("button")).find(e=>e.textContent==="Workspace tour");
const tour=(id:string)=>TOURS.find(t=>t.id===id)!;

it.each(["bar","row","icons"] as const)("attaches each %s workspace guide step to its actual tab link, not the entire navigation",variant=>{
  const el=mount(<WorkspaceTabs variant={variant}/>), usage=el.querySelector('[data-tour="workspace-usage"]'), settings=el.querySelector('[data-tour="workspace-settings"]');
  expect(usage?.tagName).toBe("A");expect(usage?.getAttribute("href")).toBe("/usage");expect(usage?.getAttribute("aria-label")??usage?.textContent).toBe("Usage");
  expect(settings?.tagName).toBe("A");expect(settings?.getAttribute("href")).toBe("/workspace");expect(settings?.getAttribute("aria-label")??settings?.textContent).toBe("Settings");
  expect(el.querySelectorAll('[data-tour="workspace-usage"],[data-tour="workspace-settings"]')).toHaveLength(2);
});
it.each(["admin","editor","viewer"] as const)("the %s educational launch is a button passing only the tour and its opener, not a product submit",role=>{
  state.role=role;const guide=fakeGuide();const reads=vi.fn();vi.stubGlobal("fetch",reads);const el=show(guide),entry=go(el);
  expect(entry?.type).toBe("button");expect(entry?.getAttribute("aria-haspopup")).toBe("dialog");expect(entry?.getAttribute("aria-expanded")).toBe("false");expect(guide.startTour).not.toHaveBeenCalled();
  expect(el.querySelector('a[href="/projects/new?source=github"]')!==null).toBe(role==="admin");entry!.focus();click(entry!);
  expect(guide.startTour).toHaveBeenCalledExactlyOnceWith("workspace",entry);expect(reads).not.toHaveBeenCalled();
});
it("offers no inert tour for an absent/unready provider, unknown role or mismatched workspace",()=>{
  expect(go(show(null))).toBeUndefined();expect(go(show(fakeGuide(false)))).toBeUndefined();expect(go(show(fakeGuide(),"wrong-scope"))).toBeUndefined();
  state.role=null;expect(go(show(fakeGuide()))).toBeUndefined();
});
it("uses the actual workspace role and authorization route in the viewer’s drawer, Explain and tour, not nonexistent project invitations",()=>{
  state.role="viewer";const el=show(fakeGuide());click(button(el,"How to get access"));const panel=document.querySelector('[role="dialog"]')!;
  expect(panel.textContent).toContain(workspaceAccessGuidance);expect(panel.querySelector('a[href="/workspace/team"]')).not.toBeNull();
  expect(workspaceAccessGuidance).toMatch(/workspace owner or admin.*Developer access.*admin can connect GitHub/i);
  expect(tour("access").steps[0].body).toBe(workspaceAccessGuidance);expect(EXPLAIN["get-access"].body).toBe(workspaceAccessGuidance);
  expect(EXPLAIN.share.body).toMatch(/doesn’t grant access/);
  expect(workspaceAccessGuidance).not.toMatch(/share on the project|email you used/i);
});
it("names the actual next visible tip and never treats a helper step as an import or a billing estimate as an invoice",()=>{
  const go=tourForWorkspaceEntry(tour("workspace"),new Set(["first-github-import"]))!;
  const pair=new Set(["first-github-import","workspace-settings"]);
  expect(stepView(go,0,a=>pair.has(a))).toMatchObject({primaryLabel:"Next: Settings",current:1,total:2});
  expect(stepView(go,1,a=>pair.has(a))).toMatchObject({primaryLabel:"Got it",current:2,total:2});
  expect(stepView(go,0,a=>a==="first-github-import")).toMatchObject({primaryLabel:"Got it",total:1});
  expect(go.steps[0].body).toContain("nothing deploys on import");expect(go.steps[1].body).toMatch(/estimate isn’t a cloud bill/);
  expect(stepView(tour("access"),0,()=>true)).toMatchObject({primaryLabel:"Got it",total:1});
});
it("provides a genuine, explicitly named replay destination",()=>{
  expect(AVATAR_MENU.find(e=>e.id==="tour")).toMatchObject({label:"Restart workspace tour",href:"/guide"});
  GuidePage();expect(redirectTo).toHaveBeenCalledExactlyOnceWith("/overview?tour=workspace");
});
