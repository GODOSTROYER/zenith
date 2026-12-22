import type {Sql} from "@/lib/controlplane/types";
import type {AwsBetaScope} from "../aws-target";
import {digest} from "@/lib/controlplane/digest";
import {hash,id,isObj,n,type TargetWitness} from "./contracts";
export type ManagedWitness=TargetWitness & {target:Extract<TargetWitness["target"],{kind:"zenith-managed"}>};
export const assignmentDigest=(w:ManagedWitness)=>digest({target:w.target,witness:w.digest});
export const chosenAwsRegion=(data:Record<string,unknown>,region:string)=>
 isObj(data.target)&&data.target.provider==="aws"&&data.target.region===region&&data.region===region;
export const choiceMarker=(choiceDigest:string,w:ManagedWitness)=>({kind:"zenith-managed",provider:"aws",region:w.target.region,
 managedTargetId:w.target.managedTargetId,bindingVersion:w.target.bindingVersion,choiceDigest});

/** Both the current product record and an independent admin-authored decision must name the same
 * presently eligible operator assignment. A copied marker or cost preference cannot create consent. */
export async function confirmedManagedChoice(tx:Sql,sc:AwsBetaScope,envData:Record<string,unknown>,w:ManagedWitness){
 const marker=envData.betaReleaseTarget;
 if(envData.managementMode!=="fully_managed"||!chosenAwsRegion(envData,w.target.region)||!isObj(marker)||!hash(marker.choiceDigest)
  ||digest(marker)!==digest(choiceMarker(marker.choiceDigest,w)))return null;
 const rows=await tx.query<{selected_by:string;environment_version:number;previous_destination:"local-sandbox"|"unconnected-aws";previous_region:string}>(`select selected_by,environment_version,previous_destination,previous_region from public.beta_managed_destination_intent
 where (workspace_id,project_id,environment_id,choice_digest,assignment_digest,region,managed_target_id,binding_version)=($1,$2,$3,$4,$5,$6,$7,$8) for share`,
 [sc.workspaceId,sc.projectId,sc.environmentId,marker.choiceDigest,assignmentDigest(w),w.target.region,w.target.managedTargetId,w.target.bindingVersion]);
 return rows.length===1&&id(rows[0].selected_by)&&Number.isSafeInteger(n(rows[0].environment_version))?
 {selector:rows[0].selected_by,choiceDigest:marker.choiceDigest,previousDestination:rows[0].previous_destination,previousRegion:rows[0].previous_region}:null;
}
