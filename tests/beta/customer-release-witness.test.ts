/** No cloud clients: real 0040 in an in-memory PostgreSQL-compatible SQL engine. */
import {beforeAll,afterAll,beforeEach,afterEach,describe,expect,it} from "vitest";
import {PGlite} from "@electric-sql/pglite";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import type {Sql} from "@/lib/controlplane/types";
import {seedSyntheticCustomerReview} from "../_support/customer-release-fixtures";
import {matchesAwsVerificationMirror} from "@/lib/controlplane/db/repos/aws-verification-mirror";
import {readCustomerReleaseWitness} from "@/lib/beta/customer-release-witness";
let db:PGlite;
const scope={workspaceId:"team",projectId:"project",environmentId:"env"};
const region="ap-south-1",account="333333333333",native="native";
const role=(name:string)=>`arn:aws:iam::${account}:role/${name}`;
const original={provider:"aws",mode:"aws_assume_role",accountId:account,region,externalId:"synthetic-audience",
  observeRoleArn:role("Observer"),deployRoleArn:role("Deployer"),codeBuildRoleArn:role("Builder"),secretWriterRoleArn:role("Writer")};
const q:Pick<Sql,"query">={query:async<T>(query:string,args:readonly unknown[]=[])=> (await db.query<T>(query,[...args])).rows};
const migration=()=>readFileSync(join(process.cwd(),"supabase/migrations/0040_beta_customer_target_authority.sql"),"utf8");
const patch=(s:string,args:unknown[]=[])=>db.query(s,args);
const read=()=>readCustomerReleaseWitness(q,scope);
beforeAll(async()=>{
  db=new PGlite();await db.exec(`create role anon;create role authenticated;create role service_role;create schema platform;
    create table public.projects(id text,workspace_id text);
    create table public.environments(id text,workspace_id text,project_id text,connection_id text,data jsonb);
    create table public.connections(id text primary key,workspace_id text,provider text,status text,data jsonb,version bigint not null default 1);
    create table platform.provider_connections(id text primary key,workspace_id text,provider text,mode text,config jsonb,status text,verified_at timestamptz,revoked_at timestamptz,legacy_connection_id text,created_by text not null default 'actor');`);
  await db.exec(migration());
},60000);
afterAll(async()=>{await db?.close();});
beforeEach(async()=>{await db.exec("begin");});
afterEach(async()=>{await db.exec("rollback");});
async function setup(config:Record<string,unknown>={...original}){
  await patch("insert into public.projects values('project','team')");
  await patch("insert into public.environments values('env','team','project','mirror',$1::jsonb)",[JSON.stringify({region,managementMode:"zenith_managed",target:{provider:"aws",region}})]);
  await patch("insert into public.connections values('mirror','team','aws','healthy',$1::jsonb)",[JSON.stringify({region,platformConnectionId:native})]);
  await patch("insert into platform.provider_connections values('native','team','aws',$1,$2::jsonb,'verified',clock_timestamp()-interval '1 minute',null,'mirror')",[config.mode,JSON.stringify(config)]);
  await patch("insert into zenith_beta_customer.profile values(true,1,'active','111111111111','222222222222',$1,now()-interval '1 hour',now()+interval '1 hour')",[region]);
  await patch(`insert into zenith_beta_customer.assignment select 'team','project','env',1,1,'active','mirror','native',$1,
    zenith_beta_customer.native_stamp('team','mirror','native',n.verified_at,n.config),repeat('a',64),now()-interval '1 hour',now()+interval '1 hour'
    from platform.provider_connections n where n.workspace_id='team' and n.id='native'`,[account]);
}
describe("customer private release witness, no dispatch",()=>{
  it("installs empty, exposes no caller SQL rights and does not guess from an AWS connection",async()=>{
    expect(await read()).toBeNull();
    for(const name of ["anon","authenticated","service_role"]){
      const r=await patch(`select has_schema_privilege($1,'zenith_beta_customer','USAGE') as schema_access,
        has_table_privilege($1,'zenith_beta_customer.assignment','INSERT') as write_access,
        has_table_privilege($1,'zenith_beta_customer.assignment','SELECT') as read_access,
        has_function_privilege($1,'zenith_beta_customer.read_witness(text,text,text)','EXECUTE') as function_access`,[name]);
      expect(r.rows).toEqual([{schema_access:false,write_access:false,read_access:false,function_access:false}]);
      await patch("set local role "+name); try{expect(await read()).toBeNull();} finally{await patch("reset role");}
    }
  });
  it("accepts the shared synthetic migration fixture only with its exact durable product records",async()=>{
    const f={scope,productId:"fixture-mirror",nativeId:"fixture-platform",region,accountId:account};
    await seedSyntheticCustomerReview(db,f);expect(await read()).toBeNull();
    await patch("insert into public.projects values($1,$2)",[scope.projectId,scope.workspaceId]);
    await patch("insert into public.environments values($1,$2,$3,$4,$5::jsonb)",[scope.environmentId,scope.workspaceId,scope.projectId,f.productId,JSON.stringify({region,managementMode:"zenith_managed",target:{provider:"aws",region}})]);
    await patch("insert into public.connections values($1,$2,'aws','healthy',$3::jsonb,1)",[f.productId,scope.workspaceId,JSON.stringify({region,platformConnectionId:f.nativeId})]);
    expect(await read()).toMatchObject({target:{connectionId:f.nativeId,accountId:account},dispatchEnabled:false});
    await expect(seedSyntheticCustomerReview({} as PGlite,f)).rejects.toThrow("test engine");
  });
  it("keeps one original product row under lock: wrong workspace, region, duplicate, modified version and revocation cannot verify",async()=>{
    await setup();const mirror={id:"mirror",region,version:1};
    const check=(m=mirror)=>matchesAwsVerificationMirror(q,scope.workspaceId,native,m,true);
    expect(await check()).toBe(true);
    expect(await matchesAwsVerificationMirror(q,"other",native,mirror)).toBe(false);
    expect(await check({...mirror,region:"us-west-2"})).toBe(false);
    expect(await check({...mirror,version:0})).toBe(false);
    await patch("insert into public.connections select 'duplicate',workspace_id,provider,status,data,version from public.connections");
    expect(await check()).toBe(false);
    await patch("delete from public.connections where id='duplicate'");
    await patch("update public.connections set version=2");
    expect(await check()).toBe(false);
    expect(await check({...mirror,version:2})).toBe(true);
    await patch(`update public.connections set data=data||'{"revokedAt":"today"}'::jsonb`);
    expect(await check({...mirror,version:2})).toBe(false);
  });
  it("reapplying the migration keeps the existing reviewed binding, version and closed tenant privileges",async()=>{
    await setup();const original=await read();expect(original).not.toBeNull();
    await db.exec(migration());expect(await read()).toEqual(original);
    expect((await patch("select count(*)::int as total from zenith_beta_customer.assignment")).rows).toEqual([{total:1}]);
    await patch("set local role authenticated");try{expect(await read()).toBeNull();}finally{await patch("reset role");}
  });
  it("returns one stable non-dispatchable target, without raw role or trust values, for each permitted keyless mode",async()=>{
    await setup();const result=await read();expect(result).toMatchObject({target:{kind:"customer-owned",...scope,connectionId:native,region,accountId:account,bindingVersion:1},dispatchEnabled:false,digest:expect.stringMatching(/^[a-f0-9]{64}$/)});
    expect(await read()).toEqual(result);expect(JSON.stringify(result)).not.toMatch(/arn:|synthetic-audience|roleArn|operatorReceipt/);
    expect(await readCustomerReleaseWitness(q,{...scope,workspaceId:"different"})).toBeNull();
    await patch("update platform.provider_connections set mode='oidc_web_identity',config=(config-'externalId')||'{\"mode\":\"oidc_web_identity\"}'::jsonb");
    expect(await read()).toBeNull(); // old operator approval cannot follow a rotated trust mode.
    await patch(`update zenith_beta_customer.assignment set native_stamp=(select zenith_beta_customer.native_stamp('team','mirror','native',verified_at,config) from platform.provider_connections),version=2`);
    expect((await read())?.target.bindingVersion).toBe(2);expect((await read())?.digest).not.toBe(result?.digest);
  });
  it.each(["native-revoked","mirror-revoked","duplicate","wrong-env-mode","wrong-region","stale-generation","operator-revoked","expired","rotated-build","tenant-mismatch","reserved-account","wrong-provider","missing-target","future-review","changed-verified-at"] as const)("holds when %s changes after review",async scenario=>{
    await setup();expect(await read()).not.toBeNull();
    const sql={
      "native-revoked":"update platform.provider_connections set revoked_at=now()","mirror-revoked":"update public.connections set data=data||'{\"revokedAt\":\"then\"}'::jsonb",
      duplicate:"insert into public.connections select 'duplicate',workspace_id,provider,status,data from public.connections",
      "wrong-env-mode":"update public.environments set data=data||'{\"managementMode\":\"fully_managed\"}'::jsonb",
      "wrong-region":"update public.environments set data=data||'{\"region\":\"us-east-1\"}'::jsonb",
      "stale-generation":"update zenith_beta_customer.profile set version=2","operator-revoked":"update zenith_beta_customer.assignment set version=2,status='revoked'",
      expired:"update zenith_beta_customer.assignment set version=2,valid_until=now()-interval '1 second'",
      "rotated-build":"update platform.provider_connections set config=jsonb_set(config,'{codeBuildRoleArn}',to_jsonb('arn:aws:iam::333333333333:role/Builder2'::text))",
      "tenant-mismatch":"update platform.provider_connections set workspace_id='other'",
      "reserved-account":"update zenith_beta_customer.assignment set version=2,account_id='222222222222'",
      "wrong-provider":"update platform.provider_connections set provider='zenith'","missing-target":"update public.environments set data=data-'target'",
      "future-review":"update zenith_beta_customer.assignment set version=2,valid_from=now()+interval '5 minute'",
      "changed-verified-at":"update platform.provider_connections set verified_at=clock_timestamp()"
    };
    await patch(sql[scenario]);expect(await read()).toBeNull();
  });
  it.each(["overlap","no-builder","foreign-role","endpoint","missing-external"] as const)("cannot authorize malformed %s native role facts even with a credential-matching digest",async scenario=>{
    const bad:Record<string,unknown>={...original};if(scenario==="overlap")bad.codeBuildRoleArn=role("folder/OBSERVER");
    if(scenario==="no-builder")delete bad.codeBuildRoleArn;if(scenario==="foreign-role")bad.deployRoleArn="arn:aws:iam::444444444444:role/Deployer";
    if(scenario==="endpoint")bad.endpoint="https://example.invalid";if(scenario==="missing-external")delete bad.externalId;
    await setup(bad);expect(await read()).toBeNull();
  });
  it("refuses stale writes, restoration after revocation and deleting prior authority",async()=>{
    await setup();
    for(const command of ["update zenith_beta_customer.assignment set version=1","delete from zenith_beta_customer.assignment","truncate zenith_beta_customer.assignment"]){
      await db.exec("savepoint negative");await expect(patch(command)).rejects.toThrow();await db.exec("rollback to savepoint negative");
    }
    await patch("update zenith_beta_customer.assignment set status='revoked',version=2");
    await expect(patch("update zenith_beta_customer.assignment set status='active',version=3")).rejects.toThrow();
  });
});
