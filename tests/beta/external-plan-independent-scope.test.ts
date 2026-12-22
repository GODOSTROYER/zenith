/**
 * A deliberately incomplete private installation: full real product schema and native
 * membership/project/environment joins on disposable local PostgreSQL (PGlite). No driver,
 * hosted endpoint, credentials or source enrollment exists. This suite cannot prove reachability.
 */
import {readFile} from 'node:fs/promises';
import {NextRequest} from 'next/server';
import * as api from '@/app/api/projects/[id]/external-connection-plan/route';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {createPlatformDbHandle,openPgliteDriver,type PlatformDbHandle} from '@/lib/controlplane/db/executor';
import type {Sql} from '@/lib/controlplane/types';
import {reviewExternalConnectionPlan,confirmExternalConnectionPlan,type ExternalConnectionPlanInput} from '@/lib/beta/external-connections/plans';

const base:ExternalConnectionPlanInput={projectId:'p-a',environmentId:'e-a',serviceId:'api',intent:'attach-existing',profile:'mysql'};
const owner={actorId:'a',workspaceId:'w-a'}, canary='private-fixture-only-not-for-catalog';
const statements:string[]=[],io=vi.fn(()=>{throw new Error('External plan contacted a remote service');});
let db:PlatformDbHandle, checked:Sql;
function audit(handle:Sql):Sql {
  return {query<T>(stmt:string,params?:readonly unknown[]):Promise<T[]>{statements.push(stmt);return handle.query<T>(stmt,params);},
    tx<T>(fn:(sql:Sql)=>Promise<T>):Promise<T>{return handle.tx(tx=>fn(audit(tx)));}};
}
beforeAll(async()=>{
  db=createPlatformDbHandle(await openPgliteDriver());
  await db.exec('create role anon; create role authenticated; create role service_role;');
  await db.exec(await readFile('supabase/migrations/0001_system_of_record.sql','utf8'));checked=audit(db);
  const m=(count:number)=>JSON.stringify({privateSentinel:canary,workingManifest:{services:Array.from({length:count},()=>({id:'api',name:'Orders API',kind:'web'}))}});
  for(const [w,p,e,count] of [['w-a','p-a','e-a',1],['w-b','p-b','e-b',1],['w-a','p-a-duplicate','e-dup',2]] as const){
    await db.query("insert into public.projects(id,workspace_id,slug,name,data) values ($1,$2,$3,'Same name',$4::text::jsonb)",[p,w,p,m(count)]);
    await db.query("insert into public.environments(id,workspace_id,project_id,class,data) values ($1,$2,$3,'staging',$4::text::jsonb)",[e,w,p,JSON.stringify({name:'Staging',privateSentinel:canary})]);
  }
  await db.exec("insert into public.members(id,workspace_id,role) values ('a','w-a','admin'),('v','w-a','viewer'),('ed','w-a','editor'),('revocable','w-a','admin'),('b','w-b','admin');");
},60_000);
afterAll(async()=>{await db?.close();});beforeEach(()=>{statements.length=0;io.mockClear();vi.stubGlobal('fetch',io);});
afterEach(()=>{
  expect(io).not.toHaveBeenCalled();
  for(const statement of statements){expect(statement.trim().toLowerCase()).toMatch(/^select\s/u);expect(statement).not.toMatch(/\b(?:insert|update|delete|merge|truncate|call)\b/iu);expect(statement).not.toMatch(/\b(?:secrets|credentials|execution_requests)\b/iu);}
  vi.unstubAllGlobals();vi.unstubAllEnvs();
});
describe('external connection plans do not confuse catalog metadata, tenant or connector authority',()=>{
  it('distinguishes unsupported attached services, unavailable provisioning, and native candidates missing source evidence',async()=>{
    for(const [profile,expected] of [['mysql','catalog-only'],['postgres-transaction-pooler','catalog-only'],['redis-valkey','catalog-only'],['supabase-auth','needs-review'],['postgres-direct','needs-review'],['postgres-session-pooler','needs-review']] as const){
      const value=await reviewExternalConnectionPlan(checked,owner,{...base,profile});
      expect(value).toMatchObject({ok:true,status:expected,planningOnly:true,effect:'none',review:null,recheckBy:null});
      expect(JSON.stringify(value)).not.toContain(canary);expect(JSON.stringify(value)).not.toMatch(/credential saved|connection verified|deployment started/i);
    }
    expect(await reviewExternalConnectionPlan(checked,owner,{...base,intent:'provision-new',profile:'postgres-direct'})).toMatchObject({ok:true,effect:'none',status:'provision-not-offered',review:null});
  });
  it('never substitutes the first matching service name or credential from another tenant; unprivileged and unknown scopes look identical',async()=>{
    const cases=[
      [{actorId:'b',workspaceId:'w-a'},base],[{actorId:'v',workspaceId:'w-a'},base],[{actorId:'ed',workspaceId:'w-a'},base],
      [owner,{...base,environmentId:'e-b'}],[owner,{...base,projectId:'p-b',environmentId:'e-b'}],[owner,{...base,serviceId:'missing'}],
      [owner,{...base,projectId:'p-a-duplicate',environmentId:'e-dup'}],
    ] as const;
    for(const [who,q] of cases)expect(await reviewExternalConnectionPlan(checked,who,q)).toEqual({ok:false,code:'not_authorized'});
  });
  it('revalidates membership for a repeat review and confirmation, while an unavailable record never earns a confirmation digest',async()=>{
    const who={workspaceId:owner.workspaceId,actorId:'revocable'},q:ExternalConnectionPlanInput={...base,profile:'supabase-auth'};
    expect(await reviewExternalConnectionPlan(checked,who,q)).toMatchObject({ok:true,status:'needs-review',review:null});
    expect(await confirmExternalConnectionPlan(checked,who,{...q,expectedReview:'a'.repeat(64)})).toEqual({ok:false,code:'stale_review'});
    await db.query("update public.members set role='viewer',version=version+1 where workspace_id=$1 and id=$2",[who.workspaceId,who.actorId]);
    expect(await reviewExternalConnectionPlan(checked,who,q)).toEqual({ok:false,code:'not_authorized'});
    expect(await confirmExternalConnectionPlan(checked,who,{...q,expectedReview:'a'.repeat(64)})).toEqual({ok:false,code:'not_authorized'});
  });
  it('keeps the real HTTP entry read-only, unavailable outside private intake and off-limits to cross-site or agent requests',async()=>{
    const origin='https://workspace.fixture.invalid',ctx={params:Promise.resolve({id:base.projectId})};
    const url=origin+'/api/projects/'+base.projectId+'/external-connection-plan?'+new URLSearchParams({
      environmentId:base.environmentId,serviceId:base.serviceId,profile:base.profile,intent:base.intent});
    vi.stubEnv('ZENITH_BETA_PROFILE','aws-private');vi.stubEnv('ZENITH_WAITLIST_GATE_ENABLED','1');
    vi.stubEnv('ZENITH_STORE','postgres');vi.stubEnv('ZENITH_PLATFORM_DB','postgres');vi.stubEnv('ZENITH_DEMO_MODE','0');
    vi.stubEnv('ZENITH_PLATFORM_ORIGIN',origin);vi.stubEnv('ZENITH_BETA_EXECUTION_INTAKE','off');
    const assertDenied=async(response:Response)=>{
      expect(response.status).toBe(404);expect(response.headers.get('cache-control')).toMatch(/no-store/);
      expect(await response.json()).toEqual({ok:false,code:'unavailable'});
    };
    await assertDenied(await api.GET(new NextRequest(url),ctx));
    vi.stubEnv('ZENITH_BETA_EXECUTION_INTAKE','review');
    for(const headers of [new Headers({origin:'https://different.fixture.invalid'}),new Headers({'sec-fetch-site':'cross-site'}),new Headers({'x-zenith-actor':'fixture-agent'})])
      await assertDenied(await api.GET(new NextRequest(url,{headers}),ctx));
    for(const method of [api.POST,api.PUT,api.PATCH,api.DELETE]){
      const disallowed=await method();expect(disallowed.status).toBe(405);expect(disallowed.headers.get('allow')).toBe('GET');
    }
    expect(statements).toHaveLength(0);
  });
  it('declines caller-supplied endpoint, principal, target or secret before a database query and never echoes it',async()=>{
    for(const override of [{providerUrl:canary},{actorId:'a'},{mode:'zenith-managed'},{secret:canary},{region:'ap-south-1'}]){
      const over={...base,...override};
      expect(await reviewExternalConnectionPlan(checked,owner,over)).toEqual({ok:false,code:'invalid_input'});
    }
    expect(statements).toHaveLength(0);
  });
});
