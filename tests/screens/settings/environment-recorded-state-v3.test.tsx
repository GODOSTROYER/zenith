import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { EnvironmentRecordedState } from "@/app/(product)/p/[slug]/settings/environments/environment-recorded-state";
import type { Deployment, Environment } from "@/lib/domain/types";
import type { RevisionMeta } from "@/components/screens/project-data";
import { mount, text, click, button, rerender } from "../platform/render";

const RAW = "PRIVATE_DIAGNOSTIC_MARKER";
const env:Environment={id:"stage-8",projectId:"atlas-id",name:"Staging",class:"staging",connectionId:"account",region:"ap-south-1",baseDomain:"staging.invalid",deployedRevisionId:"revision-8",createdAt:"2026-12-19T00:00:00Z",policies:{allowStatefulDeletion:false,approvalRequired:false}};
const dep = {id:"run-9",revisionId:"revision-9",environmentId:env.id,projectId:env.projectId,status:"failed",createdAt:"2026-12-22T00:00:00Z",steps:[],outputs:[],logs:[]} as unknown as Deployment;
const rev = {id:env.deployedRevisionId,number:8} as RevisionMeta;
const settle = async()=>act(async()=>{await new Promise(r=>setTimeout(r,0));});
const response=(status:number, object:unknown)=>new Response(JSON.stringify(object),{status});
const snapshot=(opts:Record<string,unknown>={})=>({environmentId:env.id,revisionId:env.deployedRevisionId,state:"unavailable",source:null,simulated:false,generatedBy:RAW,message:RAW,services:{},...opts});
afterEach(()=>vi.unstubAllGlobals());

it("failed revision 9 links to this environment's history while preserving recorded revision 8; no live proof or provider text",async()=>{
  const f=vi.fn(()=>Promise.resolve(response(200,snapshot())));vi.stubGlobal("fetch",f);
  const el=mount(<EnvironmentRecordedState env={env} deployment={dep} revision={rev} projectSlug="atlas"/>);await settle();
  expect(el.querySelector("h4")?.textContent).toBe("Recorded deployment");
  expect(text(el)).toContain("Revision 8");expect(text(el)).toContain("Latest deployment attempt: failed.");expect(text(el)).toContain("Runtime health not measured.");
  expect(el.querySelector('a')?.getAttribute("href")).toBe("/p/atlas/deploys/run-9?env=stage-8");expect(f.mock.calls).toHaveLength(1);
  expect(el.innerHTML).not.toMatch(/PRIVATE_DIAGNOSTIC_MARKER|staging\.invalid|https:\/\//);
  for(const changed of [{environmentId:"env-X"},{projectId:"project-X"},{id:".."}]) {
    rerender(el,<EnvironmentRecordedState env={env} revision={rev} deployment={{...dep,...changed}} projectSlug="atlas"/>);
    expect(el.querySelector("a")).toBeNull();expect(text(el)).not.toContain("Latest deployment");
  }
});

it("gives a matching recorded result a historical time and exact link without using a creation time as completion",async()=>{
  vi.stubGlobal("fetch",vi.fn(()=>Promise.resolve(response(200,snapshot()))));
  const result={...dep,status:"succeeded" as const,revisionId:env.deployedRevisionId!,endedAt:"2026-12-20T14:30:00Z"};
  const el=mount(<EnvironmentRecordedState env={env} deployment={result} revision={rev} projectSlug="atlas"/>);await settle();
  expect(el.querySelector("time")?.getAttribute("datetime")).toBe(result.endedAt);expect(el.querySelector("a")?.getAttribute("href")).toBe("/p/atlas/deploys/run-9?env=stage-8");
  rerender(el,<EnvironmentRecordedState env={env} deployment={{...result,endedAt:"Sun, 20 Dec 2026 14:30:00 GMT ("+RAW+")"}} revision={rev} projectSlug="atlas"/>);
  expect(el.querySelector("time")).toBeNull();expect(el.innerHTML).not.toContain(RAW);expect(el.querySelector("a")).not.toBeNull();
});

it("absence of a recorded revision does not erase a real failed attempt, or trigger a read of another revision",()=>{
  const f=vi.fn();vi.stubGlobal("fetch",f);
  const el=mount(<EnvironmentRecordedState env={{...env,deployedRevisionId:undefined}} deployment={dep} revision={rev} projectSlug="atlas"/>);
  expect(text(el)).toContain("No recorded revision.");expect(el.querySelector("a")?.getAttribute("href")).toBe("/p/atlas/deploys/run-9?env=stage-8");expect(f).not.toHaveBeenCalled();
  rerender(el,<EnvironmentRecordedState env={{...env,deployedRevisionId:undefined}} projectSlug="atlas"/>);
  expect(text(el)).toContain("View deployments");expect(el.querySelector("a")?.getAttribute("href")).toBe("/p/atlas/deploys?env=stage-8");
  rerender(el,<EnvironmentRecordedState env={{...env,deployedRevisionId:undefined}} projectSlug=".."/>);
  expect(el.querySelector("a")).toBeNull();expect(f).not.toHaveBeenCalled();
});

it.each([{revisionId:"other"},{environmentId:"other"},{source:null},{simulated:false},{state:"unavailable"}])("does not claim simulator counts from an unscoped or inconsistent response %j",async(denial)=>{
  vi.stubGlobal("fetch",vi.fn(()=>Promise.resolve(response(200,snapshot({state:"simulated",source:"local_sandbox",simulated:true,services:{[RAW]:{status:"ok"}},...denial})))));
  const el=mount(<EnvironmentRecordedState env={env} revision={{id:"other",number:999} as RevisionMeta}/>);
  await settle();expect(text(el)).toContain("number unavailable");expect(text(el)).toContain("Runtime health not measured.");expect(text(el)).not.toMatch(/Simulated|1\/1|999|Reading|PRIVATE_DIAGNOSTIC/);
});

it("retries only the exact read on transient errors, never echoes raw messages, and labels even healthy local checks as simulation",async()=>{
  const f=vi.fn().mockResolvedValueOnce(response(503,{error:{message:RAW,fix:"https://internal.invalid"}})).mockResolvedValueOnce(response(200,snapshot({source:"local_sandbox",state:"simulated",simulated:true,services:{[RAW]:{status:"ok"}}})));vi.stubGlobal("fetch",f);
  const el=mount(<EnvironmentRecordedState env={env}/>);await settle();
  expect(text(el)).toContain("Runtime health unavailable.");expect(el.innerHTML).not.toContain(RAW);click(button(el,"Reload health record"));await settle();
  expect(text(el)).toContain("Simulated");expect(text(el)).toContain("1/1 services OK in simulation");expect(el.innerHTML).not.toMatch(/PRIVATE_DIAGNOSTIC_MARKER|internal\.invalid/);
  expect(f.mock.calls.map(([url])=>url)).toEqual(["/api/health/stage-8?rev=revision-8","/api/health/stage-8?rev=revision-8"]);
});

it("a denied read only shows neutral unavailability; no retry or leaked error",async()=>{
  vi.stubGlobal("fetch",vi.fn(()=>Promise.resolve(response(403,{error:{message:RAW}}))));
  const el=mount(<EnvironmentRecordedState env={env}/>);await settle();expect(text(el)).toContain("Runtime health unavailable.");expect(el.querySelector("button")).toBeNull();expect(el.innerHTML).not.toContain(RAW);
});

it("shows only the captured original target for the recorded revision when a later attempt fails; wrong scope stays unknown",async()=>{
  vi.stubGlobal("fetch",vi.fn(async()=>response(200,snapshot())));
  const saved={source:"request-v1" as const,deploymentId:"run-8",targetRecordId:"prior-account",workspaceId:"team-one",projectId:env.projectId,
    environmentId:env.id,revisionId:env.deployedRevisionId!,provider:"aws" as const,label:"Original hosting",region:"us-east-1"};
  const mutable={...env,connectionId:"new-account",region:"eu-west-1"};
  const el=mount(<EnvironmentRecordedState workspaceId="team-one" recordedPlacement={saved} env={mutable} revision={rev} deployment={dep} projectSlug="atlas"/>);
  await settle();expect(text(el)).toContain("Target requested for this run: Original hosting (AWS) · us-east-1.");
  expect(text(el)).not.toMatch(/new-account|eu-west-1|currently serving/i);
  rerender(el,<EnvironmentRecordedState workspaceId="another-team" recordedPlacement={saved} env={mutable} revision={rev} deployment={dep} projectSlug="atlas"/>);
  expect(text(el)).toContain("Deployment target not recorded here.");expect(text(el)).not.toContain("Original hosting");
});
