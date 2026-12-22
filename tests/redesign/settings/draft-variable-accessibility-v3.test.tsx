/** @vitest-environment jsdom */
import {beforeEach,describe,expect,it,vi} from "vitest";
import {act} from "react";
import {EnvPanel} from "@/components/inspector/env-panel";
import {privateVariablePlan} from "@/lib/view/draft-variable-plan";
import type {ActionPlan} from "@/lib/actions/core";
import type {Service} from "@/lib/domain/types";
import {button,click,flush,mount,rerender,type} from "../../screens/platform/render";

const api=vi.hoisted(()=>({plan:vi.fn(),execute:vi.fn(),toast:vi.fn(),refresh:vi.fn(),meta:vi.fn()}));
const scopeFields={workspaceId:"w",projectId:"p1",draftVersion:"current-version"};
const base={workingManifest:{services:[]},id:"p1"};
vi.mock("@/components/shell/project-context",()=>({useProjectData:()=>({project:base,refresh:api.refresh})}));
vi.mock("@/components/shell/shell-context",()=>({useShell:()=>({boot:{role:"editor"}})}));
vi.mock("@/components/ui/toast",()=>({useToasts:()=>({push:api.toast})}));
vi.mock("@/lib/client/api",async imp=>({...await imp<typeof import("@/lib/client/api")>(),planAction:api.plan,executeAction:api.execute}));
vi.mock("@/lib/client/secrets",()=>({useSecrets:api.meta}));
const PRIVATE="sentinel-private-should-never-display";
const rows=[{key:"LOG_LEVEL",value:PRIVATE},{key:"API_KEY",secretRef:"vault:"+PRIVATE},{key:"EXT_KEY",secretRef:"other:"+PRIVATE}];
const service=(env:Service["env"]=rows)=>({id:"svc",name:"web",env} as Service);
const pane=(props:Partial<React.ComponentProps<typeof EnvPanel>>={})=><EnvPanel service={service()} canEdit workspaceId="w" {...props}/>;
const b=(host:Element,label:string)=>[...host.querySelectorAll('button')].find(x=>(x.getAttribute("aria-label")??x.textContent)===label);
const field=(el:Element,label:string)=>{const l=[...el.querySelectorAll('label')].find(l=>l.textContent?.startsWith(label));if(!l)throw Error(label); return el.querySelector<HTMLInputElement>('[id="'+l.htmlFor+'"]')!;};
const raw=(review?:ActionPlan["variableReview"]):ActionPlan=>({summary:PRIVATE,details:[PRIVATE],warnings:[],risk:"low",costDeltaUsd:0,requiresApproval:false,variableReview:review});
function esc(el:HTMLElement){act(()=>{el.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));});}
beforeEach(()=>{vi.clearAllMocks();api.meta.mockReturnValue({store:{workspaceId:"w",configured:true,secrets:[{exists:true,ref:"vault:"+PRIVATE,updatedBy:PRIVATE,version:2}]},refresh:api.refresh});});

describe("draft configuration editing, distinct from the read-only historical comparison",()=>{
 it("identifies actions by valid key and never passively exposes literals, references, actor or editable/read-only collisions",()=>{
  const h=mount(pane({changeByKey:new Map([["LOG_LEVEL","added"]])}));
  expect(h.innerHTML).not.toContain(PRIVATE);
  expect(b(h,"Edit LOG_LEVEL")).toBeTruthy();expect(b(h,"Remove API_KEY")).toBeTruthy();expect(b(h,"Rotate API_KEY")).toBeTruthy();
  expect(h.querySelector('[aria-label="LOG_LEVEL"]')?.textContent).toContain("Added");
  expect(b(h,"Rotate EXT_KEY")).toBeUndefined();expect(h.textContent).toContain("External reference");
  rerender(h,pane({canEdit:false}));expect(h.querySelectorAll("button,input")).toHaveLength(0);expect(h.innerHTML).not.toContain(PRIVATE);
  expect(api.meta).toHaveBeenLastCalledWith("w",false);
  rerender(h,pane({bindingKeys:["LOG_LEVEL"]}));expect(b(h,"Edit LOG_LEVEL")).toBeUndefined();expect(h.textContent).toContain("Also supplied by a connection");
 });
 it("shows a reserved environment declaration without a locator, external-manager claim, or legacy action",()=>{
  const h=mount(pane({segment:"secrets",service:service([
    {key:"EXACT",secretRef:"envslot:v1:private-selector"},{key:"INTERNAL",secretRef:"  VaUlT-EnV:private-envelope"},
    {key:"OTHER",secretRef:"provider:private-remote"},
  ])}));
  for(const key of ["EXACT","INTERNAL"]){
    const row=h.querySelector('[aria-label="'+key+'"]')!;
    expect(row.textContent).toContain("Environment secret declaration");expect(row.textContent).toContain("Enrollment and delivery are not confirmed");
    expect(row.textContent).not.toContain("your own secret manager");expect(row.querySelector("button,input,a")).toBeNull();
  }
  expect(h.innerHTML).not.toMatch(/private-selector|private-envelope|private-remote/i);
  expect(h.querySelector('[aria-label="OTHER"]')?.textContent).toContain("External reference");
  expect(api.plan).not.toHaveBeenCalled();expect(api.execute).not.toHaveBeenCalled();
 });
 it("moves focus to the blank replacement and returns it to the same Edit key on Escape; never copies the prior value into the form",()=>{
  const h=mount(pane({segment:"variables"}));const t=button(h,"Edit LOG_LEVEL");t.focus();click(t);
  const f=field(h,"Replacement value for LOG_LEVEL");expect(document.activeElement).toBe(f);expect(f.value).toBe("");expect(h.innerHTML).not.toContain(PRIVATE);
  expect(button(h,"Review value change").disabled).toBe(true);type(f,"warn");expect(button(h,"Review value change").disabled).toBe(false);esc(f);
  expect(document.activeElement).toBe(button(h,"Edit LOG_LEVEL"));expect(api.plan).not.toHaveBeenCalled();expect(api.execute).not.toHaveBeenCalled();
 });
 it("invalid or duplicate configuration fails closed; new names reject duplicates, bound keys and likely credentials without submitting",()=>{
  const h=mount(pane({segment:"variables",bindingKeys:["CACHE_HOST"]}));const k=field(h,"Variable name");type(k,"CACHE_HOST");
  expect(button(h,"Review new variable").disabled).toBe(true);expect(k.getAttribute("aria-invalid")).toBe("true");expect(document.getElementById(k.getAttribute("aria-describedby")!)?.textContent).toContain("connection");
  type(k,"API_KEY");expect(h.textContent).toContain("already exists");type(k,"NEW_API_KEY");expect(h.textContent).toContain("Use the Secrets section");
  rerender(h,pane({service:service([...rows,{key:"LOG_LEVEL",value:"bad"},{key:"invalid/"+PRIVATE,value:"bad"}])}));
  expect(h.innerHTML).not.toContain(PRIVATE);expect(h.querySelectorAll("button,input")).toHaveLength(0);expect(h.textContent).toContain("Repair the manifest");
 });
 it("never enables rotation on unauthoritative store reads and allows a confirmed first value without claiming rotation",()=>{
  const h=mount(pane({segment:"secrets"}));expect(api.meta).toHaveBeenLastCalledWith("w",true);
  api.meta.mockReturnValue({store:{workspaceId:"foreign",configured:true,secrets:[]},refresh:api.refresh});rerender(h,pane({segment:"secrets"}));
  expect(b(h,"Set value API_KEY")?.disabled).toBe(true);expect(h.textContent).toContain("Store not checked");
  api.meta.mockReturnValue({store:{workspaceId:"w",configured:true,secrets:[]},refresh:api.refresh});rerender(h,pane({segment:"secrets"}));
  expect(b(h,"Set value API_KEY")?.disabled).toBe(false);expect(h.textContent).toContain("Value not stored");
  click(button(h,"Set value API_KEY"));const f=field(h,"New secret value for API_KEY");expect(f.type).toBe("password");expect(f.value).toBe("");esc(f);
  expect(document.activeElement).toBe(b(h,"Set value API_KEY"));
 });
 it("identifies project-shared custody before entering a value and in Add, Set and Rotate reviews without applying",async()=>{
  const h=mount(pane({segment:"secrets"}));
  const notice="This is a shared secret, not an environment-specific value. Every service in this workspace using the reference can be affected.";
  const description=(f:HTMLInputElement)=>document.getElementById(f.getAttribute("aria-describedby")!)?.textContent;
  const add=field(h,"Secret value");expect(description(add)).toBe(notice);
  click(button(h,"Rotate API_KEY"));const f=field(h,"New secret value for API_KEY");expect(description(f)).toBe(notice);
  type(f,"disposable-test-input");api.plan.mockResolvedValueOnce(raw({...scopeFields,serviceId:"svc",key:"API_KEY",operation:"rotate-secret",coveredWarnings:0}));
  click(button(h,"Review secret change"));await flush();
  const apply=button(h,"Apply"); expect(apply.closest(".animate-enter")?.textContent).toContain(notice);expect(api.execute).not.toHaveBeenCalled();
  const input={serviceId:"svc",key:"API_KEY"};
  for(const stored of ["new","replaced"] as const){
    const view=privateVariablePlan("system.setSecret",{...input,secretValue:"ephemeral"},raw({...scopeFields,...input,operation:"store-secret",stored,coveredWarnings:0}));
    expect(view.details).toContain(notice);expect(view.details.join(' ')).not.toContain("ephemeral");
  }
  const ref=privateVariablePlan("system.setSecret",input,raw({...scopeFields,...input,operation:"record-reference",coveredWarnings:0}));
  expect(ref.details.join(' ')).toMatch(/shared reference.*No value is stored or verified/);
 });
 it("shows the actual irreversible structured consequence, never the source prose, and preserves real denial/unknown-warnings/approval gates",async()=>{
  const h=mount(pane({segment:"secrets"}));
  const metadata={...scopeFields,serviceId:"svc",key:"API_KEY",operation:"remove-secret" as const,stored:"deleted" as const,coveredWarnings:0};
  api.plan.mockResolvedValue(raw(metadata));click(button(h,"Remove API_KEY"));await flush();
  expect(api.plan).toHaveBeenCalledWith("system.removeSecret",{input:{serviceId:"svc",key:"API_KEY"},scope:{projectId:"p1"},presentation:"variable-review"});
  expect(h.textContent).toContain("permanently deleted");expect(h.innerHTML).not.toContain(PRIVATE);expect(b(h,"Apply")).toBeTruthy();
  expect(api.execute).not.toHaveBeenCalled();click(button(h,"Back"));
  for(const bad of [raw(),{...raw({...metadata,coveredWarnings:1}),warnings:[PRIVATE]},{...raw(metadata),warnings:[PRIVATE]},{...raw(metadata),blocked:PRIVATE},{...raw(metadata),requiresApproval:true}]){
    api.plan.mockResolvedValueOnce(bad);click(button(h,"Remove API_KEY"));await flush();
    expect(h.innerHTML).not.toContain(PRIVATE);expect(b(h,"Apply")).toBeUndefined();expect(h.querySelector('[role=alert]')).toBeTruthy();
    click(button(h,"Back to the form"));
  }
 });
 it("withdraws an outdated review on a field change and does not resurrect it when the user changes back",async()=>{
  const h=mount(pane({segment:"variables"}));click(button(h,"Edit LOG_LEVEL"));const f=field(h,"Replacement value for LOG_LEVEL");
  type(f,"debug");api.plan.mockResolvedValue(raw({...scopeFields,serviceId:"svc",key:"LOG_LEVEL",operation:"set-literal",coveredWarnings:0}));click(button(h,"Review value change"));await flush();
  expect(b(h,"Apply")).toBeTruthy();type(f,"info");expect(b(h,"Apply")).toBeUndefined();type(f,"debug");expect(b(h,"Apply")).toBeUndefined();
  expect(api.execute).not.toHaveBeenCalled();const h2=mount(pane({canEdit:false}));expect(h2.querySelector("input")).toBeNull();
 });
 it("unmatched key/service or a different operation never shows a commit; external vs shared retention are literal distinctions",()=>{
   const a={serviceId:"svc",key:"API_KEY"};
   const safe=(stored:"kept"|"external"|"absent",override={})=>privateVariablePlan("system.removeSecret",a,raw({...scopeFields,serviceId:"svc",key:"API_KEY",operation:"remove-secret",coveredWarnings:0,stored,...override}));
   expect(safe("kept").details.join(" ")).toContain("stays");expect(safe("external").details.join(" ")).toContain("untouched");expect(safe("absent").details.join(" ")).toContain("no value");
   for(const v of [{serviceId:"other"},{key:"OTHER_KEY"},{operation:"rotate-secret"}])expect(safe("kept",v).blocked).toBeTruthy();
 });
});
