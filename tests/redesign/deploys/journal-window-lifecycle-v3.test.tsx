import {act,StrictMode} from "react";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {useJournalWindow} from "@/lib/client/journal-window";
import type {DeploymentLogView,JournalScope} from "@/lib/view/deployment-log-journal";
import {click,flush,mount,rerender} from "../../screens/platform/render";
const {getShell}=vi.hoisted(()=>({getShell:vi.fn()}));
vi.mock("@/components/shell/shell-context",()=>({useShellOptional:getShell}));
const s:JournalScope={workspaceId:"w",principalId:"me",role:"viewer",projectId:"p",environmentId:"e",deploymentId:"run",revisionId:"rev"};
let scope={...s};const at="2026-01-01T10:00:00.000Z",rows:Array<{url:string;init:RequestInit;done:(r:Response)=>void}>=[];
function Harness({view="deployment"}:{view?:DeploymentLogView}){
 const w=useJournalWindow(scope,view);return <><output>{JSON.stringify({state:w.state,older:w.olderState,hasOlder:w.hasOlder,count:w.snapshot?.lines.length,seq:w.snapshot?.lines[0]?.seq,checkedAt:w.snapshot?.checkedAt})}</output><button onClick={w.loadOlder}>Older</button><button onClick={w.refresh}>Refresh</button></>;
}
const page=(start:number,n:number,opts:Record<string,unknown>={})=>({scope,deploymentId:scope.deploymentId,view:"deployment",origin:"workflow-journal",providerOutput:"not-collected",
 runStatus:"failed",buildStep:"done",checkedAt:at,limited:!!opts.nextCursor,partial:false,lines:Array.from({length:n},(_,i)=>({seq:start+i,ts:at,stepId:"step-build",stream:"info",line:"record"})),...opts});
const data=(host:Element)=>JSON.parse(host.querySelector("output")!.textContent!);
async function finish(i:number,obj:unknown,status=200){await act(async()=>rows[i].done(new Response(JSON.stringify(obj),{status})));await flush();}
beforeEach(()=>{scope={...s};rows.length=0;getShell.mockImplementation(()=>({boot:{workspace:{id:scope.workspaceId},user:{id:scope.principalId},role:scope.role,auth:{configured:true}}}));
 vi.stubGlobal("fetch",vi.fn((url:string,init:RequestInit)=>new Promise<Response>(done=>rows.push({url,init,done}))));});
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
describe("bounded journal read state",()=>{
 it("StrictMode abandoned first-page GET cannot replace a newer denial even if the transport ignores AbortSignal",async()=>{
  const host=mount(<StrictMode><Harness/></StrictMode>);await flush();expect(rows).toHaveLength(2);expect(rows[0].init.signal?.aborted).toBe(true);
  await finish(1,{error:{message:"private"}},403);expect(data(host).state).toBe("denied");
  await finish(0,page(0,1));expect(data(host)).toMatchObject({state:"denied",hasOlder:false});expect(data(host).count).toBeUndefined();
 });
 it("retains at most 300 known rows; a manual re-read withdraws the old page/cursors immediately; older reads do not redate newest reading",async()=>{
  const host=mount(<Harness/>);await flush();await finish(0,page(300,100,{nextCursor:"a"}));const [older,refresh]=host.querySelectorAll("button");
  click(older);click(older);await flush();expect(rows).toHaveLength(2);await finish(1,page(200,100,{cursor:"a",nextCursor:"b",checkedAt:"2026-01-01T12:00:00.000Z"}));
  expect(data(host)).toMatchObject({state:"ready",count:200,seq:200,checkedAt:at});
  click(older);await flush();await finish(2,page(100,100,{cursor:"b",nextCursor:"c"}));expect(data(host)).toMatchObject({state:"ready",older:"limit",hasOlder:false,count:300,seq:100,checkedAt:at});
  click(older);await flush();expect(rows).toHaveLength(3);click(refresh);expect(data(host).state).toBe("checking");expect(data(host).count).toBeUndefined();
 });
 it("rejects wrong principal on an older read without retaining earlier text, and never appends malformed overlapping windows",async()=>{
  const host=mount(<Harness/>);await flush();await finish(0,page(20,2,{nextCursor:"next"}));const older=host.querySelector("button")!;
  click(older);await flush();await finish(1,page(20,1,{cursor:"next"}));expect(data(host)).toMatchObject({state:"ready",count:2,older:"unavailable",hasOlder:false});
  click(host.querySelectorAll("button")[1]);await flush();await finish(2,page(10,1,{nextCursor:"n"}));click(older);await flush();
  await finish(3,page(0,1,{cursor:"n",scope:{...s,principalId:"foreign"}}));expect(data(host)).toMatchObject({state:"denied",hasOlder:false});expect(data(host).count).toBeUndefined();
 });
 it("bounds a sparse archive to 12 older reads without claiming the absence of earlier entries",async()=>{
  const host=mount(<Harness/>);await flush();await finish(0,page(40,1,{nextCursor:"c0"}));const older=host.querySelector("button")!;
  for(let n=1;n<=12;n++){click(older);await flush();await finish(n,page(0,0,{cursor:"c"+(n-1),nextCursor:"c"+n,partial:true}));}
  expect(data(host)).toMatchObject({state:"ready",older:"limit",hasOlder:false,count:1});click(older);await flush();expect(rows).toHaveLength(13);
 });
 it("clears expired older cursor but permits retry after a transient older read failure; request timeout cannot resurrect prior content",async()=>{
  vi.useFakeTimers();const host=mount(<Harness/>);await flush();await finish(0,page(40,1,{nextCursor:"a"}));const older=host.querySelector("button")!;
  click(older);await flush();await finish(1,{error:{message:"no"}},503);expect(data(host)).toMatchObject({older:"unavailable",hasOlder:true,count:1});
  click(older);await flush();await finish(2,{error:{message:"gone"}},409);expect(data(host)).toMatchObject({older:"unavailable",hasOlder:false,count:1});
  scope={...s,principalId:"new"};rerender(host,<Harness/>);await flush();await act(async()=>vi.advanceTimersByTime(8001));expect(rows[3].init.signal?.aborted).toBe(true);
  expect(data(host).state).toBe("unavailable");await finish(3,page(0,1));expect(data(host).state).toBe("unavailable");
 });
});
