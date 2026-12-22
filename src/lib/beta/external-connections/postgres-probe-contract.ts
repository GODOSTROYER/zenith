/**
 * Private operator/runner contracts only. Nothing in a public catalog, preview,
 * configuration display, or arbitrary browser request can supply these ports.
 * No driver, database URL, secret value, default authority, or network client.
 */
import {createPublicKey,verify} from "node:crypto";
import {z} from "zod";
import {canonical,digest} from "@/lib/controlplane/digest";

export const PG_IDENTITY_SQL = "SELECT pg_catalog.current_database() AS database_name, CURRENT_USER AS effective_role, SESSION_USER AS login_role, pg_catalog.current_setting('transaction_read_only') AS transaction_read_only" as const;
export const PG_PROBE_BUDGET = Object.freeze({authorityMs:750,connectMs:1500,statementMs:1000,totalMs:4500,maxApprovalMs:120000,maxEvidenceAgeMs:10000});

const id=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/);
const uuid4=z.string().regex(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
const sha=z.string().regex(/^[a-f0-9]{64}$/);
const timestamp=z.number().int().positive().max(8640000000000000);
const scope=z.strictObject({workspaceId:id,projectId:id,environmentId:id,serviceId:id});
const ref=z.strictObject({scope,probeId:uuid4,leaseId:uuid4,generation:z.number().int().positive().max(2147483647),runnerId:id});
const name=z.string().regex(/^[A-Za-z_][A-Za-z0-9_-]{0,62}$/);
const dns=z.string().max(240).regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/)
 .refine(x=>!/(^|\.)(?:localhost|local|internal|arpa|invalid|test|example|onion)$/.test(x));
const address=z.string().regex(/^(?:0|[1-9][0-9]{0,2})(?:\.(?:0|[1-9][0-9]{0,2})){3}$/)
 .refine(x=>x.split(".").every(o=>Number(o)<=255));
// This first implementation admits ONLY an enrolled private unicast IPv4 peer.
// Public/dual-stack/pooler endpoints need their own qualified network policy.
function privateEndpoint(x:string){const [a,b]=x.split(".").map(Number);return a===10||a===172&&b>=16&&b<=31||a===192&&b===168;}
const spki=z.string().regex(/^[A-Za-z0-9+/]{59}=$/).refine(x=>{
 try{const b=Buffer.from(x,"base64"),k=createPublicKey({key:b,type:"spki",format:"der"});return k.asymmetricKeyType==="ed25519"&&k.export({format:"der",type:"spki"}).equals(b)&&b.toString("base64")===x;}catch{return false;}
});
const binding=z.strictObject({
 purpose:z.literal("postgres-read-only-identity"),profile:z.literal("direct-private-ipv4-verify-full-v1"),
 ownerId:id,targetAccountId:id,targetRegion:id,mode:z.enum(["customer-owned","zenith-managed"]),sourceCommit:z.string().regex(/^[a-f0-9]{40}$/),
 sourceDigest:sha,targetDigest:sha,configDigest:sha,secretSetDigest:sha,egressPolicyDigest:sha,qualificationDigest:sha,
 // The private reader must validate separate positive commissioning, egress/role
 // safety, scope, custody and cutoffs. A review minted from this object alone is not authority.
 endpoint:z.strictObject({host:dns,port:z.literal(5432),peerIpv4:address.refine(privateEndpoint),database:name,loginRole:name,caBundleDigest:sha}),
 credential:z.strictObject({secretId:id,versionId:id}),observerPublicKey:spki,
});
const grant=z.strictObject({v:z.literal("pg-probe-authorization.v1"),ref,binding,issuedAt:timestamp,expiresAt:timestamp});
const signature=z.string().regex(/^[A-Za-z0-9+/]{86}==$/);
const signed=<T extends z.ZodType>(data:T)=>z.strictObject({data,signature});
const authority=z.strictObject({
 current:z.strictObject({ref,binding,leaseState:z.literal("claimed"),credentialState:z.literal("active"),
  qualificationState:z.literal("qualified"),sourceState:z.literal("current"),egressState:z.literal("active"),
  operatorPublicKey:spki,leaseExpiresAt:timestamp,credentialExpiresAt:timestamp,qualificationExpiresAt:timestamp,egressExpiresAt:timestamp}),
 authorization:signed(grant),
});
const common={ref,challenge:uuid4,approvalDigest:sha,sessionId:uuid4,observedAt:timestamp} as const;
const tls=signed(z.strictObject({...common,v:z.literal("pg-probe-tls.v1"),hostname:dns,peerIpv4:address,port:z.literal(5432),
 caBundleDigest:sha,tlsMode:z.literal("verify-full"),tlsVersion:z.enum(["TLSv1.2","TLSv1.3"])}));
const identity=signed(z.strictObject({...common,v:z.literal("pg-probe-result.v1"),queryDigest:sha,tlsReceiptDigest:sha,credential:z.strictObject({secretId:id,versionId:id}),
 database:name,effectiveRole:name,loginRole:name,rowCount:z.literal(1),readOnly:z.literal(true)}));
export type PostgresProbeRef=z.infer<typeof ref>;
export type PostgresProbeBinding=z.infer<typeof binding>;
export type PostgresProbeAuthority=z.infer<typeof authority>;
export type PostgresTlsWitness=z.infer<typeof tls>;
export type PostgresIdentityWitness=z.infer<typeof identity>;
export type PgDial=Readonly<{
 ref:PostgresProbeRef;challenge:string;approvalDigest:string;egressPolicyDigest:string;qualificationDigest:string;
 peerIpv4:string;port:5432;tls:Readonly<{servername:string;caBundleDigest:string;rejectUnauthorized:true;mode:"verify-full";minVersion:"TLSv1.2"}>;
 expiresAt:number;
}>;
export type PgIdentityOperation=Readonly<{
 ref:PostgresProbeRef;challenge:string;approvalDigest:string;sessionId:string;tlsReceiptDigest:string;query:typeof PG_IDENTITY_SQL;
 database:string;loginRole:string;credential:PostgresProbeBinding["credential"];expiresAt:number;
 options:Readonly<{defaultTransactionReadOnly:true;statementTimeoutMs:number;searchPath:"pg_catalog";allowRetries:false}>;
}>;
export interface PostgresProbeSession {
 /** Must be an actual peer-authenticated transport, before any database credential is resolved or sent. */
 readonly tlsWitness:unknown;
 /** Resolve only this immutable credential inside the runner's secret boundary;
  * never a DSN or ambient libpq options. Fixed statement on this same connection only. */
 readIdentity(operation:PgIdentityOperation,signal:AbortSignal):Promise<unknown>;
 /** Synchronously destroy socket, including pending reads; idempotent, no SQL or retries. */
 abort():void;
}
export interface PostgresProbeDependencies {
 /** Independent native read under authenticated, already-leased runner, not fields
  * from the submitter. Return null unless every current owner, grant, version and
  * observed network qualification still matches and is legal to probe. No writes. */
 readAuthority(reference:PostgresProbeRef,signal:AbortSignal):Promise<unknown>;
 /** Trusted isolated runner only. Dial the pinned peer without DNS/fallback/pool
  * or proxy, enforce enrolled CA/hostname. Release late/aborted connections. */
 openVerifiedTls(dial:PgDial,signal:AbortSignal):Promise<PostgresProbeSession>;
}
export const pgProbeSchemas={ref,authority,tls,identity} as const;
export const pgProbeDigest=(kind:string,x:unknown)=>digest(["zenith.external-postgres-probe.v1",kind,x]);
export const pgProbeQueryDigest=pgProbeDigest("query",PG_IDENTITY_SQL);
export function validProbeSignature(kind:"grant"|"tls"|"identity",key:string,s:{data:unknown;signature:string}){
 try{return verify(null,Buffer.from(canonical(["zenith.external-postgres-probe.v1",kind,s.data])),createPublicKey({key:Buffer.from(key,"base64"),format:"der",type:"spki"}),Buffer.from(s.signature,"base64"));}catch{return false;}
}
