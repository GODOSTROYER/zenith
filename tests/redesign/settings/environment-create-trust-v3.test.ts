import {describe,expect,it,vi} from "vitest";
import {environmentCreateTargets,LOCAL_REHEARSAL_TARGET} from "@/lib/view/environment-create-targets";
import {expectsCreateReview,reviewedCreateInput} from "@/lib/view/environment-create-review";
import {applyStep,toPreview} from "@/components/canvas/use-staged-edit";
import type {ActionPlan} from "@/lib/actions/core";
import type {CloudConnection} from "@/lib/domain/types";
const conn:CloudConnection={id:"record",workspaceId:"team",provider:"aws",label:"a 123456789012",status:"healthy",region:"us-east-1",
 platformConnectionId:"native",grantedPermissions:[],createdAt:"2026-01-10T12:00:00Z"};
const canonical={id:"native",productId:"record",status:"verified",eligible:true,accountSuffix:"9012",region:"us-east-1",verifiedAt:"2026-01-12T12:00:00Z"};
const input={workspaceId:"team",projectId:"pr",role:"admin" as const,awsOnly:true,loaded:true,providers:[{id:"aws",availability:"available" as const,displayName:"AWS",regions:[]},{id:"sandbox",availability:"available" as const,displayName:"Sandbox",regions:[]}],
 connections:[conn],views:[canonical]};
describe("local rehearsal and exact reviewed target",()=>{
 it("always represents local rehearsal separately from AWS and never exposes raw aliases, identities or foreign rows",()=>{
   const rows=environmentCreateTargets({...input,connections:[{...conn,id:"foreign",workspaceId:"other",label:"Other tenant private"},conn]});
   expect(rows.map(r=>r.id)).toEqual([LOCAL_REHEARSAL_TARGET,"record"]);
   expect(rows[0]).toMatchObject({selectable:true,kind:"sandbox"});expect(rows[1]).toMatchObject({selectable:true,label:"a •••• 9012",region:"us-east-1"});
   expect(JSON.stringify(rows)).not.toMatch(/123456789012|Other tenant private/);
 });
 it("fails closed for unavailable native identity, inverse mismatch, duplicate record, revoked status or preview adapter",()=>{
   const variants=[{views:[]},{views:[{...canonical,productId:"other"}]},{providers:[{id:"aws",availability:"preview" as const,displayName:"AWS",regions:[]}]},
     {views:[{...canonical,region:"us-west-2"}]},{connections:[conn,conn]},{connections:[{...conn,revokedAt:"2026-01-20T00:00:00Z"}]},
     {role:"editor" as const},{loaded:false}];
   for(const d of variants)expect(environmentCreateTargets({...input,...d}).find(r=>r.id==="record")?.selectable).toBe(false);
 });
 it("rejects ambiguous/disabled locally persisted sandbox; no fallback to any cloud",()=>{
   const s={...conn,id:"s",provider:"sandbox" as const,label:"Sandbox",region:"local"};
   for(const connections of [[s,{...s,id:"s2"}],[{...s,status:"degraded" as const}]])
     expect(environmentCreateTargets({...input,connections})[0].selectable).toBe(false);
   expect(environmentCreateTargets({...input,workspaceId:undefined}).every(r=>!r.selectable)).toBe(true);
   expect(environmentCreateTargets({...input,providers:[]})[0].selectable).toBe(false);
 });
 it("ties a picker observation to a specific region, native proof and project",()=>{
   const first=environmentCreateTargets(input)[1];
   for(const changed of [{...input,projectId:"pr2"},{...input,connections:[{...conn,label:"New"}]},{...input,views:[{...canonical,verifiedAt:"2026-02-01T00:00:00Z"}]}])
    expect(environmentCreateTargets(changed)[1].observation).not.toEqual(first.observation);
 });
 it("passes only the server preview token into confirmed env.create, including the separate guided form flow",async()=>{
   const plan:ActionPlan={summary:"Preview",risk:"low",costDeltaUsd:0,requiresApproval:false,warnings:[],details:[],
     reviewedEnvironmentCreate:{name:"qa-2",token:"fixture-plan",targetLabel:"Local sandbox",region:"local"}};
   const data={name:"qa",reviewCreate:true};
   expect(expectsCreateReview("env.create",data)).toBe(true);expect(expectsCreateReview("env.update",data)).toBe(false);
   expect(reviewedCreateInput("env.update",data,plan)).toBe(data);
   const runner={planAction:vi.fn(),executeAction:vi.fn(async()=>({ok:true,summary:"Saved"}))};
   expect((await applyStep(runner,"env.create",{input:data,scope:{projectId:"pr"},idempotencyKey:"fixture"},toPreview(plan))).at).toBe("applied");
   expect(runner.executeAction).toHaveBeenCalledWith("env.create",{input:{...data,expectedCreateToken:"fixture-plan"},scope:{projectId:"pr"},idempotencyKey:"env-create-fixture-plan"});
   expect(data).not.toHaveProperty("expectedCreateToken");
 });
});
