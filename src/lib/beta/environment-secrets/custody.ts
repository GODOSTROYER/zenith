/** Internal, opt-in enrollment boundary. No default factory, key, database,
 * plaintext reader, crypto implementation, "import ciphertext" or provider.
 * The private issuer's native ports are dependencies of a trusted application
 * composition, NEVER request arguments. Metadata shape alone grants nothing.
 */
import {Buffer,isUtf8} from "node:buffer";
import {
  envSecretDataFields,envSecretEnvelopeBinding,formatEnvSlot,parseEnvSecretVersionIdentity,
  validEnvSecretGeneration,validEnvSecretId,type EnvSecretVersionIdentity,
} from "./identity";

export const FRESH_ENV_SECRET_PURPOSE = "fresh-environment-secret.v1" as const;
export const ENV_SECRET_CUSTODY_PURPOSE = "env-secret-custody.v1" as const;
export const ENV_SECRET_ENROLLMENT_WINDOW_MS = 120_000;
export const MAX_ENV_SECRET_BYTES = 8192;
const maxStamp = 8_640_000_000_000_000;
const ms = (n:unknown):n is number=>typeof n==="number" && Number.isSafeInteger(n) && n>0 && n<=maxStamp;

export type EnvSecretEnrollmentAuthority = Readonly<{
  actorId:string; mandateVersion:number; recoveryEpoch:number; expectedSlotGeneration:number;
}>;
export type EnvSecretEnrollmentExpectation = Readonly<{
  identity:EnvSecretVersionIdentity; declaration:string; authority:EnvSecretEnrollmentAuthority;
}>;
export type EnvSecretSealedParts = Readonly<{iv:string;authTag:string;ciphertext:string}>;
export type EnvSecretCustodyLabel = Readonly<{
  purpose:typeof ENV_SECRET_CUSTODY_PURPOSE; workspaceId:string; referenceLabel:string;
}>;
export type EnvSecretEnrollmentFacts = Readonly<{
  purpose:typeof FRESH_ENV_SECRET_PURPOSE; identity:EnvSecretVersionIdentity;
  actorId:string; mandateVersion:number; recoveryEpoch:number; expectedSlotGeneration:number;
  workspaceRole:"admin"; mandate:"active"; session:"aal2"; origin:"same-origin";
  validFromMs:number;validUntilMs:number;
}>;
export interface EnvSecretCustodyPorts {
  /** Independently authenticate the current session/actor/role, exact targeted
   * mandate, native scope, allocated UUID, CAS, recovery epoch and DB time.
   * Reading these fields from the submitter or echoing the request is invalid. */
  readEnrollmentAuthority(expectation:EnvSecretEnrollmentExpectation,signal:AbortSignal):Promise<unknown>;
  /** Dedicated, independently commissioned env-vault sealer only. In production
   * the operation stays in protected custody, observes cancellation, never logs
   * or retains the buffer and cannot use the ordinary project-secret key. */
  sealFresh(label:EnvSecretCustodyLabel,bytes:Uint8Array,signal:AbortSignal):Promise<EnvSecretSealedParts|null>;
  now?:()=>number;
}
declare const handle:unique symbol;
export type FreshEnvSecretEnvelope = Readonly<{[handle]:true}>;
export type EnvSecretSealedWriter = (parts:EnvSecretSealedParts,
  boundary:Readonly<{validUntilMs:number;signal:AbortSignal}>)=>boolean|Promise<boolean>;
export interface EnvSecretEnvelopeIssuer {
  issueFreshEnvSecretEnvelope(input:unknown):Promise<FreshEnvSecretEnvelope|null>;
  /** Called only by the trusted private store with its own writer. A false
   * result does NOT prove a remote/native transaction didn't commit. Reconcile
   * via stored scoped metadata, never by reusing a handle or retrying a write. */
  consumeFreshEnvSecretEnvelope(candidate:unknown,expected:unknown,storeSealed:EnvSecretSealedWriter):Promise<boolean>;
}
const ac = ["actorId","mandateVersion","recoveryEpoch","expectedSlotGeneration"] as const;
const ex = ["identity","declaration","authority"] as const;
const facts = ["purpose","identity",...ac,"workspaceRole","mandate","session","origin","validFromMs","validUntilMs"] as const;
function actorData(input:unknown):EnvSecretEnrollmentAuthority|null {
  const a=envSecretDataFields(input,ac);
  if(!a || !validEnvSecretId(a.actorId) || !validEnvSecretGeneration(a.mandateVersion) ||
    !validEnvSecretGeneration(a.recoveryEpoch,true) || !validEnvSecretGeneration(a.expectedSlotGeneration,true))return null;
  return Object.freeze({actorId:a.actorId,mandateVersion:a.mandateVersion,recoveryEpoch:a.recoveryEpoch,expectedSlotGeneration:a.expectedSlotGeneration});
}
function expectation(input:unknown):EnvSecretEnrollmentExpectation|null {
  const x=envSecretDataFields(input,ex);if(!x)return null;
  const id=parseEnvSecretVersionIdentity(x.identity),a=actorData(x.authority);
  if(!id||!a||id.generation!==a.expectedSlotGeneration+1||typeof x.declaration!=="string"||
    formatEnvSlot({projectId:id.projectId,serviceId:id.serviceId,key:id.key})!==x.declaration)return null;
  return Object.freeze({identity:id,declaration:x.declaration,authority:a});
}
function sameIdentity(a:EnvSecretVersionIdentity,b:EnvSecretVersionIdentity){
  return a.workspaceId===b.workspaceId && a.projectId===b.projectId && a.environmentId===b.environmentId &&
    a.serviceId===b.serviceId && a.key===b.key && a.versionId===b.versionId && a.generation===b.generation;
}
function sameExpectation(a:EnvSecretEnrollmentExpectation,b:EnvSecretEnrollmentExpectation){
  return sameIdentity(a.identity,b.identity)&&a.declaration===b.declaration&&ac.every(k=>a.authority[k]===b.authority[k]);
}
function observedDeadline(answer:unknown,expected:EnvSecretEnrollmentExpectation,at:number):number|null {
  const o=envSecretDataFields(answer,facts);if(!o || o.purpose!==FRESH_ENV_SECRET_PURPOSE || o.workspaceRole!=="admin" ||
    o.mandate!=="active" || o.session!=="aal2" || o.origin!=="same-origin" || ac.some(k=>o[k]!==expected.authority[k]) ||
    !ms(o.validFromMs) || !ms(o.validUntilMs) || o.validFromMs>at || o.validUntilMs<=at ||
    o.validUntilMs-o.validFromMs>ENV_SECRET_ENROLLMENT_WINDOW_MS)return null;
  const id=parseEnvSecretVersionIdentity(o.identity);
  return id&&sameIdentity(id,expected.identity)?o.validUntilMs:null;
}
const fixedFailure=()=>new Error("Environment secret custody unavailable.");
function bounded<T>(callback:(s:AbortSignal)=>Promise<T>,budget:number):Promise<T> {
  if(!Number.isFinite(budget)||budget<=0)return Promise.reject(fixedFailure());
  const ctrl=new AbortController();
  return new Promise((yes,no)=>{
    let stopped=false;const timer=setTimeout(()=>{stopped=true;ctrl.abort();no(fixedFailure());},Math.ceil(budget));
    Promise.resolve().then(()=>{if(stopped)throw fixedFailure();return callback(ctrl.signal);}).then(
      x=>{clearTimeout(timer);if(!stopped)yes(x);},()=>{clearTimeout(timer);if(!stopped)no(fixedFailure());});
  });
}
function base64(x:unknown,len:number):x is string {
  if(typeof x!=="string"||x.length!==4*Math.ceil(len/3)||/[^A-Za-z0-9+/=]/.test(x))return false;
  const b=Buffer.from(x,"base64");return b.length===len&&b.toString("base64")===x;
}
function snapshotSealed(input:unknown,len:number):EnvSecretSealedParts|null {
  const b=envSecretDataFields(input,["iv","authTag","ciphertext"] as const);
  return b && base64(b.iv,12)&&base64(b.authTag,16)&&base64(b.ciphertext,len)?
    Object.freeze({iv:b.iv,authTag:b.authTag,ciphertext:b.ciphertext}):null;
}

export function createEnvSecretEnvelopeIssuer(ports:EnvSecretCustodyPorts):EnvSecretEnvelopeIssuer {
  // Capture trusted port identities once. Mutating a caller-owned dependency
  // bag later cannot replace either the authority reader or the sealer.
  const now=ports.now?.bind(ports)??Date.now;
  const readEnrollmentAuthority=ports.readEnrollmentAuthority.bind(ports);
  const sealFresh=ports.sealFresh.bind(ports);
  // Capabilities are instance-local; serializing/copying/minting an object in a
  // different issuer cannot authorize a write. State deliberately has no bytes
  // from the enrollment input after the one sealer callback settles.
  const held=new WeakMap<object,Readonly<{expected:EnvSecretEnrollmentExpectation;sealed:EnvSecretSealedParts;since:number;until:number}>>();
  async function check(e:EnvSecretEnrollmentExpectation,since:number,until:number){
    const t=now();if(!ms(t)||t<since||t>=until)return null;
    const raw=await bounded(s=>readEnrollmentAuthority(e,s),Math.min(1500,until-t));
    const at=now();if(!ms(at)||at<t||at>=until)return null;
    const due=observedDeadline(raw,e,at);return due===null?null:Math.min(until,due);
  }
  function stillValid(since:number,until:number){const t=now();return ms(t)&&t>=since&&t<until;}
  return Object.freeze({
    async issueFreshEnvSecretEnvelope(input:unknown){
      let fresh:Buffer|undefined;
      try {
        const x=envSecretDataFields(input,[...ex,"bytes"] as const);
        if(!x || !(x.bytes instanceof Uint8Array) || x.bytes.byteLength<1 || x.bytes.byteLength>MAX_ENV_SECRET_BYTES ||
          (typeof SharedArrayBuffer!=="undefined" && x.bytes.buffer instanceof SharedArrayBuffer))return null;
        const e=expectation({identity:x.identity,declaration:x.declaration,authority:x.authority});
        const binding=e&&envSecretEnvelopeBinding(e.identity),since=now();
        if(!e||!binding||!ms(since))return null;
        // Fresh input is never read via a legacy ref, prior value or another
        // envelope. Copy the bounded caller buffer before any await. The caller
        // remains responsible for its original; zeroing a copy is not a
        // guarantee about JS memory, the caller or a remote custodian.
        fresh=Buffer.from(x.bytes);
        if(!isUtf8(fresh)||fresh.includes(0))return null;
        const until=await check(e,since,since+ENV_SECRET_ENROLLMENT_WINDOW_MS);if(until===null)return null;
        const size=fresh.byteLength,bytes=fresh;
        const written=await bounded(s=>{
          if(s.aborted||!stillValid(since,until))throw fixedFailure();
          return sealFresh(Object.freeze({purpose:ENV_SECRET_CUSTODY_PURPOSE,...binding}),bytes,s);
        },Math.min(3000,until-now()));
        fresh.fill(0);fresh=undefined;
        const sealed=snapshotSealed(written,size);if(!sealed)return null;
        const expires=await check(e,since,until);if(expires===null)return null;
        const h=Object.freeze(Object.create(null)) as FreshEnvSecretEnvelope;
        held.set(h,{expected:e,sealed,since,until:expires});return h;
      } catch {return null;} finally {fresh?.fill(0);}
    },
    async consumeFreshEnvSecretEnvelope(candidate:unknown,input:unknown,persist:EnvSecretSealedWriter){
      try {
        if(!candidate||typeof candidate!=="object")return false;
        const state=held.get(candidate);if(!state)return false;
        held.delete(candidate); // Always taken before await; even a failed attempt consumes it.
        const expected=expectation(input); if(!expected||!sameExpectation(state.expected,expected)||typeof persist!=="function")return false;
        const due=await check(expected,state.since,state.until);if(due===null)return false;
        const ack=await bounded(s=>{
          if(s.aborted||!stillValid(state.since,due))throw fixedFailure();
          return Promise.resolve(persist(state.sealed,Object.freeze({validUntilMs:due,signal:s})));
        },Math.min(5000,due-now()));
        return ack===true&&stillValid(state.since,due);
      } catch {return false;}
    },
  });
}
