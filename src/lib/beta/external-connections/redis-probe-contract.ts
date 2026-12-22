/** Private, versioned cache-probe authority. Not compatible with a PostgreSQL
 * grant, catalog/plan receipt, database URL or generic deployment capability. */
import {createPublicKey,verify} from "node:crypto";
import {z} from "zod";
import {canonical,digest} from "@/lib/controlplane/digest";

export const CACHE_DRIVER_DIGEST="acdab3d44df14b8b2606a7e49153601cc88f9d45b39ee1cca1481aebd09914e3";
export const CACHE_LIMITS=Object.freeze({authorityMs:750,connectMs:1500,operationMs:1000,totalMs:4500,maxApprovalMs:120000});
const id=z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/),sha=z.string().regex(/^[0-9a-f]{64}$/),ms=z.number().int().positive().max(8640000000000000);
const uuid=z.string().regex(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
const host=z.string().max(240).regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/).refine(x=>!/(^|\.)(?:local|internal|localhost|arpa|invalid|test|example|onion)$/.test(x));
const privateIp=z.string().refine(x=>{const a=x.split(".");if(a.length!==4||a.some(v=>!/^(?:0|[1-9][0-9]{0,2})$/.test(v)||Number(v)>255))return false;const [x1,x2]=a.map(Number);return x1===10||x1===172&&x2>=16&&x2<=31||x1===192&&x2===168;});
const username=z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,62}$/).refine(x=>x.toLowerCase()!=="default");
const key=z.string().regex(/^[A-Za-z0-9+/]{59}=$/).refine(x=>{try{const b=Buffer.from(x,"base64"),k=createPublicKey({key:b,type:"spki",format:"der"});return k.asymmetricKeyType==="ed25519"&&k.export({format:"der",type:"spki"}).equals(b)&&b.toString("base64")===x;}catch{return false;}});
const ref=z.strictObject({scope:z.strictObject({workspaceId:id,projectId:id,environmentId:id,serviceId:id}),probeId:uuid,leaseId:uuid,runnerId:id,generation:z.number().int().positive().max(2147483647)});
const credential=z.strictObject({secretId:id,versionId:id});
const binding=z.strictObject({purpose:z.literal("existing-cache-acl-identity.v1"),engine:z.enum(["redis","valkey"]),topology:z.literal("standalone"),mode:z.enum(["customer-owned","zenith-managed"]),ownerId:id,targetAccountId:id,targetRegion:id,
 sourceCommit:z.string().regex(/^[a-f0-9]{40}$/),sourceDigest:sha,targetDigest:sha,configDigest:sha,secretSetDigest:sha,egressPolicyDigest:sha,
 qualificationDigest:sha,topologyReceiptDigest:sha,driverDigest:z.literal(CACHE_DRIVER_DIGEST),credential,observerKey:key,
 endpoint:z.strictObject({hostname:host,peerIp:privateIp,port:z.union([z.literal(6379),z.literal(6380)]),username,caDigest:sha})});
const signed=<T extends z.ZodType>(data:T)=>z.strictObject({data,signature:z.string().regex(/^[A-Za-z0-9+/]{86}==$/)});
const grant=signed(z.strictObject({v:z.literal("cache-probe-grant.v1"),ref,binding,issuedAt:ms,validUntil:ms}));
const authority=z.strictObject({grant,current:z.strictObject({ref,binding,operatorKey:key,lease:z.literal("claimed"),qualification:z.literal("current"),source:z.literal("current"),credential:z.literal("active"),egress:z.literal("active"),topology:z.literal("current"),validUntil:ms})});
const common={ref,grantDigest:sha,challenge:uuid,sessionId:uuid,observedAt:ms} as const;
const tls=signed(z.strictObject({...common,v:z.literal("cache-probe-peer.v1"),hostname:host,peerIp:privateIp,port:z.union([z.literal(6379),z.literal(6380)]),caDigest:sha,tlsVersion:z.literal("TLSv1.3"),verify:z.literal("full")}));
const result=signed(z.strictObject({...common,v:z.literal("cache-probe-identity.v1"),tlsReceiptDigest:sha,credential,commandDigest:sha,authenticatedAs:username,ping:z.literal("PONG")}));
export const cacheSchemas={ref,authority,tls,result};
export type CacheProbeRef=z.infer<typeof ref>;
export type CacheProbeBinding=z.infer<typeof binding>;
export type CacheAuthority=z.infer<typeof authority>;
export type CacheTlsWitness=z.infer<typeof tls>;
export type CacheIdentityWitness=z.infer<typeof result>;
export const cacheHash=(kind:string,v:unknown)=>digest(["zenith.external-cache-probe.v1",kind,v]);
export const CACHE_COMMAND_DIGEST=cacheHash("commands",["PING","ACL WHOAMI"]);
export function validCacheSignature(kind:"grant"|"tls"|"result",k:string,v:{data:unknown;signature:string}){
 try{return verify(null,Buffer.from(canonical(["zenith.external-cache-probe.v1",kind,v.data])),createPublicKey({key:Buffer.from(k,"base64"),type:"spki",format:"der"}),Buffer.from(v.signature,"base64"));}catch{return false;}
}
export type CacheDial=Readonly<{ref:CacheProbeRef;grantDigest:string;challenge:string;egressPolicyDigest:string;qualificationDigest:string;driverDigest:typeof CACHE_DRIVER_DIGEST;hostname:string;peerIp:string;port:6379|6380;caDigest:string;expiresAt:number}>;
export type CacheRead=Readonly<{ref:CacheProbeRef;grantDigest:string;challenge:string;sessionId:string;tlsReceiptDigest:string;username:string;credential:CacheProbeBinding["credential"];commandDigest:string;expiresAt:number}>;
export interface CacheSession{readonly peer:unknown;readIdentity(op:CacheRead,signal:AbortSignal):Promise<unknown>;abort():void}
export interface CachePorts{
 /** Must independently authenticate the worker and reread current native owner,
  * dedicated ACL, topology, private egress, secret and immutable source. Never
  * reflect browser inputs; never treat an unauthenticated request as authority. */
 readAuthority(ref:CacheProbeRef,signal:AbortSignal):Promise<unknown>;
 openPeer(d:CacheDial,signal:AbortSignal):Promise<CacheSession>;
}
