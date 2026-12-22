import { describe, expect, it } from "vitest";
import { emptyManifest } from "@/lib/domain/types";
import type { GithubInspection } from "@/lib/client/setup-github";
import type { SourceInspection } from "@/lib/sources/github/inspect";
import type { SourcePlan } from "@/lib/analysis/summary";
import { importInspectionResponse } from "@/lib/sources/github/import-inspection";
import { importRuntimeModel } from "@/lib/view/import-runtime";

const root="apps/site";
const candidate={root, strategy:"dockerfile", needsDockerfile:false,dockerfile:"apps/site/Dockerfile",confidence:"high",note:"not a display label"} as const;
const plan:SourcePlan = {multiApp:false,needsAppChoice:false,root,apps:[],builds:[],services:[
  {name:"api",kind:"web",root,port:8080,healthPath:"/healthz",confidence:"high",startCommand:"SECRET_CMD"},
  {name:"worker",kind:"worker",root,confidence:"low"},
  {name:"PRIVATE_SIBLING",kind:"web",root:"apps/peer",port:9091,confidence:"high"},
],datastores:[
  {kind:"postgres",root,supportedInV1:true},{kind:"postgres",root,supportedInV1:true},
  {kind:"mongodb",root,supportedInV1:false},{kind:"redis",root:"apps/peer",supportedInV1:true},
],envVars:[],migrations:[{root,tool:"prisma",command:"SECRET_CMD"},{root:"apps/peer",tool:"flyway",command:"SECRET_OTHER"}],risks:[],unknowns:[]};
const commit="a".repeat(40);
const source:SourceInspection={owner:"acme",repo:"portfolio",repositoryId:4,bindingId:"grant",bindingVersion:2,commitSha:commit,
  viaBinding:true,candidates:[candidate],selected:candidate,monorepo:true,truncated:false,unknowns:[],
  buildSource:{repo:"acme/portfolio",ref:commit,dockerfile:candidate.dockerfile,contextDir:"",contextDigest:"b".repeat(64)},execution:"static_only",plan};
async function read(custom:SourceInspection=source) {return importInspectionResponse(custom,{projectId:"p",branch:"main",manifest:emptyManifest()});}
describe("runtime evidence for the actual service input",()=>{
  it("distinguishes the persisted service name from the detected web process; never borrows peer configuration",async()=>{
    const model=importRuntimeModel(await read(),root);
    expect(model.target).toMatchObject({label:"site",detectedProcess:"api",scope:"App folder: apps/site",proof:"selected"});
    expect(model.otherServices.map(s=>s.label)).toEqual(["worker"]); expect(model.otherAppServiceCount).toBe(0); // The scoped current wire drops sibling details entirely.
    expect(model.dependencies.map(s=>[s.label,s.state])).toEqual([["PostgreSQL","Not provisioned"],["MongoDB","External"]]);
    expect(model.migrationTools).toEqual(["Prisma"]); expect(model.detectedPort).toBe(8080);
    expect(model.detectedHealth).toBe("/healthz"); expect(model.draftHealthSet).toBe(false);
    expect(model.draftState).toBe("new"); expect(model.draftPort).toBeUndefined();
    expect(JSON.stringify(model)).not.toMatch(/SECRET|PRIVATE_SIBLING|peer|9091/);
  });
  it("marks worker-only, ambiguous, hidden or unproved roles without silently picking the first",async()=>{
    const onlyWorker=await read({...source,plan:{...plan,services:[plan.services[1]]}});
    const multiple=await read({...source,plan:{...plan,services:[plan.services[0],{...plan.services[0],name:"web2"}]}});
    expect(importRuntimeModel(onlyWorker,root).target.proof).toBe("unsupported");
    expect(importRuntimeModel(multiple,root).target.proof).toBe("ambiguous");
    expect(importRuntimeModel(multiple,root).detectedPort).toBeUndefined();
    const r=await read();
    expect(importRuntimeModel({...r,buildSource:r.buildSource && {...r.buildSource,repo:"other/site"}},root).target.proof).toBe("unknown");
    expect(importRuntimeModel({...r,truncated:true},root).target.proof).toBe("unknown");
    expect(importRuntimeModel(r,"apps/peer").dependencies).toEqual([]);
  });
  it("filters all paths as labels, never private health URLs or raw instructions",async()=>{
    const r=await read({...source,plan:{...plan,services:[{...plan.services[0],healthPath:"/custom/SENSITIVE_TOKEN"}]}});
    expect(importRuntimeModel(r,root)).toMatchObject({detectedHealthSeen:true,detectedHealth:undefined});
    const tampered:GithubInspection={...r,reviewChecks:{draftChecked:true,reasons:[],service:{hasPort:true,hasHealthPath:true,boundKinds:[]}},runtimePreview:{draftState:"existing",draft:{port:7001,hasHealthPath:true,healthPath:"https://private/token?secret=yes"},detected:{port:8080,hasHealthPath:true,healthPath:"/health?token=SECRET"}}};
    expect(importRuntimeModel(tampered,root)).toMatchObject({draftPort:7001,draftHealthSet:true,draftHealth:undefined,detectedHealth:undefined});
    expect(importRuntimeModel({...r,runtimePreview:undefined},root).draftState).toBe("unknown");
    const stale=importRuntimeModel({...tampered,reviewChecks:{draftChecked:false,reasons:[]}},root);
    expect(stale.draftState).toBe("unknown"); expect(stale.draftPort).toBeUndefined();
    const conventional:GithubInspection={...tampered,runtimePreview:{draftState:"existing",draft:{port:7001,hasHealthPath:true,healthPath:"/actuator/health/readiness"}}};
    expect(importRuntimeModel(conventional,root).draftHealth).toBe("/actuator/health/readiness");
  });
});
