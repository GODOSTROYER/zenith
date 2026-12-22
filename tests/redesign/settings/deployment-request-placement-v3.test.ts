import {readFileSync} from "node:fs";
import {PGlite} from "@electric-sql/pglite";
import {describe,expect,it} from "vitest";
import type {CloudConnection,Deployment,RequestedDeploymentPlacement} from "@/lib/domain/types";
import {recordedDeploymentTarget,snapshotRequestedPlacement,workspaceDeploymentPlacement} from "@/lib/view/recorded-deployment-target";
import {tempDataDir} from "../../_support/data-dir";
tempDataDir("dash-placement-v3-",{fast:true});
const env={id:"qa",projectId:"project",deployedRevisionId:"rev-1",connectionId:"aws-a",region:"ap-south-1"};
const project={id:"project",workspaceId:"team"};
const revision={id:"rev-1",projectId:"project"};
const run={id:"d-one",projectId:"project",environmentId:"qa",revisionId:"rev-1"};
const aws:CloudConnection={id:"aws-a",workspaceId:"team",provider:"aws",label:"Memory 123456789012",region:"ap-south-1",status:"healthy",createdAt:"2026-05-01T10:00:00Z",grantedPermissions:["PRIVATE_ROLE"]};
const snapshot=()=>snapshotRequestedPlacement(run,"team",project,env,revision,[aws])!;
const d=(patch:Partial<Deployment>={}):Deployment=>({...run,status:"succeeded",steps:[],outputs:[],changeSummary:"Run",estCostDeltaUsd:0,createdAt:"2026-05-01T10:00:00Z",actor:{type:"user",id:"actor",name:"User"},requestedPlacement:snapshot(),...patch});
describe("recorded deployment target, not current placement",()=>{
 it("only captures exact project/environment/revision and single owned connection; stores no grants, full account or ARN",()=>{
  expect(snapshot()).toEqual({source:"request-v1",workspaceId:"team",projectId:"project",environmentId:"qa",revisionId:"rev-1",deploymentId:"d-one",targetRecordId:"aws-a",provider:"aws",label:"Memory •••• 9012",region:"ap-south-1"});
  for(const candidate of [snapshotRequestedPlacement(run,"other",project,env,revision,[aws]),snapshotRequestedPlacement(run,"team",project,env,{...revision,projectId:"other"},[aws]),
   snapshotRequestedPlacement(run,"team",project,env,revision,[aws,aws]),snapshotRequestedPlacement(run,"team",project,env,revision,[{...aws,workspaceId:"other"}])])expect(candidate).toBeUndefined();
 });
 it("an exact saved run keeps its old requested target after changing the mutable target/region; never fills a missing receipt",()=>{
  expect(recordedDeploymentTarget({...env,connectionId:"b",region:"us-east-1"} as typeof env,d(),"team")).toMatchObject({state:"recorded",label:"Memory •••• 9012",region:"ap-south-1"});
  for(const changed of [d({requestedPlacement:undefined}),d({projectId:"other"}),d({environmentId:"other"}),d({revisionId:"next"}),
   d({status:"failed"}),d({requestedPlacement:{...snapshot(),workspaceId:"other"}})])expect(recordedDeploymentTarget(env,changed,"team")).toEqual({state:"unavailable"});
 });
 it("a newer failed attempt doesn't overwrite a distinct, uniquely matched prior successful run; unrelated rows and duplicate historical successes cannot establish a target",()=>{
  const later=d({id:"failed",status:"failed",revisionId:"rev-2",createdAt:"2026-05-02T00:00:00Z",requestedPlacement:undefined});
  const foreign=d({projectId:"other",changeSummary:"FOREIGN",createdAt:"2026-07-10T00:00:00Z"});
  const from=workspaceDeploymentPlacement("team",[env],[d(),later,foreign]);
  expect(from.deployments).toEqual([later]); expect(from.recordedPlacements.qa).toEqual(snapshot());
  expect(recordedDeploymentTarget(env,later,"team",from.recordedPlacements.qa).state).toBe("recorded");
  expect(workspaceDeploymentPlacement("team",[env],[d(),d({id:"twice",requestedPlacement:undefined}),later]).recordedPlacements).toEqual({});
  const second=d({id:"d-two",createdAt:"2026-05-03T00:00:00Z",requestedPlacement:{...snapshot(),deploymentId:"d-two"}});
  const ambiguous=workspaceDeploymentPlacement("team",[env],[d(),second]);
  expect(ambiguous.deployments[0].requestedPlacement?.deploymentId).toBe("d-two"); // known exact run, not authoritative current target
  expect(recordedDeploymentTarget(env,ambiguous.deployments[0],"team",ambiguous.recordedPlacements.qa??null)).toEqual({state:"unavailable"});
  const bad=d({requestedPlacement:{...snapshot(),workspaceId:"other",label:"PRIVATE_AGENT"}});
  expect(JSON.stringify(workspaceDeploymentPlacement("team",[env],[bad]))).not.toMatch(/PRIVATE_AGENT|123456789012|PRIVATE_ROLE/);
  const extra=d({requestedPlacement:{...snapshot(),roleArn:"PRIVATE_AGENT"} as RequestedDeploymentPlacement});
  expect(JSON.stringify(workspaceDeploymentPlacement("team",[env],[extra]))).not.toMatch(/PRIVATE_AGENT|roleArn/);
 });
 it("round-trips a real product-registry encoded row through the shipping deployment DDL and isolated PGlite JSONB; legacy absence stays absent",async()=>{
  const {toRow}=await import("@/lib/db/postgres-store");
  const {adapterFor}=await import("@/lib/db/pg/registry");
  const sql=new PGlite();
  try{
   const ddl=readFileSync("supabase/migrations/0001_system_of_record.sql","utf8").match(/create table if not exists public\.deployments\s*\([\s\S]+?\n\);/i)![0];
   await sql.exec(ddl);
   const encode=(value:Deployment)=>toRow("deployments",value,"team");
   for(const sample of [d(),d({id:"legacy",requestedPlacement:undefined})]){
    const r=encode(sample);const columns=Object.keys(r);
    await sql.query(`INSERT INTO public.deployments (${columns.join(",")}) VALUES (${columns.map((c,i)=>"$"+(i+1)+(c==="data"?"::jsonb":"")).join(",")})`,columns.map(c=>c==="data"?JSON.stringify(r[c]):r[c]));
   }
   const rows=await sql.query<import("@/lib/db/pg/registry").PgRow>("SELECT * FROM public.deployments ORDER BY id");
   const values=rows.rows.map(row=>adapterFor("deployments").hydrate(row) as Deployment);
   expect(values[0].requestedPlacement).toEqual(snapshot());expect(values[1].requestedPlacement).toBeUndefined();
  }finally{await sql.close();}
 },30000);
});
