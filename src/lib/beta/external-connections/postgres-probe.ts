/**
 * Isolated runner orchestration ONLY. No production composition, route,
 * credential lookup, driver, socket, storage or release/promotion dependency.
 */
import {randomUUID} from "node:crypto";
import {PG_IDENTITY_SQL,PG_PROBE_BUDGET as budget,pgProbeDigest as hash,pgProbeQueryDigest,pgProbeSchemas as s,validProbeSignature as signed} from "./postgres-probe-contract";
import type {PostgresProbeDependencies,PostgresProbeRef,PostgresProbeSession} from "./postgres-probe-contract";

type Failure="not-qualified"|"deadline-exceeded"|"transport-unavailable"|"identity-not-confirmed";
export type PostgresProbeResult=
 |{status:"not-confirmed";reason:Failure}
 |{status:"identity-observed";observedAt:string;evidenceDigest:string};
const stopped=(reason:Failure):PostgresProbeResult=>({status:"not-confirmed",reason});
const denied=Symbol(),expired=Symbol(),mismatch=Symbol();
const eq=(a:unknown,b:unknown)=>hash("compare",a)===hash("compare",b);
const close=(c:PostgresProbeSession|undefined)=>{try{c?.abort();}catch{/* Never expose transport exceptions. */}};
/** No timer callback continues work or sends a retry; late sessions are destroyed.
 * The private transport must additionally enforce its own socket deadline. */
function bounded<T>(fn:()=>Promise<T>,maxMs:number,controller:AbortController,late?:(value:T)=>void):Promise<T>{
 return new Promise<T>((resolve,reject)=>{
  if(controller.signal.aborted||maxMs<=0){reject(expired);return;}
  let done=false;
  const expire=()=>{if(!done){done=true;clearTimeout(timer);controller.signal.removeEventListener("abort",expire);controller.abort();reject(expired);}};
  const timer=setTimeout(expire,maxMs);
  controller.signal.addEventListener("abort",expire,{once:true});
  const finish=()=>{done=true;clearTimeout(timer);controller.signal.removeEventListener("abort",expire);};
  Promise.resolve().then(()=>{if(done||controller.signal.aborted)throw expired;return fn();}).then(v=>{
   if(done){late?.(v);return;}finish();resolve(v);
  },e=>{if(!done){finish();reject(e);}});
 });
}
function checked(input:unknown,ref:PostgresProbeRef,now:number){
 const row=s.authority.safeParse(input);if(!row.success)throw denied;
 const {current:c,authorization:a}=row.data,g=a.data;
 const until=Math.min(g.expiresAt,c.leaseExpiresAt,c.credentialExpiresAt,c.qualificationExpiresAt,c.egressExpiresAt);
 if(!eq(ref,c.ref)||!eq(ref,g.ref)||!eq(c.binding,g.binding)||c.operatorPublicKey===c.binding.observerPublicKey||
   !signed("grant",c.operatorPublicKey,a)||g.issuedAt>now||g.expiresAt-g.issuedAt>budget.maxApprovalMs||until<=now)throw denied;
 return {binding:c.binding,approvalDigest:hash("approved",a),authorityIdentity:hash("current-issuer",c.operatorPublicKey),
  until,issuedAt:g.issuedAt};
}
const fresh=(stamp:number,since:number,now:number)=>stamp>=since&&stamp<=now&&now-stamp<=budget.maxEvidenceAgeMs;
/** Accept ONLY an unadorned server-issued lookup key. The lookup itself never
 * confers permission; each positive result requires independent current authority.
 * At most one connection and one fixed SELECT; no fallback or dispatch path. */
export async function qualifyAndProbePostgres(requestRef:unknown,deps:PostgresProbeDependencies):Promise<PostgresProbeResult>{
 const parsed=s.ref.safeParse(requestRef);if(!parsed.success)return stopped("not-qualified");
 const ref=parsed.data,ctrl=new AbortController(),started=Date.now(),mono=performance.now();
 let session:PostgresProbeSession|undefined;
 let until=Infinity;
 const limit=(part:number)=>Math.floor(Math.min(part,budget.totalMs-(performance.now()-mono),until-Date.now()));
 const alive=()=>{if(ctrl.signal.aborted||limit(budget.totalMs)<=0||Date.now()<started)throw expired;};
 const current=async()=>{alive();let value:unknown;
  try{value=await bounded(()=>deps.readAuthority(ref,ctrl.signal),limit(budget.authorityMs),ctrl);}catch(e){throw e===expired?expired:denied;}
  alive();return checked(value,ref,Date.now());};
 try{
  const first=await current();until=first.until;
  const {binding:b,approvalDigest}=first,endpoint=b.endpoint,challenge=randomUUID();
  const recheck=async()=>{const next=await current();
   if(next.approvalDigest!==approvalDigest||next.authorityIdentity!==first.authorityIdentity)throw denied;
   until=Math.min(until,next.until);alive();
  };
  alive();
  session=await bounded(()=>deps.openVerifiedTls({ref,challenge,approvalDigest,egressPolicyDigest:b.egressPolicyDigest,qualificationDigest:b.qualificationDigest,
   peerIpv4:endpoint.peerIpv4,port:endpoint.port,tls:{servername:endpoint.host,caBundleDigest:endpoint.caBundleDigest,rejectUnauthorized:true,mode:"verify-full",minVersion:"TLSv1.2"},expiresAt:until},ctrl.signal),limit(budget.connectMs),ctrl,close);
  alive();
  const proof=s.tls.safeParse(session.tlsWitness);if(!proof.success)throw mismatch;
  const w=proof.data.data;
  if(!signed("tls",b.observerPublicKey,proof.data)||!eq(w.ref,ref)||w.challenge!==challenge||w.approvalDigest!==approvalDigest||!fresh(w.observedAt,Math.max(started,first.issuedAt),Date.now())||
    w.hostname!==endpoint.host||w.peerIpv4!==endpoint.peerIpv4||w.port!==endpoint.port||w.caBundleDigest!==endpoint.caBundleDigest)throw mismatch;
  // A grant may have been revoked during TLS. No credential is even referenced
  // to the transport until the peer AND live grant have both been rechecked.
  await recheck();
  const tlsReceiptDigest=hash("tls-witness",proof.data);
  const readAt=Date.now(),statementMs=limit(budget.statementMs);if(statementMs<=0)throw expired;
  const established=session;
  const wire=await bounded(()=>established.readIdentity({ref,challenge,approvalDigest,sessionId:w.sessionId,tlsReceiptDigest,query:PG_IDENTITY_SQL,
   database:endpoint.database,loginRole:endpoint.loginRole,credential:b.credential,expiresAt:until,
   options:{defaultTransactionReadOnly:true,statementTimeoutMs:statementMs,searchPath:"pg_catalog",allowRetries:false}},ctrl.signal),statementMs,ctrl);
  // Close the connection before returning or revalidating any evidence.
  close(session);session=undefined;alive();
  const observed=s.identity.safeParse(wire);if(!observed.success)throw mismatch;
  const e=observed.data.data;
  if(!signed("identity",b.observerPublicKey,observed.data)||!eq(e.ref,ref)||e.challenge!==challenge||e.sessionId!==w.sessionId||e.approvalDigest!==approvalDigest||
   e.queryDigest!==pgProbeQueryDigest||e.tlsReceiptDigest!==tlsReceiptDigest||!eq(e.credential,b.credential)||
   !fresh(e.observedAt,Math.max(readAt,w.observedAt),Date.now())||e.database!==endpoint.database||e.effectiveRole!==endpoint.loginRole||e.loginRole!==endpoint.loginRole)throw mismatch;
  await recheck();alive();
  return {status:"identity-observed",observedAt:new Date(e.observedAt).toISOString(),evidenceDigest:hash("redacted-evidence",observed.data)};
 }catch(e){return stopped(e===denied?"not-qualified":e===expired?"deadline-exceeded":e===mismatch?"identity-not-confirmed":"transport-unavailable");}
 finally{ctrl.abort();close(session);}
}
