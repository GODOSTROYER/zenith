import type {Sql} from '@/lib/controlplane/types';
import type {ExecutionFailure,ExecutionFailureCode,ExecutionScope,ExecutionSubject} from './contracts';
export {dbNow,id,isObj,n,hash,millis,sha} from '../release-intake/contracts';
import {id} from '../release-intake/contracts';
export type Row=Record<string,unknown>;
export const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
// Temporal assigns workflow run IDs, independently of our client/claim randomUUID() values.
// Current servers may use RFC 9562 UUIDv7; older ones use v4. Exact history+memo+fence checks are still mandatory.
export const temporalRunId=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[47][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
export const image=(v:unknown):v is string=>typeof v==='string'&&/^sha256:[a-f0-9]{64}$/.test(v);
export class Refusal extends Error{constructor(readonly code:ExecutionFailureCode){super(code);}}
export function deny(code:ExecutionFailureCode):never{throw new Refusal(code)}
export function scoped(s:ExecutionSubject,q:ExecutionScope){
 if(!s||!q||!id(s.actorId)||![s.workspaceId,q.projectId,q.environmentId].every(v=>id(v)&&v.length<=128))deny('invalid_input');
}
export async function run<T>(db:Sql,write:boolean,fn:(tx:Sql)=>Promise<T>):Promise<T|ExecutionFailure>{try{return await db.tx(fn);}catch(e){return {ok:false,code:e instanceof Refusal?e.code:write?'unconfirmed':'unavailable'};}}
export async function member(tx:Sql,s:ExecutionSubject){const r=await tx.query<{role:string;version:number}>('select role,version from public.members where workspace_id=$1 and id=$2 for share',[s.workspaceId,s.actorId]);if(r.length!==1||!['admin','editor'].includes(r[0].role))return deny('denied');return {role:r[0].role,version:r[0].version};}
