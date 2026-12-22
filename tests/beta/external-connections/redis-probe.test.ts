import {generateKeyPairSync,randomUUID,sign,type KeyObject} from "node:crypto";
import {Socket} from "node:net";
import {afterEach,describe,expect,it,vi} from "vitest";
import {canonical} from "@/lib/controlplane/digest";
import {CACHE_COMMAND_DIGEST,CACHE_DRIVER_DIGEST,CACHE_LIMITS,cacheHash as h} from "@/lib/beta/external-connections/redis-probe-contract";
import type {CacheAuthority,CacheProbeBinding,CacheDial,CacheRead,CacheSession,CacheTlsWitness,CacheIdentityWitness} from "@/lib/beta/external-connections/redis-probe-contract";
import {qualifyAndProbeCache} from "@/lib/beta/external-connections/redis-probe";
import {createIsolatedCacheProbe} from "@/lib/beta/external-connections/redis-probe-native";
const key=()=>{const k=generateKeyPairSync("ed25519");return {priv:k.privateKey,pub:k.publicKey.export({format:"der",type:"spki"}).toString("base64")};};
const signV=<T>(k:KeyObject,kind:string,data:T,domain="zenith.external-cache-probe.v1")=>({data,signature:sign(null,Buffer.from(canonical([domain,kind,data])),k).toString("base64")});
const operator=key(),runner=key(),other=key();
const ref={scope:{workspaceId:"w",projectId:"p",environmentId:"e",serviceId:"s"},probeId:randomUUID(),leaseId:randomUUID(),runnerId:"runner-a",generation:2};
function fixture(engine:"redis"|"valkey"="redis"){
 const now=Date.now(),binding:CacheProbeBinding={purpose:"existing-cache-acl-identity.v1",engine,topology:"standalone",mode:"customer-owned",ownerId:"org-a",targetAccountId:"pilot",targetRegion:"ap-south-1",
  sourceCommit:"a".repeat(40),sourceDigest:"1".repeat(64),targetDigest:"2".repeat(64),configDigest:"3".repeat(64),secretSetDigest:"4".repeat(64),egressPolicyDigest:"5".repeat(64),qualificationDigest:"6".repeat(64),topologyReceiptDigest:"7".repeat(64),driverDigest:CACHE_DRIVER_DIGEST,credential:{secretId:"bound-secret",versionId:"x27"},observerKey:runner.pub,
  endpoint:{hostname:"cache.private.example.org",peerIp:"10.24.2.6",port:6379,username:"named_reader",caDigest:"f".repeat(64)}};
 const grantData:CacheAuthority["grant"]["data"]={v:"cache-probe-grant.v1",ref,binding,issuedAt:now-500,validUntil:now+60000};
 const authority:CacheAuthority={grant:signV(operator.priv,"grant",grantData),current:{ref,binding,operatorKey:operator.pub,lease:"claimed",qualification:"current",source:"current",credential:"active",egress:"active",topology:"current",validUntil:now+50000}};
 const changes={authority:(a:CacheAuthority,i:number):unknown=>{void i;return a;},peer:(a:CacheTlsWitness):unknown=>a,result:(a:CacheIdentityWitness):unknown=>a};
 let reads=0;const readAuthority=vi.fn(async()=>changes.authority(structuredClone(authority),++reads)),abort=vi.fn();
 const readIdentity=vi.fn(async(o:CacheRead)=>{
  const data:CacheIdentityWitness["data"]={ref,grantDigest:o.grantDigest,challenge:o.challenge,sessionId:o.sessionId,observedAt:Date.now(),v:"cache-probe-identity.v1",tlsReceiptDigest:o.tlsReceiptDigest,credential:o.credential,commandDigest:CACHE_COMMAND_DIGEST,authenticatedAs:binding.endpoint.username,ping:"PONG"};
  return changes.result(signV(runner.priv,"result",data));
 });
 const openPeer=vi.fn(async(d:CacheDial,_signal:AbortSignal):Promise<CacheSession>=>({abort,readIdentity,peer:changes.peer(signV(runner.priv,"tls",{ref,grantDigest:d.grantDigest,challenge:d.challenge,sessionId:randomUUID(),observedAt:Date.now(),v:"cache-probe-peer.v1",hostname:d.hostname,peerIp:d.peerIp,port:d.port,caDigest:d.caDigest,tlsVersion:"TLSv1.3",verify:"full"}))}));
 const ports={openPeer,readAuthority};return {binding,authority,changes,openPeer,readAuthority,readIdentity,abort,ports,run:()=>qualifyAndProbeCache(ref,ports)};
}
afterEach(()=>vi.useRealTimers());
describe("private fixed cache identity controller (synthetic signed authority)",()=>{
 it.each(["redis","valkey"] as const)("only reports an observed protocol identity for reviewed %s, not engine proof, DB data or usability",async e=>{
  const f=fixture(e),r=await f.run();expect(r).toEqual({status:"identity-observed",evidenceDigest:expect.stringMatching(/^[a-f0-9]{64}$/),observedAt:expect.stringMatching(/Z$/)});
  expect(f.openPeer).toHaveBeenCalledTimes(1);expect(f.readIdentity).toHaveBeenCalledTimes(1);expect(f.abort).toHaveBeenCalledTimes(1);expect(f.readAuthority).toHaveBeenCalledTimes(3);
  expect(JSON.stringify(f.openPeer.mock.calls[0][0])).not.toMatch(/named_reader|bound-secret|x27/);
  expect(JSON.stringify(r)).not.toMatch(/redis|valkey|named_reader|private.example|10.24|bound-secret|x27/);
 });
 it("does not accept a browser locator, arbitrary command or review token",async()=>{
  const f=fixture();expect(await qualifyAndProbeCache({...ref,url:"rediss://hidden",command:"GET",key:"private"},f.ports)).toEqual({status:"not-confirmed",reason:"not-qualified"});expect(f.readAuthority).not.toHaveBeenCalled();
 });
 for(const [name,mutate] of Object.entries({
  "no enrollment":()=>null,"foreign tenant":(a:CacheAuthority)=>({...a,current:{...a.current,ref:{...ref,scope:{...ref.scope,workspaceId:"foreign"}}}}),
  "stale source":(a:CacheAuthority)=>({...a,current:{...a.current,binding:{...a.current.binding,sourceDigest:"0".repeat(64)}}}),
  "changed target":(a:CacheAuthority)=>({...a,current:{...a.current,binding:{...a.current.binding,targetAccountId:"other"}}}),
  "changed config":(a:CacheAuthority)=>({...a,current:{...a.current,binding:{...a.current.binding,configDigest:"8".repeat(64)}}}),
  "rotated secret":(a:CacheAuthority)=>({...a,current:{...a.current,binding:{...a.current.binding,credential:{secretId:"bound-secret",versionId:"x28"}}}}),
  "revoked secret":(a:CacheAuthority)=>({...a,current:{...a.current,credential:"revoked"}}),
  "wrong engine":(a:CacheAuthority)=>({...a,current:{...a.current,binding:{...a.current.binding,engine:"valkey"}}}),
  "unknown topology":(a:CacheAuthority)=>({...a,current:{...a.current,topology:"checking"}}),
  "expired":(a:CacheAuthority)=>({...a,current:{...a.current,validUntil:Date.now()}}),
  "foreign signer":(a:CacheAuthority)=>({...a,grant:signV(other.priv,"grant",a.grant.data)}),
  "PostgreSQL grant signature":(a:CacheAuthority)=>({...a,grant:signV(operator.priv,"grant",a.grant.data,"zenith.external-postgres-probe.v1")}),
 }))it("refuses any socket on "+name,async()=>{const f=fixture();f.changes.authority=mutate;expect(await f.run()).toEqual({status:"not-confirmed",reason:"not-qualified"});expect(f.openPeer).not.toHaveBeenCalled();});
 for(const patch of [{topology:"cluster"},{topology:"sentinel"},{topology:"unknown"},{driverDigest:"0".repeat(64)},{endpoint:{username:"default"}},{endpoint:{peerIp:"169.254.169.254"}},{endpoint:{peerIp:"127.0.0.1"}},{endpoint:{port:26379}}]){
  it("rejects signed but outside-profile "+JSON.stringify(patch),async()=>{const f=fixture();f.changes.authority=a=>{const binding={...a.current.binding,...patch,endpoint:{...a.current.binding.endpoint,...patch.endpoint}};return {...a,current:{...a.current,binding},grant:signV(operator.priv,"grant",{...a.grant.data,binding})};};expect((await f.run()).status).toBe("not-confirmed");expect(f.openPeer).not.toHaveBeenCalled();});
 }
 for(const [n,mutate] of Object.entries({
  "other hostname":(p:CacheTlsWitness)=>signV(runner.priv,"tls",{...p.data,hostname:"foreign.example.org"}),
  "other peer":(p:CacheTlsWitness)=>signV(runner.priv,"tls",{...p.data,peerIp:"10.24.2.7"}),
  "old challenge":(p:CacheTlsWitness)=>signV(runner.priv,"tls",{...p.data,challenge:randomUUID()}),
  "bad TLS proof":(p:CacheTlsWitness)=>signV(other.priv,"tls",p.data),
 }))it("does not issue AUTH on "+n,async()=>{const f=fixture();f.changes.peer=mutate;expect(await f.run()).toEqual({status:"not-confirmed",reason:"identity-not-confirmed"});expect(f.readIdentity).not.toHaveBeenCalled();expect(f.abort).toHaveBeenCalledTimes(1);});
 for(const [n,mutate] of Object.entries({
  "wrong user":(p:CacheIdentityWitness)=>signV(runner.priv,"result",{...p.data,authenticatedAs:"other_user"}),
  "wrong command":(p:CacheIdentityWitness)=>signV(runner.priv,"result",{...p.data,commandDigest:h("commands",["PING"])}),
  "old credential":(p:CacheIdentityWitness)=>signV(runner.priv,"result",{...p.data,credential:{secretId:"bound-secret",versionId:"old"}}),
  "stale TLS":(p:CacheIdentityWitness)=>signV(runner.priv,"result",{...p.data,tlsReceiptDigest:"0".repeat(64)}),
  "not PONG":(p:CacheIdentityWitness)=>signV(runner.priv,"result",{...p.data,ping:"(nil)"}),
  "foreign observer":(p:CacheIdentityWitness)=>signV(other.priv,"result",p.data),
  "foreign scope":(p:CacheIdentityWitness)=>signV(runner.priv,"result",{...p.data,ref:{...ref,leaseId:randomUUID()}}),
 }))it("rejects "+n+" even on completed attempt",async()=>{const f=fixture();f.changes.result=mutate;expect(await f.run()).toEqual({status:"not-confirmed",reason:"identity-not-confirmed"});});
 it.each([2,3])("rechecks revocation before AUTH and again after observation (boundary %d)",async nth=>{const f=fixture();f.changes.authority=(a,i)=>i===nth?{...a,current:{...a.current,lease:"cancelled"}}:a;expect((await f.run()).status).toBe("not-confirmed");expect(f.readIdentity).toHaveBeenCalledTimes(nth===2?0:1);});
 it("aborts timed-out commands with no replay",async()=>{vi.useFakeTimers();const f=fixture();f.readIdentity.mockImplementation(()=>new Promise(()=>{}));const pending=f.run();await vi.advanceTimersByTimeAsync(CACHE_LIMITS.operationMs+1);expect(await pending).toEqual({status:"not-confirmed",reason:"deadline-exceeded"});expect(f.abort).toHaveBeenCalledTimes(1);expect(f.openPeer.mock.calls[0][1].aborted).toBe(true);});
 it("disposes a late peer once after the connect deadline; never asks for its credential",async()=>{
  vi.useFakeTimers();const f=fixture();let arrive:((s:CacheSession)=>void)|undefined;
  f.openPeer.mockImplementation(()=>new Promise(ok=>{arrive=ok;}));
  const pending=f.run();await vi.advanceTimersByTimeAsync(CACHE_LIMITS.connectMs+1);
  expect(await pending).toEqual({status:"not-confirmed",reason:"deadline-exceeded"});expect(arrive).toBeTypeOf("function");
  arrive!({peer:{},readIdentity:f.readIdentity,abort:f.abort});await vi.advanceTimersByTimeAsync(0);
  expect(f.abort).toHaveBeenCalledTimes(1);expect(f.readIdentity).not.toHaveBeenCalled();expect(f.openPeer).toHaveBeenCalledTimes(1);
 });
 it("returns finite, redacted failures without raw driver text or DSN",async()=>{const f=fixture();f.readIdentity.mockRejectedValue(Error("rediss://user:private-example@secret"));expect(await f.run()).toEqual({status:"not-confirmed",reason:"transport-unavailable"});});
 it("native adapter rejects a crossed socket broker delivery before any credential or signature",async()=>{
  const f=fixture(),socket=new Socket(),takeEnrolledPeer=vi.fn(async(d:CacheDial)=>({socket,caPem:new Uint8Array(),ref,grantDigest:d.grantDigest,challenge:randomUUID(),egressPolicyDigest:d.egressPolicyDigest,qualificationDigest:d.qualificationDigest}));
  const createClient=vi.fn(),withVersionedPassword=vi.fn(),signObservation=vi.fn();
  expect(await createIsolatedCacheProbe({readAuthority:f.readAuthority,driver:{artifactDigest:CACHE_DRIVER_DIGEST,createClient},takeEnrolledPeer,withVersionedPassword,signObservation})(ref)).toEqual({status:"not-confirmed",reason:"transport-unavailable"});
  expect(socket.destroyed).toBe(true);expect(createClient).not.toHaveBeenCalled();expect(withVersionedPassword).not.toHaveBeenCalled();expect(signObservation).not.toHaveBeenCalled();
 });
});
