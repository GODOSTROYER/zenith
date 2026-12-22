/** The real create form stages an optional deployment preference only after an intentional target choice. */
import { describe, expect, it, vi } from "vitest";
import { NewEnvironmentForm } from "@/app/(product)/p/[slug]/settings/environments/new-environment-form";
import { LOCAL_REHEARSAL_TARGET, type NewEnvironmentTarget } from "@/lib/view/environment-create-targets";
import { button, click, describedBy, mount, type } from "../platform/render";

vi.mock("@/app/(product)/p/[slug]/settings/access", () => ({useGate:()=>()=>undefined}));
const local:NewEnvironmentTarget={id:LOCAL_REHEARSAL_TARGET,kind:"sandbox",label:"Local sandbox",region:"local",selectable:true};
function getTarget(ui:HTMLElement) {
  const control=[...ui.querySelectorAll<HTMLButtonElement>('button[role="combobox"]')].find(el=>el.textContent?.includes("Choose a target"));
  expect(control).toBeTruthy(); return control!;
}
function chooseLocal(ui:HTMLElement){
  click(getTarget(ui));
  const option=[...document.querySelectorAll<HTMLElement>('[role="option"]')].find(el=>/Local sandbox/i.test(el.textContent??""));
  expect(option).toBeTruthy();click(option!);
}
function modeGroup(ui:HTMLElement){
  const disclosure=ui.querySelector("details")!;
  if(!disclosure.open)click(disclosure.querySelector("summary")!);
  return disclosure.querySelector<HTMLElement>('[role="radiogroup"]')!;
}
function subject() {
  const submit=vi.fn();
  const ui=mount(<NewEnvironmentForm targets={[local]} role="editor" onSubmit={submit} awsOnly />);
  const trigger=button(ui,"New environment");trigger.focus();click(trigger);
  return {submit,ui};
}

describe("New environment preference in the actual AWS-beta form",()=>{
  it("stages no mode by default and can explicitly add then remove Manual without ever creating or deploying",()=>{
    const {ui,submit}=subject();const input=ui.querySelector<HTMLInputElement>("input")!;
    expect(input.required).toBe(true);
    type(input,"qa");
    const review=button(ui,"Review environment");
    expect(review.disabled).toBe(true);chooseLocal(ui);
    const group=modeGroup(ui);expect(group.getAttribute("aria-label")).toBe("How Zenith runs the new environment");
    expect([...group.querySelectorAll<HTMLInputElement>('input[type="radio"]')].map(r=>r.value)).toEqual(["later","manual"]);
    click(review);expect(submit.mock.lastCall![0]).toMatchObject({name:"qa",class:"staging"});
    expect(submit.mock.lastCall![0]).not.toHaveProperty("managementMode");
    expect(submit.mock.lastCall![0].connectionId).toBeUndefined();
    click(group.querySelector<HTMLInputElement>('[data-mode="manual"]')!);click(review);
    expect(submit.mock.lastCall![0].managementMode).toBe("manual");
    click(group.querySelector<HTMLInputElement>('[data-mode="later"]')!);click(review);
    expect(submit.mock.lastCall![0]).not.toHaveProperty("managementMode");
  });
  it("cancel discards the unsaved name, target and mode; the original New environment button regains focus",()=>{
    const {ui,submit}=subject();const input=ui.querySelector<HTMLInputElement>("input")!;
    expect(document.activeElement).toBe(input);expect(describedBy(input)).toBeTruthy();
    type(input,"old draft");chooseLocal(ui);
    click(modeGroup(ui).querySelector<HTMLInputElement>('[data-mode="manual"]')!);click(button(ui,"Cancel"));
    const trigger=button(ui,"New environment");expect(document.activeElement).toBe(trigger);
    click(trigger);
    expect(ui.querySelector<HTMLInputElement>("input")?.value).toBe("");expect(getTarget(ui)).toBeTruthy();
    expect(modeGroup(ui).querySelector<HTMLInputElement>('[data-mode="later"]')?.checked).toBe(true);
    expect(submit).not.toHaveBeenCalled();
  });
});
