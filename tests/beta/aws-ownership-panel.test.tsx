import {act} from "react";
import {afterEach,expect,it,vi} from "vitest";
import {AwsOwnershipCheck} from "@/app/(product)/platform/environments/[id]/aws-ownership-check";
import {button,click,flush,mount,text} from "../screens/platform/render";

afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});
const scope={workspaceId:"fixture-space",environmentId:"env-a",projectId:"project-a",generation:0,connectionId:"product-conn"};
const principalId="operator";
const positive=()=>({dispatchEnabled:false,principalId,scope,identity:"matched_records",reason:"identity_only_not_deployable",ownership:"customer-owned",checkedAt:new Date().toISOString(),validUntil:new Date(Date.now()+86_400_000).toISOString()});
function transport(reply:unknown,status=200){const http=vi.fn().mockImplementation(async()=>new Response(JSON.stringify(reply),{status}));vi.stubGlobal("fetch",http);return http;}
const panel=(owner:"customer-owned"|"zenith-managed"|null="customer-owned")=>mount(<AwsOwnershipCheck {...scope} principalId={principalId} selection={{projectId:scope.projectId,owner,connectionId:scope.connectionId,generation:0}}/>);
const scan=async(el:HTMLElement)=>{click(button(el,"Load ownership review"));await flush();};
const result=(el:HTMLElement)=>text(el.querySelector('[role="status"]')!);
it("shows the saved host and alternative reference without switching or reading until asked",async()=>{
  const p=positive();const http=transport({...p,identity:"unconfirmed",reason:"choose_aws_ownership",ownership:null,validUntil:undefined});
  const el=panel(null);expect(result(el)).toContain("Review not checked");expect(http).not.toHaveBeenCalled();
  expect(text(el)).toContain("Hosting models");expect(el.querySelector("input,select,[role=radio]")).toBeNull();
  await scan(el);expect(result(el)).toContain("No AWS hosting mode saved");
  expect(http).toHaveBeenCalledWith("/api/platform/v1/environments/env-a/aws-target-preflight",expect.objectContaining({credentials:"same-origin",cache:"no-store",headers:{"x-zenith-workspace":"fixture-space"}}));
});
it.each([["zenith-managed","Zenith-managed AWS","managed_aws_runtime_not_bound","Managed AWS account not confirmed"],["customer-owned","Your AWS account","ownership_evidence_unavailable","Review records unavailable"]] as const)(
  "separates the %s saved mode from missing/unreadable review records",async(owner,label,reason,heading)=>{
    transport({...positive(),identity:"unconfirmed",reason,ownership:owner,validUntil:undefined});const el=panel(owner);
    await scan(el);expect(result(el)).toContain(label);expect(result(el)).toContain(heading);expect(result(el)).not.toContain("Saved ownership matches");
  });
it("one time-limited positive is descriptive only and ages out without dispatching or refetching",async()=>{
  vi.useFakeTimers();const http=transport(positive());const el=panel();await scan(el);
  expect(result(el)).toContain("Saved ownership matches");expect(result(el)).toContain("permissions, runtime and deployment were not tested");
  expect(el.querySelectorAll("button")).toHaveLength(1);
  act(()=>vi.advanceTimersByTime(300_001));expect(result(el)).toContain("Review needs refreshing");expect(result(el)).not.toContain("Saved ownership matches");
  expect(http).toHaveBeenCalledTimes(1);
});
it("discards a match at the observed source expiry even if it arrives late",async()=>{
  const p=positive();const past=Date.now()-60_000;transport({...p,checkedAt:new Date(past-900_000).toISOString(),validUntil:new Date(past).toISOString()});
  const el=panel();await scan(el);expect(result(el)).toContain("Ownership review expired");expect(result(el)).not.toContain("Saved ownership matches");
});
it.each([{dispatchEnabled:true},{validUntil:undefined},{checkedAt:"nonsense"},{validUntil:"infinity"},{reason:"choose_aws_ownership"},{identity:"unconfirmed"}, {checkedAt:"2099-01-01T00:00:00.000Z"}])(
  "never promotes malformed/inconsistent results %o",async fields=>{
    transport({...positive(),...fields});const el=panel();await scan(el);
    expect(result(el)).toContain("Review could not be read");expect(result(el)).not.toContain("Saved ownership matches");
  });
it.each([{principalId:"other"},{scope:{...scope,projectId:"different-project"}},{ownership:"zenith-managed"},{scope:{...scope,generation:55}},{scope:{...scope,connectionId:"other"}}])(
  "scope mismatches retire owner data and any administrative action %o",async patch=>{
    transport({...positive(),...patch});const el=panel();await scan(el);expect(result(el)).toContain("Ownership review unavailable");
    expect(text(el)).not.toContain("Your AWS account");expect(el.querySelectorAll("button")).toHaveLength(0);
  });
it("renders unfamiliar reasons safely without echoing diagnostic data",async()=>{
  transport({...positive(),identity:"unconfirmed",reason:"arbitrary server detail",validUntil:undefined});const el=panel();await scan(el);
  expect(result(el)).toContain("Ownership not confirmed");expect(text(el)).not.toContain("arbitrary");
});
it("suspending then restoring the page invalidates prior permission-like evidence, without a request",async()=>{
  const http=transport(positive());const el=panel();await scan(el);
  const event=new Event("pageshow");Object.defineProperty(event,"persisted",{value:true});
  act(()=>window.dispatchEvent(event));expect(result(el)).toContain("Review needs refreshing");expect(http).toHaveBeenCalledTimes(1);
});
