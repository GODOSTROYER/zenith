import {randomUUID} from "node:crypto";
import {CACHE_COMMAND_DIGEST,CACHE_LIMITS as B,cacheHash as h,cacheSchemas as Z,validCacheSignature as signed} from "./redis-probe-contract";
import type {CachePorts,CacheProbeRef,CacheSession} from "./redis-probe-contract";
const denied=Symbol(),timeout=Symbol(),invalid=Symbol();
type Reason="not-qualified"|"deadline-exceeded"|"identity-not-confirmed"|"transport-unavailable";
export type CacheProbeResult={status:"not-confirmed";reason:Reason}|{status:"identity-observed";observedAt:string;evidenceDigest:string};
const no=(reason:Reason):CacheProbeResult=>({status:"not-confirmed",reason});
const eq=(a:unknown,b:unknown)=>h("equality",a)===h("equality",b);
const close=(c?:CacheSession)=>{try{c?.abort();}catch{/* No raw transport errors. */}};
function within<T>(fn:()=>Promise<T>,ms:number,ctrl:AbortController,late?:(x:T)=>void):Promise<T>{
 return new Promise((yes,nope)=>{
  if(ctrl.signal.aborted||ms<=0){nope(timeout);return;}
  let ended=false;const clean=()=>{ended=true;clearTimeout(t);ctrl.signal.removeEventListener("abort",expire);};
  const expire=()=>{if(!ended){clean();ctrl.abort();nope(timeout);}};const t=setTimeout(expire,ms);
  ctrl.signal.addEventListener("abort",expire,{once:true});
  Promise.resolve().then(()=>{if(ended)throw timeout;return fn();}).then(v=>{if(ended){late?.(v);return;}clean();yes(v);},e=>{if(!ended){clean();nope(e);}});
 });
}
function attest(x:unknown,ref:CacheProbeRef,now:number){
 const a=Z.authority.safeParse(x);if(!a.success)throw denied;
 const {current:c,grant:g}=a.data,d=g.data,until=Math.min(c.validUntil,d.validUntil);
 if(!eq(c.ref,ref)||!eq(d.ref,ref)||!eq(c.binding,d.binding)||c.operatorKey===d.binding.observerKey||
  !signed("grant",c.operatorKey,g)||d.issuedAt>now||d.validUntil-d.issuedAt>B.maxApprovalMs||until<=now)throw denied;
 return {binding:d.binding,until,issuer:c.operatorKey,grantDigest:h("grant-receipt",g),issuedAt:d.issuedAt};
}
/** Runner-only; no default driver/registration, no arbitrary command, key read,
 * cluster discovery, retry, provision, release or store operation. */
export async function qualifyAndProbeCache(input:unknown,ports:CachePorts):Promise<CacheProbeResult>{
 const p=Z.ref.safeParse(input);if(!p.success)return no("not-qualified");
 const ref=p.data,ctrl=new AbortController(),start=Date.now(),mono=performance.now();let until=Infinity,session:CacheSession|undefined;
 const limit=(ms:number)=>Math.floor(Math.min(ms,B.totalMs-(performance.now()-mono),until-Date.now()));
 const live=()=>{if(limit(B.totalMs)<=0||ctrl.signal.aborted||Date.now()<start)throw timeout;};
 const current=async()=>{live();let x:unknown;try{x=await within(()=>ports.readAuthority(ref,ctrl.signal),limit(B.authorityMs),ctrl);}catch(e){throw e===timeout?timeout:denied;}live();return attest(x,ref,Date.now());};
 try{
  const a=await current();until=a.until;const b=a.binding,e=b.endpoint,challenge=randomUUID();
  const check=async()=>{const n=await current();if(n.grantDigest!==a.grantDigest||n.issuer!==a.issuer)throw denied;until=Math.min(until,n.until);live();};
  live();session=await within(()=>ports.openPeer({ref,challenge,grantDigest:a.grantDigest,egressPolicyDigest:b.egressPolicyDigest,qualificationDigest:b.qualificationDigest,
   driverDigest:b.driverDigest,peerIp:e.peerIp,port:e.port,hostname:e.hostname,caDigest:e.caDigest,expiresAt:until},ctrl.signal),limit(B.connectMs),ctrl,close);
  live();const peer=Z.tls.safeParse(session.peer);if(!peer.success)throw invalid;const w=peer.data.data;
  if(!eq(w.ref,ref)||w.challenge!==challenge||w.grantDigest!==a.grantDigest||!signed("tls",b.observerKey,peer.data)||w.hostname!==e.hostname||w.peerIp!==e.peerIp||w.port!==e.port||w.caDigest!==e.caDigest||w.observedAt<Math.max(start,a.issuedAt)||w.observedAt>Date.now())throw invalid;
  await check();const tlsReceiptDigest=h("peer-receipt",peer.data),readStart=Date.now(),c=session;
  const out=await within(()=>c.readIdentity({ref,challenge,sessionId:w.sessionId,grantDigest:a.grantDigest,tlsReceiptDigest,credential:b.credential,commandDigest:CACHE_COMMAND_DIGEST,username:e.username,expiresAt:until},ctrl.signal),limit(B.operationMs),ctrl);
  close(session);session=undefined;live();
  const obs=Z.result.safeParse(out);if(!obs.success)throw invalid;const r=obs.data.data;
  if(!eq(r.ref,ref)||!signed("result",b.observerKey,obs.data)||r.grantDigest!==a.grantDigest||r.challenge!==challenge||r.sessionId!==w.sessionId||r.tlsReceiptDigest!==tlsReceiptDigest||
   !eq(r.credential,b.credential)||r.commandDigest!==CACHE_COMMAND_DIGEST||r.authenticatedAs!==e.username||r.observedAt<Math.max(readStart,w.observedAt)||r.observedAt>Date.now())throw invalid;
  await check();return {status:"identity-observed",observedAt:new Date(r.observedAt).toISOString(),evidenceDigest:h("redacted-result",obs.data)};
 }catch(e){return no(e===denied?"not-qualified":e===timeout?"deadline-exceeded":e===invalid?"identity-not-confirmed":"transport-unavailable");}
 finally{ctrl.abort();close(session);}
}
