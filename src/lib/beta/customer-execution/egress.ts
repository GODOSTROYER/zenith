/** An application-specific HTTPS relay is not a port 443 allow rule. This fixed policy may
 * be used only on an independently qualified, customer-controlled relay, outside the app.
 * No forward proxy, user-selected upstream or transparent interception of Supabase TLS. */
import {createPublicKey,verify} from 'node:crypto';
import {z} from 'zod';
import {canonical,digest} from '@/lib/controlplane/digest';
import {supabaseAuthContract,permitsBasicSupabaseAuthRoute} from '@/lib/sources/supabase-auth-contract';
import {customerPublicKey} from './attestation';
const dns=z.string().max(253).regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/);
const hash=z.string().regex(/^[0-9a-f]{64}$/);
const id=z.string().max(128).regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/);
const date=z.string().datetime({precision:3});
export const customerAuthGateway=z.strictObject({key:customerPublicKey,signature:z.string().regex(/^[A-Za-z0-9+/]{86}==$/),
 body:z.strictObject({protocol:z.literal('customer-supabase-auth-relay.v2'),workspaceId:id,projectId:id,environmentId:id,accountId:z.string().regex(/^\d{12}$/),region:id,
  gatewayHost:dns.refine(h=>!h.endsWith('.supabase.co')),upstreamHost:z.string().regex(/^[a-z0-9]{20}\.supabase\.co$/),
  vpc:z.string().regex(/^vpc-[0-9a-f]{17}$/),securityGroup:z.string().regex(/^sg-[0-9a-f]{17}$/),endpointId:z.string().regex(/^vpce-[0-9a-f]{17}$/),
  defaultDeny:z.literal(true),directInternet:z.literal(false),certificateVerified:z.literal(true),forwardRedirects:z.literal(false),routesDigest:hash,observedAt:date,validUntil:date})});
type Egress={kind:'postgres'|'supabase-auth';host:string;port:number;policyReceipt:string};
type Policy={scope:{workspaceId:string;projectId:string;environmentId:string};accountId:string;region:string;vpc:string;securityGroup:string;egressSetDigest:string;observers:Record<string,string>;authGateway?:z.infer<typeof customerAuthGateway>};
// V1 also authorized registration, recovery and account changes. Neither its signature
// nor its network-binding receipt is ever reinterpreted as a narrow V2 qualification.
export const authRelayRoutesDigest=digest(supabaseAuthContract);
export const customerGatewayBytes=(body:unknown)=>Buffer.from(canonical(['zenith.customer.auth-gateway.v2',body]));
export const customerGatewayReceipt=(body:unknown,key:string)=>digest(['zenith.customer.auth-gateway.receipt.v2',body,key]);
/** Make no request. An independently commissioned relay must pass the raw request-target,
 * the original method and all header names BEFORE any rewrite, rebuild only allowed upstream
 * headers (never copy cookies, forwarding/proxy/hop-by-hop headers), bound the body and response,
 * terminate/verify TLS at both ends, and not follow redirects. Never log passwords or tokens. */
export function customerAuthRelayUpstream(g:z.infer<typeof customerAuthGateway>['body'],authority:string,method:string,rawPath:string,headerNames:readonly string[]){
 if(g.protocol!=='customer-supabase-auth-relay.v2'||g.routesDigest!==authRelayRoutesDigest||authority!==g.gatewayHost||!/^([a-z0-9]{20})\.supabase\.co$/.test(g.upstreamHost)||!permitsBasicSupabaseAuthRoute(method,rawPath))return null;
 if(!Array.isArray(headerNames)||headerNames.length>64||headerNames.some(n=>typeof n!=='string'||!/^[A-Za-z0-9-]{1,80}$/.test(n)||
  /^(?:forwarded|upgrade|proxy-connection|proxy-authorization|x-(?:http-?method(?:-override)?|method(?:-override)?|original-(?:url|uri|method)|rewrite-(?:url|uri|method)|forwarded(?:-.+)?))$/i.test(n)))return null;
 return 'https://'+g.upstreamHost+rawPath;
}
export function customerEgressQualified(p:Policy,rows:readonly Egress[],at=Date.now()){
 if(p.egressSetDigest!==digest(['customer-runtime.egress.v1',rows])||new Set(rows.map(r=>r.kind)).size!==rows.length||
  rows.some(r=>r.kind==='postgres'?r.port!==5432:r.kind!=='supabase-auth'||r.port!==443))return false;
 const auth=rows.find(x=>x.kind==='supabase-auth');if(!auth)return true;
 const att=customerAuthGateway.safeParse(p.authGateway);if(!att.success)return false;const {body:b,signature,key}=att.data;
 if(Object.values(p.observers).includes(key)||b.accountId!==p.accountId||b.region!==p.region||b.workspaceId!==p.scope.workspaceId||b.projectId!==p.scope.projectId||b.environmentId!==p.scope.environmentId||
 b.vpc!==p.vpc||b.securityGroup!==p.securityGroup||b.gatewayHost!==auth.host||b.routesDigest!==authRelayRoutesDigest||customerGatewayReceipt(b,key)!==auth.policyReceipt||
 !(Date.parse(b.observedAt)<=at&&at<Date.parse(b.validUntil)&&Date.parse(b.validUntil)-Date.parse(b.observedAt)<=86400000))return false;
 try{const sig=Buffer.from(signature,'base64');return sig.length===64&&sig.toString('base64')===signature&&verify(null,customerGatewayBytes(b),createPublicKey({key:Buffer.from(key,'base64'),format:'der',type:'spki'}),sig);}catch{return false;}
}
