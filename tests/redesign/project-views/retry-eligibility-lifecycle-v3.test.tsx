import {act} from "react";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {useRetryEligibility} from "@/lib/client/retry-eligibility";
import {decodeRetryReceipt,type RetryScope} from "@/lib/view/retry-eligibility";
import {click,flush,mount,rerender} from "../../screens/platform/render";
const {getShell}=vi.hoisted(()=>({getShell:vi.fn()}));
vi.mock("@/components/shell/shell-context",()=>({useShellOptional:getShell}));
const scope:RetryScope={workspaceId:"workspace",principalId:"alice",role:"editor",projectId:"project",environmentId:"env",deploymentId:"attempt",revisionId:"rev"};
let current={...scope};let generation=0;
const good=(s=scope,t=Date.now())=>({scope:s,code:"eligible",checkedAt:new Date(t).toISOString(),validUntil:new Date(t+30_000).toISOString(),approvalRequired:false});
const rows:Array<{path:string;init:RequestInit;reply:(r:Response)=>void}>=[];
function Harness({on=true}:{on?:boolean}){
 const r=useRetryEligibility(current,on);return <><output>{r.state}:{r.reason}:{r.scope?.principalId}</output><button onClick={r.recheck}>Check</button></>;
}
const output=(h:Element)=>h.querySelector("output")!.textContent;
async function reply(i:number,v:unknown,status=200){await act(async()=>rows[i].reply(new Response(JSON.stringify(v),{status})));await flush();}
beforeEach(()=>{current={...scope};generation=0;rows.length=0;
 getShell.mockImplementation(()=>({boot:{workspace:{id:current.workspaceId},user:{id:current.principalId},role:current.role,auth:{configured:true},
   environments:[{id:current.environmentId,projectId:current.projectId,connectionGeneration:generation}],connections:[],deployments:[]}}));
 vi.stubGlobal("fetch",vi.fn((path:string,init:RequestInit)=>new Promise<Response>(done=>rows.push({path,init,reply:done}))));
});
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
describe("read-only immutable retry eligibility lifecycle",()=>{
 it("requires selected actor/record and uses one GET; an intentional recheck immediately withdraws old permission",async()=>{
  const host=mount(<Harness on={false}/>);await flush();expect(rows).toHaveLength(0);expect(output(host)).toContain("unavailable");
  rerender(host,<Harness/>);await flush();expect(rows[0].path).toBe("/api/deployments/attempt/retry-eligibility?workspace=workspace&principal=alice&project=project&env=env&revision=rev");expect(rows[0].init).toMatchObject({headers:{"x-zenith-workspace":"workspace"},cache:"no-store"});expect(rows[0].init.body).toBeUndefined();
  await reply(0,good());expect(output(host)).toBe("eligible:eligible:alice");click(host.querySelector("button")!);expect(output(host)).toContain("checking");await flush();
  await reply(1,{error:{message:"PRIVATE_DETAIL"}},503);expect(output(host)).toBe("unavailable::");expect(rows).toHaveLength(2);
 });
 it("aborts pending work and suppresses late responses across role, actor, revision and target generation changes",async()=>{
  const host=mount(<Harness/>);await flush();current={...scope,principalId:"bob",role:"admin"};rerender(host,<Harness/>);await flush();expect(rows[0].init.signal?.aborted).toBe(true);
  await reply(0,good());expect(output(host)).toContain("checking");await reply(1,good(scope));expect(output(host)).toBe("unavailable::");
  current={...current,revisionId:"other-rev"};rerender(host,<Harness/>);await flush();await reply(2,good(current));expect(output(host)).toBe("eligible:eligible:bob");
  generation++;rerender(host,<Harness/>);expect(output(host)).toContain("checking");await flush();await reply(3,{...good(current),code:"target-changed",approvalRequired:undefined});expect(output(host)).toBe("blocked:target-changed:bob");
 });
 it("withdraws exactly at expiry even after a suspended tab resumes; timeout does not resurrect when a delayed response arrives",async()=>{
  vi.useFakeTimers();vi.setSystemTime(new Date("2026-01-05T00:00:00.000Z"));
  const host=mount(<Harness/>);await flush();await reply(0,good());expect(output(host)).toContain("eligible");
  vi.setSystemTime(Date.now()+30_000);act(()=>window.dispatchEvent(new Event("focus")));expect(output(host)).toBe("stale::");
  click(host.querySelector("button")!);await flush();act(()=>vi.advanceTimersByTime(8_001));expect(rows[1].init.signal?.aborted).toBe(true);expect(output(host)).toBe("unavailable::");
  await reply(1,good());expect(output(host)).toBe("unavailable::");
 });
 it("never accepts invented ttl, unknown reason, viewer eligibility, unbound scope or unrecognized extra provider data",()=>{
  const t=Date.now(),v=good(scope,t);
  for(const bad of [{...v,scope:{...scope,principalId:"other"}},{...v,code:"retry-now"},{...v,provider:"X"},{...v,scope:{...scope,url:"private"}},{...v,validUntil:v.checkedAt},{...v,approvalRequired:undefined},good(scope,t+120_000)])expect(decodeRetryReceipt(bad,scope,t)).toBeUndefined();
  const viewer={...scope,role:"viewer" as const};expect(decodeRetryReceipt(good(viewer,t),viewer,t)).toBeUndefined();
  expect(decodeRetryReceipt(v,scope,t+30_000)).toBe("stale");
 });
});
