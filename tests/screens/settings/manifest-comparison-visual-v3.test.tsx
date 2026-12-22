import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigScope } from "@/components/panels/service/config-scope";
import type { ServiceNodeContext } from "@/components/panels/service/use-service-node";
import type { ServiceConfigChange } from "@/lib/view/service-config-comparison";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
type Ctx = Pick<ServiceNodeContext, "project" | "env" | "configBaseline">;
const base={project:{project:{id:"demo"}},env:{id:"stage",projectId:"demo",name:"Staging",deployedRevisionId:"rev-1"}} as unknown as Ctx;
let root:Root, host:HTMLElement;
beforeEach(()=>{host=document.createElement("div");document.body.append(host);root=createRoot(host);});
afterEach(()=>{act(()=>root.unmount());host.remove();});
const draw=(ctx:Ctx, name="api")=>act(()=>root.render(<ConfigScope ctx={ctx} service={{id:"api",name}}/>));
const button=(label:string)=>[...host.querySelectorAll<HTMLButtonElement>("button")].find(b=>b.textContent===label)!;

describe("bounded and truthful manifest comparison presentation",()=>{
  it("reads a long difference list by category and page without claiming the served list is complete",()=>{
    const changes:ServiceConfigChange[]=Array.from({length:21},(_,i)=>({key:`KEY_${String(i).padStart(2,"0")}`,operation:i<17?"added":"removed",...(i<17?{after:"variable" as const}:{before:"secret-reference" as const})}));
    draw({...base,configBaseline:{state:"ready",comparison:{kind:"compared",number:7,added:20,changed:0,removed:4,omitted:3,changes}}});
    const summary=host.querySelector("summary")!;expect(summary.textContent).toContain("Review 24 changes");act(()=>summary.click());
    const rows=()=>[...host.querySelectorAll("li code")].map(e=>e.textContent);expect(rows()).toHaveLength(8);expect(rows()[0]).toBe("KEY_00");
    act(()=>button("Next").click());expect(rows()[0]).toBe("KEY_08");expect(host.textContent).toMatch(/3 additional changes are counted but not listed/);
    const select=host.querySelector("select")!;act(()=>{select.value="removed";select.dispatchEvent(new Event("change",{bubbles:true}));});
    expect(rows()).toEqual(["KEY_17","KEY_18","KEY_19","KEY_20"]);expect(host.querySelectorAll("li")[0].textContent).toMatch(/Removed.*KEY_17.*Secret reference/);
  });
  it("offers retry only on an authorized transient read, never publishes protected context or zero on access loss",()=>{
    const retry=vi.fn();draw({...base,configBaseline:{state:"unavailable",retry}});expect(host.querySelector("dl")).toBeNull();act(()=>button("Reload comparison").click());expect(retry).toHaveBeenCalledOnce();
    draw({...base,configBaseline:{state:"unavailable",accessUnavailable:true,retry}},"named-protected-api");
    expect(button("Reload comparison")).toBeUndefined();expect(host.innerHTML).not.toMatch(/named-protected-api|Staging|No changes|Review 0/);
  });
  it("keeps no baseline distinct from a known empty diff and does not render a locator-shaped name",()=>{
    draw({...base,configBaseline:{state:"ready",comparison:{kind:"no-revision"}}});expect(host.textContent).toContain("No recorded revision to compare.");expect(host.textContent).not.toMatch(/compared with/);
    draw({...base,configBaseline:{state:"ready",comparison:{kind:"compared",number:4,added:0,changed:0,removed:0,changes:[],omitted:0}}},"https://scope-secret.example/");
    expect(host.textContent).toContain("No changes to recorded manifest entries.");expect(host.innerHTML).not.toContain("scope-secret");expect(host.querySelector("summary")).toBeNull();
  });
});
