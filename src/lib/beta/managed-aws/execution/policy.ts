/** Locked, empty-by-default operator enrollment. A 0036 held record alone never permits execution. */
import {createPublicKey} from "node:crypto";
import {z} from "zod";
import {digest} from "@/lib/controlplane/digest";
import type {Sql} from "@/lib/controlplane/types";
import {confirmAwsCustodyParity} from "../../aws-custody-parity";
import type {AwsBetaScope} from "../../aws-target";
import {imageDigest,intakeTargetDigest,positive,readPrivateManagedAssignment,scopeSchema,sha,stamp,witnessOf} from "../authority";
import {relaySchema,approvedRelays} from "./egress";
import {resolveConfigurationParts,type ExecutionConfigScope} from "../../execution-config/private";
import {approvedBaseSchema} from "../../isolated-artifact/base";
import {tenantNamespace} from "../plan";

const spki=z.string().regex(/^[A-Za-z0-9+/]{59}=$/).refine(v=>{try{const b=Buffer.from(v,"base64");const k=createPublicKey({key:b,format:"der",type:"spki"});
 return b.toString("base64")===v&&k.asymmetricKeyType==="ed25519"&&k.export({format:"der",type:"spki"}).equals(b);}catch{return false;}});
const roleId=z.string().regex(/^AROA[A-Z0-9]{16,21}$/);
export const qualificationSchema=z.strictObject({
 profile:z.literal("zenith.managed-aws.ephemeral-microvm.v1"), brokerHost:z.string().regex(/^[a-z][a-z0-9-]{0,62}(?:\.[a-z][a-z0-9-]{0,62})+$/).max(127),
 egressRelays:z.array(relaySchema).max(2).default([]),runtimeBases:z.array(approvedBaseSchema).max(3).refine(v=>new Set(v.map(x=>x.manifestDigest)).size===v.length),builderImage:imageDigest,kernelDigest:imageDigest,rootfsDigest:imageDigest,buildkitDigest:imageDigest,mirrorPolicyDigest:sha,
 // These must reference separately retained, valid operator hardware/egress/isolation and budget/teardown attestations, not checkbox claims.
 canaryDigest:sha,budgetCustodyDigest:sha,sourceSigner:spki,hostSigner:spki,monitorSigner:spki,validatorSigner:spki,validatorImage:imageDigest, brokerTlsSpki:sha,
 publisherRoleId:roleId,inspectorRoleId:roleId,runtimeRoleId:roleId,executionRoleId:roleId,
 publisherRole:z.string().max(200),inspectorRole:z.string().max(200),runtimeRole:z.string().max(200),
}).refine(q=>new Set([q.sourceSigner,q.hostSigner,q.monitorSigner,q.validatorSigner]).size===4&&new Set([q.publisherRoleId,q.inspectorRoleId,q.runtimeRoleId,q.executionRoleId]).size===4);
export type ManagedQualification=z.infer<typeof qualificationSchema>;
const rowSchema=z.strictObject({version:positive,targetDigest:sha,validUntil:stamp,qualification:qualificationSchema});
export async function readQualifiedManagedContext(tx:Pick<Sql,"query">,scope:AwsBetaScope){
 if(!scopeSchema.safeParse(scope).success)return null;
 try{
 if(!await confirmAwsCustodyParity(tx,"zenith-managed"))return null;
 const assignment=await readPrivateManagedAssignment(tx,scope);if(!assignment)return null;
 const rows=await tx.query<{v:unknown}>("select zenith_beta_managed.read_execution_profile($1,$2,$3) v",[scope.workspaceId,scope.projectId,scope.environmentId]);
 const v=rows.length===1?rowSchema.safeParse(rows[0].v):undefined;if(!v?.success)return null;
 const {qualification:q,version}=v.data,w=witnessOf(assignment),targetDigest=intakeTargetDigest(w);
 const tenant=tenantNamespace(assignment), role="arn:aws:iam::"+assignment.operator.managedWorkloadAccountId+":role/zenith-beta/"+tenant+"/zm-"+tenant+"-";
 const validUntil=new Date(Math.min(Date.parse(assignment.validUntil),Date.parse(v.data.validUntil))).toISOString();
 if(v.data.targetDigest!==targetDigest||q.builderImage!==assignment.operator.builderImage||Date.parse(validUntil)<=Date.now()||
    q.publisherRole!==role+"publisher"||q.inspectorRole!==role+"inspector"||q.runtimeRole!==role+"runtime")return null;
 return {assignment,qualification:q,targetDigest,validUntil,digest:digest(["zenith.managed-qualified.v1",scope,targetDigest,version,q,validUntil])};
 }catch{return null;}
}
export async function readManagedExecutionPolicy(tx:Pick<Sql,"query">,scope:AwsBetaScope){
 const r=await readQualifiedManagedContext(tx,scope);return r?{digest:r.digest,targetDigest:r.targetDigest,validUntil:r.validUntil}:null;
}




export async function allowsManagedExecutionEgress(tx:Sql,i:ExecutionConfigScope,configDigest:string):Promise<boolean>{
 if(i.mode!=="zenith-managed")return false;
 try {
 const ctx=await readQualifiedManagedContext(tx,{workspaceId:i.workspaceId,projectId:i.projectId,environmentId:i.environmentId});
 if(!ctx||ctx.assignment.operator.managedWorkloadAccountId!==i.accountId||ctx.assignment.operator.region!==i.region)return false;
 const conf=await resolveConfigurationParts(tx,i);
 return !!(conf.ok&&conf.summary.configDigest===configDigest&&approvedRelays(ctx.assignment,ctx.qualification,conf.runtime.egress,configDigest,conf.summary.secretSetDigest));
 }catch{return false;}
}
