import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { EnvironmentCard, type EnvironmentCardProps } from "@/app/(product)/p/[slug]/settings/environments/environment-card";
import type { Environment } from "@/lib/domain/types";
import { button, click, mount, rerender, type } from "../platform/render";

vi.mock("@/app/(product)/p/[slug]/settings/access", () => ({
  useGate: () => (role:string|undefined) => role==="admin" ? undefined : "Administrator access required.",
}));
vi.mock("@/lib/client/environment-health", () => ({useEnvironmentHealth:()=>({loading:false})}));

const env:Environment={id:"env-one",projectId:"project-a",name:"Staging",class:"staging",region:"local",connectionId:"original",baseDomain:"staging.example.test",policies:{approvalRequired:false,allowStatefulDeletion:false},createdAt:"2026-01-01T00:00:00Z"};
const base:EnvironmentCardProps={env,workspaceId:"ws",projectId:"project-a",projectSlug:"portfolio",connections:[],connection:undefined,providerById:new Map(),connectionsLoaded:true,revision:undefined,deployment:undefined,onlyOne:false,role:"admin",onPending:()=>{}};
function panel(trigger:HTMLElement) { const id=trigger.getAttribute("aria-controls");expect(id).toBeTruthy();return document.getElementById(id!)!; }
function esc(origin:HTMLElement) { const e=new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true});act(()=>{origin.dispatchEvent(e);});return e; }
function submitFromInput(form:HTMLFormElement){act(()=>form.requestSubmit());}

describe("environment cards: local keyboard editing and preview boundaries",()=>{
  it("owns every disclosure ID per card, focuses the real field, and returns to the originating button",()=>{
    const second={...env,id:"env-two",name:"QA"};
    const ui=mount(<><EnvironmentCard {...base}/><EnvironmentCard {...base} env={second}/></>);
    const edit=[...ui.querySelectorAll<HTMLButtonElement>("button[aria-controls]")].filter(b=>b.textContent?.includes("Edit name or region"));
    expect(edit).toHaveLength(2);expect(panel(edit[0])).not.toBe(panel(edit[1]));
    for(const b of edit)expect(panel(b).hidden).toBe(true);
    edit[1].focus();click(edit[1]);
    const p=panel(edit[1]),field=p.querySelector("input")!;
    expect(edit[1].getAttribute("aria-expanded")).toBe("true");expect(field.value).toBe("QA");
    expect(document.activeElement).toBe(field);expect(field.labels?.[0].textContent).toBe("Name");
    expect(esc(field).defaultPrevented).toBe(true);expect(document.activeElement).toBe(edit[1]);expect(p.hidden).toBe(true);
    expect(edit[0].getAttribute("aria-expanded")).toBe("false");
  });
  it("native form submission only previews a changed name and preserves the invoker for subsequent dialogue focus",()=>{
    const pending=vi.fn(),ui=mount(<EnvironmentCard {...base} onPending={pending}/>),edit=button(ui,"Edit name or region");
    click(edit);const p=panel(edit),form=p.querySelector("form")!,input=p.querySelector("input")!;
    expect(form.querySelector("button[type=submit]")?.textContent).toBe("Preview changes");
    submitFromInput(form);expect(pending).not.toHaveBeenCalled();expect(p.hidden).toBe(false);
    type(input,"New staging");submitFromInput(form);
    expect(pending).toHaveBeenCalledTimes(1);expect(pending).toHaveBeenCalledWith({kind:"update",env,input:{name:"New staging",region:undefined}});
    expect(p.hidden).toBe(true);expect(document.activeElement).toBe(edit);
  });
  it("returning to an earlier role cannot reopen old unsaved edits",()=>{
    const pending=vi.fn(),draw=(role:EnvironmentCardProps["role"])=><EnvironmentCard {...base} role={role} onPending={pending}/>;
    const ui=mount(draw("admin"));const clone=button(ui,"Clone environment");
    click(clone);const p=panel(clone);type(p.querySelector("input")!,"Old draft");
    rerender(ui,draw("viewer"));expect(p.hidden).toBe(true);expect(clone.disabled).toBe(true);
    rerender(ui,draw("admin"));expect(p.hidden).toBe(true);expect(clone.disabled).toBe(false);
    click(clone);expect(p.querySelector("input")?.value).toBe("Staging-copy");
    click(button(p,"Cancel"));expect(document.activeElement).toBe(clone);expect(pending).not.toHaveBeenCalled();
  });
  it("the nested target combo consumes the first Escape; the second one cancels the containing editor",()=>{
    const aws={id:"aws" as const,displayName:"AWS",availability:"available" as const,regions:[],tagline:""};
    const con={id:"next",workspaceId:"ws",provider:"aws" as const,label:"Next target",status:"healthy" as const,grantedPermissions:[],region:"us-west-1",createdAt:"2026-01-01T00:00:00Z"};
    const ui=mount(<EnvironmentCard {...base} providerById={new Map([["aws",aws]])} connections={[con]}/>),target=button(ui,"Change deploy target");
    click(target);const p=panel(target),combo=p.querySelector<HTMLButtonElement>("button[role=combobox]")!;
    expect(document.activeElement).toBe(combo);expect(p.querySelector("select")?.value).toBe("");
    click(combo);expect(combo.getAttribute("aria-expanded")).toBe("true");
    esc(combo);expect(combo.getAttribute("aria-expanded")).toBe("false");expect(p.hidden).toBe(false);
    esc(combo);expect(p.hidden).toBe(true);expect(document.activeElement).toBe(target);
  });
});
