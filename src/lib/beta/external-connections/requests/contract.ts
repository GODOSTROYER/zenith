import {z} from 'zod';
import type {Sql} from '@/lib/controlplane/types';
export const REQUEST_PROFILES=['postgres-direct','postgres-session-pooler','supabase-auth'] as const;
export type RequestProfile=typeof REQUEST_PROFILES[number];
export const id=z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/);
export const uuid=z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
export const token=z.string().regex(/^[a-f0-9]{64}$/);
export const subject=z.strictObject({workspaceId:id,actorId:id});
export const base=z.strictObject({projectId:id,environmentId:id,serviceId:id,profile:z.enum(REQUEST_PROFILES)});
export const selected=z.array(z.string().max(52).regex(/^(?:DATABASE_URL|POSTGRES_URL|(?:(?:PUBLIC|VITE|NEXT_PUBLIC)_)?SUPABASE_(?:URL|PUBLISHABLE_KEY|ANON_KEY))$/)).min(1).max(2).refine(a=>new Set(a).size===a.length).transform(a=>[...a].sort());
export const proposal=base.extend({selectedKeys:selected});
export const submission=base.extend({selectedKeys:selected,requestId:uuid,proposalToken:token});
export const lookup=base.extend({requestId:uuid.optional()});
export const transition=base.extend({requestId:uuid,expectedVersion:z.number().int().positive().max(2)});
export type Subject=z.infer<typeof subject>;
export type Base=z.infer<typeof base>;
export type KeyState={key:string;state:'missing'|'draft-only'|'metadata-present'};
export type Setup='metadata-missing'|'metadata-present-unverified';
export type SafeRequest={requestId:string;profile:RequestProfile;selectedKeys:string[];keyStates:KeyState[];setup:Setup;
 state:'requested'|'withdrawn'|'operator-reviewed';version:number;requestedAt:string;updatedAt:string;withdrawalReason:'by-requester'|'requester-no-longer-admin'|'older-than-seven-days'|null;canWithdraw:boolean;effect:'none'};
export type RequestError='invalid_input'|'not_authorized'|'source_unconfirmed'|'target_unconfirmed'|'bindings_unconfirmed'|'keys_not_allowed'|'stale_proposal'|'request_conflict'|'state_changed'|'not_found'|'review_held'|'unavailable';
export type Failure={ok:false;code:RequestError};
export type Result<T>={ok:true}&T|Failure;
class Refusal extends Error{constructor(public readonly code:RequestError){super(code);}}
export function deny(code:RequestError):never{throw new Refusal(code);}
export function failure(code:RequestError):Failure{return {ok:false,code};}
export function parse<T>(schema:{safeParse:(x:unknown)=>{success:true;data:T}|{success:false}},value:unknown):T{
 const r=schema.safeParse(value);return r.success?r.data:deny('invalid_input');
}
export async function guarded<T>(db:Sql,fn:(sql:Sql)=>Promise<T>):Promise<Result<T>>{
 try{return {ok:true,...await db.tx(fn)};}catch(e){return failure(e instanceof Refusal?e.code:'unavailable');}
}
