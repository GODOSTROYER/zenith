/** Evidence readers run only on the caller's same-database transaction. No HTTP, credentials or provider requests. */
import {confirmAwsCustodyParity} from "@/lib/beta/aws-custody-parity";
import type { Evidence } from "./contracts";
import { readReviewedGithubSource } from "@/lib/sources/github/release-source-witness";
import { readCustomerReleaseWitness } from "@/lib/beta/customer-release-witness";
import { readStoredManagedAwsAssignment } from "@/lib/beta/managed-aws/authority";
export const storedEvidence:Evidence={
 async source(tx,s,serviceId,source){
  const w=await readReviewedGithubSource(tx,{workspaceId:s.workspaceId,projectId:s.projectId,serviceId,source});
  return w.ok?{digest:w.digest,commitSha:w.witness.commitSha}:null;
 },
 async target(tx,s,mode){if(!await confirmAwsCustodyParity(tx,mode))return null;return mode==="customer-owned"?readCustomerReleaseWitness(tx,s):readStoredManagedAwsAssignment(tx,s);}
};
