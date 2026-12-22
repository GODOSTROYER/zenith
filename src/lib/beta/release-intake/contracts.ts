import type { Sql } from "@/lib/controlplane/types";
import type { AwsBetaScope, AwsBetaTarget } from "../aws-target";

export type ReleaseMode=AwsBetaTarget["kind"];
export type IntakeState="reserved"|"leased"|"validated_held"|"reconciliation_required"|"rejected"|"cancelled";
export type FailureCode="invalid_input"|"denied"|"source_unavailable"|"target_unavailable"|"unsupported_service"|"approval_required"|"policy_unavailable"|"quota_exhausted"|"environment_busy"|"review_changed"|"lease_lost"|"needs_reconciliation"|"unconfirmed"|"unavailable";
export type Refused={ok:false;code:FailureCode;dispatchEnabled:false};
export type Subject={workspaceId:string;actorId:string};
export type ScopeInput={projectId:string;environmentId:string};
export type WorkerScope={workspaceId:string;deploymentId:string;workerId:string};
export type WorkerLease=WorkerScope & {generation:number;leaseToken:string};
export type TargetWitness={target:AwsBetaTarget;digest:string;validUntil:string};
export type SourceWitness={digest:string;commitSha:string};
export interface HeldReview {
 ok:true; dispatchEnabled:false; mode:ReleaseMode; reviewDigest:string;
 region:string; source:{serviceId:string;commitSha:string}; reserved:{buildSlots:1;runtimeTasks:2;upperCostMilliUsd:number}; validUntil:string;
}
export interface IntakeReceipt extends HeldReview {
 deploymentId:string; revisionId:string; dispatchId:string; state:IntakeState; generation:number;
}
export type DraftSource={type:string;repo:string;ref:string;dockerfile:string;contextDir?:string;contextDigest:string};
export interface Evidence {
 source(tx:Sql,scope:AwsBetaScope,serviceId:string,source:DraftSource):Promise<SourceWitness|null>;
 target(tx:Sql,scope:AwsBetaScope,mode:ReleaseMode):Promise<TargetWitness|null>;
}
export class HeldRefusal extends Error {constructor(public readonly code:FailureCode){super(code);}}
export const refuse=(code:FailureCode):never=>{throw new HeldRefusal(code);};
export const hash=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
export const sha=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{40}$/.test(v);
export const id=(v:unknown):v is string=>typeof v==="string"&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(v);
export const isObj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
export const millis=(v:unknown):number=>v instanceof Date?v.getTime():typeof v==="string"?Date.parse(v):NaN;
/** PlatformDb normalizes PostgreSQL int8 through checked BigInt on both engines. Do not coerce string/object fields. */
export const n=(v:unknown)=>typeof v==="number"&&Number.isSafeInteger(v)?v:NaN;
export const iso=(v:unknown)=>{const t=millis(v);return Number.isFinite(t)?new Date(t).toISOString():refuse("unavailable");};
export async function dbNow(tx:Sql){const [r]=await tx.query<{ms:number}>(`select floor(extract(epoch from clock_timestamp())*1000)::bigint as ms`);const ms=n(r?.ms);return Number.isFinite(ms)&&ms>0?ms:refuse("unavailable");}
export async function transaction<T>(db:Sql,change:boolean,fn:(tx:Sql)=>Promise<T>):Promise<T|Refused>{
 try{return await db.tx(fn);}catch(error){return {ok:false,code:error instanceof HeldRefusal?error.code:change?"unconfirmed":"unavailable",dispatchEnabled:false};}
}
