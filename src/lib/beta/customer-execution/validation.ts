/** Control/worker side. It parses only bounded, validated JSON and hashes the <=16KiB manifest.
 * No archive parser, compression, guest byte stream, credentialed blob validation or local fallback here. */
import {digest} from '@/lib/controlplane/digest';
import {validationBinding,validationInput,validationIsolation,validationOutputSchema} from '../isolated-artifact/validation-contract';
import {bytesDigest} from '../isolated-artifact/bytes';
import type {StageClaim} from '../execution-protocol/contracts';
import type {CustomerExecutionPolicy as Policy} from './policy';
import type {ValidationOutput} from '../isolated-artifact/validation-contract';
type Seed={jobId:string;layoutDigest:string;byteLength:number;spoolVersion:string;runtimeBase:string};
export function customerValidationInput(c:StageClaim,p:Policy,v:Seed){
 const base=p.runtimeBases.find(b=>b.manifestDigest===v.runtimeBase);
 if(v.runtimeBase!=='scratch'&&!base)return null;
 try{return validationInput({scopeDigest:digest(['customer-validation-scope.v1',c.workspaceId,c.projectId,c.environmentId,c.operationId,c.deploymentId,c.revisionId,c.generation,c.claimId]),
  jobId:v.jobId,specDigest:digest(['customer-stage.v1',c])},v,p.validatorImage,base);}catch{return null;}
}
export const customerValidationIsolationDigest=digest(validationIsolation);
export function confirmsCustomerValidation(c:StageClaim,p:Policy,v:Seed&{validatorIsolation:string;imageDigest:string;validation:ValidationOutput}){
 if(v.validatorIsolation!==customerValidationIsolationDigest)return false;const i=customerValidationInput(c,p,v),out=validationOutputSchema.safeParse(v.validation);if(!i||!out.success)return false;
 const {platform,imageDigest,manifest,blobs,...meta}=out.data;
 return platform==='linux/amd64'&&imageDigest===v.imageDigest&&digest(meta)===digest(validationBinding(i))&&
  bytesDigest(manifest)===imageDigest&&Buffer.byteLength(manifest)<=16384&&new Set(blobs.map(b=>b.digest)).size===blobs.length&&blobs.reduce((n,b)=>n+b.size,0)<=v.byteLength;
}
