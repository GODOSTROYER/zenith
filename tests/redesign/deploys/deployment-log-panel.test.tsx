import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {button,click,mount,rerender,type} from "../../screens/platform/render";
import { DeploymentLogPanel } from "@/components/deploy/run/deployment-log-panel";
import type { DeploymentLogView } from "@/lib/view/deployment-log-journal";

const hook=vi.hoisted(()=>vi.fn());
vi.mock("@/lib/client/journal-window",()=>({useJournalWindow:hook}));
const scope={deploymentId:"attempt-portfolio-03",projectId:"portfolio",environmentId:"staging",revisionId:"r3"};
const sample={...scope,scope:{...scope,workspaceId:"workspace",principalId:"operator",role:"editor"},view:"deployment",origin:"workflow-journal",providerOutput:"not-collected",
  runStatus:"succeeded",buildStep:"done",limited:false,partial:false,checkedAt:"2020-12-18T13:04:20Z",lines:[]};
const line={seq:2,ts:"2020-12-18T13:00:17Z",stepId:"step-build",stream:"provider",line:"The archived build note."};
function response(extra:Record<string,unknown>={}){return {state:"ready",snapshot:sample,olderState:"idle",hasOlder:false,refresh:vi.fn(),loadOlder:vi.fn(),...extra};}
afterEach(()=>hook.mockReset());
function view(initialView:DeploymentLogView="deployment",headingProvided=false) {
 const el=document.createElement("div");el.innerHTML=renderToStaticMarkup(<DeploymentLogPanel {...scope} initialView={initialView} headingProvided={headingProvided}/>);return el;
}
describe("scoped recorded journal: desktop presentation",()=>{
 it("shows one authenticated attempt, one named source and an absolute UTC snapshot time (not live output)",()=>{
   hook.mockReturnValue(response({snapshot:{...sample,lines:[line]}}));const el=view();
   expect(hook).toHaveBeenCalledWith(scope,"deployment");expect(el.querySelector("[aria-label='Recorded run journal']")).not.toBeNull();
   expect(el.textContent).toContain("Zenith workflow events");expect(el.textContent).toContain("attempt-portfolio-03");
   expect(el.querySelector("time[datetime='2020-12-18T13:04:20.000Z']")?.textContent).toBe("18 Dec 2020, 13:04:20 UTC");
   expect(el.textContent).toContain("The archived build note.");expect(el.textContent).toContain("Provider build output and application logs are not included.");
   expect(el.querySelector("[aria-label='Refresh journal']")).not.toBeNull();expect(el.querySelector("[aria-label*='Follow']")).toBeNull();
 });
 it("doesn't repeat the incoming route’s focusable journal heading",()=>{
   hook.mockReturnValue(response());const el=view("deployment",true);
   expect(el.querySelector("h2,h3")).toBeNull();expect(el.querySelector("[aria-label='Recorded run journal']")).not.toBeNull();
 });
 it("does not show a previous attempt or tab, including when the hook is checking a new snapshot",()=>{
   for(const resp of [response({snapshot:{...sample,deploymentId:"another",lines:[line]}}),response({snapshot:{...sample,scope:undefined,lines:[line]}}),response({snapshot:{...sample,scope:{...sample.scope,environmentId:"a-different-env"},lines:[line]}}),response({state:"checking",snapshot:{...sample,lines:[line]}}),response({state:"denied",snapshot:{...sample,lines:[line]}})]){
     hook.mockReturnValue(resp);const el=view();expect(el.textContent).not.toContain(line.line);expect(el.textContent).not.toContain(scope.deploymentId);expect(el.textContent).not.toContain("Zenith workflow events");
   }
   hook.mockReturnValue(response({snapshot:{...sample,lines:[line]}}));const el=view("build");
   expect(el.textContent).not.toContain(line.line);expect(el.textContent).toMatch(/unavailable/i);expect(el.querySelector("[aria-label='Refresh journal']")).toBeNull();
 });
 it("distinguishes no completed-run events from a skipped build and local simulation",()=>{
   hook.mockReturnValue(response());const initial=view();expect(initial.textContent).toContain("No recorded events");expect(initial.textContent).not.toMatch(/waiting|nothing logged yet/i);
   hook.mockReturnValue(response({snapshot:{...sample,view:"build",origin:"engine-journal",buildStep:"skipped"}}));const el=view("build");
   expect(el.textContent).toContain("Build skipped");expect(el.textContent).toContain("Local engine events may be simulated.");expect(el.textContent).not.toMatch(/nothing logged yet/i);
 });
 it("marks a partial window, permits an explicit older-page read and retains the valid page after an older read failure",()=>{
   const bounded={...sample,partial:true,limited:true,lines:[line]};hook.mockReturnValue(response({snapshot:bounded,hasOlder:true}));let el=view();
   expect(el.textContent).toMatch(/Some entries could not be included/);expect(el.textContent).toContain("Load older entries");
   hook.mockReturnValue(response({snapshot:bounded,hasOlder:true,olderState:"unavailable"}));el=view();
   expect(el.textContent).toContain(line.line);expect(el.textContent).toContain("Older entries couldn’t be loaded");expect(el.textContent).toContain("Retry older entries");
   hook.mockReturnValue(response({snapshot:bounded,hasOlder:false,olderState:"limit"}));el=view();
   expect(el.textContent).toContain("300");expect(el.textContent).not.toContain("Load older entries");
   hook.mockReturnValue(response({snapshot:bounded,hasOlder:false,olderState:"unavailable"}));el=view();
   expect(el.textContent).toContain("Refresh the journal to start again");expect(el.textContent).not.toContain("Retry older entries");
 });
 it("distinguishes an unavailable journal read from an empty window, and offers no stale source metadata on access loss",()=>{
  hook.mockReturnValue(response({state:"unavailable",snapshot:{...sample,lines:[line]}}));let el=view();
  expect(el.textContent).toContain("Refresh to try again");expect(el.textContent).not.toContain("No recorded events");expect(el.textContent).not.toContain(line.line);
  hook.mockReturnValue(response({state:"denied",snapshot:{...sample,lines:[line]}}));el=view();
  expect(el.textContent).toContain("unavailable in the current workspace");expect(el.textContent).not.toContain(scope.deploymentId);expect(el.querySelector("button")).toBeNull();
 });
});

describe("journal control focus and viewer isolation",()=>{
 it("keeps an exhausted manual paging request on the loaded region, while passive updates never steal focus",()=>{
   const el=<DeploymentLogPanel {...scope}/>;const saved={...sample,lines:[line]};
   hook.mockReturnValue(response({snapshot:saved,hasOlder:true}));const host=mount(el);const more=button(host,"Load older entries");more.focus();click(more);
   hook.mockReturnValue(response({snapshot:saved,hasOlder:true,olderState:"loading"}));rerender(host,<DeploymentLogPanel {...scope}/>);
   expect(document.activeElement).toBe(more);
   hook.mockReturnValue(response({snapshot:saved,hasOlder:false}));rerender(host,<DeploymentLogPanel {...scope}/>);
   expect(document.activeElement?.getAttribute("aria-label")).toBe("Recorded deployment activity: loaded entries");
   hook.mockReturnValue(response({snapshot:saved,hasOlder:true}));rerender(host,<DeploymentLogPanel {...scope}/>);
   const again=button(host,"Load older entries"), refresh=button(host,"Refresh journal");again.focus();click(again);refresh.focus();
   hook.mockReturnValue(response({snapshot:saved,hasOlder:false}));rerender(host,<DeploymentLogPanel {...scope}/>);
   expect(document.activeElement).toBe(refresh);
 });
 it("announces access loss after manual refresh and clears a previous actor’s filter",()=>{
   const el=<DeploymentLogPanel {...scope}/>;const saved={...sample,lines:[line]};
   hook.mockReturnValue(response({snapshot:saved}));const host=mount(el);
   const input=host.querySelector<HTMLInputElement>('input[aria-label="Search loaded entries"]')!;
   type(input,"archived");
   hook.mockReturnValue(response({snapshot:{...saved,scope:{...saved.scope,principalId:"new-reviewer"}}}));rerender(host,<DeploymentLogPanel {...scope}/>);
   expect(host.querySelector<HTMLInputElement>('input[aria-label="Search loaded entries"]')?.value).toBe("");
   const refresh=button(host,"Refresh journal");refresh.focus();click(refresh);
   hook.mockReturnValue(response({state:"checking"}));rerender(host,<DeploymentLogPanel {...scope}/>);
   hook.mockReturnValue(response({state:"denied"}));rerender(host,<DeploymentLogPanel {...scope}/>);
   expect(document.activeElement?.textContent).toBe("This journal is unavailable in the current workspace.");
   expect(host.textContent).not.toContain(line.line);
 });
});
