/** Protocol shared by the isolated parser, private attestation agent, and opaque publisher.
 * No broker/client, SDK, secret, path, signer or URL in the parser request. */
import {z} from "zod";
import {digest} from "@/lib/controlplane/digest";
import {approvedBaseSchema,type ApprovedOciBase} from "./base";
const h=z.string().length(64).regex(/^[0-9a-f]+$/),im=z.string().length(71).regex(/^sha256:[0-9a-f]{64}$/);
export const validationInputSchema=z.strictObject({
 scopeDigest:h,jobId:h,specDigest:h,layoutDigest:im,spoolVersion:z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/).max(128),
 byteLength:z.number().int().min(1024).max(268435456),validatorImage:im,base:approvedBaseSchema.optional(),
});
export type ValidationInput=z.infer<typeof validationInputSchema>;
export const validationIsolation={profile:"zenith.credential-free-oci-ustar.v1",network:"none",credentialMounts:0,iamRoles:0,sharedWritableVolumes:0,
 root:"read-only",source:"sealed-pipe",output:"write-once-private",unprivilegedUid:10001,vcpus:1,memoryMiB:2048,maxSeconds:120} as const;
export function validationBinding(input:ValidationInput){const {base,...rest}=input;
 const basePolicyDigest=digest(base??"scratch"),validationId=digest(["zenith.oci.validate.v1",rest,basePolicyDigest,validationIsolation]);
 return {...rest,basePolicyDigest,validationId};}
export const validationObjectKey=(jobId:string,validationId:string,blobDigest:string)=>digest(["zenith.oci.validated-object.v1",jobId,validationId,blobDigest]);
export function validationInput(j:{scopeDigest:string;jobId:string;specDigest:string},s:{layoutDigest:string;byteLength:number;spoolVersion:string},validatorImage:string,base?:ApprovedOciBase){
 return validationInputSchema.parse({scopeDigest:j.scopeDigest,jobId:j.jobId,specDigest:j.specDigest,layoutDigest:s.layoutDigest,byteLength:s.byteLength,spoolVersion:s.spoolVersion,validatorImage,...(base?{base}:{})});
}
export const validationOutputSchema=z.strictObject({jobId:h,scopeDigest:h,specDigest:h,layoutDigest:im,spoolVersion:validationInputSchema.shape.spoolVersion,
 byteLength:validationInputSchema.shape.byteLength,validatorImage:im,basePolicyDigest:h,validationId:h,platform:z.literal("linux/amd64"),imageDigest:im,
 manifest:z.string().min(1).max(16384),blobs:z.array(z.strictObject({digest:im,size:z.number().int().min(1).max(67108864)})).min(2).max(33),
});
export type ValidationOutput=z.infer<typeof validationOutputSchema>;
export interface SealedValidationReader{statement(id:string):Promise<unknown>;blob(key:string,size:number):Promise<Buffer>;}
