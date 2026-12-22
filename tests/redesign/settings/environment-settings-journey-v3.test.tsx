/** Real settings page, section navigation, environment cards, inline forms and
 * plan dialog. Shell/metadata reads and plan/execute are synthetic only. */
import {act} from "react";
import {createRoot,type Root} from "react-dom/client";
import {afterEach,describe,expect,it,vi} from "vitest";
import type {Environment,CloudConnection} from "@/lib/domain/types";
import SettingsPage from "@/app/(product)/p/[slug]/settings/page";
import {captureReviewFragment} from "../capture-review-fragment";

const state=vi.hoisted(()=>({principal:"operator",role:"admin",beta:true,warning:false,two:false,failed:false,checked:false,targetGone:false,projectWs:"ws-demo",scope:"env-stage"}));
const plan=vi.hoisted(()=>vi.fn(async()=>({summary:"Review the chosen change.",details:[],risks:[],warnings:[],risk:"low",requiresApproval:false,costDeltaUsd:0})));
const execute=vi.hoisted(()=>vi.fn(async()=>({ok:true,summary:"Recorded"})));
const refresh=vi.hoisted(()=>vi.fn());
const stage="env-stage", prod="env-prod", project="proj-portfolio", ws="ws-demo";
const makeEnv=(id:string,name:string,connectionId:string):Environment=>({id,projectId:project,name,class:id===prod?"production":"staging",connectionId,
  region:"us-east-1",managementMode:"manual",baseDomain:id===prod?"app.portfolio.example":"staging.portfolio.example",
  policies:{approvalRequired:false,allowStatefulDeletion:state.warning&&id===stage,...(state.warning&&id===stage?{budgetUsdMonthly:42}:{})},createdAt:"2026-08-01T00:00:00Z"});
const allEnvs=()=>[makeEnv(stage,"Staging","c-stage"),...(state.two?[makeEnv(prod,"Production","c-prod")]:[]),
  {...makeEnv("other-env","Foreign environment","foreign"),projectId:"other-project"}];
const saved=(id:string,label:string):CloudConnection=>({id,label,workspaceId:ws,provider:"aws",region:"us-east-1",status:"healthy",grantedPermissions:[],createdAt:"2026-08-01T00:00:00Z",
  ...((id==="c-prod"||state.checked)?{lastCheckedAt:"2026-12-20T09:00:00Z"}:{})});
const runs=()=>state.failed?[{id:"other-project-run",projectId:"wrong-project",environmentId:stage,status:"failed",createdAt:"2026-12-20T09:03:00Z"},
  {id:"neighbor-run",projectId:project,environmentId:prod,status:"failed",createdAt:"2026-12-20T09:02:00Z"},
  {id:"stage-run",projectId:project,environmentId:stage,status:"failed",revisionId:"rev-unsent",createdAt:"2026-12-20T09:01:00Z"}]:[];
vi.mock("@/lib/client/api",async original=>({...await original<object>(),planAction:plan,executeAction:execute}));
vi.mock("next/navigation",()=>({useRouter:()=>({push:vi.fn()}),useSearchParams:()=>new URLSearchParams({env:state.scope})}));
vi.mock("@/components/screens/project-data",()=>({useSelectedEnv:()=>({data:{
  project:{id:project,workspaceId:state.projectWs,name:"Portfolio",slug:"portfolio",workingManifest:{services:[{id:"service-portfolio",name:"Portfolio service"}]}},environments:allEnvs(),revisions:[],recordRemoval:{project:false,environments:{}}},
  env:allEnvs().find(e=>e.id===state.scope),projectId:project,slug:"portfolio",refresh})}));
vi.mock("@/components/shell/shell-context",async original=>({...await original<object>(),useShell:()=>({catalog:[],boot:{
  workspace:{id:ws,name:"Product studio",slug:"studio",createdAt:"2026-01-01T00:00:00Z"},user:{id:state.principal},role:state.role,auth:{configured:true},
  providers:[{id:"aws",displayName:"AWS",availability:"available",regions:[],tagline:""}],awsPrivateBeta:state.beta,deployments:runs(),
  connections:[saved("c-stage","Portfolio AWS"),...(state.targetGone?[]:[saved("c-prod","Production AWS")]),{...saved("c-other","Unrelated AWS"),workspaceId:"wrong-workspace"}]},refresh})}));
vi.mock("@/app/(product)/p/[slug]/settings/members",()=>({MembersSection:()=>null}));
vi.mock("@/app/(product)/p/[slug]/settings/billing",()=>({BillingSection:()=>null}));
vi.mock("@/app/(product)/p/[slug]/settings/secrets",()=>({SecretsSection:()=>null}));
vi.mock("@/app/(product)/p/[slug]/settings/settings-alerts",()=>({AlertChannelsSection:()=>null}));
vi.mock("@/app/(product)/p/[slug]/settings/scoped-workspace-connections",()=>({ScopedWorkspaceConnections:()=>null}));
vi.mock("@/app/(product)/p/[slug]/settings/connections",()=>({ConnectionsSection:()=>null}));
(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
let host:HTMLElement|undefined,root:Root|undefined;
const request=vi.fn(()=>{throw new Error("A Settings metadata read must not make a live request here");});
const buttons=(scope:ParentNode)=>[...scope.querySelectorAll<HTMLButtonElement>("button")];
const button=(scope:ParentNode,re:RegExp)=>buttons(scope).find(b=>re.test(b.textContent?.trim()??""));
const links=(scope:ParentNode)=>[...scope.querySelectorAll<HTMLAnchorElement>("a[href]")];
const link=(scope:ParentNode,re:RegExp)=>links(scope).find(a=>re.test(a.textContent?.trim()??""));
const click=async(b:HTMLElement)=>{await act(async()=>b.click());};
async function mount() {
  vi.stubGlobal("fetch",request);
  Object.defineProperty(HTMLElement.prototype,"scrollIntoView",{configurable:true,value:vi.fn()});
  host=document.createElement("main");document.body.append(host);root=createRoot(host);
  await act(async()=>{root!.render(<SettingsPage/>);});
  const a=host.querySelector<HTMLAnchorElement>('nav[aria-label="Settings sections"] a[href="#environments"]')!;
  await click(a); expect(a.getAttribute("aria-current")).toBe("location");
  const section=host.querySelector<HTMLElement>("#environments")!;
  function card(name:string) { return [...section.querySelectorAll("h3")].find(h=>h.textContent?.startsWith(name))!.closest("section")!; }
  expect(section.textContent).not.toContain("Foreign environment");return {section,card};
}
afterEach(()=>{if(root)act(()=>root!.unmount());host?.remove();root=undefined;host=undefined;vi.unstubAllGlobals();vi.clearAllMocks();
  Object.assign(state,{principal:"operator",role:"admin",beta:true,warning:false,two:false,failed:false,checked:false,targetGone:false,projectWs:"ws-demo",scope:stage});});
describe("Settings → Environments: distinguish evidence and exit into the right context",()=>{
  it("linked but unmeasured staging has honest metadata, a scoped account path and no public-site or deploy actions",async()=>{
    const {section,card}=await mount();const c=card("Staging");
    expect(c.textContent).toContain("Portfolio AWS");expect(c.textContent).toMatch(/(not checked|no check recorded)/i);
    expect(c.textContent).toMatch(/No recorded revision/i);expect(c.textContent).toMatch(/configured (base domain|route)/i);
    expect(links(c).every(a=>!a.href.includes("staging.portfolio.example"))).toBe(true);
    const health=link(c,/connection (?:health|details)|view account health/i)!;expect(health).toBeTruthy();
    expect(health.pathname).toBe("/p/portfolio/cloud-accounts/health/c-stage");expect(new URL(health.href).searchParams.get("env")).toBe(stage);
    const history=link(c,/^view deployments$/i)!;expect(history.pathname).toBe("/p/portfolio/deploys");expect(new URL(history.href).searchParams.get("env")).toBe(stage);
    const target=link(c,/^change deploy(?:ment)? target$/i)!;expect(target.pathname).toMatch(/\/p\/portfolio\/cloud-accounts$/);expect(new URL(target.href).searchParams.get("env")).toBe(stage);
    expect(button(c,/^deploy( now)?$/i)).toBeUndefined();expect(plan).not.toHaveBeenCalled();expect(execute).not.toHaveBeenCalled();
    captureReviewFragment("environment-settings-evidence",section);
  });
  it("collapsed safeguards still expose stateful deletion and alert meaning; history links to this exact failed run, never a neighboring project or environment",async()=>{
    Object.assign(state,{warning:true,failed:true,checked:true});
    const {section,card}=await mount();const c=card("Staging");
    expect(c.textContent).toMatch(/stateful deletion (?:is )?allowed/i);
    expect(c.textContent).toMatch(/alert at \$42(?:\.00)?\s*\/\s*(mo|month)/i);
    expect(c.textContent).toMatch(/no extra environment approval|environment approval (?:is )?off/i);
    const failed=link(c,/failed (?:run|deployment|attempt)|view (?:the )?(?:latest )?(?:failed )?(?:run|attempt)/i);
    expect(failed?.pathname).toBe("/p/portfolio/deploys/stage-run");expect(new URL(failed!.href).searchParams.get("env")).toBe(stage);expect(failed?.href).not.toMatch(/other-project-run|neighbor-run/);
    const summaries=[...c.querySelectorAll("details")];expect(summaries.every(d=>!d.open)).toBe(true);
    const findNode=(re:RegExp)=>[...c.querySelectorAll("p,li,summary")].find(x=>re.test(x.textContent??""));
    const warned=findNode(/stateful deletion (?:is )?allowed/i);expect(warned).toBeTruthy();
    expect(warned!.closest("details:not([open])")===null || !!warned!.closest("summary")).toBe(true);
    expect(plan).not.toHaveBeenCalled();expect(execute).not.toHaveBeenCalled();
    captureReviewFragment("environment-settings-warning",section);
  });
  it("opens the chosen environment's edit field and restores focus to its own trigger, without a plan or action",async()=>{
    state.two=true;const {card}=await mount();const a=card("Staging"),b=card("Production");
    const trigger=button(b,/^edit name or region$/i)!;expect(trigger).toBeTruthy();trigger.focus();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    await click(trigger);expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const region=document.getElementById(trigger.getAttribute("aria-controls")!)!;
    expect(region).toBeTruthy();const input=region.querySelector("input")!;expect(input.value).toBe("Production");
    expect(document.activeElement).toBe(input);expect(input.labels?.[0]?.textContent).toBe("Name");
    expect(button(a,/^edit name or region$/i)?.getAttribute("aria-expanded")).toBe("false");
    await click(button(region,/^cancel$/i)!);expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");expect(plan).not.toHaveBeenCalled();expect(execute).not.toHaveBeenCalled();
  });
  it("previews a clone of the chosen sibling only; a real plan dialog is not permission to execute",async()=>{
    state.two=true;const {card}=await mount();const a=card("Staging"), b=card("Production");
    const trigger=button(b,/^clone environment$/i)!;trigger.focus();await click(trigger);
    const form=document.getElementById(trigger.getAttribute("aria-controls")!)!;
    const input=form.querySelector("input")!;expect(document.activeElement).toBe(input);expect(input.value).toBe("Production-copy");
    expect(input.labels?.[0].textContent).toBe("New environment name");expect(button(a,/^clone environment$/i)?.getAttribute("aria-expanded")).toBe("false");
    await click(button(form,/preview.*clone|review clone/i)!);
    expect(document.querySelector('[role="dialog"]')).toBeTruthy();expect(plan).toHaveBeenCalledOnce();
    expect(plan).toHaveBeenCalledWith("env.clone",expect.objectContaining({input:{environmentId:prod,name:"Production-copy"},scope:{projectId:project,environmentId:prod}}));
    expect(execute).not.toHaveBeenCalled();expect(request).not.toHaveBeenCalled();
  });
  it.each(["role","actor","missing","changed"] as const)("invalidates the already-open review on %s change, even if the original state comes back",async(kind)=>{
    state.two=true;const {card}=await mount();const c=card("Production");
    await click(button(c,/^clone environment$/i)!);const review=button(c,/preview.*clone|review clone/i)!;await click(review);
    expect(document.querySelector('[role="dialog"]')).toBeTruthy();expect(plan).toHaveBeenCalledOnce();
    const change=(on:boolean)=>{
      if(kind==="role")state.role=on?"viewer":"admin";
      if(kind==="actor")state.principal=on?"another-person":"operator";
      if(kind==="missing")state.two=!on;
      if(kind==="changed")state.warning=on;
    };
    if(kind==="changed"){
      // Change a reviewed environment, not an unrelated sibling.
      state.two=false;await act(async()=>{root!.render(<SettingsPage/>);});state.two=true;
      await act(async()=>{root!.render(<SettingsPage/>);});const staging=card("Staging");
      await click(button(staging,/^clone environment$/i)!);await click(button(staging,/preview.*clone|review clone/i)!);
    }
    change(true);await act(async()=>{root!.render(<SettingsPage/>);});
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    change(false);await act(async()=>{root!.render(<SettingsPage/>);});
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(execute).not.toHaveBeenCalled();expect(request).not.toHaveBeenCalled();
  });
  it("non-beta inline target change focuses its own connection control and loses its preview if that target vanishes",async()=>{
    state.two=true;state.beta=false;const {card}=await mount();const c=card("Staging");
    expect(link(c,/^change deploy(?:ment)? target$/i)).toBeUndefined();
    const change=button(c,/^change deploy(?:ment)? target$/i)!;change.focus();await click(change);
    const form=document.getElementById(change.getAttribute("aria-controls")!)!;
    const selector=form.querySelector<HTMLElement>("select, [role=combobox]")!;
    expect(selector).toBeTruthy();expect(document.activeElement).toBe(selector);
    const preview=button(form,/preview.*(?:move|target)|review.*target/i)!;expect(preview.disabled).toBe(true);
    await click(selector);
    const option=[...document.querySelectorAll<HTMLElement>('[role="option"]')].find(o=>o.textContent?.includes("Production AWS"))!;
    expect(option).toBeTruthy();await click(option);expect(preview.disabled).toBe(false);
    await click(preview);
    expect(plan).toHaveBeenCalledWith("env.setConnection",expect.objectContaining({input:{environmentId:stage,connectionId:"c-prod",reviewTargetChange:true},scope:{projectId:project,environmentId:stage}}));
    state.targetGone=true;await act(async()=>{root!.render(<SettingsPage/>);});
    expect(document.querySelector('[role="dialog"]')).toBeNull();expect(execute).not.toHaveBeenCalled();
    state.targetGone=false;await act(async()=>{root!.render(<SettingsPage/>);});
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
  it("viewer may read the right environment's evidence but cannot edit, clone or change its target",async()=>{
    state.role="viewer";const {card}=await mount();const c=card("Staging");
    expect(button(c,/^edit name or region$/i)?.disabled).toBe(true);expect(button(c,/^clone environment$/i)?.disabled).toBe(true);
    const target=link(c,/change deploy(?:ment)? target/i);expect(target).toBeUndefined();
    expect(link(c,/connection (?:health|details)|view account health/i)).toBeTruthy();expect(plan).not.toHaveBeenCalled();expect(execute).not.toHaveBeenCalled();
  });
});

// The genuine Settings → Connections entry must not suggest it can create or connect a resource.
it("opens the external dependency planner only for the signed admin in the selected project environment",async()=>{
  await mount();
  const scope=()=>host!.querySelector<HTMLElement>('[aria-label="External dependency planning"]');
  expect(scope()).toBeTruthy();expect(scope()!.textContent).toContain("Staging");expect(scope()!.closest("section[id]")?.id).toBe("connections");
  await click(button(scope()!,/^open connection plan$/i)!);expect(scope()!.querySelector("select")?.textContent).toContain("Portfolio service");
  expect(request).not.toHaveBeenCalled();expect(plan).not.toHaveBeenCalled();expect(execute).not.toHaveBeenCalled();
  state.role="editor";await act(async()=>{root!.render(<SettingsPage/>);});expect(scope()).toBeNull();
  state.role="admin";state.projectWs="foreign";await act(async()=>{root!.render(<SettingsPage/>);});expect(scope()).toBeNull();
  state.projectWs=ws;state.scope="other-env";await act(async()=>{root!.render(<SettingsPage/>);});expect(scope()).toBeNull();
});
