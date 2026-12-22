import { randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { ActionContext } from "@/lib/actions/core";
import type { Deployment, DeploymentStep, Revision } from "@/lib/domain/types";
import { tempDataDir } from "../_support/data-dir";

tempDataDir("zenith-reserved-env-", {fast:true});
process.env.ZENITH_SECRET_KEY = randomBytes(32).toString("base64");
const {runAction} = await import("@/lib/actions/core");
const {q, resetDb, readAudit} = await import("@/lib/db/store");
const {putSecret, listSecrets, readSecretValue, vaultRef} = await import("@/lib/secrets");
const {sandboxProvider} = await import("@/lib/providers/sandbox");
await import("@/lib/actions/defs");

const ws = "ws-reserved", when = "2026-01-01T00:00:00.000Z";
const ctx: ActionContext = {workspaceId:ws,actor:{type:"user",id:"user-test",name:"Test admin"}};
const key = "DATABASE_URL", oldValue = "synthetic-prior", proposed = "synthetic-proposed";
let pid:string, api:string, sibling:string, firstEnv:string, secondEnv:string;
const manifest = () => q.project(pid)!.workingManifest;
const service = (id:string) => manifest().services.find(s=>s.id===id)!;
const scope = () => ({...ctx,projectId:pid,environmentId:firstEnv});
async function created(action:string, input:unknown, field:string) {
  const x = await runAction(action,{...ctx,projectId:pid},input,{mode:"execute"});
  const data=x.result?.data;
  const value:unknown = data && typeof data==="object" && Object.hasOwn(data,field) ? Reflect.get(data,field) : undefined;
  if (!x.result?.ok || typeof value!=="string") throw new Error("Test setup failed: "+action);
  return value;
}
beforeAll(async()=>{
  resetDb({workspaces:[{id:ws,name:"Fixture",slug:"fixture",createdAt:when}]});
  pid=await created("project.create",{name:"Two environments"},"projectId");
  firstEnv=await created("env.create",{name:"preview-a",class:"sandbox"},"environmentId");
  secondEnv=await created("env.create",{name:"preview-b",class:"sandbox"},"environmentId");
  for(const name of ["api","other"]) {
    const r=await runAction("system.addService",scope(),{name,kind:"worker",image:"example.invalid/fixture:1"},{mode:"execute"});
    expect(r.result?.ok).toBe(true);
  }
  api=manifest().services.find(s=>s.name==="api")!.id;
  sibling=manifest().services.find(s=>s.name==="other")!.id;
  const original=vaultRef(pid,api,key), other=vaultRef(pid,sibling,key);
  putSecret(ws,original,oldValue,"Fixture"); putSecret(ws,other,"synthetic-sibling","Fixture");
  service(sibling).env=[{key,secretRef:other}];
});

async function refused(action:string,input:unknown,locator:string) {
  const preview=await runAction(action,scope(),input,{mode:"plan"});
  const result=await runAction(action,scope(),input,{mode:"execute"});
  expect(preview.plan?.blocked).toMatch(/environment-specific secret reference/i);
  expect(result.result).toMatchObject({ok:false,error:expect.stringMatching(/environment-specific secret reference/i)});
  expect(JSON.stringify([preview,result])).not.toContain(locator);
  expect(JSON.stringify([preview,result])).not.toContain(proposed);
}

describe("project actions cannot convert a reserved environment source into a shared secret",()=>{
  it.each(["envslot:v1", "vault-env:v1"])("preserves a %s declaration, both environments and the existing project values",async ns=>{
    const locator=ns==="envslot:v1" ? ns+"/"+[pid,api,key].join("/") : ns+"/"+[pid,firstEnv,api,key].join("/");
    service(api).env=[{key,secretRef:locator}];
    const current=JSON.stringify(manifest()), environments=JSON.stringify(q.environmentsOf(pid)), inventory=listSecrets(ws);
    const address={serviceId:api,key}, other=vaultRef(pid,sibling,key);
    await refused("system.setSecret",address,locator);
    await refused("system.setSecret",{...address,secretValue:proposed},locator);
    await refused("system.setSecret",{...address,secretRef:other,secretValue:proposed},locator);
    await refused("system.rotateSecret",{...address,secretValue:proposed},locator);
    await refused("system.rotateSecret",{...address,secretRef:other,secretValue:proposed},locator);
    await refused("system.removeSecret",address,locator);
    expect(JSON.stringify(manifest())).toBe(current);
    expect(JSON.stringify(q.environmentsOf(pid))).toBe(environments);
    expect(q.environmentsOf(pid).map(e=>e.id)).toEqual(expect.arrayContaining([firstEnv,secondEnv]));
    expect(listSecrets(ws)).toEqual(inventory);
    expect(readSecretValue(ws,vaultRef(pid,api,key))).toBe(oldValue);
    expect(readSecretValue(ws,other)).toBe("synthetic-sibling");
    expect(JSON.stringify(readAudit({projectId:pid}))).not.toContain(locator);
  });

  it.each(["envslot:v1/must-not-be-disclosed","  VAULT-ENV:malformed-private-locator"])("also rejects explicitly supplied reserved names before any store access",async locator=>{
    const current=JSON.stringify(manifest()),inventory=listSecrets(ws);
    await refused("system.setSecret",{serviceId:sibling,key:"NEW_KEY",secretRef:locator},locator);
    await refused("system.setSecret",{serviceId:sibling,key,secretRef:locator,secretValue:proposed},locator);
    await refused("system.rotateSecret",{secretRef:locator,secretValue:proposed},locator);
    expect(JSON.stringify(manifest())).toBe(current);expect(listSecrets(ws)).toEqual(inventory);
    expect(JSON.stringify(readAudit({projectId:pid}))).not.toContain(locator);
  });

  it("withholds the simulated release without exposing the locator in a journal or claiming external delivery",async()=>{
    const locator="vault-env:v1/"+[pid,secondEnv,api,key].join("/");
    service(api).env=[{key,secretRef:locator}];
    const revision:Revision={id:"fixture-revision",projectId:pid,number:1,manifest:structuredClone(manifest()),message:"test",author:ctx.actor,createdAt:when};
    const step:DeploymentStep={id:"fixture-step",seq:0,phase:"release",title:"Release",targetId:api,status:"running"};
    const deployment:Deployment & {estMs:Record<string,number>}={id:"fixture-run",projectId:pid,environmentId:firstEnv,revisionId:revision.id,status:"applying",steps:[step],outputs:[],
      changeSummary:"test",estCostDeltaUsd:0,actor:ctx.actor,createdAt:when,estMs:{[step.id]:0}};
    const log:string[]=[];
    await expect(sandboxProvider.executeStep({revision,deployment,step,env:q.environment(firstEnv)!,signal:new AbortController().signal,
      log:line=>{log.push(line);},output:()=>{throw new Error("Unexpected output");}})).rejects.toThrow("Sandbox cannot resolve environment-specific secret references. No secret was read.");
    expect(log.join(" ")).not.toMatch(/your secret manager|injected|replica 1\/1 started/);
    expect(log.join(" ")).not.toContain(locator);
  });
});
