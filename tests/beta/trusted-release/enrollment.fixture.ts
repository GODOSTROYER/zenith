import type {Sql} from "@/lib/controlplane/types";
import {binding} from "./fixtures";
/** Install synthetic read policy only in a disposable test-owned database; no provider role is assumed or credentials created. */
export async function seedTestIngress(tx:Sql,scope:{workspaceId:string;projectId:string;environmentId:string;mode:"customer-owned"|"zenith-managed";providerPolicyDigest:string;targetDigest:string;region:string;accountId:string;host?:string;targetGroupArn?:string}){
 const t=binding(scope.mode);const {generation,validUntil,...baseline}=t.ingress;void generation;void validUntil;
 const policy=JSON.parse(JSON.stringify(baseline).replaceAll("123456789012",scope.accountId).replaceAll("us-east-1",scope.region)) as typeof baseline;
 if(scope.host)policy.host=scope.host;if(scope.targetGroupArn)policy.targetGroupArn=scope.targetGroupArn;
 await tx.query(`insert into zenith_execution.ingress_enrollments(workspace_id,project_id,environment_id,mode,version,enabled,provider_policy_digest,target_digest,policy,valid_until)
 values($1,$2,$3,$4,1,true,$5,$6,$7::text::jsonb,clock_timestamp()+interval '1 day')`,[scope.workspaceId,scope.projectId,scope.environmentId,scope.mode,scope.providerPolicyDigest,scope.targetDigest,JSON.stringify(policy)]);
 return policy;
}
