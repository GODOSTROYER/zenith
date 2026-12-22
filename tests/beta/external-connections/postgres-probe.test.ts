import {generateKeyPairSync,randomUUID,sign,type KeyObject} from "node:crypto";
import {afterEach,describe,expect,it,vi} from "vitest";
import {canonical} from "@/lib/controlplane/digest";
import {qualifyAndProbePostgres} from "@/lib/beta/external-connections/postgres-probe";
import {PG_IDENTITY_SQL,PG_PROBE_BUDGET as B, pgProbeDigest as h,pgProbeQueryDigest} from "@/lib/beta/external-connections/postgres-probe-contract";
import type {PgDial,PgIdentityOperation,PostgresIdentityWitness,PostgresProbeAuthority,PostgresProbeSession,PostgresTlsWitness} from "@/lib/beta/external-connections/postgres-probe-contract";

const key=()=>{const k=generateKeyPairSync("ed25519");return {private:k.privateKey,pub:k.publicKey.export({format:"der",type:"spki"}).toString("base64")};};
const sig=<T>(k:KeyObject,kind:string,data:T)=>({data,signature:sign(null,Buffer.from(canonical(["zenith.external-postgres-probe.v1",kind,data])),k).toString("base64")});
const tkey=key(),okey=key(),other=key();
const ref={scope:{workspaceId:"ws-demo",projectId:"project-a",environmentId:"environment-blue",serviceId:"web-a"},probeId:randomUUID(),leaseId:randomUUID(),generation:2,runnerId:"runner-demo"};
function make(){
 const now=Date.now(),binding={purpose:"postgres-read-only-identity",profile:"direct-private-ipv4-verify-full-v1",ownerId:"team-blue",targetAccountId:"pilot-account",targetRegion:"ap-south-1",mode:"customer-owned",
  sourceCommit:"a".repeat(40),sourceDigest:"b".repeat(64),targetDigest:"c".repeat(64),configDigest:"d".repeat(64),secretSetDigest:"e".repeat(64),
  egressPolicyDigest:"f".repeat(64),qualificationDigest:"0".repeat(64),endpoint:{host:"db-01.tenant.example.org",peerIpv4:"10.32.4.10",port:5432,database:"demo_database",loginRole:"qualified_reader",caBundleDigest:"a".repeat(64)},
  credential:{secretId:"opaque-vault-record",versionId:"immutable-revision-27"},observerPublicKey:tkey.pub} as const;
 const g:PostgresProbeAuthority["authorization"]["data"]={v:"pg-probe-authorization.v1",ref,binding,issuedAt:now-1_000,expiresAt:now+90_000};
 const authority:PostgresProbeAuthority={current:{ref,binding,leaseState:"claimed",credentialState:"active",qualificationState:"qualified",sourceState:"current",egressState:"active",operatorPublicKey:okey.pub,
  leaseExpiresAt:now+70_000,credentialExpiresAt:now+85_000,qualificationExpiresAt:now+89_000,egressExpiresAt:now+89_000},authorization:sig(okey.private,"grant",g)};
 const change={authority:(v:PostgresProbeAuthority,_n:number):unknown=>v,tls:(v:PostgresTlsWitness):unknown=>v,result:(v:PostgresIdentityWitness):unknown=>v};
 const abort=vi.fn();
 let n=0,lastTls:PostgresTlsWitness;
 const readAuthority=vi.fn(async()=>change.authority(structuredClone(authority),++n));
 const readIdentity=vi.fn(async(o:PgIdentityOperation)=>{
  const row:PostgresIdentityWitness["data"]={v:"pg-probe-result.v1",ref,challenge:o.challenge,approvalDigest:o.approvalDigest,sessionId:o.sessionId,observedAt:Date.now(),credential:o.credential,
   queryDigest:pgProbeQueryDigest,tlsReceiptDigest:h("tls-witness",lastTls),database:binding.endpoint.database,effectiveRole:binding.endpoint.loginRole,loginRole:binding.endpoint.loginRole,rowCount:1,readOnly:true};
  return change.result(sig(tkey.private,"identity",row));
 });
 const openVerifiedTls=vi.fn(async(d:PgDial,_signal:AbortSignal):Promise<PostgresProbeSession>=>{
  lastTls=sig(tkey.private,"tls",{v:"pg-probe-tls.v1",ref,challenge:d.challenge,approvalDigest:d.approvalDigest,sessionId:randomUUID(),observedAt:Date.now(),hostname:d.tls.servername,peerIpv4:d.peerIpv4,
   port:5432,caBundleDigest:d.tls.caBundleDigest,tlsMode:"verify-full",tlsVersion:"TLSv1.3"});
  return {tlsWitness:change.tls(lastTls),readIdentity,abort};
 });
 const deps={readAuthority,openVerifiedTls};
 return {authority,change,readAuthority,openVerifiedTls,readIdentity,abort,deps,run:()=>qualifyAndProbePostgres(ref,deps)};
}
afterEach(()=>vi.useRealTimers());
describe("isolated private Postgres identity probe (no actual transport)",()=>{
 it("one verified peer, one fixed read-only identity query, three current scope reads, redacted receipt, no credential on dial",async()=>{
  const f=make(),r=await f.run();
  expect(f.openVerifiedTls).toHaveBeenCalledTimes(1);expect(f.readAuthority).toHaveBeenCalledTimes(3);
  expect(f.readIdentity).toHaveBeenCalledTimes(1);expect(f.abort).toHaveBeenCalledTimes(1);
  const [dial]=f.openVerifiedTls.mock.calls[0],[op]=f.readIdentity.mock.calls[0];
  expect(dial).toMatchObject({peerIpv4:"10.32.4.10",port:5432,tls:{mode:"verify-full",rejectUnauthorized:true,servername:"db-01.tenant.example.org",minVersion:"TLSv1.2"}});
  expect(JSON.stringify(dial)).not.toMatch(/qualified_reader|demo_database|immutable-revision-27|opaque-vault-record/);
  expect(op.query).toBe("SELECT pg_catalog.current_database() AS database_name, CURRENT_USER AS effective_role, SESSION_USER AS login_role, pg_catalog.current_setting('transaction_read_only') AS transaction_read_only");
  expect(op.query).toBe(PG_IDENTITY_SQL);expect(op.options).toMatchObject({defaultTransactionReadOnly:true,searchPath:"pg_catalog",allowRetries:false});
  expect(op.options.statementTimeoutMs).toBeLessThanOrEqual(B.statementMs);expect(op.credential).toEqual(f.authority.current.binding.credential);
  expect(r).toEqual({status:"identity-observed",observedAt:expect.stringMatching(/Z$/),evidenceDigest:expect.stringMatching(/^[a-f0-9]{64}$/)});
  expect(JSON.stringify(r)).not.toMatch(/10\.32|example.org|qualified_reader|demo_database|immutable-revision|ws-demo|opaque-vault|SELECT/);
 });
 it("refuses a browser destination/DSN or config injected into lookup; no native read",async()=>{
  const f=make();expect(await qualifyAndProbePostgres({...ref,dsn:"postgres://private-value@host/db"},f.deps)).toEqual({status:"not-confirmed",reason:"not-qualified"});
  expect(f.readAuthority).not.toHaveBeenCalled();expect(f.openVerifiedTls).not.toHaveBeenCalled();
 });
 for(const [label,changes] of Object.entries({
  "missing operator evidence":()=>null,
  "foreign service":(a:PostgresProbeAuthority)=>({...a,current:{...a.current,ref:{...ref,scope:{...ref.scope,serviceId:"other"}}}}),
  "different owner":(a:PostgresProbeAuthority)=>({...a,current:{...a.current,binding:{...a.current.binding,ownerId:"other"}}}),
  "different placement":(a:PostgresProbeAuthority)=>({...a,current:{...a.current,binding:{...a.current.binding,targetRegion:"elsewhere"}}}),
  "rotated config":(a:PostgresProbeAuthority)=>({...a,current:{...a.current,binding:{...a.current.binding,configDigest:"1".repeat(64)}}}),
  "stale source":(a:PostgresProbeAuthority)=>({...a,current:{...a.current,binding:{...a.current.binding,sourceCommit:"1".repeat(40)}}}),
  "rotated secret":(a:PostgresProbeAuthority)=>({...a,current:{...a.current,binding:{...a.current.binding,credential:{...a.current.binding.credential,versionId:"v-next"}}}}),
  "revoked secret":(a:PostgresProbeAuthority)=>({...a,current:{...a.current,credentialState:"revoked"}}),
  "expired qualification":(a:PostgresProbeAuthority)=>({...a,current:{...a.current,qualificationExpiresAt:Date.now()}}),
  "untrusted signed grant":(a:PostgresProbeAuthority)=>({...a,authorization:sig(other.private,"grant",a.authorization.data)}),
  "lease replacement":(a:PostgresProbeAuthority)=>({...a,current:{...a.current,ref:{...ref,generation:3}}}),
 })){
  it("opens nothing on "+label,async()=>{const f=make();f.change.authority=changes;expect((await f.run())).toEqual({status:"not-confirmed",reason:"not-qualified"});expect(f.openVerifiedTls).not.toHaveBeenCalled();});
 }
 for(const ip of ["127.0.0.1","169.254.169.254","0.0.0.0","8.8.8.8","192.0.2.10","::1","10.1.2.999","10.0.0.1/8"]){
  it("rejects unsupported peer even when enrollment data is signed: "+ip,async()=>{const f=make();f.change.authority=a=>{const b={...a.current.binding,endpoint:{...a.current.binding.endpoint,peerIpv4:ip}};return {...a,current:{...a.current,binding:b},authorization:sig(okey.private,"grant",{...a.authorization.data,binding:b})};};expect((await f.run()).status).toBe("not-confirmed");expect(f.openVerifiedTls).not.toHaveBeenCalled();});
 }
 for(const [label,mutate] of Object.entries({
  "other signed TLS issuer":(p:PostgresTlsWitness)=>sig(other.private,"tls",p.data),
  "peer hostname mismatch":(p:PostgresTlsWitness)=>sig(tkey.private,"tls",{...p.data,hostname:"other.example.org"}),
  "peer address mismatch":(p:PostgresTlsWitness)=>sig(tkey.private,"tls",{...p.data,peerIpv4:"10.32.4.11"}),
  "CA mismatch":(p:PostgresTlsWitness)=>sig(tkey.private,"tls",{...p.data,caBundleDigest:"1".repeat(64)}),
  "TLS not verified":(p:PostgresTlsWitness)=>sig(tkey.private,"tls",{...p.data,tlsMode:"require"}),
  "prior invocation replay":(p:PostgresTlsWitness)=>sig(tkey.private,"tls",{...p.data,challenge:randomUUID()}),
 })){
  it("does not reference the secret on "+label,async()=>{const f=make();f.change.tls=mutate;expect(await f.run()).toEqual({status:"not-confirmed",reason:"identity-not-confirmed"});expect(f.readIdentity).not.toHaveBeenCalled();expect(f.abort).toHaveBeenCalledTimes(1);});
 }
 for(const [label,mutate] of Object.entries({
  "wrong observer":(p:PostgresIdentityWitness)=>sig(other.private,"identity",p.data),
  "wrong current_user":(p:PostgresIdentityWitness)=>sig(tkey.private,"identity",{...p.data,effectiveRole:"other"}),
  "wrong session_user":(p:PostgresIdentityWitness)=>sig(tkey.private,"identity",{...p.data,loginRole:"other"}),
  "wrong database":(p:PostgresIdentityWitness)=>sig(tkey.private,"identity",{...p.data,database:"other_database"}),
  "wrong peer proof":(p:PostgresIdentityWitness)=>sig(tkey.private,"identity",{...p.data,tlsReceiptDigest:"1".repeat(64)}),
  "mutated signed evidence":(p:PostgresIdentityWitness)=>({...p,data:{...p.data,sessionId:randomUUID()}}),
  "foreign lease":(p:PostgresIdentityWitness)=>sig(tkey.private,"identity",{...p.data,ref:{...ref,leaseId:randomUUID()}}),
  "other query":(p:PostgresIdentityWitness)=>sig(tkey.private,"identity",{...p.data,queryDigest:"f".repeat(64)}),
  "not one row":(p:PostgresIdentityWitness)=>sig(tkey.private,"identity",{...p.data,rowCount:2}),
  "writable session":(p:PostgresIdentityWitness)=>sig(tkey.private,"identity",{...p.data,readOnly:false}),
  "future observation":(p:PostgresIdentityWitness)=>sig(tkey.private,"identity",{...p.data,observedAt:Date.now()+20_000}),
  "credential version mismatch":(p:PostgresIdentityWitness)=>sig(tkey.private,"identity",{...p.data,credential:{...p.data.credential,versionId:"v-other"}}),
  "excess sensitive fields":(p:PostgresIdentityWitness)=>({...p,dsn:"postgres://hidden"}),
 })){
  it("never promotes "+label,async()=>{const f=make();f.change.result=mutate;expect(await f.run()).toEqual({status:"not-confirmed",reason:"identity-not-confirmed"});expect(f.abort).toHaveBeenCalledTimes(1);});
 }
 it.each([2,3])("rechecks withdrawal at boundary %s",async n=>{const f=make();f.change.authority=(a,i)=>i===n?{...a,current:{...a.current,egressState:"withdrawn"}}:a;expect(await f.run()).toEqual({status:"not-confirmed",reason:"not-qualified"});expect(f.readIdentity).toHaveBeenCalledTimes(n===2?0:1);expect(f.abort).toHaveBeenCalledTimes(1);});
 it("query timeout aborts a stuck transport and never retries or discloses late output",async()=>{vi.useFakeTimers();const f=make();f.readIdentity.mockImplementation(async()=>new Promise(()=>{}));const result=f.run();await vi.advanceTimersByTimeAsync(B.statementMs+1);expect(await result).toEqual({status:"not-confirmed",reason:"deadline-exceeded"});expect(f.openVerifiedTls.mock.calls[0][1].aborted).toBe(true);expect(f.readIdentity).toHaveBeenCalledTimes(1);expect(f.abort).toHaveBeenCalledTimes(1);});
 it("an ignored abort cannot leak a late-open socket",async()=>{vi.useFakeTimers();const f=make();let finish!:(v:PostgresProbeSession)=>void;f.openVerifiedTls.mockImplementation(()=>new Promise(r=>{finish=r;}));
  const r=f.run();await vi.advanceTimersByTimeAsync(B.connectMs+1);expect(await r).toEqual({status:"not-confirmed",reason:"deadline-exceeded"});
  finish({tlsWitness:null,abort:f.abort,readIdentity:f.readIdentity});await vi.advanceTimersByTimeAsync(1);expect(f.abort).toHaveBeenCalledTimes(1);expect(f.readIdentity).not.toHaveBeenCalled();
 });
 it("errors are bounded enums, never provider or secret details",async()=>{const f=make();f.readIdentity.mockRejectedValue(Error("postgres://secret-credential-private-do-not-display@db/db"));expect(await f.run()).toEqual({status:"not-confirmed",reason:"transport-unavailable"});expect(f.abort).toHaveBeenCalledTimes(1);});
});

describe("native composition refuses unbound deliveries",()=>{
 it("checks socket-delivery challenge before TLS, signing or requesting any credential",async()=>{
  const {createIsolatedPg17Probe}=await import("@/lib/beta/external-connections/postgres-probe-native");
  const {Socket}=await import("node:net"),f=make(),raw=new Socket();const signObservation=vi.fn(),withVersionedPassword=vi.fn();
  const takeEnrolledPeer=vi.fn(async(d:PgDial)=>({socket:raw,caPem:new Uint8Array(0),ref:d.ref,challenge:randomUUID(),approvalDigest:d.approvalDigest,qualificationDigest:d.qualificationDigest,egressPolicyDigest:d.egressPolicyDigest}));
  const run=createIsolatedPg17Probe({readAuthority:f.readAuthority,takeEnrolledPeer,withVersionedPassword,signObservation});
  expect(await run(ref)).toEqual({status:"not-confirmed",reason:"transport-unavailable"});
  expect(takeEnrolledPeer).toHaveBeenCalledTimes(1);expect(raw.destroyed).toBe(true);expect(signObservation).not.toHaveBeenCalled();expect(withVersionedPassword).not.toHaveBeenCalled();
 });
});
