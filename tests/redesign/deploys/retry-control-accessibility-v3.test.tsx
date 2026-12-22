/** @vitest-environment jsdom */
import {act} from "react";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {RetryControl} from "@/app/(product)/p/[slug]/deploys/[deploymentId]/controls";
import type {RetryEligibilityRead,RetryScope} from "@/lib/client/retry-eligibility";
import {mount,rerender,button,click,flush} from "../../screens/platform/render";
const f=vi.hoisted(()=>({now:0,ws:"workspace",actor:"operator",role:"editor" as string,error:false,
 plan:vi.fn(),execute:vi.fn(),push:vi.fn(),toast:vi.fn(),refresh:vi.fn(),reread:vi.fn()}));
vi.mock("next/navigation",()=>({useRouter:()=>({push:f.push})}));
vi.mock("@/components/shell/use-project-href",()=>({useProjectHref:()=>((path:string,p:{env:string})=>"/p/site/"+path+"?env="+p.env)}));
vi.mock("@/components/shell/shell-context",async orig=>({...await orig<typeof import("@/components/shell/shell-context")>(),
 useShell:()=>({boot:{workspace:{id:f.ws},user:{id:f.actor},role:f.role},error:f.error?{status:403}:undefined})}));
vi.mock("@/lib/client/api",async orig=>({...await orig<typeof import("@/lib/client/api")>(),planAction:f.plan,executeAction:f.execute}));
vi.mock("@/components/screens/use-run-action",async orig=>({...await orig<typeof import("@/components/screens/use-run-action")>(),
 useRefreshAfterAction:()=>f.refresh,useSafeToasts:()=>({push:f.toast})}));
const original=Date.parse("2026-12-22T09:00:00.000Z");
const scope:RetryScope={workspaceId:"workspace",principalId:"operator",role:"editor",projectId:"project",environmentId:"env",deploymentId:"stopped",revisionId:"rev3"};
const present=():RetryEligibilityRead=>({state:"eligible",scopeKey:"current-review",checkedAt:new Date(original).toISOString(),validUntil:new Date(original+30_000).toISOString(),scope,approvalRequired:false,recheck:f.reread});
const display=(receipt?:RetryEligibilityRead,mode:"reason"|"button"="button")=><main><RetryControl deploymentId="stopped" projectId="project" environmentId="env" revisionId="rev3" revisionNumber={3} gate={{allowed:true}} isProd={false} envName="Sandbox" eligibility={receipt} blockedPresentation={mode}/><button>Elsewhere</button></main>;
const dialog=()=>document.querySelector<HTMLElement>('[role=dialog]');
const plan={summary:"Retry revision 3.",details:["Local sandbox only."],warnings:[],risk:"high",requiredRole:"editor",costDeltaUsd:20,requiresApproval:false};
const ok={ok:true,summary:"Started local retry.",data:{deploymentId:"new-run",revisionId:"rev3",retryOf:"stopped",simulated:true}};
beforeEach(()=>{Object.assign(f,{now:original,actor:"operator",role:"editor",ws:"workspace",error:false});vi.spyOn(Date,"now").mockImplementation(()=>f.now);Object.values(f).forEach(v=>{if(typeof v==="function"&&"mockReset" in v)v.mockReset();});f.plan.mockResolvedValue(plan);f.execute.mockResolvedValue(ok);});
afterEach(()=>vi.restoreAllMocks());
function detailFor(el:HTMLElement){return document.getElementById(el.getAttribute("aria-describedby")??"")?.textContent;}
async function open(){const h=mount(display(present()));const trigger=button(h,"Review retry of revision 3");trigger.focus();click(trigger);await flush();expect(dialog()).toBeTruthy();return {h,trigger};}
it("gives every disabled trigger a visible, associated exact reason; no role-only or provider-labeled path can plan",()=>{
 const h=mount(display());const q=()=>button(h,"Review retry of revision 3");
 expect(q().disabled).toBe(true);expect(detailFor(q())).toBeTruthy();click(q());expect(f.plan).not.toHaveBeenCalled();
 for(const patch of [{state:"blocked",reason:"unsupported-target"},{state:"stale"},{scope:{...scope,revisionId:"new"}},{scope:{...scope,principalId:"somebody"}},{scope:{...scope,environmentId:"another"}},{validUntil:new Date(original+300_000).toISOString()}] as Partial<RetryEligibilityRead>[]){
  rerender(h,display({...present(),...patch}));expect(q().disabled).toBe(true);expect(detailFor(q())).toBeTruthy();click(q());}
 f.role="viewer";rerender(h,display(present()));expect(detailFor(q())).toMatch(/editor|administrator|admin/i);expect(f.plan).not.toHaveBeenCalled();expect(f.execute).not.toHaveBeenCalled();
});
it("can present a reason alone with one real read-only refresh and no fake action",()=>{
 const h=mount(display({...present(),state:"blocked",reason:"unsupported-target"},"reason"));expect(h.textContent).toMatch(/local Sandbox/i);expect(h.querySelector('[aria-haspopup="dialog"]')).toBeNull();
 rerender(h,display({...present(),state:"stale"},"reason"));click(button(h,"Recheck retry eligibility"));expect(f.reread).toHaveBeenCalledOnce();expect(f.plan).not.toHaveBeenCalled();expect(f.execute).not.toHaveBeenCalled();
});
it("keyboard opens only an exact plan; Escape leaves the draft untouched and restores focus",async()=>{
 const {trigger}=await open();expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");expect(f.plan).toHaveBeenCalledExactlyOnceWith("deploy.retry",{input:{deploymentId:"stopped",expectedRevisionId:"rev3",expectedApprovalRequired:false,expectedProduction:false},scope:{environmentId:"env",projectId:"project"}});
 expect(dialog()?.textContent).toContain("Local simulation");expect(dialog()?.textContent).not.toMatch(/est\.\/mo|\$20/);expect(f.execute).not.toHaveBeenCalled();act(()=>{document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));});await flush();expect(dialog()).toBeNull();expect(document.activeElement).toBe(trigger);expect(f.execute).not.toHaveBeenCalled();
});
it("wall-clock expiry noticed at confirmation closes review, offers read only recheck and never executes",async()=>{
 const {h}=await open();f.now=original+30_000;click(button(dialog()!,"Retry revision"));await flush();expect(f.execute).not.toHaveBeenCalled();expect(dialog()).toBeNull();expect(button(h,"Recheck retry eligibility")).toBeTruthy();expect(f.reread).toHaveBeenCalled();
});
it("requires the explicit confirmation, holds duplicate submit and navigates only to the successful exact new local run",async()=>{
 let done!:(r:unknown)=>void;f.execute.mockReturnValue(new Promise(resolve=>{done=resolve;}));await open();const yes=button(dialog()!,"Retry revision");click(yes);click(yes);expect(f.execute).toHaveBeenCalledTimes(1);expect(f.execute.mock.calls[0]?.[1]).toMatchObject({input:{deploymentId:"stopped",expectedRevisionId:"rev3",expectedApprovalRequired:false,expectedProduction:false},scope:{projectId:"project",environmentId:"env"}});
 expect(f.push).not.toHaveBeenCalled();await act(async()=>done(ok));expect(f.push).toHaveBeenCalledExactlyOnceWith("/p/site/deploys/new-run?env=env");expect(f.refresh).toHaveBeenCalledOnce();
});
it("a new identity or scope withdraws the old review, without late navigation, resurrection, or an extra plan",async()=>{
 let done!:(r:unknown)=>void;f.execute.mockReturnValue(new Promise(resolve=>{done=resolve;}));const {h}=await open();click(button(dialog()!,"Retry revision"));f.ws="other";rerender(h,display(present()));expect(dialog()).toBeNull();
 await act(async()=>done(ok));expect(f.push).not.toHaveBeenCalled();expect(f.refresh).not.toHaveBeenCalled();expect(f.toast).not.toHaveBeenCalled();f.ws="workspace";rerender(h,display(present()));expect(dialog()).toBeNull();expect(f.plan).toHaveBeenCalledOnce();
});
it("masks ignored, refused plan details and failure diagnostics instead of presenting a fresh confirmation",async()=>{
 f.plan.mockResolvedValue({...plan,blocked:"PRIVATE_REMOTE_DETAIL",details:["PRIVATE_REMOTE_DETAIL"]});await open();expect(dialog()!.textContent).toMatch(/no longer available/i);expect(document.body.innerHTML).not.toContain("PRIVATE_REMOTE_DETAIL");expect(button(dialog()!,"Retry revision").disabled).toBe(true);expect(f.execute).not.toHaveBeenCalled();
});
it("a failed execution does not expose arbitrary diagnostics or allow another click without a new review",async()=>{
 f.execute.mockRejectedValue(new Error("PRIVATE_REMOTE_DETAIL"));await open();click(button(dialog()!,"Retry revision"));await flush();expect(dialog()!.textContent).toMatch(/could not confirm/i);expect(document.body.innerHTML).not.toContain("PRIVATE_REMOTE_DETAIL");expect(JSON.stringify(f.toast.mock.calls)).not.toContain("PRIVATE_REMOTE_DETAIL");expect(button(dialog()!,"Retry revision").disabled).toBe(true);
});

it("does not quote unknown plan warnings or silently permit them, while keeping known destructive impact visible",async()=>{
 f.plan.mockResolvedValue({...plan,warnings:["PRIVATE_WARNING"]});const {trigger}=await open();expect(button(dialog()!,"Retry revision").disabled).toBe(true);expect(document.body.innerHTML).not.toContain("PRIVATE_WARNING");expect(dialog()!.textContent).toMatch(/cannot safely show/);click(button(dialog()!,"Cancel"));
 f.plan.mockResolvedValue({...plan,warnings:["This plan deletes stateful resources. Their data will be destroyed."]});click(trigger);await flush();expect(dialog()!.textContent).toMatch(/deletes stateful resources and destroys their data/);expect(f.execute).not.toHaveBeenCalled();
});

it("a server plan that changes the advertised separate approval must not be confirmed",async()=>{
 f.plan.mockResolvedValue({...plan,requiresApproval:true});await open();expect(button(dialog()!,"Retry revision").disabled).toBe(true);expect(dialog()!.textContent).toMatch(/no longer available/i);expect(f.execute).not.toHaveBeenCalled();
});

it.each([false,true])("never exposes an unresolved or mismatched transaction through its toast (ok=%s)",async wasOk=>{
 f.execute.mockResolvedValue({ok:wasOk,summary:"PRIVATE_TRANSACTION",error:"PRIVATE_DIAGNOSTIC",data:{...ok.data,retryOf:"somebody-else"}});await open();click(button(dialog()!,"Retry revision"));await flush();
 expect(f.push).not.toHaveBeenCalled();expect(f.refresh).not.toHaveBeenCalled();expect(document.body.innerHTML+JSON.stringify(f.toast.mock.calls)).not.toMatch(/PRIVATE_TRANSACTION|PRIVATE_DIAGNOSTIC/);
 expect(button(dialog()!,"Retry revision").disabled).toBe(true);
});
