import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { MoveForm } from "@/app/(product)/p/[slug]/settings/environments/environment-forms";
import { NewEnvironmentForm } from "@/app/(product)/p/[slug]/settings/environments/new-environment-form";
import type { ProviderInfo } from "@/app/(product)/p/[slug]/settings/shared";
import type { Environment, CloudConnection } from "@/lib/domain/types";
import { button, click, describedBy, mount, rerender } from "../platform/render";

vi.mock("@/app/(product)/p/[slug]/settings/access",()=>({useGate:()=>()=>undefined}));
const env:Environment={id:"env-one",projectId:"proj",name:"Staging",class:"staging",connectionId:"current",region:"us-east-1",baseDomain:"stage.example.test",createdAt:"2026-01-01T00:00:00Z",policies:{approvalRequired:false,allowStatefulDeletion:false}};
const provider:ProviderInfo={id:"aws",displayName:"AWS",regions:[],availability:"available",tagline:""};
const registry=new Map([["aws",provider]]);
const conn=(id:string,label:string):CloudConnection=>({id,workspaceId:"ws",provider:"aws",label,status:"healthy",region:"us-east-1",createdAt:"2026-01-01T00:00:00Z",grantedPermissions:[]});
const current=conn("current","Current account"),first=conn("first","First account"),next=conn("next","Next account");
const combo=(ui:HTMLElement)=>ui.querySelector<HTMLButtonElement>('button[role="combobox"]')!;
const visibleOption=(match:RegExp)=>[...document.querySelectorAll<HTMLElement>('[role="option"]')].find(o=>match.test(o.textContent??""))!;
const active=(el:HTMLElement)=>document.getElementById(el.getAttribute("aria-activedescendant")??"")?.textContent??"";
function key(el:HTMLElement,key:string,extra:KeyboardEventInit={}) {
  const event=new KeyboardEvent("keydown",{key,bubbles:true,cancelable:true,...extra});
  act(()=>{el.dispatchEvent(event);});return event;
}

describe("high-impact target pickers require a deliberate commitment",()=>{
  it("an inspected alternative cannot silently replace a now-revoked proposal on Tab, Escape, or blur",()=>{
    const submit=vi.fn();
    const draw=(connections:CloudConnection[])=><MoveForm env={env} connections={connections} providerById={registry} onCancel={()=>{}} onSubmit={submit}/>;
    const ui=mount(draw([current,first,next]));const target=combo(ui);const review=ui.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    click(target);click(visibleOption(/First account/));expect(review.disabled).toBe(false);
    rerender(ui,draw([current,{...first,revokedAt:"2026-02-01T00:00:00Z"},next]));
    expect(review.disabled).toBe(true);expect(target.getAttribute("aria-invalid")).toBe("true");expect(describedBy(target)).toMatch(/revoked|unavailable|choose another|no longer|select/i);
    const beforeLabel=target.textContent, beforeValue=ui.querySelector("select")!.value;
    click(target);expect(active(target)).toMatch(/Next account/);expect(key(target,"Tab").defaultPrevented).toBe(false);
    expect(target.getAttribute("aria-expanded")).toBe("false");expect(target.textContent).toBe(beforeLabel);expect(ui.querySelector("select")?.value).toBe(beforeValue);
    key(target,"End");key(target,"Escape");expect(target.textContent).toBe(beforeLabel);expect(review.disabled).toBe(true);
    key(target,"End");act(()=>button(ui,"Cancel").focus());expect(target.textContent).toBe(beforeLabel);expect(submit).not.toHaveBeenCalled();
    key(target,"End");key(target,"Enter");expect(target.textContent).toMatch(/Next account/);expect(review.disabled).toBe(false);
    expect(submit).not.toHaveBeenCalled();click(review);expect(submit).toHaveBeenCalledTimes(1);expect(submit.mock.calls[0][0].id).toBe(next.id);
  });
  it("screen 09's create target cannot be implicitly selected just by inspecting the only real account",()=>{
    const submit=vi.fn();
    const ui=mount(<NewEnvironmentForm role="admin" awsOnly targets={[{id:"a",kind:"aws",label:"AWS development",region:"us-east-1",selectable:true}]} onSubmit={submit}/>);
    click(button(ui,"New environment"));
    const target=[...ui.querySelectorAll<HTMLButtonElement>('button[role="combobox"]')].find(el=>/choose a target/i.test(el.textContent??""))!;
    expect(target).toBeTruthy();click(target);expect(active(target)).toMatch(/AWS development/);
    expect(key(target,"Tab",{shiftKey:true}).defaultPrevented).toBe(false);expect(target.textContent).toMatch(/choose a target/i);
    key(target,"End");key(target,"Escape");expect(target.textContent).toMatch(/choose a target/i);
    key(target,"End");key(target," ");expect(target.textContent).toMatch(/AWS development/);expect(submit).not.toHaveBeenCalled();
  });
  it("a missing choice in the move form cannot be restored by inspecting a replacement",()=>{
    const submit=vi.fn(),draw=(accounts:CloudConnection[])=><MoveForm env={env} connections={accounts} providerById={registry} onCancel={()=>{}} onSubmit={submit}/>;
    const ui=mount(draw([current,first,next])),target=combo(ui);
    click(target);click(visibleOption(/First account/));rerender(ui,draw([current,next]));
    const repair=target.textContent;expect(repair).toMatch(/unavailable|not found|missing|removed|no longer/i);
    click(target);key(target,"Tab");expect(target.textContent).toBe(repair);
    expect(ui.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);expect(submit).not.toHaveBeenCalled();
  });
});
