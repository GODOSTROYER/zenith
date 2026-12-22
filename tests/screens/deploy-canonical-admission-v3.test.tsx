/** @vitest-environment jsdom */
import {act} from "react";
import {beforeEach,describe,expect,it,vi} from "vitest";
import {mount,rerender,text} from "./platform/render";
import {useDeploymentRun,type DeploymentRunScope} from "@/components/deploy/run/use-deployment-run";
import type {Deployment} from "@/lib/domain/types";
import type {RunReadEnvelope} from "@/lib/view/history-attempt-scope";
const state=vi.hoisted(()=>({body:undefined as RunReadEnvelope|undefined,error:undefined as {status:number}|undefined,reads:[] as (string|null)[],streams:[] as (string|null)[],
 event:undefined as ((t:string,v:unknown)=>void)|undefined,refresh:vi.fn()}));
vi.mock("@/lib/client/api",()=>({
 useJson:(url:string|null)=>{state.reads.push(url);return {data:state.body,error:state.error,loading:!!url&&!state.body&&!state.error,refresh:state.refresh};},
 useEventStream:(url:string|null,_events:unknown,onEvent:(t:string,v:unknown)=>void)=>{state.streams.push(url);state.event=onEvent;return {connected:!!url};}
}));
const initial:DeploymentRunScope={workspaceId:"w",principalId:"a",projectId:"p",environmentIds:["e","stage"],explicitEnv:"e",readOnly:false};
const row:Deployment={id:"run",projectId:"p",environmentId:"e",revisionId:"r",status:"applying",createdAt:"2026-12-18T12:00:00Z",actor:{type:"user",id:"a",name:"Fixture"},
 changeSummary:"Synthetic deploy",estCostDeltaUsd:0,outputs:[],steps:[]};
function setRecord(change:Partial<Deployment>={},scope:RunReadEnvelope["scope"]={workspaceId:"w",projectId:"p",environmentId:"e",deploymentId:"run"}){
 state.body={scope,deployment:{...row,...change}};
}
function Harness({scope=initial}:{scope?:DeploymentRunScope}){
 const r=useDeploymentRun("run",scope);return <p>{[r.deployment?.id,r.deployment?.status,r.error?"Unavailable":r.loading?"Checking":"Ready",r.streamOpen?"Stream":"No stream",...r.logs.map(l=>l.line)].filter(Boolean).join(" · ")}</p>;
}
beforeEach(()=>{Object.assign(state,{body:undefined,error:undefined,reads:[],streams:[],event:undefined});state.refresh.mockReset();});
describe("canonical attempt admits the stored record before any raw stream",()=>{
 it("never opens the session feed while waiting, after denial, or for any mismatched workspace/project/environment/run",()=>{
  const host=mount(<Harness/>);expect(state.streams.at(-1)).toBeNull();expect(text(host)).toContain("Checking");
  for(const field of ["workspaceId","projectId","environmentId","deploymentId"] as const){
   setRecord({}, {workspaceId:"w",projectId:"p",environmentId:"e",deploymentId:"run",[field]:"other"});rerender(host,<Harness/>);
   expect(text(host)).toContain("Unavailable");expect(state.streams.at(-1)).toBeNull();
  }
  setRecord({id:"retry-same-revision"});rerender(host,<Harness/>);expect(text(host)).toContain("Unavailable");
  setRecord();state.error={status:403};rerender(host,<Harness/>);expect(text(host)).toContain("Unavailable");expect(state.streams.every(s=>s===null)).toBe(true);
 });
 it.each(["recovery","archive","journal"] as const)("does not attach session output for a %s view",which=>{
  setRecord({status:which==="archive"?"succeeded":"applying"});const host=mount(<Harness scope={{...initial,readOnly:which!=="archive"}}/>);
  expect(text(host)).toContain("run");expect(text(host)).toContain("No stream");expect(state.streams.every(s=>s===null)).toBe(true);
 });
 it("only an active confirmed run accepts events, and withdrawal fences retained callbacks",()=>{
  setRecord();const host=mount(<Harness/>);expect(state.streams.at(-1)).toMatch(/^\/api\/deployments\/run\/events\?/);
  const old=state.event;act(()=>old?.("status",{type:"status",deploymentId:"other",seq:1,status:"failed"}));expect(text(host)).toContain("applying");
  state.error={status:401};rerender(host,<Harness/>);act(()=>old?.("status",{type:"status",deploymentId:"run",seq:2,status:"failed"}));
  expect(text(host)).toBe("Unavailable · No stream");expect(state.streams.at(-1)).toBeNull();expect(state.refresh).not.toHaveBeenCalled();
 });
 it("does not even fetch metadata for an unauthorized explicit environment or missing principal",()=>{
  const host=mount(<Harness scope={{...initial,explicitEnv:"foreign"}}/>);expect(text(host)).toContain("Unavailable");expect(state.reads.at(-1)).toBeNull();
  rerender(host,<Harness scope={{...initial,principalId:""}}/>);expect(state.reads.every(v=>v===null)).toBe(true);
 });
});
