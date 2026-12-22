import {describe,it,expect} from "vitest";
import {Manifest} from "@/lib/domain/types";
import {importInspectionResponse} from "@/lib/sources/github/import-inspection";
import {githubImportIdentity} from "@/lib/sources/github/import-identity";
import {draftImportServiceId} from "@/lib/view/import-configuration";
import type {BuildCandidate,SourceInspection} from "@/lib/sources/github/inspect";

const projectId="project-alpha",branch="main",bindingId="installed",root="apps/web";
const sha="f".repeat(40), digest="a".repeat(64);
const candidate:BuildCandidate={root,strategy:"dockerfile",dockerfile:root+"/Dockerfile",needsDockerfile:false,note:"PRIVATE_NOTE",confidence:"high"};
const source:SourceInspection={
  owner:"fixture",repo:"web",repositoryId:9,viaBinding:true,bindingId,bindingVersion:3,commitSha:sha,selected:candidate,candidates:[candidate],
  monorepo:true,truncated:false,execution:"static_only",unknowns:[],
  buildSource:{repo:"fixture/web",ref:sha,dockerfile:candidate.dockerfile!,contextDir:"",contextDigest:digest},
  plan:{root,apps:[],multiApp:false,needsAppChoice:false,services:[
    {name:"frontend",kind:"web",root,port:8080,healthPath:"/healthz",confidence:"high"},
    {name:"background",kind:"worker",root,port:7327,healthPath:"/PRIVATE_JOB_ROUTE",confidence:"low"},
    {name:"sibling",kind:"web",root:"apps/other",port:7227,healthPath:"/PRIVATE_SIBLING_ROUTE",confidence:"low"},
  ],datastores:[],envVars:[],builds:[],migrations:[],risks:[],unknowns:[]},
};
const id=await draftImportServiceId(githubImportIdentity(projectId,bindingId,branch,root));
const manifest=Manifest.parse({version:1,services:[
  {id,name:"frontend",kind:"web",source:{type:"git",repo:"https://github.com/fixture/web",ref:sha,dockerfile:candidate.dockerfile,contextDir:"",contextDigest:digest},port:4100,healthPath:"/ready",env:[]},
  {id:"other",name:"sibling",kind:"web",source:{type:"image",image:"other"},port:4999,healthPath:"/PRIVATE_OTHER_DRAFT",env:[]},
]});
const read=(input:SourceInspection=source,draft=manifest)=>importInspectionResponse(input,{projectId,branch,manifest:draft});
describe("selected import runtime projection, no deployment or live checks",()=>{
  it("distinguishes selected detected and exact saved values; excludes worker/sibling and raw fields",async()=>{
    const result=await read(),p=result.runtimePreview;
    expect(p).toEqual({draftState:"existing",detected:{port:8080,healthPath:"/healthz",hasHealthPath:true},draft:{port:4100,healthPath:"/ready",hasHealthPath:true}});
    expect(JSON.stringify(p)).not.toMatch(/7327|7227|4999|PRIVATE_/);
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE_|7227|4999/);
    expect(result.plan.services.map(s=>s.name)).toEqual(["frontend","background"]);
    const dirty=structuredClone(manifest);dirty.services[0].healthPath="/PRIVATE_CUSTOM_ROUTE";
    const inspected=structuredClone(source);inspected.plan.services[0].healthPath="/PRIVATE_OTHER_ROUTE";
    const custom=await read(inspected,dirty);
    expect(custom.runtimePreview.draft).toEqual({port:4100,hasHealthPath:true});
    expect(custom.runtimePreview.detected).toEqual({port:8080,hasHealthPath:true});
    expect(JSON.stringify(custom)).not.toMatch(/PRIVATE_/);
  });
  it("withholds invalid paths and ports rather than echoing URLs, query strings, or private route names",async()=>{
    for(const path of ["/check?key=PRIVATE_QUERY","https://fixture.invalid/PRIVATE_URL","//service/PRIVATE_PATH"]){
      const input=structuredClone(source);input.plan.services[0].healthPath=path;input.plan.services[0].port=65536;
      const res=await read(input);
      expect(res.runtimePreview.detected).toEqual({hasHealthPath:false});
      expect(JSON.stringify(res)).not.toMatch(/PRIVATE_|fixture\.invalid|65536/);
      expect(res.plan.services.find(s=>s.name==="frontend")?.healthPath).toBeUndefined();
    }
  });
  it("changes from new to unverified instead of reusing replaced pins; worker-only and ambiguous web are not selected",async()=>{
    const empty=Manifest.parse({version:1});
    const fresh=await read(source,empty);
    expect(fresh.runtimePreview).toEqual({draftState:"new",detected:{port:8080,healthPath:"/healthz",hasHealthPath:true}});
    const changed=structuredClone(manifest);
    if(changed.services[0].source.type!=="git") throw new Error("bad test fixture");
    changed.services[0].source.ref="b".repeat(40);
    const mismatch=await read(source,changed);
    expect(mismatch.runtimePreview).toEqual({draftState:"unknown",reason:"staged-source-changed",detected:{port:8080,healthPath:"/healthz",hasHealthPath:true}});
    expect(JSON.stringify(mismatch.runtimePreview)).not.toMatch(/4100|\/ready/);
    for(const services of [source.plan.services.filter(s=>s.kind==="worker"),[...source.plan.services,{...source.plan.services[0],name:"ambiguous"}]]){
      const input={...source,plan:{...source.plan,services}};
      expect((await read(input)).runtimePreview).toEqual({draftState:"unknown"});
    }
    expect((await read({...source,viaBinding:false})).runtimePreview).toEqual({draftState:"unknown"});
    const missing=(await read({...source,buildSource:undefined})).runtimePreview;
    expect(missing.draftState).toBe("unknown"); expect(missing.reason).toBeUndefined(); expect(missing.draft).toBeUndefined();
  });
});
