import { describe,it,expect,vi,afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { GuideSyncSession,useGuideProgressSync } from "@/components/guide/use-guide-progress-sync";
import { GuideOutbox,tourStorageKey,readGuideState,writeGuideState,defaultGuideState,writeAccountGuide,
  type GuideSyncScope,type GuideIntent } from "@/components/guide/guide-storage";
import { joinedGuideProgress,parseGuidePreferences,type GuideState,type TourProgress } from "@/lib/guide/progress";

const actor:GuideSyncScope={workspaceId:"team",userId:"alex",role:"admin"};
const other:GuideSyncScope={...actor,userId:"blair"};
const step=(n:number):TourProgress=>({status:"in_progress",step:n});
const skip:TourProgress={status:"skipped",step:2};
const done:TourProgress={status:"done",step:3};
type View={ready:boolean;deviceOnly:boolean;state:GuideState};
type Submission={workspaceId:string;expectedPrincipalId:string;tour:string;intentId:string;progress:TourProgress};
const response=(v:unknown,status=200)=>new Response(JSON.stringify(v),{status,headers:{"content-type":"application/json"}});
const wire=(s:GuideSyncScope=actor,progress:Partial<GuideState>={})=>({workspaceId:s.workspaceId,principalId:s.userId,progress});
const receipt=(b:Submission)=>({...wire({...actor,workspaceId:b.workspaceId,userId:b.expectedPrincipalId},{workspace:b.progress}),tour:b.tour,intentId:b.intentId});
function hold<T>(){ let resolve!:(v:T)=>void;const p=new Promise<T>(r=>{resolve=r;});return {p,resolve}; }
function dispatcher(read:(s:URL)=>Promise<Response>|Response,patch:(b:Submission)=>Promise<Response>|Response){
  const reads:URL[]=[],writes:Submission[]=[];
  vi.stubGlobal("fetch",vi.fn((p:string,init:RequestInit={})=>{
    const u=new URL(p,"https://zenith.invalid");expect(u.pathname).toBe("/api/account/guide");
    expect(init.credentials).toBe("same-origin");expect(init.cache).toBe("no-store");
    if(init.method==="PATCH"){const b=JSON.parse(init.body as string) as Submission;writes.push(b);return patch(b);}
    reads.push(u);return read(u);
  }));return {reads,writes};
}
const sessions:GuideSyncSession[]=[];
let root:Root|undefined,host:HTMLElement|undefined;
afterEach(()=>{sessions.splice(0).forEach(s=>s.stop());if(root)act(()=>root!.unmount());root=undefined;host?.remove();
  window.localStorage.clear();vi.useRealTimers();vi.unstubAllGlobals();});
function session(s:GuideSyncScope=actor){
  const views:View[]=[];const sync=new GuideSyncSession(s,v=>views.push(v),window.localStorage);sessions.push(sync);sync.start();
  return {sync,views,last:()=>views[views.length-1]!};
}
const until=(predicate:()=>unknown)=>vi.waitFor(()=>expect(predicate()).toBeTruthy(),{timeout:1000,interval:4});
const outbox=(s:GuideSyncScope=actor)=>new GuideOutbox(tourStorageKey(s.workspaceId,s.userId),window.localStorage);

describe("cosmetic guide preferences: scoped, durable, acknowledged",()=>{
  it("replays an offline Skip exactly for A after an older account read, never reopening after reload",async()=>{
    let connected=false;
    const net=dispatcher(()=>response(wire(actor,{workspace:step(1)})),b=>connected?response(receipt(b)):response({},503));
    const first=session();await until(()=>first.last().ready);expect(net.writes).toHaveLength(0);
    first.sync.update("workspace",skip);await until(()=>net.writes.length===1);
    await until(()=>first.last().ready&&first.last().deviceOnly&&first.last().state.workspace.status==="skipped");
    const intent=net.writes[0];expect(outbox().current("workspace")?.intentId).toBe(intent.intentId);
    first.sync.stop();connected=true;const next=session();
    await until(()=>next.last().ready&&!next.last().deviceOnly);
    expect(net.writes).toHaveLength(2);expect(net.writes[1]).toEqual(intent);
    expect(next.views.filter(v=>v.ready).every(v=>v.state.workspace.status==="skipped")).toBe(true);
    expect(outbox().current("workspace")).toBeUndefined();expect(outbox(other).current("workspace")).toBeUndefined();
    expect(net.reads.every(u=>u.searchParams.get("expectedPrincipalId")==="alex")).toBe(true);
  });
  it("coalesces rapid Next → Skip while an earlier matching ACK is in flight",async()=>{
    const first=hold<Response>();const second=hold<Response>();let i=0;
    const net=dispatcher(()=>response(wire()),()=>++i===1?first.p:second.p);
    const a=session();await until(()=>a.last().ready);
    a.sync.update("workspace",step(1));await until(()=>net.writes.length===1);
    a.sync.update("workspace",skip);const latest=outbox().current("workspace")!;
    expect(latest.intentId).not.toBe(net.writes[0].intentId);
    first.resolve(response(receipt(net.writes[0])));await until(()=>net.writes.length===2);
    expect(outbox().current("workspace")?.intentId).toBe(latest.intentId);
    expect(a.last()).toMatchObject({deviceOnly:true,state:{workspace:skip}});
    second.resolve(response(receipt(net.writes[1])));await until(()=>!a.last().deviceOnly);
    expect(outbox().current("workspace")).toBeUndefined();expect(a.last().state.workspace).toEqual(skip);
  });
  it.each([401,403,404,409,"wrong-echo"] as const)("holds cached scope on %s, suppresses updates even on the next offline read, and recovers only on exact GET",async(reason)=>{
    let state:"valid"|"denied"|"down"="valid";
    const net=dispatcher(()=>{
      if(state==="valid")return response(wire(actor,{workspace:done}));
      if(state==="down")return response({},503);
      if(reason==="wrong-echo")return response(wire(other));
      // A definitive status with a stalled body must be treated as a denial immediately.
      return {ok:false,status:reason,json:()=>new Promise(()=>{})} as unknown as Response;
    },b=>response(receipt(b)));
    const a=session();await until(()=>a.last().ready&&a.last().state.workspace.status==="done");
    state="denied";a.sync.reconnect();await until(()=>!a.last().ready);
    expect(a.last().state.workspace).toEqual({status:"not_started",step:0});
    a.sync.update("workspace",skip);state="down";a.sync.reconnect();await until(()=>net.reads.length===3);
    await new Promise(resolve=>setTimeout(resolve,5));
    expect(a.last().ready).toBe(false);expect(net.writes).toHaveLength(0);
    a.sync.stop();const next=session();await until(()=>net.reads.length===4);
    await new Promise(resolve=>setTimeout(resolve,5));expect(next.last().ready).toBe(false);
    state="valid";next.sync.reconnect();await until(()=>next.last().ready);
    expect(next.last().state.workspace).toEqual(done);expect(net.writes).toHaveLength(0);
  });
  it("never accepts an ACK with a different subject, workspace, tour, intent ID or lesser progress",async()=>{
    const intent:GuideIntent={intentId:crypto.randomUUID(),progress:skip};
    const parts=[{principalId:"blair"},{workspaceId:"other"},{tour:"access"},{intentId:crypto.randomUUID()},
      {progress:{workspace:step(1)}}];
    for(const bad of parts){
      dispatcher(()=>response(wire()),b=>response({...receipt(b),...bad}));
      await expect(writeAccountGuide(actor,"workspace",intent,new AbortController().signal)).rejects.toThrow();
    }
    expect(outbox(other).current("workspace")).toBeUndefined();
  });
  it("makes no account requests for a local demonstration; Skip in that workspace cannot affect a signed-in account",()=>{
    const net=dispatcher(()=>{throw Error("unexpected");},()=>{throw Error("unexpected");});
    const s={...actor,userId:null};const a=session(s);expect(a.last().ready).toBe(true);a.sync.update("workspace",skip);a.sync.reconnect();
    expect(a.last()).toMatchObject({ready:true,deviceOnly:true,state:{workspace:skip}});
    a.sync.stop();expect(session(s).last().state.workspace).toEqual(skip);
    expect(readGuideState(tourStorageKey("team","alex")).workspace.status).toBe("not_started");
    expect(net.reads).toHaveLength(0);expect(net.writes).toHaveLength(0);
  });
  it("does not hang on an unresponsive account GET, or send offline intent without an admitted scoped GET",async()=>{
    vi.useFakeTimers();const net=dispatcher(()=>new Promise<Response>(()=>{}),()=>{throw Error("unexpected");});
    const a=session();expect(a.last().ready).toBe(false);
    await vi.advanceTimersByTimeAsync(1799);expect(a.last().ready).toBe(false);
    await vi.advanceTimersByTimeAsync(1);expect(a.last()).toMatchObject({ready:true,deviceOnly:true});
    a.sync.update("workspace",skip);await vi.advanceTimersByTimeAsync(15000);
    expect(a.last().state.workspace).toEqual(skip);expect(net.reads).toHaveLength(3);expect(net.writes).toHaveLength(0);expect(outbox().hasPending()).toBe(true);
  });
  it("joins and allowlists stored states: unknown historic tips cannot be transmitted; delayed in-progress cannot undo a terminal action",()=>{
    const v=parseGuidePreferences({workspace:{...done,dismissed:["unsafe-sentinel","first-service"],privateField:"secret"},
      arbitrary:{secret:true}});expect(v).toEqual({workspace:{...done,dismissed:["first-service"]}});
    expect(joinedGuideProgress(skip,step(0))).toEqual(skip);expect(joinedGuideProgress(done,skip)).toEqual(done);
    const one=outbox(),two=outbox();const a=one.put("workspace",step(1)),b=two.put("workspace",skip);
    one.ack("workspace",a);expect(two.current("workspace")?.intentId).toEqual(b.intentId);
    expect(outbox({...actor,workspaceId:"other"}).current("workspace")).toBeUndefined();
    two.ack("workspace",b);expect(one.hasPending()).toBe(false);
  });
  it("mounted hook switches A → B → A with no earlier ready render or inherited pending write",async()=>{
    const b=hold<Response>(),again=hold<Response>();let readsA=0;
    const net=dispatcher(u=>{
      if(u.searchParams.get("expectedPrincipalId")==="blair")return b.p;
      return readsA++===0?response(wire(actor,{workspace:done})):again.p;
    },body=>response(receipt(body)));
    const draws:{subject:string|null;ready:boolean;status:string}[]=[];
    function Probe({scope}:{scope:GuideSyncScope|null}){const {ready,state}=useGuideProgressSync(scope);
      draws.push({subject:scope?.userId??null,ready,status:state.workspace.status});return <p>{ready?state.workspace.status:"waiting"}</p>;}
    host=document.createElement("div");document.body.appendChild(host);root=createRoot(host);
    const draw=(s:GuideSyncScope|null)=>act(()=>{root!.render(<Probe scope={s}/>);});
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
    draw(actor);await act(async()=>{await new Promise(r=>setTimeout(r,0));});
    expect(host.textContent).toBe("done");
    draw(other);const lastPaint=draws.length;draw(actor);
    expect(draws.slice(lastPaint).every(v=>!v.ready&&v.status==="not_started")).toBe(true);
    await act(async()=>{b.resolve(response(wire(other,{workspace:skip})));await Promise.resolve();});
    expect(host.textContent).toBe("waiting");
    await act(async()=>{again.resolve(response(wire(actor,{workspace:done})));await new Promise(r=>setTimeout(r,1));});
    expect(host.textContent).toBe("done");expect(net.writes).toHaveLength(0);
    const demoState={...defaultGuideState(),workspace:skip};writeGuideState(tourStorageKey("other","blair"),demoState);
    draw(null);expect(host.textContent).toBe("waiting");
  });
});
