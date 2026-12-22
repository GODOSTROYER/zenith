/** Explicit runner composition only. No production factory or network opener is
 * registered. The supervisor supplies a one-use already-connected socket for
 * the exact authenticated job, never a generic "connect(host)" credential.
 */
import type {Socket} from "node:net";
import {randomUUID} from "node:crypto";
import {establishPg17IdentityChannel, type Pg17NativeChannel} from "./postgres-probe-channel";
import {qualifyAndProbePostgres} from "./postgres-probe";
import {PG_IDENTITY_SQL,pgProbeDigest as h,pgProbeQueryDigest} from "./postgres-probe-contract";
import type {PgDial,PgIdentityOperation,PostgresProbeDependencies,PostgresProbeRef,PostgresTlsWitness,PostgresIdentityWitness} from "./postgres-probe-contract";

type PeerDelivery={socket:Socket;caPem:Uint8Array;ref:PostgresProbeRef;challenge:string;approvalDigest:string;qualificationDigest:string;egressPolicyDigest:string};
type PasswordDelivery={bytes:Uint8Array;ref:PostgresProbeRef;challenge:string;approvalDigest:string;sessionId:string;secretId:string;versionId:string;validUntil:number};
export interface IsolatedPg17RunnerCustody{
 readAuthority:PostgresProbeDependencies["readAuthority"];
 /** Must authenticate this worker and independently consume one native lease+
  * exact allowlisted socket in an isolated egress compartment. No fallback on
  * uncertain delivery. Not implemented by the preview or product control plane. */
 takeEnrolledPeer(dial:PgDial,signal:AbortSignal):Promise<PeerDelivery|null>;
 /** Resolve the exact immutable secret version after TLS; return no plaintext
  * to the caller. Revalidate server-side scope and port identity on delivery.
  * Supervisor cleans up all copies on timeout; driver processes are disposable. */
 withVersionedPassword(op:PgIdentityOperation,consume:(delivery:PasswordDelivery)=>Promise<void>,signal:AbortSignal):Promise<void>;
 /** Compartmented observer may sign only a genuine scoped result from this
  * native runner after checking the same enrolled fence. No ambient signer. */
 signObservation(kind:"tls"|"identity",data:PostgresTlsWitness["data"]|PostgresIdentityWitness["data"],signal:AbortSignal):Promise<string|null>;
}
const bad=()=>new Error("Probe unavailable.");
const same=(a:unknown,b:unknown)=>h("binding",a)===h("binding",b);
export function createIsolatedPg17Probe(custody:IsolatedPg17RunnerCustody){
 const deps:PostgresProbeDependencies={readAuthority:(r,s)=>custody.readAuthority(r,s),
  async openVerifiedTls(dial,signal){
   let raw:Socket|undefined,channel:Pg17NativeChannel|undefined;
   try{
    if(signal.aborted||Date.now()>=dial.expiresAt)throw bad();
    const p=await custody.takeEnrolledPeer(dial,signal);if(!p)throw bad();raw=p.socket;
    if(signal.aborted||!same(dial.ref,p.ref)||p.approvalDigest!==dial.approvalDigest||p.challenge!==dial.challenge||
     p.qualificationDigest!==dial.qualificationDigest||p.egressPolicyDigest!==dial.egressPolicyDigest)throw bad();
    const ch=channel=await establishPg17IdentityChannel(raw,{peerIpv4:dial.peerIpv4,port:dial.port,hostname:dial.tls.servername,caBundleDigest:dial.tls.caBundleDigest,caPem:p.caPem,expiresAt:dial.expiresAt},signal);
    const sessionId=randomUUID(),common={ref:dial.ref,challenge:dial.challenge,approvalDigest:dial.approvalDigest,sessionId};
    const data:PostgresTlsWitness["data"]={...common,v:"pg-probe-tls.v1",observedAt:Date.now(),hostname:ch.hostname,peerIpv4:ch.peerIpv4,port:5432,caBundleDigest:ch.caBundleDigest,tlsMode:"verify-full",tlsVersion:ch.tlsVersion};
    const signature=await custody.signObservation("tls",data,signal);if(!signature||signal.aborted)throw bad();
    const tlsWitness={data,signature},tlsReceiptDigest=h("tls-witness",tlsWitness);
    let used=false;
    return {tlsWitness,abort:()=>ch.abort(),async readIdentity(op,qsignal){
     if(used||signal.aborted||qsignal.aborted||Date.now()>=op.expiresAt||op.expiresAt>dial.expiresAt||
      !same(op.ref,dial.ref)||op.challenge!==dial.challenge||op.approvalDigest!==dial.approvalDigest||
      op.sessionId!==sessionId||op.tlsReceiptDigest!==tlsReceiptDigest||op.query!==PG_IDENTITY_SQL)throw bad();
     used=true;let calls=0;
     let result:PostgresIdentityWitness["data"]|undefined;
     await custody.withVersionedPassword(op,async d=>{
      if(++calls!==1||signal.aborted||qsignal.aborted||!same(d.ref,op.ref)||d.challenge!==op.challenge||d.sessionId!==op.sessionId||d.approvalDigest!==op.approvalDigest||
       d.secretId!==op.credential.secretId||d.versionId!==op.credential.versionId||!Number.isSafeInteger(d.validUntil)||d.validUntil<=Date.now())throw bad();
      const limit=Math.min(op.options.statementTimeoutMs,op.expiresAt-Date.now(),d.validUntil-Date.now());
      const rr=await ch.readFixedIdentity(op.database,op.loginRole,d.bytes,limit,qsignal);
      if(Date.now()>=d.validUntil||Date.now()>=op.expiresAt)throw bad();
      result={...common,v:"pg-probe-result.v1",queryDigest:pgProbeQueryDigest,tlsReceiptDigest,credential:op.credential,rowCount:1,...rr,observedAt:Date.now()};
     },qsignal);
     if(calls!==1||!result||signal.aborted||qsignal.aborted||Date.now()>=op.expiresAt)throw bad();
     const signature=await custody.signObservation("identity",result,qsignal);
     if(!signature||signal.aborted||qsignal.aborted)throw bad();return {data:result,signature};
    }};
   }catch{channel?.abort();raw?.destroy();throw bad();}
  }};
 return (ref:unknown)=>qualifyAndProbePostgres(ref,deps);
}
