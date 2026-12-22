/** Verification of opaque external witness envelopes using standard Ed25519; no signing keys exist in Zenith. */
import {createPublicKey,verify} from 'node:crypto';
import {z} from 'zod';
import {canonical} from '@/lib/controlplane/digest';
export const customerPublicKey=z.string().regex(/^[A-Za-z0-9+/]{59}=$/).refine(s=>{try{
 const b=Buffer.from(s,'base64'),k=createPublicKey({key:b,type:'spki',format:'der'});
 return k.asymmetricKeyType==='ed25519'&&b.toString('base64')===s&&k.export({type:'spki',format:'der'}).equals(b);
}catch{return false;}});
export const observerRoles=['source','isolation','destruction','validator','registry','runtime'] as const;
export type ObserverRole=typeof observerRoles[number];
export const customerObservers=z.strictObject({source:customerPublicKey,isolation:customerPublicKey,destruction:customerPublicKey,validator:customerPublicKey,registry:customerPublicKey,runtime:customerPublicKey})
 .refine(o=>new Set(Object.values(o)).size===observerRoles.length);
const signature=z.string().regex(/^[A-Za-z0-9+/]{86}==$/);
export const envelope=z.strictObject({body:z.unknown(),signatures:z.array(z.strictObject({role:z.enum(observerRoles),signature})).min(1).max(4)});
export function signedObservationBytes(role:ObserverRole,body:unknown){return Buffer.from(canonical(['zenith.customer-readback/v1',role,body]));}
export function confirmsObservers(e:z.infer<typeof envelope>,keys:z.infer<typeof customerObservers>,required:readonly ObserverRole[]){
 if(e.signatures.length!==required.length||new Set(e.signatures.map(s=>s.role)).size!==e.signatures.length)return false;
 try{return required.every(role=>{const s=e.signatures.find(x=>x.role===role);if(!s)return false;
  const b=Buffer.from(s.signature,'base64');return b.toString('base64')===s.signature&&b.length===64&&verify(null,signedObservationBytes(role,e.body),createPublicKey({key:Buffer.from(keys[role],'base64'),type:'spki',format:'der'}),b);
 });}catch{return false;}
}
