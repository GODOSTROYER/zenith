/** Child/sandbox-side ONLY. No credentials, paths, network, broker, signer, cloud client or tenant code.
 * The outer independent attestor verifies the actual isolated parser image and finite exit, and publishes a signed receipt
 * only after separately checking the declared content lengths/digests while committing its private write-once objects. */
import {validateSealedOci} from "./layout";
import {validationBinding,validationInputSchema,validationOutputSchema,validationObjectKey,type ValidationInput,type ValidationOutput} from "./validation-contract";
export async function validateInIsolatedProcess(input:ValidationInput,source:AsyncIterable<Uint8Array>,emit:(key:string,bytes:Uint8Array)=>Promise<void>):Promise<ValidationOutput>{
 const i=validationInputSchema.parse(input),b=validationBinding(i);
 const layout=await validateSealedOci(source,i,i.base);
 const out=validationOutputSchema.parse({...b,platform:"linux/amd64",imageDigest:layout.imageDigest,manifest:layout.manifest,
  blobs:[...layout.blobs.entries()].map(([d,data])=>({digest:d,size:data.length}))});
 for(const [d,data] of layout.blobs)await emit(validationObjectKey(i.jobId,b.validationId,d),data);
 return out;
}
