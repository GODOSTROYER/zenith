import { describe, expect, it } from "vitest";
import { Manifest } from "@/lib/domain/types";
import type { SourceInspection, BuildCandidate } from "@/lib/sources/github/inspect";
import { importInspectionResponse } from "@/lib/sources/github/import-inspection";
import { githubImportIdentity } from "@/lib/sources/github/import-identity";
import { draftImportServiceId } from "@/lib/view/import-configuration";

const folder = "apps/site", binding = "b1", branch = "main", projectId = "p1";
const candidate: BuildCandidate = {root:folder,strategy:"dockerfile",dockerfile:"apps/site/Dockerfile",needsDockerfile:false,confidence:"high",note:"RAW_CANDIDATE_NOTE"};
const source: SourceInspection = {
  owner:"fixture",repo:"site",repositoryId:8,viaBinding:true,bindingId:binding,bindingVersion:3,commitSha:"a".repeat(40),
  monorepo:true,truncated:false,execution:"static_only",candidates:[candidate],selected:candidate,
  buildSource:{repo:"fixture/site",ref:"a".repeat(40),dockerfile:"apps/site/Dockerfile",contextDir:"",contextDigest:"b".repeat(64)},
  unknowns:["Confirm the database owner.","RAW_SHARED_UNTRUSTED_SENTENCE"],plan:{
    root:folder,apps:[],multiApp:false,needsAppChoice:false,services:[{name:"site",kind:"web",root:folder,confidence:"high"}],
    datastores:[{kind:"postgres",root:folder,supportedInV1:true},{kind:"redis",root:"apps/shop",supportedInV1:true}],
    envVars:[],builds:[],migrations:[],risks:["RAW_SHARED_UNTRUSTED_SENTENCE"],unknowns:["Confirm the database owner.","RAW_OTHER_UNRECOGNIZED"],
    proposal:{manifest:Manifest.parse({version:1}),unresolved:["RAW_PROPOSAL_CHECK","RAW_SHARED_UNTRUSTED_SENTENCE"],explanations:["RAW_EXPLANATION"],confidence:"low"},
  },
};
const ident = (p:string,b:string,ref:string,root:string) => draftImportServiceId(githubImportIdentity(p,b,ref,root));
const sid = await ident(projectId,binding,branch,folder);
const sib = await ident(projectId,binding,branch,"apps/shop");
const manifest = Manifest.parse({version:1,services:[
  {id:sid,name:"actual-service",kind:"web",source:{type:"git",repo:"https://github.com/fixture/site",ref:"a".repeat(40),dockerfile:"apps/site/Dockerfile",contextDir:"",contextDigest:"b".repeat(64)},port:8080,healthPath:"/ready",env:[{key:"RAW_VARNAME",secretRef:"RAW_VAULT_HANDLE"}]},
  {id:sib,name:"other-service",kind:"web",source:{type:"image",image:"RAW_SIBLING_IMAGE"},env:[]},
],resources:[{id:"db",name:"private-database",kind:"postgres",ownership:"managed"},{id:"cache",name:"private-cache",kind:"redis",ownership:"managed"}],
bindings:[{id:"sql",from:sid,to:"db",capability:"sql"},{id:"sibling-cache",from:sib,to:"cache",capability:"cache"}]});

describe("static decision transport, not an execution or live validation result",()=>{
  it("projects curated reasons, deduplicates a repeated signal, and exports only safe scoped draft facts",async()=>{
    const actual=await importInspectionResponse(source,{projectId,branch,manifest});
    const wire=JSON.stringify(actual.reviewChecks);
    expect(wire).not.toMatch(/RAW_|private-database|private-cache|actual-service|other-service|\/ready/);
    const {reasons,service,draftChecked}=actual.reviewChecks;
    expect(draftChecked).toBe(true);expect(service).toEqual({hasHealthPath:true,hasPort:true,boundKinds:["postgres"]});
    expect(reasons).toEqual(expect.arrayContaining(["database-owner","source-warning","source-unknown","proposal-unknown"]));
    expect(new Set(reasons).size).toBe(reasons.length);
    expect(reasons.every(code=>["database-owner","health","port","external-data","build","migration","source-warning","source-unknown","proposal-unknown"].includes(code))).toBe(true);
    expect(JSON.stringify(actual)).not.toMatch(/RAW_/);
  });
  it("attributes a repository-wide migration warning only to the selected app with a migration", async () => {
    const siblingOnly = structuredClone(source);
    siblingOnly.plan.risks.push("Run the migration command RAW_MIGRATION as a release step before traffic. Analysis never runs it.");
    siblingOnly.plan.migrations = [{root:"apps/shop",tool:"prisma",command:"RAW_MIGRATION"}];
    const before = await importInspectionResponse(siblingOnly,{projectId,branch,manifest});
    expect(before.reviewChecks.reasons).not.toContain("migration");
    expect(JSON.stringify(before)).not.toContain("RAW_MIGRATION");
    const selected = structuredClone(siblingOnly);
    selected.plan.migrations.push({root:folder,tool:"prisma",command:"RAW_SELECTED_MIGRATION"});
    const after = await importInspectionResponse(selected,{projectId,branch,manifest});
    expect(after.reviewChecks.reasons).toContain("migration");
    expect(JSON.stringify(after)).not.toMatch(/RAW_/);
  });
  it("distinguishes an exact staged port match from a mismatch without exposing port numbers", async () => {
    const input=structuredClone(source);
    const selection={projectId,branch,manifest};
    input.plan.services[0].port=8080;
    const matching=await importInspectionResponse(input,selection);
    expect(matching.reviewChecks.service?.portMatchesDetected).toBe(true);
    input.plan.services[0].port=9090;
    const mismatching=await importInspectionResponse(input,selection);
    expect(mismatching.reviewChecks.service?.portMatchesDetected).toBe(false);
    expect(JSON.stringify(mismatching.reviewChecks)).not.toMatch(/8080|9090/);
  });
  it("does not borrow a service from another branch, binding, project, or unselected app",async()=>{
    const inputs:[SourceInspection,{projectId:string;branch:string}][]=[
      [source,{projectId,branch:"different"}],[source,{projectId:"other-project",branch}],[{...source,bindingId:"different"},{projectId,branch}],
    ];
    for(const [input,target] of inputs) {
      const {reviewChecks}=await importInspectionResponse(input,{...target,manifest});
      expect(reviewChecks.service).toBeUndefined();
    }
    const changed = structuredClone(manifest);
    changed.services[0].source = {type:"image",image:"new/source"};
    const replaced = await importInspectionResponse(source,{projectId,branch,manifest:changed});
    expect(replaced.reviewChecks.draftChecked).toBe(false);expect(replaced.reviewChecks.service).toBeUndefined();
    const noApp = {...source,selected:undefined,plan:{...source.plan,root:undefined,needsAppChoice:true}};
    const {reviewChecks}=await importInspectionResponse(noApp,{projectId,branch,manifest});
    expect(reviewChecks.draftChecked).toBe(false);expect(reviewChecks.service).toBeUndefined();
  });
});
