/** Actual Settings route, active nav and connection section. Other unrelated
 * settings panels are outside this journey and intentionally not exercised. */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import SettingsPage from "@/app/(product)/p/[slug]/settings/page";
import { captureReviewFragment } from "../capture-review-fragment";

const test = vi.hoisted(() => ({ slug:"portfolio", ws:"ws-demo", projectWs:"ws-demo",
  role:"admin", requested:"env-test" as string | undefined, selected:"env-test", accounts:[] as object[], error:undefined as unknown }));
const refresh=vi.hoisted(()=>vi.fn());
vi.mock("next/navigation",()=>({useRouter:()=>({push:vi.fn()}),useSearchParams:()=>new URLSearchParams(test.requested ? {env:test.requested} : {})}));
vi.mock("@/components/screens/project-data",()=>({ useSelectedEnv:()=>{ const id="proj-"+test.slug;
  return {data:{project:{id,workspaceId:test.projectWs,name:test.slug,slug:test.slug,workingManifest:{}},revisions:[],
    environments:["env-test","env-prod"].map(e=>({id:e,projectId:id,name:e}))},
    env:{id:test.selected,projectId:id},projectId:id,slug:test.slug,refresh};} }));
vi.mock("@/components/shell/shell-context",async original=>({...await original<object>(),useShell:()=>({ catalog:[],
  boot:{workspace:{id:test.ws,name:"Demo workspace",slug:"demo",createdAt:"2026-01-01T00:00:00Z"},role:test.role,awsPrivateBeta:true,providers:[{id:"aws",displayName:"AWS",availability:"available",tagline:"",regions:[]}],connections:test.accounts},error:test.error,refresh})}));
vi.mock("@/app/(product)/p/[slug]/settings/members",()=>({MembersSection:()=>null}));
vi.mock("@/app/(product)/p/[slug]/settings/environments",()=>({EnvironmentsSection:()=>null}));
vi.mock("@/app/(product)/p/[slug]/settings/billing",()=>({BillingSection:()=>null}));
vi.mock("@/app/(product)/p/[slug]/settings/secrets",()=>({SecretsSection:()=>null}));
vi.mock("@/app/(product)/p/[slug]/settings/settings-alerts",()=>({AlertChannelsSection:()=>null}));

let mounted:Root | null = null;let host:HTMLElement | null=null;
const sideEffects=vi.fn(async()=>{throw Error("This account signpost should not access a service.");});
async function openConnections() {
  vi.stubGlobal("fetch",sideEffects);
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
  sideEffects.mockClear();refresh.mockClear();Object.assign(test,{slug:"portfolio",ws:"ws-demo",projectWs:"ws-demo",role:"admin",requested:"env-test",selected:"env-test",accounts:[],error:undefined});});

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
  it("does not carry project details into another workspace",async()=>{
    test.projectWs="previous-workspace";const url=inventoryLink(await openConnections());
    expect(url.pathname).toBe("/workspace/cloud-accounts");expect(url.search).toBe("");
  });
  it("keeps saved history collapsed; revoked and rehearsal records cannot run a new check",async()=>{
    const base={workspaceId:"ws-demo",status:"healthy",region:"example",grantedPermissions:[],createdAt:"2026-01-01T00:00:00Z"};
    test.accounts=[{...base,id:"one",label:"Old account",provider:"aws",revokedAt:"2026-10-01T00:00:00Z"},
      {...base,id:"two",label:"Local rehearsal",provider:"sandbox"}];
    const section=await openConnections();const history=section.querySelector("details")!;
    expect(history.open).toBe(false);const disclosure=history.querySelector("summary")!;
    await act(async()=>{disclosure.click();});expect(history.open).toBe(true);expect(history.textContent).toContain("revoked");
    const checks=[...history.querySelectorAll("button")].filter(b=>b.textContent?.trim()==="Check");
    expect(checks).toHaveLength(2);expect(checks.every(b=>b.disabled)).toBe(true);
    expect(sideEffects).not.toHaveBeenCalled();expect(refresh).not.toHaveBeenCalled();
  });
  it("gives viewers an ordinary view link and omits out-of-workspace records from history",async()=>{
    test.role="viewer";test.accounts=[{id:"foreign",workspaceId:"somewhere-else",label:"Unrelated workspace",provider:"aws",status:"healthy"}];
    const section=await openConnections();expect(section.querySelector("a")?.textContent).toContain("View workspace accounts");
    expect(section.textContent).not.toContain("Unrelated workspace");expect(section.querySelector("details")).toBeNull();
  });
});
