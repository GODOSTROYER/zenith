import {describe,expect,it} from 'vitest';
import {EXTERNAL_CONNECTION_FAMILIES,EXTERNAL_CONNECTION_PROFILES,getExternalFamily,getExternalProfile,isExternalConnectionProfile} from '@/lib/beta/external-connections/families';
import {confirmExternalConnectionPlan,reviewExternalConnectionPlan} from '@/lib/beta/external-connections/plans';
import type {Sql} from '@/lib/controlplane/types';

describe('external planning contract, not a connector registry',()=>{
  it('is exhaustive, cannot resolve unknown or inherited keys and never returns executable fields',()=>{
    expect(new Set(EXTERNAL_CONNECTION_PROFILES).size).toBe(13);
    expect(new Set(EXTERNAL_CONNECTION_FAMILIES).size).toBe(11);
    for(const profile of EXTERNAL_CONNECTION_PROFILES){
      const d=getExternalProfile(profile);expect(d).not.toBeNull();
      expect(Object.keys(d!).sort()).toEqual(['family','planningOnly','profile']);
      expect(getExternalFamily(d!.family)).toEqual({family:d!.family,label:expect.any(String),planningOnly:true});
    }
    for(const x of ['constructor','__proto__','Postgres','https://db.invalid','postgres+anything',null,{},42]){
      expect(getExternalProfile(x)).toBeNull();expect(isExternalConnectionProfile(x)).toBe(false);expect(getExternalFamily(x)).toBeNull();
    }
    expect(getExternalProfile('postgres-transaction-pooler')).toEqual({profile:'postgres-transaction-pooler',family:'postgres',planningOnly:true});
  });
  it('refuses any browser-supplied origin, credential, role, proof, unbounded identity or unknown profile before consulting storage',async()=>{
    let opened=0;const db:Sql={async tx(){opened++;throw Error('never');},async query(){opened++;throw Error('never');}};
    const subject={workspaceId:'studio',actorId:'owner'}, input={projectId:'p',environmentId:'e',serviceId:'web',profile:'postgres-direct',intent:'attach-existing'} as const;
    for(const extra of [{host:'not-an-input'},{port:5432},{dsn:'not-a-credential'},{role:'admin'},{egressApproved:true},{actorId:'owner'},{expectedReview:'a'.repeat(64)},{serviceId:'hello\n'},{projectId:'a'.repeat(129)}]){
      expect(await reviewExternalConnectionPlan(db,subject,{...input,...extra})).toEqual({ok:false,code:'invalid_input'});
    }
    expect(await reviewExternalConnectionPlan(db,{...subject,workspaceId:'https://other.test'},input)).toEqual({ok:false,code:'invalid_input'});
    expect(await confirmExternalConnectionPlan(db,subject,{...input,expectedReview:'malformed'})).toEqual({ok:false,code:'invalid_input'});
    expect(opened).toBe(0);
  });
  it('never projects database exceptions or returns a false positive on transport failure',async()=>{
    const db:Sql={tx:async()=>{throw Error('private scope diagnostic');},query:async()=>[]};
    const q={projectId:'p',environmentId:'e',serviceId:'s',profile:'other',intent:'provision-new'} as const;
    expect(await reviewExternalConnectionPlan(db,{workspaceId:'w',actorId:'owner'},q)).toEqual({ok:false,code:'unavailable'});
    expect(await confirmExternalConnectionPlan(db,{workspaceId:'w',actorId:'owner'},{...q,expectedReview:'0'.repeat(64)})).toEqual({ok:false,code:'unavailable'});
  });
});
