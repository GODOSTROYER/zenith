import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { workspaceAccountsHref } from "@/lib/view/cloud-return";
import { ConnectionsSection } from "@/app/(product)/p/[slug]/settings/connections";

(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
vi.mock("@/app/(product)/p/[slug]/settings/access",()=>({useGate:()=> (role:string)=>role==="viewer"?"A workspace admin is required":undefined}));
const endpoint=workspaceAccountsHref({workspaceId:"ws-demo",projectId:"portfolio",environmentId:"preview"});
const blank={awsOnly:true,workspaceId:"ws-demo",projectId:"portfolio",connections:[],providers:[],providerById:new Map(),role:"admin" as const,
  loaded:false,error:undefined,accountsHref:endpoint};
let root:Root|undefined,host:HTMLDivElement|undefined;
const cleanup=()=>{if(root)act(()=>root!.unmount());host?.remove();root=undefined;host=undefined;vi.unstubAllGlobals();};
afterEach(cleanup);
function attach() {
  host=document.createElement("div");document.body.append(host);root=createRoot(host);
  const refresh=vi.fn();
  const requests=vi.fn(()=>{throw Error("The workspace account summary must not write network data");});
  vi.stubGlobal("fetch",requests);
  const draw=(change:Partial<ComponentProps<typeof ConnectionsSection>>={})=>act(()=>root!.render(<ConnectionsSection {...blank} refresh={refresh} reloadAccounts={refresh} {...change}/>));
  const live=()=>[...host!.querySelectorAll<HTMLElement>('[role="status"],[aria-live="polite"]')].filter(n=>n.textContent?.trim());
  return {host,draw,refresh,requests,live};
}
describe("AWS project Settings → workspace account navigation",()=>{
  it("announces the initial read exactly once without announcing empty inventory or background actions",()=>{
    const x=attach();x.draw();
    const loading=x.live();expect(loading).toHaveLength(1);
    expect(loading[0].textContent).toMatch(/loading workspace cloud accounts/i);
    expect(x.host.textContent).not.toMatch(/no saved|no connections/i);
    expect(x.host.querySelector("svg:not([aria-hidden])")).toBeNull();
    x.draw({loaded:true,role:"viewer"});
    expect(x.live().some(n=>/loading/.test(n.textContent??""))).toBe(false);
    const anchors=x.host.querySelectorAll<HTMLAnchorElement>("a[href]");expect(anchors).toHaveLength(1);
    const a=anchors[0];expect(a.textContent).toMatch(/(?:manage|view) workspace (?:cloud )?accounts/i);
    expect(a.getAttribute("href")).toBe(endpoint);
    expect([null,"","_self"]).toContain(a.getAttribute("target"));
    a.focus();expect(document.activeElement).toBe(a);expect(a.tabIndex).toBe(0);
    expect(x.host.querySelector("button")).toBeNull();
    expect(x.requests).not.toHaveBeenCalled();expect(x.refresh).not.toHaveBeenCalled();
  });
  it("a failed read exposes a keyboard-reachable retry and never says that no records exist",()=>{
    const x=attach();x.draw({loaded:false,error:new Error("Unavailable")});
    const alert=x.host.querySelectorAll<HTMLElement>('[role="alert"]');
    expect(alert.length).toBeLessThanOrEqual(1);expect(alert[0]?.querySelector("button,summary")).toBeFalsy();
    expect(x.host.textContent).toMatch(/couldn.t load workspace (?:cloud )?accounts/i);
    expect(x.host.textContent).not.toMatch(/no saved|no connections/i);
    const retry=[...x.host.querySelectorAll<HTMLButtonElement>("button")].find(b=>/reload accounts/i.test(b.textContent??""));
    expect(retry?.disabled).toBe(false);retry!.focus();expect(document.activeElement).toBe(retry);
    act(()=>retry!.click());expect(x.refresh).toHaveBeenCalledTimes(1);expect(x.requests).not.toHaveBeenCalled();
  });
});
