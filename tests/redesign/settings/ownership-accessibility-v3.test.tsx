/** @vitest-environment jsdom */
import {act} from "react";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {AwsOwnershipCheck} from "@/app/(product)/platform/environments/[id]/aws-ownership-check";
import {button,click,flush,mount,rerender,text} from "../../screens/platform/render";
const props={workspaceId:"workspace-12",environmentId:"env-12",principalId:"operator-12",selection:{projectId:"project-12",owner:"customer-owned" as const,connectionId:"account-12",generation:7,observationKey:"snapshot-12"}};
const clock=Date.parse("2026-10-20T07:00:00.000Z");
const secret="RAW_PRIVATE_ACCOUNT_FIXTURE";
const attrs={scope:{workspaceId:props.workspaceId,environmentId:props.environmentId,projectId:props.selection.projectId,connectionId:props.selection.connectionId,generation:props.selection.generation,observationKey:props.selection.observationKey},principalId:props.principalId};
const result=(kind:"missing"|"match",until=clock+3000)=>({...attrs,dispatchEnabled:false,ownership:"customer-owned",
  identity:kind==="match"?"matched_records":"unconfirmed",
  reason:kind==="match"?"identity_only_not_deployable":"current_ownership_evidence_required",checkedAt:new Date(clock).toISOString(),
  ...(kind==="match"?{validUntil:new Date(until).toISOString()}:{}),unknownDebugId:secret});
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json"}});
function locator(h:HTMLElement,selector:string){const el=h.querySelector<HTMLElement>(selector);expect(el).toBeTruthy();return el!;}
function status(h:HTMLElement){const r=locator(h,'[role="status"]');expect(h.querySelectorAll('[role="status"],[role="alert"]')).toHaveLength(1);expect(r.getAttribute("aria-live")).toBe("polite");expect(r.getAttribute("aria-atomic")).toBe("true");return r;}
function api(){let complete:((value:Response)=>void)|undefined;const read=vi.fn((_input:RequestInfo|URL,_init?:RequestInit)=>new Promise<Response>(r=>{complete=r;}));vi.stubGlobal("fetch",read);
 return {read,complete:async(value:Response)=>{await act(async()=>{if(!complete)throw Error("No pending ownership read");complete(value);await Promise.resolve();});await flush();}};}
function host(){return <main><AwsOwnershipCheck {...props}/><button>Continue reading</button></main>;}
beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(clock);});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});

describe("read-only AWS ownership, keyboard and announcements",()=>{
 it("uses one persistent concise announcement for saved owner + distinct missing evidence; handoff and alternate model are native disclosures, not a picker",async()=>{
   const net=api(),h=mount(host()),region=locator(h,'section[aria-label="AWS hosting ownership"]'),live=status(h);
   expect(region.querySelector("h2")?.textContent).toBe("Hosting ownership");expect(h.querySelectorAll('[role=radio],input,select,[role=listbox]')).toHaveLength(0);
   expect(net.read).not.toHaveBeenCalled();const load=button(h,"Load ownership review");load.focus();click(load);
   expect(h.querySelector('[role="status"]')).toBe(live);
   const pending=button(h,"Refreshing");expect(pending).toBe(document.activeElement);expect(pending.disabled).toBe(false);
   expect(pending.getAttribute("aria-busy")).toBe("true");expect(pending.getAttribute("aria-disabled")).toBe("true");
   click(pending);expect(net.read).toHaveBeenCalledTimes(1);expect(net.read.mock.calls[0]?.[1]?.method??"GET").toBe("GET");
   await net.complete(reply(result("missing")));expect(status(h)).toBe(live);expect(text(live)).toMatch(/your AWS account|customer.owned/i);expect(text(live)).toMatch(/review needed|review required|no current review/i);
   const refresh=button(h,"Refresh ownership review");expect(document.activeElement).toBe(refresh);
   const summaries=[...region.querySelectorAll("details>summary")];
   const handoff=summaries.find(el=>text(el)==="How to request an ownership review");const models=summaries.find(el=>text(el)==="Hosting models");expect(handoff).toBeTruthy();expect(models).toBeTruthy();
   expect(text(handoff!.parentElement!)).toMatch(/operator/i);expect(handoff!.parentElement!.querySelector('form,a[href="#"],[role=radio]')).toBeNull();
   click(handoff!);expect(handoff!.parentElement!.hasAttribute("open")).toBe(true);expect(net.read).toHaveBeenCalledTimes(1);expect(h.innerHTML).not.toContain(secret);
 });
 it("a timed-out stored match is no longer positive; expiry and retry never take keyboard focus away from a different control",async()=>{
   const net=api(),h=mount(host()),other=button(h,"Continue reading");click(button(h,"Load ownership review"));other.focus();
   await net.complete(reply(result("match")));expect(text(status(h))).toContain("Saved ownership matches");expect(h.textContent).toMatch(/permissions|deploy/i);expect(document.activeElement).toBe(other);
   await act(async()=>{await vi.advanceTimersByTimeAsync(4000);});
   expect(text(status(h))).not.toMatch(/saved ownership matches|records match|review matches|matched records/i);expect(h.textContent).toMatch(/expir|renew|out of date/i);expect(document.activeElement).toBe(other);
   expect(net.read).toHaveBeenCalledTimes(1);expect(h.querySelector('[role="radio"],[role="switch"]')).toBeNull();expect(h.innerHTML).not.toContain(secret);
 });
 it.each(["fetch","response body"] as const)("a stalled %s becomes retryable after 20 seconds, and its late success cannot replace the retry",async phase=>{
   let finishFetch!:(value:Response)=>void,finishBody!:(value:unknown)=>void;
   const delayedFetch=new Promise<Response>(r=>{finishFetch=r;}),delayedBody=new Promise<unknown>(r=>{finishBody=r;});
   const intermediate={ok:true,status:200,json:()=>delayedBody} as Response;
   const read=vi.fn<typeof fetch>()
     .mockImplementationOnce(()=>phase==="fetch"?delayedFetch:Promise.resolve(intermediate))
     .mockResolvedValueOnce(reply(result("missing")));
   vi.stubGlobal("fetch",read);
   const h=mount(host()),load=button(h,"Load ownership review");load.focus();click(load);await flush();
   const signal=read.mock.calls[0]?.[1]?.signal;expect(signal?.aborted).toBe(false);
   await act(async()=>{await vi.advanceTimersByTimeAsync(19_999);});expect(button(h,"Refreshing").getAttribute("aria-busy")).toBe("true");
   await act(async()=>{await vi.advanceTimersByTimeAsync(1);});expect(signal?.aborted).toBe(true);
   expect(text(status(h))).toContain("Review could not be read");const retry=button(h,"Refresh ownership review");expect(retry.getAttribute("aria-disabled")).not.toBe("true");
   expect(document.activeElement).toBe(retry);expect(read).toHaveBeenCalledTimes(1);
   click(retry);await flush();expect(text(status(h))).toContain("Ownership review needed");
   await act(async()=>{if(phase==="fetch")finishFetch(reply(result("match",clock+120_000)));else finishBody(result("match",clock+120_000));await Promise.resolve();});
   expect(text(status(h))).toContain("Ownership review needed");expect(text(status(h))).not.toContain("Saved ownership matches");expect(read).toHaveBeenCalledTimes(2);expect(h.innerHTML).not.toContain(secret);
 });
 it("rejects a late previous scope, and an explicit authorization refusal clears prior saved evidence without inventing a handoff destination",async()=>{
   const net=api(),h=mount(host());click(button(h,"Load ownership review"));
   const next={...props,environmentId:"env-other",selection:{...props.selection,owner:null}};
   rerender(h,<main><AwsOwnershipCheck {...next}/><button>Continue reading</button></main>);await net.complete(reply(result("match")));
   expect(text(status(h))).not.toMatch(/saved ownership matches|records match|review matches|matched records/i);expect(h.innerHTML).not.toContain(props.selection.connectionId);
   const load=button(h,"Load ownership review");load.focus();click(load);await net.complete(reply({diagnostic:secret},403));
   expect(text(status(h))).toContain("Ownership review unavailable");expect(document.activeElement).toBe(locator(h,"h2"));expect(text(status(h))).not.toMatch(/your AWS account|customer.owned/i);
   expect(h.innerHTML).not.toContain(secret);expect(h.querySelector('[role=radio],[role=switch],a[href="#"]')).toBeNull();
   expect(text(status(h))).not.toMatch(/saved ownership matches|records match|review matches/i);
 });
});
