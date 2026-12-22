/**
 * Private, metadata-only certificate verifier. NO AWS, vault, DB, environment, credentials,
 * mutation or authorization issuer here. Only a future trusted native reader may supply
 * the persisted request, independently current authority, and database time. Verification
 * on arbitrary inputs cannot confer any permission. Never import this from an HTTP route.
 */
import { createPublicKey, verify } from 'node:crypto';
import { z } from 'zod';
import { AWS_CONNECTION_REGIONS } from '@/lib/aws-bootstrap-input';
import { canonical, digest } from '@/lib/controlplane/digest';
import { formatEnvPhysicalRef, formatEnvSlot, parseEnvSecretVersionIdentity, validEnvSecretId, validEnvSecretKey } from './identity';

const protocol = 'zenith.environment-secret-delivery.v1';
export const MAX_DELIVERY_WINDOW_MS = 5 * 60_000;
export const MAX_PREEXISTING_EVIDENCE_AGE_MS = 5 * 60_000;
const exact = (pattern: RegExp, max: number) =>
  z.string().max(max).refine(s => pattern.exec(s)?.[0] === s);
const hex = exact(/^[a-f0-9]{64}/, 64);
const commit = exact(/^[a-f0-9]{40}/, 40);
const uuid = exact(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}/, 36);
const id = z.string().refine(validEnvSecretId);
const generation = z.number().int().positive().max(2_147_483_647);
const epoch = z.number().int().min(0).max(9000);
const time = z.number().int().positive().max(8_640_000_000_000_000);
const account = exact(/^[0-9]{12}/, 12).refine(s => s !== '000000000000');
const roleId = exact(/^AROA[A-Z0-9]{17}/, 21);
const roleArn = exact(/^arn:aws:iam::[0-9]{12}:role\/(?:[A-Za-z0-9+=,.@_-]{1,64}\/){0,6}[A-Za-z0-9+=,.@_-]{1,64}/, 580);
// Deliberately narrower than AWS: fixed immutable VersionId only, never a stage, alias or omitted version.
const awsVersion = z.union([uuid, exact(/^[a-f0-9]{32}/, 32)]);
// Serialization helpers must also refuse arbitrary strings in names, not merely fail later during settlement.
const reference = z.string().max(640).refine(s=>{
  const a=s.split('/');
  return a.length===5 && a[0]==='vault-env:v1' && a.slice(1,4).every(validEnvSecretId) && validEnvSecretKey(a[4]);
});
const arn = z.string().max(900).refine(raw=>{
  const p=raw.split(':');
  if(p.length!==7 || p[0]!=='arn' || p[1]!=='aws' || p[2]!=='secretsmanager' ||
    !(AWS_CONNECTION_REGIONS as readonly string[]).includes(p[3]) || !account.safeParse(p[4]).success || p[5]!=='secret')return false;
  const name=p[6].split('/'), tail=name.at(-1)??'';
  const suffix=tail.slice(-6);
  return name.length===6 && name[0]==='zenith' && name.slice(1,5).every(validEnvSecretId) && tail.slice(-7,-6)==='-' &&
    /^[A-Za-z0-9]{6}$/.test(suffix) && suffix.length===6 && validEnvSecretKey(tail.slice(0,-7)) && p[6].slice(0,-7).length<=512;
});
const b64sig = exact(/^[A-Za-z0-9+/]{86}==/, 88).refine(s => {
  const raw = Buffer.from(s, 'base64');
  return raw.length === 64 && raw.toString('base64') === s;
});
const publicKey = exact(/^[A-Za-z0-9+/]{59}=/, 60).refine(s => {
  try {
    const raw = Buffer.from(s, 'base64');
    const k = createPublicKey({key: raw, format: 'der', type: 'spki'});
    return k.asymmetricKeyType === 'ed25519' && raw.toString('base64') === s &&
      k.export({type:'spki', format:'der'}).equals(raw);
  } catch { return false; }
});
const version = z.unknown().transform((input, ctx) => {
  const parsed = parseEnvSecretVersionIdentity(input);
  if (!parsed) { ctx.addIssue({code:'custom', message:'Invalid scoped version'}); return z.NEVER; }
  return parsed;
});

const source = z.strictObject({
  slotId: uuid, version, logicalDeclaration:z.string().max(356), slotGeneration: generation, recordedEpoch: epoch,
}).refine(s => s.version.generation === s.slotGeneration &&
  s.logicalDeclaration === formatEnvSlot({projectId:s.version.projectId, serviceId:s.version.serviceId, key:s.version.key}));
const configuration = z.strictObject({
  // Metadata from the approved, receipt-free review. NOT final 0042 configDigest or secretSetDigest.
  configReviewId: uuid, configGeneration: generation, manifestDigest: hex,
  requirementsDigest: hex, publicOverlayDigest: hex,
});
const target = z.strictObject({
  mode: z.enum(['customer-owned','zenith-managed']), bindingId: id, bindingGeneration: generation,
  accountId: account, region: z.enum(AWS_CONNECTION_REGIONS), targetDigest: hex,
  preexistingSecretId: uuid, preexistingSecretGeneration: generation, preexistingObservationDigest:hex,
  preexistingObservedAt:time, preexistingQualifiedUntil:time, arn, versionId: awsVersion,
});
const binding = z.strictObject({ source, commitSha: commit, sourceDigest: hex, configuration, target, recoveryEpoch: epoch })
  .refine(b => {
    const v = b.source.version, t = b.target;
    const prefix = `arn:aws:secretsmanager:${t.region}:${t.accountId}:secret:zenith/${v.workspaceId}/${v.projectId}/${v.environmentId}/${v.serviceId}/${v.key}-`;
    const suffix = t.arn.slice(prefix.length);
    return b.source.recordedEpoch === b.recoveryEpoch && t.arn.startsWith(prefix) &&
      suffix.length === 6 && /^[A-Za-z0-9]{6}$/.test(suffix);
  });
const pin = z.strictObject({
  enrollmentId: uuid, generation, issuerDomainId: id, iamRoleArn: roleArn, iamRoleId: roleId,
  signingKeyDigest: hex, policyDigest:hex, scopeDigest:hex,
});
const enrollment = {pin, state: z.literal('active'), publicKey, qualifiedFrom: time, qualifiedUntil: time} as const;
const sourceEnrollment = z.strictObject({...enrollment, purpose:z.literal('exact-source-version-delivery')});
const observerEnrollment = z.strictObject({...enrollment, purpose:z.literal('exact-existing-version-metadata')});
const pins = z.strictObject({sourceDelivery: pin, targetObserver: pin});
const request = z.strictObject({
  format: z.literal('environment-secret.delivery-request.v1'),
  requestId: uuid, attemptGeneration: generation, challenge: uuid,
  issuedAt: time, expiresAt: time, binding, signers: pins,
}).refine(r => r.challenge !== r.requestId && r.issuedAt < r.expiresAt &&
  r.expiresAt - r.issuedAt <= MAX_DELIVERY_WINDOW_MS && r.binding.target.preexistingObservedAt < r.issuedAt &&
  r.issuedAt < targetDeadline(r.binding.target) && separate(r.signers, r.binding));

const settlement = z.discriminatedUnion('state', [
  z.strictObject({state:z.literal('awaiting-evidence'), acceptedReceiptDigest:z.null()}),
  z.strictObject({state:z.literal('recorded'), acceptedReceiptDigest:hex}),
]);
const authority = z.strictObject({
  format: z.literal('environment-secret.delivery-current.v1'),
  // This is an independent re-read. It is NOT a projection of the submitted request or evidence.
  requestId: uuid, attemptGeneration: generation, challenge: uuid, pinnedRequestDigest: hex,
  binding, sourceState: z.literal('stored'), targetState: z.literal('active-preexisting'),
  authorityUntil: time,
  sourceDelivery: sourceEnrollment, targetObserver: observerEnrollment, settlement,
});
const witness = {requestId: uuid, attemptGeneration: generation, requestDigest: hex,
  enrollmentId: uuid, iamRoleId: roleId, targetArn: arn, targetVersionId: awsVersion} as const;

const delivery = z.strictObject({...witness,
  format:z.literal('environment-secret.source-custody.v1'),
  result:z.literal('exact-source-version-delivered-to-bound-version'), custodyEventId:uuid,
  physicalSourceRef:reference, sourceSlotId:uuid, sourceVersionId:uuid,
  sourceGeneration:generation, recordedAt:time,
});
const observed = z.strictObject({...witness,
  format:z.literal('environment-secret.target-version-observation.v1'),
  result:z.literal('immutable-version-present-on-active-secret'),
  // The observer correlates the custody envelope, but does its own metadata read under its own identity.
  sourceEnvelopeDigest:hex, providerReadId:uuid, observedAt:time,
});
const custodyEnvelope=z.strictObject({statement:delivery, signature:b64sig});
const observationEnvelope=z.strictObject({statement:observed, signature:b64sig});
const packet=z.strictObject({sourceDelivery:custodyEnvelope, targetObservation:observationEnvelope});

export type EnvDeliveryRequest = z.infer<typeof request>;
export type EnvDeliveryAuthority = z.infer<typeof authority>;
export type EnvDeliverySourceStatement = z.infer<typeof delivery>;
export type EnvDeliveryObservationStatement = z.infer<typeof observed>;
export type EnvDeliveryEvidence = z.infer<typeof packet>;
export type VerifiedEnvDelivery = Readonly<{
  requestDigest:string; sourceEnvelopeDigest:string; observationEnvelopeDigest:string;
  receiptDigest:string; recheckBy:number;
}>;

function targetDeadline(t:z.infer<typeof target>) {
  return Math.min(t.preexistingQualifiedUntil, t.preexistingObservedAt+MAX_PREEXISTING_EVIDENCE_AGE_MS);
}
function scopeDigest(b:z.infer<typeof binding>) {
  return hash('exact-environment-delivery-scope',{source:b.source, target:b.target, recoveryEpoch:b.recoveryEpoch});
}
function separate(p:z.infer<typeof pins>, bnd:z.infer<typeof binding>) {
  const a=p.sourceDelivery,b=p.targetObserver, prefix=`arn:aws:iam::${bnd.target.accountId}:role/`;
  const scope=scopeDigest(bnd);
  return a.scopeDigest===scope && b.scopeDigest===scope && a.policyDigest!==b.policyDigest && a.iamRoleArn.startsWith(prefix) && b.iamRoleArn.startsWith(prefix) &&
    a.iamRoleArn.toLowerCase() !== b.iamRoleArn.toLowerCase() && a.iamRoleId !== b.iamRoleId &&
    a.enrollmentId !== b.enrollmentId && a.issuerDomainId.toLowerCase() !== b.issuerDomainId.toLowerCase() &&
    a.signingKeyDigest !== b.signingKeyDigest;
}
const hash = (domain:string, data:unknown) => digest([protocol,domain,data]);
const bytes = (domain:string, data:unknown) => Buffer.from(canonical([protocol,domain,data]));
const same = (a:unknown,b:unknown) => canonical(a) === canonical(b);

function plainMetadata(x:unknown, depth=0, count={n:0}):boolean {
  if (++count.n>400 || depth>9) return false;
  if(x===null || typeof x==='string' && x.length<=1024 ||
    typeof x==='number' && Number.isSafeInteger(x) && !Object.is(x,-0)) return true;
  if(typeof x!=='object') return false;
  try {
    const proto:unknown=Object.getPrototypeOf(x);
    if(proto!==null && proto!==Object.prototype) return false;
    const keys=Reflect.ownKeys(x);
    return keys.length<=40 && keys.every(k=>{
      if(typeof k!=='string'||k.length>80||['__proto__','prototype','constructor'].includes(k))return false;
      const d=Object.getOwnPropertyDescriptor(x,k);
      return !!d && d.enumerable===true && Object.hasOwn(d,'value') && plainMetadata(d.value,depth+1,count);
    });
  } catch { return false; }
}
function checked<T extends z.ZodType>(schema:T, input:unknown) {
  return plainMetadata(input) ? schema.safeParse(input) : {success:false as const};
}
export function envDeliveryGrantScopeDigest(input:unknown):string|null {
  const x=checked(binding,input); return x.success?scopeDigest(x.data):null;
}
/** These helpers serialize strictly validated METADATA. No private key or signing implementation. */
export function envDeliverySigningKeyDigest(spki:unknown): string|null {
  const x=checked(publicKey,spki); return x.success?hash('verified-ed25519-spki',x.data):null;
}
export function envDeliveryRequestDigest(input:unknown): string|null {
  const x=checked(request,input); return x.success?hash('reviewed-request',x.data):null;
}
export function envSourceDeliveryStatementBytes(input:unknown): Buffer|null {
  const x=checked(delivery,input);return x.success?bytes('source-custody-statement',x.data):null;
}
export function envTargetObservationStatementBytes(input:unknown): Buffer|null {
  const x=checked(observed,input);return x.success?bytes('target-version-statement',x.data):null;
}
/** Correlation ID, NOT verification. Only verifyEnvSecretDeliveryEvidence checks both independent signatures. */
export function envSourceEnvelopeDigest(input:unknown): string|null {
  const x=checked(custodyEnvelope,input);return x.success?hash('source-custody-envelope',x.data):null;
}
function signed(k:string, domain:string, e:{statement:unknown;signature:string}) {
  return verify(null,bytes(domain,e.statement),createPublicKey({key:Buffer.from(k,'base64'),type:'spki',format:'der'}),Buffer.from(e.signature,'base64'));
}

/** Side-effect-free. Caller must atomically re-read native rows, use DB time and CAS at settlement.
 * An independently observed ARN/version is NOT a checksum or a statement about the secret value.
 * No reason/payload echoes or identifiers from denied requests leave this private function. */
export function verifyEnvSecretDeliveryEvidence(
  savedRequest:unknown, freshNativeAuthority:unknown, untrustedPacket:unknown, databaseNow:number,
):VerifiedEnvDelivery|null {
  try {
    const r=checked(request,savedRequest), a=checked(authority,freshNativeAuthority), e=checked(packet,untrustedPacket);
    if (!r.success||!a.success||!e.success||!time.safeParse(databaseNow).success) return null;
    const q=r.data,live=a.data,{sourceDelivery:s,targetObservation:o}=e.data,now=databaseNow;
    const requestDigest=hash('reviewed-request',q);
    if (q.requestId!==live.requestId||q.challenge!==live.challenge||q.attemptGeneration!==live.attemptGeneration||
      requestDigest!==live.pinnedRequestDigest||!same(q.binding, live.binding)||
      q.issuedAt>now||now>=q.expiresAt||now>=live.authorityUntil||now>=targetDeadline(live.binding.target)) return null;
    for (const role of ['sourceDelivery','targetObserver'] as const) {
      const current=live[role];
      if (!same(q.signers[role],current.pin)||current.pin.signingKeyDigest!==hash('verified-ed25519-spki',current.publicKey)||
        current.qualifiedFrom>q.issuedAt||now>=current.qualifiedUntil) return null;
    }
    const {target:t,source:src}=q.binding, d=s.statement,m=o.statement;
    for (const [st,p] of [[d,q.signers.sourceDelivery],[m,q.signers.targetObserver]] as const) {
      if (st.requestId!==q.requestId||st.attemptGeneration!==q.attemptGeneration||st.requestDigest!==requestDigest||
        st.enrollmentId!==p.enrollmentId||st.iamRoleId!==p.iamRoleId||st.targetArn!==t.arn||st.targetVersionId!==t.versionId) return null;
    }
    if (d.sourceSlotId!==src.slotId||d.sourceVersionId!==src.version.versionId||d.sourceGeneration!==src.slotGeneration||
      d.physicalSourceRef!==formatEnvPhysicalRef(src.version)||d.recordedAt<q.issuedAt||m.observedAt<d.recordedAt||
      m.observedAt>now||d.custodyEventId===m.providerReadId) return null;
    if(!signed(live.sourceDelivery.publicKey,'source-custody-statement',s)) return null;
    const sourceEnvelopeDigest=hash('source-custody-envelope',s);
    if (m.sourceEnvelopeDigest!==sourceEnvelopeDigest||!signed(live.targetObserver.publicKey,'target-version-statement',o)) return null;
    const observationEnvelopeDigest=hash('target-version-envelope',o);
    const receiptDigest=hash('verified-evidence',{requestDigest,sourceEnvelopeDigest,observationEnvelopeDigest});
    if (live.settlement.state==='recorded' && live.settlement.acceptedReceiptDigest!==receiptDigest) return null;
    return Object.freeze({requestDigest,sourceEnvelopeDigest,observationEnvelopeDigest,receiptDigest,
      recheckBy:Math.min(q.expiresAt,live.authorityUntil,targetDeadline(live.binding.target),live.sourceDelivery.qualifiedUntil,live.targetObserver.qualifiedUntil)});
  } catch { return null; }
}
