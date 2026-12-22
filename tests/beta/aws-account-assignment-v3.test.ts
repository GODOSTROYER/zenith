/** Offline product and PGlite control stores; no AWS, provider credentials or deployment workflow. */
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { PlatformDb } from "@/lib/controlplane/types";
import type { AwsConnectionConfig, ProviderConnection } from "@/lib/credentials/types";
import { confirmsCustomerAwsIdentity } from "@/lib/connections/assignment-policy";
import { tempDataDir } from "../_support/data-dir";

tempDataDir("zenith-account-assignment-v3-", {fast:true});
const { ctx, seed, ready }=await import("../bridge/support");
const { openPlatformDb, repos }=await import("@/lib/controlplane/db");
const { db }=await import("@/lib/db/store");
const { getAction, runAction }=await import("@/lib/actions/core");
const { registerProvider }=await import("@/lib/providers/types");
const { awsProvider }=await import("@/lib/providers/aws/provider");
const { primeReadinessForTests, resetReadinessCache }=await import("@/lib/bridge/readiness");
const { setBridgeDepsForTests }=await import("@/lib/bridge/deps");
const { listConnections }=await import("@/lib/connections/service");
await import("@/lib/actions/defs/env");
const action=getAction("env.setConnection");
let sql: PlatformDb;
const provider=vi.fn(async()=>{throw new Error("Unused live provider");});
let counter=0;
const config=(region="us-east-1"):AwsConnectionConfig=>({provider:"aws",mode:"oidc_web_identity",accountId:"123456789012",region,
  observeRoleArn:"arn:aws:iam::123456789012:role/TestObserve",deployRoleArn:"arn:aws:iam::123456789012:role/TestDeploy"});
async function target(region="us-east-1") {
  const index=++counter, id="product-"+index,native="platform-"+index;
  const product={...db().connections[0], id, platformConnectionId:native, region,label:"Account "+index};
  db().connections.push(product);
  await repos.connections.create(sql,{id:native,workspaceId:ctx.workspaceId,legacyConnectionId:id,config:config(region),createdBy:ctx.actor.id});
  await repos.connections.recordVerification(sql,{workspaceId:ctx.workspaceId,id:native,ok:true});
  return {product, native, input:{environmentId:ctx.environmentId,connectionId:id}};
}
beforeAll(async()=>{sql=await openPlatformDb({kind:"pglite"});registerProvider(awsProvider);},100000);
beforeEach(()=>{seed("aws");vi.stubEnv("ZENITH_BETA_PROFILE","aws-private");vi.stubEnv("ZENITH_PLATFORM_BROKER_MEMORY","1");
  primeReadinessForTests(ready);setBridgeDepsForTests({connectionSql:async()=>sql,credentialBroker:provider,providerBroker:provider});provider.mockClear();});
afterEach(()=>{expect(provider).not.toHaveBeenCalled();setBridgeDepsForTests(null);resetReadinessCache();vi.unstubAllEnvs();});
afterAll(async()=>{await sql?.close();});

it("plans and explicitly assigns the second exact product/control pair, without modifying region or deploying",async()=>{
  const one=await target(),two=await target("ap-south-1"),env=db().environments[0],before=env.connectionId;
  const oldRegion=env.region;
  const denied=await runAction("env.setConnection",{...ctx,actor:{type:"user",id:"viewer",name:"Viewer"}},two.input,{mode:"execute"});
  expect(denied.result).toMatchObject({ok:false,error:expect.stringContaining("role_denied")});
  const listed=await listConnections(ctx);
  expect(listed.find(c=>c.id===one.native)?.assignmentIdentityConfirmed).toBe(true);
  expect(listed.find(c=>c.id===two.native)).toMatchObject({assignmentIdentityConfirmed:true,assignmentProductId:two.product.id});
  two.product.label = "AWS 123456789012 in Mumbai";
  const review=await action.plan(ctx,two.input);
  expect(JSON.stringify(review)).not.toContain("123456789012");expect(review.summary).toContain("•••• 9012");
  expect(review.blocked).toBeUndefined();expect(review.details.join(" ")).toContain("region stays "+oldRegion);
  expect(env.connectionId).toBe(before);
  expect((await action.execute(ctx,two.input)).ok).toBe(true);
  expect(env.connectionId).toBe(two.product.id);expect(env.region).toBe(oldRegion);expect(db().deployments).toEqual([]);
});
it("a native revocation after review refuses direct apply even while the mirrored product still looks healthy",async()=>{
  const {input,native,product}=await target(),before=db().environments[0].connectionId;
  expect((await action.plan(ctx,input)).blocked).toBeUndefined();
  await repos.connections.revoke(sql,ctx.workspaceId,native);
  expect(product.status).toBe("healthy");
  const reviewed=await action.plan(ctx,input), applied=await action.execute(ctx,input);
  expect(reviewed.blocked).toMatch(/cannot confirm an eligible AWS/i);expect(applied).toMatchObject({ok:false,error:reviewed.blocked});
  expect(db().environments[0].connectionId).toBe(before);
  const revoked=(await listConnections(ctx)).find(x=>x.id===native);
  expect(revoked?.assignmentIdentityConfirmed).toBe(false);expect(revoked?.assignmentProductId).toBeUndefined();
});
it("stored mismatch, missing platform verification, unavailable adapter/authority and wrong environment all fail closed",async()=>{
  const {input,native,product}=await target(),env=db().environments[0],before=env.connectionId;
  const check=async()=>expect(await action.execute(ctx,input)).toMatchObject({ok:false});
  db().connections.push({...product});await check();db().connections.pop();
  product.status="degraded";await check();product.status="healthy";
  product.region="ap-south-1";await check();product.region="us-east-1";
  product.platformConnectionId="does-not-exist";await check();product.platformConnectionId=native;
  const foreign={...product,id:"foreign-record",workspaceId:"other",label:"PRIVATE OTHER WORKSPACE LABEL"};db().connections.push(foreign);
  const refusal=await action.plan(ctx,{...input,connectionId:foreign.id});expect(refusal.blocked).toMatch(/not in this workspace/);
  expect(JSON.stringify(refusal)).not.toContain(foreign.label);
  expect(await action.execute({...ctx,environmentId:"different"},input)).toMatchObject({ok:false});
  primeReadinessForTests({...ready,ready:false});await check();primeReadinessForTests(ready);
  setBridgeDepsForTests({connectionSql:async()=>{throw new Error("fixture unavailable");},credentialBroker:provider,providerBroker:provider});
  await check();expect(env.connectionId).toBe(before);
});
it("the shared evidence guard refuses malformed or misbound identities without returning account identifiers", async()=>{
  const {product,native}=await target(),p=(await repos.connections.get(sql,ctx.workspaceId,native))!;
  expect(confirmsCustomerAwsIdentity(ctx.workspaceId,product,p)).toBe(true);
  const patches:Partial<ProviderConnection>[]=[{workspaceId:"other"}, {verifiedAt:"invalid"}, {status:"pending_verification"},
    {legacyConnectionId:"peer"}, {revokedAt:"2026-01-01"}, {config:{...config(),deployRoleArn:"arn:aws:iam::999999999999:role/Elsewhere"}},
    {config:{...config(),mode:"runner"}}, {config:{...config(),endpoint:"http://local.test"}},{config:{...config(),mode:"aws_assume_role"}},
    {config:{...config(),region:"us-gov-west-1"}}];
  for(const patch of patches) expect(confirmsCustomerAwsIdentity(ctx.workspaceId,product,{...p,...patch})).toBe(false);
  expect(confirmsCustomerAwsIdentity(ctx.workspaceId,product,{...p,config:{...config(),mode:"aws_assume_role",externalId:"fixture-public-identifier"}})).toBe(true);
});
