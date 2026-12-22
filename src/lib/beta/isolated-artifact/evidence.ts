import type {Sql} from "@/lib/controlplane/types";
import type {StageClaim} from "../execution-protocol/contracts";
import {verifyManagedStageReceipt} from "../managed-aws/execution/evidence";
import {verifyCustomerStageReceipt} from "../customer-execution/evidence";
/** Sharing a receipt contract does not share an AWS account, operator, or build credential. */
export async function verifyIsolatedStageReceipt(tx:Sql,claim:StageClaim,receiptDigest:string,artifactDigest?:string){
 if(claim.stage!=="build"&&claim.stage!=="publish")return false;
 if(claim.mode==="zenith-managed")return verifyManagedStageReceipt(tx,claim,receiptDigest,artifactDigest);
 if(claim.mode==="customer-owned")return verifyCustomerStageReceipt(tx,claim,receiptDigest,artifactDigest);
 return false;
}
