/** Publisher-side ONLY. Never parses, inflates or extracts an untrusted source/OCI TAR, and cannot sign for the validator.
 * Treat the private transport as untrusted: accept only this fourth, enrolled measurement/attestation key and re-hash all opaque CAS bytes. */
import {z} from "zod";
import {digest} from "@/lib/controlplane/digest";
import {stamp} from "../authority";
import {bytesDigest} from "../../isolated-artifact/bytes";
import type {ValidatedOci} from "../../isolated-artifact/layout";
import {validationIsolation,validationInput,validationBinding,validationOutputSchema,validationObjectKey,type SealedValidationReader} from "../../isolated-artifact/validation-contract";
import {verifyProof,fresh,type BuildSeal,type JobSpec} from "./types";
import type {ManagedQualification} from "./policy";
const attestation=z.strictObject({result:validationOutputSchema,isolation:z.unknown(),observedAt:stamp,validUntil:stamp});
const refuse=():never=>{throw Error("Independent sealed OCI attestation unavailable");};
export async function readValidatedHandoff(j:JobSpec,seal:BuildSeal,q:ManagedQualification,reader:SealedValidationReader,now:number,loadBytes:boolean){
 const base=q.runtimeBases.find(b=>b.manifestDigest===j.source.runtimeBase);if(j.source.runtimeBase!=="scratch"&&!base)refuse();
 const b=validationBinding(validationInput(j,seal,q.validatorImage,base)),p=verifyProof("isolated-validator",await reader.statement(b.validationId),q.validatorSigner,attestation);
 if(!p||!fresh(p.observedAt,p.validUntil,now)||Date.parse(p.validUntil)-Date.parse(p.observedAt)>3600000||digest(p.isolation)!==digest(validationIsolation))return refuse();
 const {blobs,manifest,imageDigest,platform,...binding}=p.result;
 if(platform!=="linux/amd64"||digest(binding)!==digest(b)||Buffer.byteLength(manifest)>16384||bytesDigest(manifest)!==imageDigest||
  new Set(blobs.map(v=>v.digest)).size!==blobs.length||blobs.reduce((n,v)=>n+v.size,0)>seal.byteLength)return refuse();
 const material=new Map<string,Buffer>();
 if(loadBytes)for(const v of blobs){const data=await reader.blob(validationObjectKey(j.jobId,b.validationId,v.digest),v.size);
  if(data.length!==v.size||bytesDigest(data)!==v.digest)refuse();material.set(v.digest,data);}
 const oci:ValidatedOci={imageDigest,manifest,layoutDigest:b.layoutDigest,blobs:material};
 return {oci,validationId:b.validationId,validationDigest:digest(p.result)};
}
