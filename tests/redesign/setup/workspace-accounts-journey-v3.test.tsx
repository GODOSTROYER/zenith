/** Actual Settings route, active nav and connection section. Other unrelated
 * settings panels are outside this journey and intentionally not exercised. */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import SettingsPage from "@/app/(product)/p/[slug]/settings/page";
import { workspaceCloudInventory } from "@/lib/view/cloud-account-inventory";
import type { CloudConnection } from "@/lib/domain/types";
import { captureReviewFragment } from "../capture-review-fragment";

const test = vi.hoisted(() => ({ slug:"portfolio", ws:"ws-demo", projectWs:"ws-demo",
  principal:"person-demo",role:"admin", requested:"env-test" as string | undefined, selected:"env-test", accounts:[] as object[], error:undefined as unknown }));
const refresh=vi.hoisted(()=>vi.fn());
vi.mock("next/navigation",()=>({useRouter:()=>({push:vi.fn()}),useSearchParams:()=>new URLSearchParams(test.requested ? {env:test.requested} : {})}));
vi.mock("@/components/screens/project-data",()=>({ useSelectedEnv:()=>{ const id="proj-"+test.slug;
  return {data:{project:{id,workspaceId:test.projectWs,name:test.slug,slug:test.slug,workingManifest:{}},revisions:[],
    environments:["env-test","env-prod"].map(e=>({id:e,projectId:id,name:e}))},
    env:{id:test.selected,projectId:id},projectId:id,slug:test.slug,refresh};} }));
vi.mock("@/components/shell/shell-context",async original=>({...await original<object>(),useShell:()=>({ catalog:[],
  boot:{user:{id:test.principal},auth:{configured:true},workspace:{id:test.ws,name:"Demo workspace",slug:"demo",createdAt:"2026-01-01T00:00:00Z"},role:test.role,awsPrivateBeta:true,providers:[{id:"aws",displayName:"AWS",availability:"available",tagline:"",regions:[]}],connections:test.accounts},error:test.error,refresh})}));
vi.mock("@/app/(product)/p/[slug]/settings/members",()=>({MembersSection:()=>null}));
vi.mock("@/app/(product)/p/[slug]/settings/environments",()=>({EnvironmentsSection:()=>null}));
vi.mock("@/app/(product)/p/[slug]/settings/billing",()=>({BillingSection:()=>null}));
vi.mock("@/app/(product)/p/[slug]/settings/secrets",()=>({SecretsSection:()=>null}));
vi.mock("@/app/(product)/p/[slug]/settings/settings-alerts",()=>({AlertChannelsSection:()=>null}));

let mounted:Root | null = null;let host:HTMLElement | null=null;
const sideEffects=vi.fn(async()=>{throw Error("Settings must only read its authorized local account overview.");});
const readAccounts=vi.fn<() => Promise<Response>>();
const reply=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json"}});
function overview(patch:Record<string,unknown>={}) {
  return {projectId:"proj-"+test.slug,workspaceId:test.ws,principalId:test.principal,role:test.role,
    observedAt:new Date().toISOString(),inventory:workspaceCloudInventory({workspaceId:test.ws,connections:test.accounts as CloudConnection[],providers:[{id:"aws",availability:"available"}]}),...patch};
}
function fail(status:number) {return reply(status,{error:{message:"SENSITIVE_UPSTREAM_SAMPLE",fix:"https://private.example.invalid/"}});}
async function openConnections() {
  vi.stubGlobal("fetch",async(path:string,init?:RequestInit)=>{
    const url=new URL(path,"http://localhost");
    if ((init?.method??"GET")==="GET" && url.pathname==="/api/projects/"+encodeURIComponent("proj-"+test.slug)+"/cloud-account-overview" &&
      url.searchParams.get("workspace")===test.ws && url.searchParams.get("principal")===test.principal && url.searchParams.get("project")==="proj-"+test.slug) {
      return (await readAccounts()) ?? reply(200,overview());
    }
    return sideEffects();
  });
  Object.defineProperty(HTMLElement.prototype,"scrollIntoView",{value:vi.fn(),configurable:true});
  host=document.createElement("main"); document.body.append(host);
  mounted=createRoot(host);await act(async()=>{mounted!.render(<SettingsPage/>);});
  const nav=host.querySelector<HTMLAnchorElement>('nav[aria-label="Settings sections"] a[href="#connections"]')!;
  expect(nav.textContent).toBe("Connections");
  await act(async()=>{nav.click();});
  const section=host.querySelector<HTMLElement>("#connections")!;
  expect(section.querySelector("h2")?.textContent).toBe("Workspace cloud accounts");
  expect(nav.getAttribute("aria-current")).toBe("location");
  expect(sideEffects).not.toHaveBeenCalled();
  return section;
}
afterEach(()=>{if(mounted) act(()=>mounted?.unmount());mounted=null;host?.remove();host=null;vi.unstubAllGlobals();
  readAccounts.mockReset();sideEffects.mockClear();refresh.mockClear();Object.assign(test,{principal:"person-demo",slug:"portfolio",ws:"ws-demo",projectWs:"ws-demo",role:"admin",requested:"env-test",selected:"env-test",accounts:[],error:undefined});});

const inventoryLink=(section:HTMLElement)=>new URL(section.querySelector<HTMLAnchorElement>("a")!.href);
describe("project Settings → workspace cloud accounts",()=>{
  it("actual Connections anchor opens the compact AWS overview, not a deployment or connection",async()=>{
    const section=await openConnections();
    expect(section.querySelector("a")?.textContent).toMatch(/Manage workspace accounts/);
    expect(section.textContent).toContain("No AWS connections saved");
    expect(section.textContent).toMatch(/your AWS account/);
    expect(section.textContent).toMatch(/(?:doesn.t|does not) deploy/);
    expect(section.querySelectorAll("a")).toHaveLength(1);
    expect(section.querySelector("button,form")).toBeNull();
    expect(section.querySelector("details")).toBeNull();
    expect(section.querySelector("a")?.getAttribute("target")).not.toBe("_blank");
    const url=inventoryLink(section);expect(url.pathname).toBe("/workspace/cloud-accounts");
    expect([...url.searchParams.values()]).toEqual(expect.arrayContaining(["ws-demo","proj-portfolio","env-test"]));
    captureReviewFragment("workspace-cloud-overview",section);
  });
  it("keeps a second project and selected environment distinct, with no environment assignment on navigation",async()=>{
    Object.assign(test,{slug:"shop",requested:"env-prod",selected:"env-test"});
    const section=await openConnections(), url=inventoryLink(section);
    const id=[...url.searchParams.values()];expect(id).toEqual(expect.arrayContaining(["ws-demo","proj-shop","env-prod"]));
    expect(id).not.toContain("proj-portfolio");expect(id).not.toContain("env-test");
    expect(sideEffects).not.toHaveBeenCalled();expect(refresh).not.toHaveBeenCalled();
  });
  it("does not substitute the first environment when a stale selected ID is gone",async()=>{
    test.requested="deleted-env";
    const url=inventoryLink(await openConnections()), ids=[...url.searchParams.values()];
    expect(ids).toContain("proj-portfolio");expect(ids).not.toContain("deleted-env");expect(ids).not.toContain("env-test");
  });
  it("does not carry project details or read accounts when project and workspace no longer agree",async()=>{
    test.projectWs="previous-workspace";const section=await openConnections();
    expect(section.textContent).toMatch(/ask a workspace admin/i); expect(section.querySelector("a,button,details")).toBeNull();
    expect(readAccounts).not.toHaveBeenCalled();
  });
  it("can recover a transient local account read without refreshing the project or probing AWS",async()=>{
    let finish!:(r:Response)=>void;
    readAccounts.mockResolvedValueOnce(fail(503)).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    const section=await openConnections(), findRetry=()=>section.querySelector<HTMLButtonElement>("button")!;
    expect(readAccounts).toHaveBeenCalledTimes(1);expect(section.textContent).toMatch(/couldn.t load workspace/i);
    expect(section.textContent).not.toMatch(/sensitive_upstream|private.example|no aws connections saved/i);
    captureReviewFragment("workspace-accounts-read-failure",section);
    const b=findRetry();expect(b?.textContent).toBe("Reload accounts");b.focus();
    await act(async()=>{b.click();b.click();});expect(readAccounts).toHaveBeenCalledTimes(2);
    expect(b.textContent).toBe("Reloading…");expect(b.getAttribute("aria-busy")).toBe("true");
    await act(async()=>finish(reply(200,overview())));
    expect(section.textContent).toMatch(/No AWS connections saved/);expect(section.querySelector('[role="status"]')?.textContent).toMatch(/reloaded/i);
    expect(document.activeElement).toBe(section.querySelector("h2"));expect(refresh).not.toHaveBeenCalled();expect(sideEffects).not.toHaveBeenCalled();
  });
  it("shows only time-bound aggregate after an observed transient failure and clears it on denied access",async()=>{
    test.accounts=[{id:"saved",workspaceId:test.ws,provider:"aws",status:"healthy",label:"Private label",region:"region",grantedPermissions:[]}];
    const section=await openConnections();
    expect(section.textContent).toMatch(/1 AWS connection saved/);
    Object.defineProperty(document,"visibilityState",{configurable:true,value:"visible"});
    readAccounts.mockResolvedValueOnce(fail(503));await act(async()=>document.dispatchEvent(new Event("visibilitychange")));
    expect(section.textContent).toMatch(/Last read: 1 saved AWS connection/);expect(section.querySelector("time")).toBeTruthy();
    expect(section.textContent).not.toMatch(/Private label|Manage workspace|Check|Disconnect/i);
    captureReviewFragment("workspace-accounts-read-stale",section);
    readAccounts.mockResolvedValueOnce(fail(403));await act(async()=>section.querySelector("button")!.click());
    expect(section.textContent).toMatch(/Ask a workspace admin/);expect(section.querySelector("time,a,button,details")).toBeNull();
    expect(host!.querySelector("#danger,#workspace,#secrets,#members")).toBeNull();
    expect(readAccounts).toHaveBeenCalledTimes(3);expect(refresh).not.toHaveBeenCalled();expect(sideEffects).not.toHaveBeenCalled();
  });
  it.each([["old",new Date(0).toISOString()],["future","2099-01-01T00:00:00Z"]])("never represents a %s snapshot as recently checked",async(_case,observedAt)=>{
    readAccounts.mockResolvedValueOnce(reply(200,overview({observedAt}))).mockResolvedValueOnce(fail(503));
    const section=await openConnections();Object.defineProperty(document,"visibilityState",{configurable:true,value:"visible"});
    await act(async()=>document.dispatchEvent(new Event("visibilitychange")));
    expect(section.textContent).toContain("Reload accounts");expect(section.querySelector("time")).toBeNull();
  });
  it("leaves a scoped signed-out person one safe sign-in route, never a retry or stale inventory",async()=>{
    readAccounts.mockResolvedValueOnce(fail(401));const section=await openConnections();
    expect(section.textContent).toMatch(/sign in/i);expect(section.querySelector("button,details,time")).toBeNull();
    const link=new URL(section.querySelector("a")!.href);
    expect(host!.querySelector("#danger,#environments,#workspace")).toBeNull();
    expect(link.pathname).toBe("/login");expect(link.searchParams.get("next")).toBe("/p/portfolio/settings#connections");
    expect(section.textContent).not.toMatch(/sensitive_upstream|private.example/i);
  });
  it("never adopts inventory returned for a different principal or more powerful cached role",async()=>{
    readAccounts.mockResolvedValueOnce(reply(200,overview({principalId:"another-person"})));
    const section=await openConnections();expect(section.textContent).toMatch(/Ask a workspace admin/);expect(section.querySelector("button,details,time,a")).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
  });
  it("obscures missing/other-workspace scope without allowing retry or other cached Settings actions",async()=>{
    readAccounts.mockResolvedValueOnce(fail(404));const section=await openConnections();
    expect(section.textContent).toMatch(/ask a workspace admin/i);expect(section.querySelector("button,details,time")).toBeNull();
    expect(host!.querySelector("#workspace,#danger,#members,#billing,#environments")).toBeNull();
    expect(readAccounts).toHaveBeenCalledTimes(1);expect(refresh).not.toHaveBeenCalled();
  });
  it("downgraded role cannot keep elevated actions even when count groups still match",async()=>{
    test.accounts=[{id:"a",workspaceId:test.ws,provider:"aws",status:"healthy",label:"Some account",grantedPermissions:[]}];
    readAccounts.mockResolvedValueOnce(reply(200,overview({role:"viewer"})));
    const section=await openConnections();expect(section.textContent).toContain("View workspace accounts");
    expect(section.querySelector("details,button")).toBeNull();
    expect(host!.querySelector("#danger,#members,#billing,#environments")).toBeNull();
  });
  it("keeps saved history collapsed; revoked and rehearsal records cannot run a new check",async()=>{
    const base={workspaceId:"ws-demo",status:"healthy",region:"example",grantedPermissions:[],createdAt:"2026-01-01T00:00:00Z"};
    test.accounts=[{...base,id:"one",label:"Old account",provider:"aws",revokedAt:"2026-10-01T00:00:00Z"},
      {...base,id:"two",label:"Local rehearsal",provider:"sandbox"}];
    const section=await openConnections();const history=section.querySelector("details")!;
    expect(history.open).toBe(false);const disclosure=history.querySelector("summary")!;
    await act(async()=>{disclosure.click();});expect(history.open).toBe(true);expect(history.textContent).toContain("revoked");
    expect(history.textContent).toMatch(/last workspace read/);expect(history.querySelector("button,form")).toBeNull();
    expect(sideEffects).not.toHaveBeenCalled();expect(refresh).not.toHaveBeenCalled();
  });
  it("gives viewers an ordinary view link and omits out-of-workspace records from history",async()=>{
    test.role="viewer";test.accounts=[{id:"foreign",workspaceId:"somewhere-else",label:"Unrelated workspace",provider:"aws",status:"healthy"}];
    const section=await openConnections();expect(section.querySelector("a")?.textContent).toContain("View workspace accounts");
    expect(section.textContent).not.toContain("Unrelated workspace");expect(section.querySelector("details")).toBeNull();
  });
});
