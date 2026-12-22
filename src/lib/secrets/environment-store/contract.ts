/** Private metadata only. None of these results is a provider grant or a runtime binding. */
import type {PlatformDbHandle} from '@/lib/controlplane/db/executor';
import type {EnvSecretCustodyPorts,EnvSecretEnrollmentExpectation} from '@/lib/beta/environment-secrets/custody';
import {envSecretDataFields,validEnvSecretGeneration,validEnvSecretId,validEnvSecretKey,validEnvSecretVersionId,type EnvSecretScope} from '@/lib/beta/environment-secrets/identity';

export type Slot = EnvSecretScope & Readonly<{key:string}>;
export type IntentAction = 'enroll'|'rotate'|'retire';
export type Prepare = Readonly<{operationId:string;action:IntentAction;expectedGeneration:number;recoveryEpoch:number}>;
export type SourceMetadata = Readonly<{
 state:'absent'|'stored'|'retired'|'requires-reenrollment';slotId:string|null;generation:number;
 versionId:string|null;recoveryEpoch:number;recordedEpoch:number|null;updatedAt:string|null;
}>;
export type StoredReceipt=Readonly<{operationId:string;state:'stored'|'retired';slotId:string;generation:number;versionId:string|null;recordedEpoch:number;recordedAt:string}>;
export type Prepared = {kind:'prepared';operationId:string;expiresAt:string;expectation:EnvSecretEnrollmentExpectation|null}
 |{kind:'recorded';receipt:StoredReceipt};
export type Outcome<T>={ok:true;value:T}|{ok:false;code:'unavailable'|'not_authorized'|'stale'|'invalid'|'not_confirmed'};
export type VerifiedSession=Readonly<{actorId:string;workspaceId:string;origin:'same-origin';session:'aal2';validFromMs:number;validUntilMs:number}>;
/** Trusted startup dependency, never supplied by a caller. A production adapter requires independently verified
 * identity, same-origin step-up session and dedicated, scoped custody purpose. No such default is installed. */
export type StorePorts=Readonly<{db:PlatformDbHandle;issuerId:string;keyGeneration:number;readVerifiedSession:()=>Promise<VerifiedSession|null>;sealFresh:EnvSecretCustodyPorts['sealFresh']}>;
type Code=Extract<Outcome<never>,{ok:false}>['code'];
class Refusal extends Error {constructor(readonly code:Code){super('Private environment secret operation not confirmed');}}
export function refuse(code:Code):never {throw new Refusal(code);}
export async function guarded<T>(run:()=>Promise<T>):Promise<Outcome<T>>{
 try{return {ok:true,value:await run()};}catch(e){return {ok:false,code:e instanceof Refusal?e.code:'unavailable'};}
}
export function slot(input:unknown):Slot{
 const s=envSecretDataFields(input,['workspaceId','projectId','environmentId','serviceId','key']);
 if(!s||!validEnvSecretId(s.workspaceId)||!validEnvSecretId(s.projectId)||!validEnvSecretId(s.environmentId)||!validEnvSecretId(s.serviceId)||!validEnvSecretKey(s.key))return refuse('invalid');
 return Object.freeze({workspaceId:s.workspaceId,projectId:s.projectId,environmentId:s.environmentId,serviceId:s.serviceId,key:s.key});
}
export const ids=(s:Slot)=>[s.workspaceId,s.projectId,s.environmentId,s.serviceId,s.key];
export const uuid=(v:unknown):string=>validEnvSecretVersionId(v)?v:refuse('invalid');
export function preparation(input:unknown):Prepare{
 const s=envSecretDataFields(input,['operationId','action','expectedGeneration','recoveryEpoch']);
 if(!s||!(s.action==='enroll'||s.action==='rotate'||s.action==='retire')||!validEnvSecretGeneration(s.expectedGeneration,true)||s.expectedGeneration>=2147483647||!validEnvSecretGeneration(s.recoveryEpoch,true))return refuse('invalid');
 return {operationId:uuid(s.operationId),action:s.action,expectedGeneration:s.expectedGeneration,recoveryEpoch:s.recoveryEpoch};
}
export function millis(value:unknown):number{
 const n=value instanceof Date?value.getTime():typeof value==='string'?Date.parse(value):NaN;
 return Number.isSafeInteger(n)?n:refuse('unavailable');
}
export function nativeGeneration(v:unknown,zero=true):number{
 const n=typeof v==='string'&&/^(0|[1-9][0-9]{0,9})$/.test(v)?Number(v):v;
 return validEnvSecretGeneration(n,zero)?n:refuse('unavailable');
}
