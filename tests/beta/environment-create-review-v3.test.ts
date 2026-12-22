/** Offline action dispatcher, product fixture and PGlite registry. No provider calls. */
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { AwsConnectionConfig } from "@/lib/credentials/types";
import type { ActionContext } from "@/lib/actions/core";
import type { PlatformDb } from "@/lib/controlplane/types";
import { tempDataDir } from "../_support/data-dir";

tempDataDir("zenith-env-create-v3-", { fast: true });
const { ctx, seed, ready }=await import("../bridge/support");
const { openPlatformDb, repos }=await import("@/lib/controlplane/db");
const { db }=await import("@/lib/db/store");
const { runAction }=await import("@/lib/actions/core");
const { registerProvider }=await import("@/lib/providers/types");
const { awsProvider }=await import("@/lib/providers/aws/provider");
const { sandboxProvider }=await import("@/lib/providers/sandbox/provider");
const { primeReadinessForTests, resetReadinessCache }=await import("@/lib/bridge/readiness");
const { setBridgeDepsForTests }=await import("@/lib/bridge/deps");
await import("@/lib/actions/defs/env");
let sql:PlatformDb;let serial=0;
const provider=vi.fn(async()=>{throw new Error("Unexpected provider call");});
const planned=async(input:unknown,scope=ctx)=>(await runAction("env.create",scope,input,{mode:"plan"})).plan!;
const apply=async(input:unknown,scope=ctx)=>(await runAction("env.create",scope,input,{mode:"execute"})).result!;
const asEditor:ActionContext={...ctx,actor:{type:"user",id:"editor",name:"Editor"}};
const input={reviewCreate:true as const,name:"Release Candidate!",class:"staging"};
async function customer(account="123456789012"){
  const n=++serial,id="p-"+n,native="n-"+n;
  const product={...db().connections[0],id, label:"Customer "+n,region:"ap-south-1",platformConnectionId:native};
  db().connections.push(product);
  const config:AwsConnectionConfig={provider:"aws",mode:"oidc_web_identity",accountId:account,region:product.region,observeRoleArn:"arn:aws:iam::"+account+":role/Observe",deployRoleArn:"arn:aws:iam::"+account+":role/Deploy"};
  await repos.connections.create(sql,{id:native,workspaceId:ctx.workspaceId,legacyConnectionId:id,config,createdBy:ctx.actor.id});
  await repos.connections.recordVerification(sql,{workspaceId:ctx.workspaceId,id:native,ok:true});
  return {id,native,product};
}
beforeAll(async()=>{sql=await openPlatformDb({kind:"pglite"});registerProvider(awsProvider);registerProvider(sandboxProvider);},120000);
beforeEach(()=>{seed("aws");vi.stubEnv("ZENITH_BETA_PROFILE","aws-private");vi.stubEnv("ZENITH_PLATFORM_BROKER_MEMORY","1");
  primeReadinessForTests(ready);setBridgeDepsForTests({connectionSql:async()=>sql,credentialBroker:provider,providerBroker:provider});provider.mockClear();});
afterEach(()=>{expect(provider).not.toHaveBeenCalled();expect(db().deployments).toEqual([]);setBridgeDepsForTests(null);resetReadinessCache();vi.unstubAllEnvs();});
afterAll(async()=>{await sql?.close();});
it("local review as an editor normalizes the name; repeated review is stable, plan and rejected confirm persist nothing, valid confirm creates once",async()=>{
  const before=db().environments.length, connections=db().connections.length;
  const p=await planned(input,asEditor);expect(p.blocked).toBeUndefined();
  const review=p.reviewedEnvironmentCreate!;expect(review).toMatchObject({name:"release-candidate",targetLabel:"Local sandbox · rehearsal only",region:"local",token:expect.stringMatching(/^[a-f0-9]{64}$/)});
  expect((await planned(input,asEditor)).reviewedEnvironmentCreate).toEqual(review);
  expect((await apply(input,asEditor)).ok).toBe(false);expect((await apply({...input,expectedCreateToken:"f".repeat(64)},asEditor)).ok).toBe(false);
  expect(db().environments).toHaveLength(before);expect(db().connections).toHaveLength(connections);
  const created=await apply({...input,expectedCreateToken:review.token},asEditor);
  expect(created).toMatchObject({ok:true,data:{name:"release-candidate"}});expect(db().environments).toHaveLength(before+1);expect(db().connections).toHaveLength(connections+1);
  expect((await apply({...input,expectedCreateToken:review.token},asEditor)).ok).toBe(false);expect(db().environments).toHaveLength(before+1);
});
it("a second operator's competing name forces fresh review rather than creating an unreviewed suffix",async()=>{
  const p=await planned(input);const token=p.reviewedEnvironmentCreate!.token;const before=db().environments.length;
  db().environments.push({...db().environments[0],id:"competitor",name:"release-candidate"});
  expect(await apply({...input,expectedCreateToken:token})).toMatchObject({ok:false});expect(db().environments).toHaveLength(before+1);
  const newReview=(await planned(input)).reviewedEnvironmentCreate!;
  expect(newReview.name).toBe("release-candidate-2");expect(newReview.token).not.toBe(token);
  expect(await apply({...input,expectedCreateToken:newReview.token})).toMatchObject({ok:true,data:{name:"release-candidate-2"}});
});
it("verified selected customer AWS is explicit, scoped and admin-only even for a legacy client, including safe exact displayed region and no credentials",async()=>{
  const t=await customer(),target={...input,reviewCreate:undefined,connectionId:t.id},before=db().environments.length;
  expect((await planned(target,asEditor)).blocked).toMatch(/admin/);
  expect((await planned(target,{...ctx,actor:{type:"user",id:"local",name:"Local fallback"}})).blocked).toMatch(/admin/);
  const p=await planned(target);expect(p.blocked).toBeUndefined();
  const r=p.reviewedEnvironmentCreate!;expect(r.targetLabel).toBe(t.product.label);expect(r.region).toBe("ap-south-1");
  expect(JSON.stringify(p)).not.toMatch(/arn:|123456789012/);expect((await apply(target)).ok).toBe(false);
  expect((await apply({...target,expectedCreateToken:r.token},asEditor)).ok).toBe(false);
  expect((await apply({...target,expectedCreateToken:r.token}, {...ctx,workspaceId:"wrong"})).ok).toBe(false);
  expect((await apply({...target,region:"us-east-1",expectedCreateToken:r.token})).ok).toBe(false);
  expect(await apply({...target,expectedCreateToken:r.token})).toMatchObject({ok:true,data:{name:"release-candidate"}});
  expect(db().environments).toHaveLength(before+1);expect(db().environments.at(-1)).toMatchObject({connectionId:t.id,region:"ap-south-1"});
});
it("refuses changed reviewed target records and native re-verification/revocation without writing",async()=>{
  const t=await customer(),target={...input,connectionId:t.id}, before=db().environments.length, token=(await planned(target)).reviewedEnvironmentCreate!.token;
  t.product.label="Changed account";expect((await apply({...target,expectedCreateToken:token})).ok).toBe(false);t.product.label="Customer "+serial;
  t.product.status="degraded";expect((await apply({...target,expectedCreateToken:token})).ok).toBe(false);t.product.status="healthy";
  await repos.connections.recordVerification(sql,{workspaceId:ctx.workspaceId,id:t.native,ok:false});
  expect((await apply({...target,expectedCreateToken:token})).ok).toBe(false);
  await repos.connections.recordVerification(sql,{workspaceId:ctx.workspaceId,id:t.native,ok:true});
  const next=(await planned(target)).reviewedEnvironmentCreate!;
  await repos.connections.revoke(sql,ctx.workspaceId,t.native);
  expect((await apply({...target,expectedCreateToken:next.token})).ok).toBe(false);
  expect(db().environments).toHaveLength(before);
});
it("unavailable/unknown/duplicate scopes, unavailable providers and both held beta modes never create",async()=>{
  const t=await customer(),base={...input,connectionId:t.id};
  for(const mode of ["fully_managed","zenith_managed"]){expect((await planned({...base,managementMode:mode})).blocked).toMatch(/managed deployment modes/i);expect((await apply({...base,managementMode:mode})).ok).toBe(false);}
  expect((await planned({...base,connectionId:"nope"})).blocked).toMatch(/available connection/);
  expect((await planned({...base,projectId:"other"})).blocked).toBeTruthy();
  expect((await planned(base,{...ctx,environmentId:"stale-context"})).blocked).toMatch(/context no longer belongs/);
  db().connections.push({...t.product});expect((await planned(base)).blocked).toMatch(/one available connection/);
  db().connections.pop();primeReadinessForTests({...ready,ready:false});
  expect((await planned(base)).blocked).toMatch(/not available/);
  expect(db().environments).toHaveLength(1);
});

it("matches the exact, safe display projection used in the desktop confirmation screenshot", async () => {
  const { emptyManifest } = await import("@/lib/domain/types");
  const { default: display } = await import("../redesign/fixtures/environment-create-reviewed-plan-v3.json");
  const project = db().projects.find(p => p.id === ctx.projectId)!;
  Object.assign(project, { name: "Studio", slug: "portfolio", workingManifest: emptyManifest() });
  db().environments[0].name = "launch-demo";
  const n = ++serial, id = "display-product-" + n, native = "display-native-" + n;
  db().connections.push({
    ...db().connections[0], id, label: "Second AWS", region: "us-east-1", platformConnectionId: native,
  });
  // This synthetic saved verification is local. The harness fails on any
  // provider/broker invocation, and the screenshot JSON never contains these IDs.
  const config: AwsConnectionConfig = {
    provider: "aws", mode: "oidc_web_identity", accountId: "000011112222", region: "us-east-1",
    observeRoleArn: "arn:aws:iam::000011112222:role/UnitObserve", deployRoleArn: "arn:aws:iam::000011112222:role/UnitDeploy",
  };
  await repos.connections.create(sql, { id: native, workspaceId: ctx.workspaceId, legacyConnectionId: id, config, createdBy: ctx.actor.id });
  await repos.connections.recordVerification(sql, { workspaceId: ctx.workspaceId, id: native, ok: true });
  const p = await planned({ reviewCreate: true, projectId: project.id, name: "Launch demo", class: "staging", connectionId: id });
  expect(p.blocked).toBeUndefined();
  const { reviewedEnvironmentCreate, ...visible } = p;
  expect(reviewedEnvironmentCreate).toMatchObject({ name: "launch-demo-2", targetLabel: "Second AWS", region: "us-east-1" });
  expect(visible).toEqual(display);
  expect(JSON.stringify(display)).not.toMatch(/000011112222|arn:aws|UnitObserve|UnitDeploy|display-native|display-product/);
  expect(db().environments).toHaveLength(1);
  expect(db().deployments).toHaveLength(0);
  expect(provider).not.toHaveBeenCalled();
});
