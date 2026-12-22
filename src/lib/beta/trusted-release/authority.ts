import type {Sql} from "@/lib/controlplane/types";
import type {StageClaim} from "../execution-protocol/contracts";
import {readAuthorizedStage} from "../execution-protocol/stages";
import {readManagedServeTarget} from "../managed-aws/execution/evidence";
import {readCustomerServeTarget} from "../customer-execution/evidence";
import {validBinding} from "./observer";
import {readServingProfile} from "./enrollment";
import type {ServeBinding} from "./types";
/** Current independently verified native rollout + time-bounded read identity and protected ingress enrollment. */
export async function servingAuthority(tx:Sql,c:StageClaim):Promise<ServeBinding|null>{
 if(c.stage!=="verify"||!await readAuthorizedStage(tx,c))return null;
 const target=c.mode==="customer-owned"?await readCustomerServeTarget(tx,c):await readManagedServeTarget(tx,c);
 if(!target)return null;const ingress=await readServingProfile(tx,{workspaceId:c.workspaceId,projectId:c.projectId,environmentId:c.environmentId,mode:c.mode,providerPolicyDigest:c.providerPolicyDigest,targetDigest:c.targetDigest,region:target.region,accountId:target.accountId});
 if(!ingress)return null;const b={claim:c,target,ingress};return validBinding(b,Date.now())?b:null;
}
