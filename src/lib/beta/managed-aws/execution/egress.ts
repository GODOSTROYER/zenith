/** Only an independently qualified private TCP/TLS relay may add fixed egress to a managed task.
 * No resolver, NAT, security group, DNS record, proxy, or endpoint is created by this module. */
import {z} from "zod";
import {digest} from "@/lib/controlplane/digest";
import type {StageClaim} from "../../execution-protocol/contracts";
import {sha,imageDigest,stamp,type StoredAssignment} from "../authority";
import {fresh,refDigest,verifyProof} from "./types";
import type {ManagedQualification} from "./policy";
const sg=z.string().regex(/^sg-[a-f0-9]{17}$/),endpoint=z.string().regex(/^vpce-[a-f0-9]{17}$/);
export const supabaseAuthContract={format:"zenith.supabase-auth-origin.v1",allowed:["GET /auth/v1/user","POST /auth/v1/logout","POST /auth/v1/token?grant_type=password","POST /auth/v1/token?grant_type=refresh_token"],exactMethodPathQuery:true,terminateAndRevalidateTLS:true,allowRedirects:false,allowAlternateAuthority:false,allowMethodOverride:false,rejectNonCanonicalUri:true,allowUpgrade:false,allowConnect:false,allowOtherAuthRoutes:false} as const;
export const relaySchema=z.strictObject({
 kind:z.enum(["postgres","supabase-auth"]),host:z.string().max(220).regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/),
 port:z.union([z.literal(5432),z.literal(443)]),policyReceipt:sha,secretSetDigest:sha,configDigest:sha,
 vpcId:z.string().regex(/^vpc-[a-f0-9]{17}$/),accountId:z.string().regex(/^\d{12}$/),region:z.string().max(24),
 endpointId:endpoint,endpointSg:sg,endpointServiceId:z.string().regex(/^vpce-svc-[a-f0-9]{17}$/),
 privateZoneId:z.string().regex(/^Z[A-Z0-9]{6,32}$/),relayImage:imageDigest,
 // References a real out-of-band qualification: no cloud API credentials for workload, no connect-forwarding,
 // pinned destination, namespace/port, TLS identity and secret host/version (never plaintext in this record).
 upstreamContractDigest:sha,authRoutePolicyDigest:sha.optional(),qualificationAt:stamp,qualificationUntil:stamp,
}).refine(r=>r.kind==="supabase-auth"?r.authRoutePolicyDigest===digest(supabaseAuthContract):r.authRoutePolicyDigest===undefined);
export type ApprovedRelay=z.infer<typeof relaySchema>;
export interface RequiredEgress {kind:string;host:string;port:number;policyReceipt:string}
const pick=(r:RequiredEgress)=>({kind:r.kind,host:r.host,port:r.port,policyReceipt:r.policyReceipt});
export function approvedRelays(a:StoredAssignment,q:ManagedQualification,requested:readonly RequiredEgress[],configDigest:string,secretSetDigest:string,now=Date.now()):ApprovedRelay[]|null{
 const out:ApprovedRelay[]=[];
 for(const req of requested){const rows=q.egressRelays.filter(r=>digest(pick(r))===digest(pick(req)));if(rows.length!==1)return null;
  const r=rows[0];if(r.configDigest!==configDigest||r.secretSetDigest!==secretSetDigest||!fresh(r.qualificationAt,r.qualificationUntil,now,86400000)||
   Date.parse(r.qualificationUntil)-Date.parse(r.qualificationAt)>86400000||r.accountId!==a.operator.managedWorkloadAccountId||r.region!==a.operator.region||
   r.vpcId!==a.network.vpcId||[a.network.appSg,a.network.ingressSg,a.network.endpointSg].includes(r.endpointSg)||
   (r.kind==="supabase-auth"?r.authRoutePolicyDigest!==digest(supabaseAuthContract):r.authRoutePolicyDigest!==undefined)||r.port!==(r.kind==="postgres"?5432:443))return null;
  out.push(r);
 }
 return new Set(out.map(r=>r.endpointSg)).size===out.length&&new Set(out.map(r=>r.endpointId)).size===out.length?out.sort((a,b)=>a.kind.localeCompare(b.kind)):null;
}
export function expectedRelayProof(c:StageClaim,a:StoredAssignment,r:ApprovedRelay[]){
 return {scopeDigest:refDigest(c),tenantScope:a.scope,configDigest:c.configDigest,secretSetDigest:c.secretSetDigest,accountId:a.operator.managedWorkloadAccountId,region:a.operator.region,
  appGroup:a.network.appSg,vpcId:a.network.vpcId,noPublicRoute:true,noAlternateResolver:true,noWildcardDestinations:true,
  routes:r.map(x=>({...pick(x),vpcId:x.vpcId,endpointId:x.endpointId,endpointSg:x.endpointSg,privateZoneId:x.privateZoneId,privateDnsName:x.host,
    endpointStatus:"available",endpointService:"com.amazonaws.vpce."+x.region+"."+x.endpointServiceId,ownership:x.accountId,
    upstreamContractDigest:x.upstreamContractDigest,relayImage:x.relayImage,applicationProtocol:x.kind==="postgres"?"postgres-tls-verify-full":"https-tls-verify-host",
    upstreamHost:x.host,upstreamPort:x.port,allowsConnectProxy:false,otherAllowedDestinations:0,...(x.kind==="supabase-auth"?{authRoutePolicyDigest:x.authRoutePolicyDigest,measuredL7:supabaseAuthContract}:{})}))};
}
const measurement=z.strictObject({scopeDigest:sha,observedAt:stamp,validUntil:stamp,projection:z.unknown()});
export function verifyRelayProof(c:StageClaim,a:StoredAssignment,q:ManagedQualification,relays:ApprovedRelay[],wire:unknown,now=Date.now()){
 if(!relays.length)return true;
 const p=verifyProof("egress-native",wire,q.monitorSigner,measurement);
 return !!p&&fresh(p.observedAt,p.validUntil,now)&&p.scopeDigest===refDigest(c)&&digest(p.projection)===digest(expectedRelayProof(c,a,relays));
}
