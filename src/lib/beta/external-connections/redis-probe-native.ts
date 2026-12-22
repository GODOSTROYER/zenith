import {randomUUID} from "node:crypto";
import type {Socket} from "node:net";
import {qualifyAndProbeCache} from "./redis-probe";
import {CACHE_COMMAND_DIGEST,cacheHash as h} from "./redis-probe-contract";
import type {CacheDial,CacheRead,CachePorts,CacheProbeRef,CacheTlsWitness,CacheIdentityWitness} from "./redis-probe-contract";
import {establishCacheIdentityChannel,type NativeCacheChannel,type ReviewedCacheDriver} from "./redis-probe-channel";
type DeliveredPeer={ref:CacheProbeRef;challenge:string;grantDigest:string;egressPolicyDigest:string;qualificationDigest:string;socket:Socket;caPem:Uint8Array};
type DeliveredSecret={ref:CacheProbeRef;challenge:string;grantDigest:string;sessionId:string;secretId:string;versionId:string;validUntil:number;bytes:Uint8Array};
export interface IsolatedCacheCustody{
 driver:ReviewedCacheDriver;
 readAuthority:CachePorts["readAuthority"];
 /** Independently enforce durable one-start, tenant/fence, topology, private
  * route and immutable client measurement in isolated runner, not on web. */
 takeEnrolledPeer(dial:CacheDial,signal:AbortSignal):Promise<DeliveredPeer|null>;
 withVersionedPassword(read:CacheRead,consume:(x:DeliveredSecret)=>Promise<void>,signal:AbortSignal):Promise<void>;
 signObservation(kind:"tls"|"result",data:CacheTlsWitness["data"]|CacheIdentityWitness["data"],signal:AbortSignal):Promise<string|null>;
}
const bad=()=>new Error("Cache probe unavailable.");
const eq=(a:unknown,b:unknown)=>h("binding",a)===h("binding",b);
export function createIsolatedCacheProbe(custody:IsolatedCacheCustody){
 const ports:CachePorts={readAuthority:(r,s)=>custody.readAuthority(r,s),
  async openPeer(d,signal){
   let raw:Socket|undefined,ch:NativeCacheChannel|undefined;
   try{
    if(signal.aborted||d.expiresAt<=Date.now()||custody.driver.artifactDigest!==d.driverDigest)throw bad();
    const p=await custody.takeEnrolledPeer(d,signal);if(!p)throw bad();raw=p.socket;
    if(signal.aborted||!eq(p.ref,d.ref)||p.challenge!==d.challenge||p.grantDigest!==d.grantDigest||p.egressPolicyDigest!==d.egressPolicyDigest||p.qualificationDigest!==d.qualificationDigest)throw bad();
    const c=ch=await establishCacheIdentityChannel(raw,{peerIp:d.peerIp,port:d.port,hostname:d.hostname,caDigest:d.caDigest,caPem:p.caPem,expiresAt:d.expiresAt},custody.driver,signal);
    const common={ref:d.ref,grantDigest:d.grantDigest,challenge:d.challenge,sessionId:randomUUID()};
    const w:CacheTlsWitness["data"]={...common,v:"cache-probe-peer.v1",observedAt:Date.now(),peerIp:c.peerIp,port:d.port,hostname:c.hostname,caDigest:c.caDigest,tlsVersion:"TLSv1.3",verify:"full"};
    const sig=await custody.signObservation("tls",w,signal);if(!sig||signal.aborted)throw bad();
    const peer={data:w,signature:sig},tlsReceiptDigest=h("peer-receipt",peer);let used=false;
    return {peer,abort:()=>c.abort(),async readIdentity(r,qsignal){
     if(used||signal.aborted||qsignal.aborted||r.expiresAt<=Date.now()||r.expiresAt>d.expiresAt||!eq(r.ref,d.ref)||r.challenge!==d.challenge||
      r.grantDigest!==d.grantDigest||r.sessionId!==common.sessionId||r.tlsReceiptDigest!==tlsReceiptDigest||r.commandDigest!==CACHE_COMMAND_DIGEST)throw bad();
     used=true;let calls=0,x:CacheIdentityWitness["data"]|undefined;
     await custody.withVersionedPassword(r,async v=>{
      if(++calls!==1||signal.aborted||qsignal.aborted||r.expiresAt<=Date.now()||!eq(v.ref,r.ref)||v.challenge!==r.challenge||v.grantDigest!==r.grantDigest||
       v.sessionId!==r.sessionId||v.secretId!==r.credential.secretId||v.versionId!==r.credential.versionId||!Number.isSafeInteger(v.validUntil)||v.validUntil<=Date.now())throw bad();
      const limited=new AbortController();
      const abort=()=>limited.abort();signal.addEventListener("abort",abort,{once:true});qsignal.addEventListener("abort",abort,{once:true});
      const t=setTimeout(abort,Math.max(1,Math.min(1000,v.validUntil-Date.now(),r.expiresAt-Date.now())));
      try{const observed=await c.readFixed(r.username,v.bytes,limited.signal);if(limited.signal.aborted||Date.now()>=v.validUntil||Date.now()>=r.expiresAt)throw bad();
       x={...common,v:"cache-probe-identity.v1",observedAt:Date.now(),tlsReceiptDigest,credential:r.credential,commandDigest:r.commandDigest,...observed};
      }finally{clearTimeout(t);qsignal.removeEventListener("abort",abort);signal.removeEventListener("abort",abort);}
     },qsignal);
     if(calls!==1||!x||signal.aborted||qsignal.aborted||Date.now()>=r.expiresAt)throw bad();
     const ss=await custody.signObservation("result",x,qsignal);if(!ss||signal.aborted||qsignal.aborted)throw bad();return {data:x,signature:ss};
    }};
   }catch{if(ch)ch.abort();else if(raw&&!raw.destroyed)raw.destroy();throw bad();}
  }};
 return (ref:unknown)=>qualifyAndProbeCache(ref,ports);
}
