import {generateKeyPairSync, sign} from 'node:crypto';
import {describe, expect, it} from 'vitest';
import {
  envDeliveryGrantScopeDigest,envDeliveryRequestDigest,envDeliverySigningKeyDigest,envSourceDeliveryStatementBytes,
  envSourceEnvelopeDigest,envTargetObservationStatementBytes,verifyEnvSecretDeliveryEvidence,MAX_DELIVERY_WINDOW_MS,MAX_PREEXISTING_EVIDENCE_AGE_MS,
  type EnvDeliveryAuthority,type EnvDeliveryEvidence,type EnvDeliveryRequest,
  type EnvDeliveryObservationStatement,type EnvDeliverySourceStatement,
} from '@/lib/beta/environment-secrets/delivery-evidence';

const time=1_800_000_000_000;
const uid=(n:number)=>`00000000-0000-4000-8000-${n.toString(16).padStart(12,'0')}`;
const h=(n:number)=>n.toString(16).padStart(64,'0'); // synthetic nonsecret metadata fields, never raw credentials
const must=<T,>(v:T|null):T=>{if(v===null) throw new Error('Invalid synthetic fixture');return v;};
const signers=[generateKeyPairSync('ed25519'),generateKeyPairSync('ed25519'),generateKeyPairSync('ed25519')];
const pubs=signers.map(p=>p.publicKey.export({format:'der', type:'spki'}).toString('base64'));
const clone=<T,>(v:T):T=>structuredClone(v);
function changed<T>(container:T,path:string,val:unknown):T {
  const copy=clone(container), pathParts=path.split('.');
  let next=copy as Record<string,unknown>;
  for(const p of pathParts.slice(0,-1))next=next[p] as Record<string,unknown>;
  next[pathParts.at(-1)!]=val;
  return copy;
}
function makeRequest(mode:EnvDeliveryRequest['binding']['target']['mode']='customer-owned', env='env-stage'):EnvDeliveryRequest {
  const accountId=mode==='customer-owned'?'111122223333':'444455556666';
  const region='us-east-1',workspaceId='work-A',projectId='project-A',serviceId='service-http',key='DATABASE_URL';
  const t={mode,accountId,region,bindingId:mode==='customer-owned'?'byoc-link':'managed-assignment',
    bindingGeneration:8,targetDigest:h(27),preexistingSecretId:uid(4),preexistingSecretGeneration:3,preexistingObservationDigest:h(65),preexistingObservedAt:time-2_000,preexistingQualifiedUntil:time+80_000,
    arn:`arn:aws:secretsmanager:${region}:${accountId}:secret:zenith/${workspaceId}/${projectId}/${env}/${serviceId}/${key}-Ab19Zx`,
    versionId:uid(5)} as const;
  const binding:EnvDeliveryRequest['binding']={source:{slotId:uid(1),version:{workspaceId,projectId,environmentId:env,serviceId,key,versionId:uid(2),generation:7},
    slotGeneration:7,logicalDeclaration:`envslot:v1/${projectId}/${serviceId}/${key}`,recordedEpoch:2},
    commitSha:'a'.repeat(40),sourceDigest:h(10),configuration:{configReviewId:uid(3),configGeneration:4,manifestDigest:h(11),
    requirementsDigest:h(12),publicOverlayDigest:h(13)},target:t,recoveryEpoch:2};
  const scopeDigest=must(envDeliveryGrantScopeDigest(binding));
  const enrolled=(index:number)=>({enrollmentId:uid(20+index),generation:3,issuerDomainId:`custody-boundary-${index}`,
    iamRoleArn:`arn:aws:iam::${accountId}:role/zenith/${index===0?'VersionDelivery':'MetadataObserver'}`,
    iamRoleId:'AROA'+String(index+1).repeat(17),signingKeyDigest:must(envDeliverySigningKeyDigest(pubs[index])),scopeDigest,policyDigest:h(50+index)});
  return {format:'environment-secret.delivery-request.v1',requestId:uid(100),attemptGeneration:6,
    challenge:uid(101),binding,issuedAt:time,expiresAt:time+60_000,signers:{sourceDelivery:enrolled(0),targetObserver:enrolled(1)}};
}
function liveFor(q:EnvDeliveryRequest):EnvDeliveryAuthority {
  const enroll=(i:0|1)=>({pin:clone(i===0?q.signers.sourceDelivery:q.signers.targetObserver),state:'active' as const,
    publicKey:pubs[i],qualifiedFrom:time-60_000,qualifiedUntil:time+50_000+i*100});
  return {format:'environment-secret.delivery-current.v1',requestId:q.requestId,attemptGeneration:q.attemptGeneration,
    challenge:q.challenge,pinnedRequestDigest:must(envDeliveryRequestDigest(q)),binding:clone(q.binding),sourceState:'stored',
    targetState:'active-preexisting',authorityUntil:time+40_000,
    sourceDelivery:{...enroll(0),purpose:'exact-source-version-delivery'},targetObserver:{...enroll(1),purpose:'exact-existing-version-metadata'},
    settlement:{state:'awaiting-evidence',acceptedReceiptDigest:null}};
}
function signedPacket(q:EnvDeliveryRequest,modify?:{
  source?:(s:EnvDeliverySourceStatement)=>EnvDeliverySourceStatement;observer?:(s:EnvDeliveryObservationStatement)=>EnvDeliveryObservationStatement;
  sourceKey?:number;observerKey?:number;
}):EnvDeliveryEvidence{
  const b=q.binding, v=b.source.version, t=b.target;
  const c={requestId:q.requestId,attemptGeneration:q.attemptGeneration,requestDigest:must(envDeliveryRequestDigest(q)),
    targetArn:t.arn,targetVersionId:t.versionId} as const;
  const src:EnvDeliverySourceStatement={...c,format:'environment-secret.source-custody.v1',
    result:'exact-source-version-delivered-to-bound-version',physicalSourceRef:`vault-env:v1/${v.projectId}/${v.environmentId}/${v.serviceId}/${v.key}`,
    sourceSlotId:b.source.slotId,sourceVersionId:v.versionId,sourceGeneration:v.generation,
    enrollmentId:q.signers.sourceDelivery.enrollmentId,iamRoleId:q.signers.sourceDelivery.iamRoleId,custodyEventId:uid(38),recordedAt:time+1_000};
  const statement=modify?.source?.(src)??src;
  const sourceDelivery={statement,signature:sign(null,must(envSourceDeliveryStatementBytes(statement)),
    signers[modify?.sourceKey??0].privateKey).toString('base64')};
  const observed:EnvDeliveryObservationStatement={...c,format:'environment-secret.target-version-observation.v1',
    result:'immutable-version-present-on-active-secret',enrollmentId:q.signers.targetObserver.enrollmentId,iamRoleId:q.signers.targetObserver.iamRoleId,
    sourceEnvelopeDigest:must(envSourceEnvelopeDigest(sourceDelivery)),providerReadId:uid(39),observedAt:time+2_000};
  const ob=modify?.observer?.(observed)??observed;
  const targetObservation={statement:ob,signature:sign(null,must(envTargetObservationStatementBytes(ob)),
    signers[modify?.observerKey??1].privateKey).toString('base64')};
  return {sourceDelivery,targetObservation};
}
const check=(r:unknown,a:unknown,e:unknown,now=time+3_000)=>verifyEnvSecretDeliveryEvidence(r,a,e,now);

describe('private environment delivery attestation (synthetic only, no secret values/cloud clients)',()=>{
  it.each(['customer-owned','zenith-managed'] as const)('checks two independent signatures and produces only metadata digests for %s',mode=>{
    const q=makeRequest(mode),a=liveFor(q),p=signedPacket(q),result=must(check(q,a,p));
    expect(result.requestDigest).toBe(envDeliveryRequestDigest(q));
    expect(result.sourceEnvelopeDigest).toBe(envSourceEnvelopeDigest(p.sourceDelivery));
    expect(new Set([result.requestDigest,result.sourceEnvelopeDigest,result.observationEnvelopeDigest,result.receiptDigest]).size).toBe(4);
    expect(Object.keys(result).sort()).toEqual(['observationEnvelopeDigest','receiptDigest','recheckBy','requestDigest','sourceEnvelopeDigest']);
    expect(result.recheckBy).toBe(a.authorityUntil);
    for(const value of [q.binding.target.arn,q.binding.source.version.key,q.signers.targetObserver.iamRoleArn,pubs[0],
      p.sourceDelivery.signature,p.targetObservation.statement.providerReadId])expect(JSON.stringify(result)).not.toContain(value);
    const recorded={...a,settlement:{state:'recorded',acceptedReceiptDigest:result.receiptDigest}};
    expect(check(q,recorded,structuredClone(p),time+4_000)).toEqual(result);
    expect(check(q,recorded,signedPacket(q,{source:s=>({...s,custodyEventId:uid(60)})}))).toBeNull();
    expect(check(q,recorded,signedPacket(q,{observer:s=>({...s,providerReadId:uid(61)})}))).toBeNull();
  });
  it('cannot reuse a signed packet across real-shaped sibling environments or modes',()=>{
    const a=makeRequest('customer-owned','staging'),b=makeRequest('customer-owned','production'),c=makeRequest('zenith-managed','staging');
    for(const other of [b,c]){
      expect(envDeliveryGrantScopeDigest(other.binding)).not.toBe(envDeliveryGrantScopeDigest(a.binding));
      expect(check(a,liveFor(a),signedPacket(other))).toBeNull();
      expect(check(other,liveFor(other),signedPacket(a))).toBeNull();
    }
  });
  it('does not manufacture scope, role or target from signed data without independently current native authority',()=>{
    const q=makeRequest(),p=signedPacket(q),a=liveFor(q);
    expect(check(q,null,p)).toBeNull();expect(check(q,q,p)).toBeNull();expect(check(q,p,p)).toBeNull();
    expect(check(q,{...a,binding:undefined},p)).toBeNull();expect(check(null,a,p)).toBeNull();
    expect(check(q,{...a,targetObserver:a.sourceDelivery},p)).toBeNull();
    expect(check(q,{...a,sourceDelivery:a.targetObserver},p)).toBeNull();
  });
  it.each([
    ['binding.source.slotId',uid(99)],['binding.source.version.workspaceId','other'],['binding.source.version.projectId','other'],
    ['binding.source.version.environmentId','other'],['binding.source.version.serviceId','other'],['binding.source.version.key','REDIS_URL'],
    ['binding.source.version.versionId',uid(88)],['binding.source.version.generation',8],['binding.source.slotGeneration',8],
    ['binding.source.recordedEpoch',3],['binding.recoveryEpoch',3],['binding.commitSha','d'.repeat(40)],['binding.sourceDigest',h(888)],
    ['binding.configuration.configReviewId',uid(33)],['binding.configuration.configGeneration',19],['binding.configuration.manifestDigest',h(87)],
    ['binding.configuration.requirementsDigest',h(42)],['binding.configuration.publicOverlayDigest',h(25)],
    ['binding.target.mode','zenith-managed'],['binding.target.bindingId','different'],['binding.target.bindingGeneration',9],
    ['binding.target.region','us-west-2'],['binding.target.accountId','998877665544'],['binding.target.targetDigest',h(76)],
    ['binding.target.preexistingSecretId',uid(75)],['binding.target.preexistingSecretGeneration',4],['binding.target.versionId',uid(49)],
    ['binding.target.arn','arn:aws:secretsmanager:us-east-1:111122223333:secret:other/path-Ab19Zx'],
    ['sourceState','retired'],['targetState','unknown'],['sourceDelivery.state','revoked'],['targetObserver.state','unknown'],
    ['sourceDelivery.pin.generation',4],['targetObserver.pin.generation',4],['targetObserver.pin.issuerDomainId','unreviewed'],
    ['sourceDelivery.pin.iamRoleArn','arn:aws:iam::111122223333:role/Other'],['targetObserver.pin.iamRoleId','AROA'+'9'.repeat(17)],
    ['sourceDelivery.pin.policyDigest',h(74)],['targetObserver.pin.scopeDigest',h(32)],['targetObserver.publicKey',pubs[2]],
    ['sourceDelivery.publicKey',pubs[2]],['sourceDelivery.purpose','exact-existing-version-metadata'],
    ['requestId',uid(199)],['challenge',uid(155)],['attemptGeneration',7],['pinnedRequestDigest',h(1)],
    ['binding.target.preexistingObservationDigest',h(92)],['binding.target.preexistingObservedAt',time+1],['binding.target.preexistingQualifiedUntil',time-1],['sourceDelivery.qualifiedFrom',time+1],['targetObserver.qualifiedFrom',time+1],
  ])('holds after authoritative mismatch: %s',(path,val)=>{
    const q=makeRequest();expect(check(q,changed(liveFor(q),String(path),val),signedPacket(q))).toBeNull();
  });
  it.each(['requestId','attemptGeneration','requestDigest','enrollmentId','iamRoleId','targetArn','targetVersionId'] as const)('checks the signed %s on EACH side, even when genuinely signed',key=>{
    const q=makeRequest(),a=liveFor(q),substitute:Record<string,unknown>={requestId:uid(52),attemptGeneration:16,requestDigest:h(555),enrollmentId:uid(97),iamRoleId:'AROA'+'9'.repeat(17),targetArn:q.binding.target.arn.replace('/env-stage/','/sibling/'),targetVersionId:uid(82)};
    expect(check(q,a,signedPacket(q,{source:s=>({...s,[key]:substitute[key]})}))).toBeNull();
    expect(check(q,a,signedPacket(q,{observer:s=>({...s,[key]:substitute[key]})}))).toBeNull();
  });
  it.each([
    ['sourceSlotId',uid(44)],['sourceVersionId',uid(60)],['sourceGeneration',6],
    ['physicalSourceRef','vault-env:v1/project-A/env-stage/service-http/OTHER_KEY'],['physicalSourceRef','vault-env:v1/project-A/sibling/service-http/DATABASE_URL'],
  ])('rejects signed but incorrect custody %s',(k,v)=>{
    const q=makeRequest();expect(check(q,liveFor(q),signedPacket(q,{source:s=>({...s,[k as string]:v})}))).toBeNull();
  });
  it('refuses non-independent roles/keys/grants, even with a matching proposed request',()=>{
    const q=makeRequest(),r=q.signers.sourceDelivery;
    for(const k of ['enrollmentId','issuerDomainId','iamRoleId','iamRoleArn','signingKeyDigest','policyDigest'] as const){
      expect(envDeliveryRequestDigest(changed(q,'signers.targetObserver.'+k,r[k]))).toBeNull();
    }
    expect(envDeliveryRequestDigest(changed(q,'signers.targetObserver.iamRoleArn',r.iamRoleArn.replace('VersionDelivery','VERSIONDELIVERY')))).toBeNull();
    for(const arn of ['arn:aws:iam::111122223333:root','arn:aws:iam::111122223333:role/*','arn:aws:iam::777777777777:role/metadata','arn:aws:sts::111122223333:assumed-role/metadata/session']){
      expect(envDeliveryRequestDigest(changed(q,'signers.targetObserver.iamRoleArn',arn))).toBeNull();
    }
    expect(envDeliveryRequestDigest(changed(q,'signers.sourceDelivery.scopeDigest',h(64)))).toBeNull();
    expect(envDeliveryRequestDigest(changed(q,'signers.targetObserver.scopeDigest',h(64)))).toBeNull();
  });
  it('refuses missing, swapped, readdressed and mismatched distinct signed envelopes',()=>{
    const q=makeRequest(),a=liveFor(q),p=signedPacket(q);
    for(const e of [{sourceDelivery:p.sourceDelivery},{targetObservation:p.targetObservation},{sourceDelivery:p.targetObservation,targetObservation:p.sourceDelivery},
      {sourceDelivery:p.sourceDelivery,targetObservation:{...p.targetObservation,signature:p.sourceDelivery.signature}},
      signedPacket(q,{sourceKey:1}),signedPacket(q,{observerKey:0}),signedPacket(q,{sourceKey:2}),signedPacket(q,{observerKey:2}),
      signedPacket(q,{observer:o=>({...o,sourceEnvelopeDigest:h(78)})}),signedPacket(q,{observer:o=>({...o,providerReadId:p.sourceDelivery.statement.custodyEventId})}),
      {sourceDelivery:signedPacket(q,{source:s=>({...s,custodyEventId:uid(40)})}).sourceDelivery,targetObservation:p.targetObservation},
    ])expect(check(q,a,e)).toBeNull();
    expect(check(q,a,changed(p,'targetObservation.signature',p.targetObservation.signature+'\n'))).toBeNull();
    expect(check(q,a,changed(p,'sourceDelivery.signature',p.sourceDelivery.signature.slice(0,-2)+'AA'))).toBeNull();
  });
  it('checks source→observation order, enforced expiry and the earliest active cutoff with finite DB time',()=>{
    const q=makeRequest(),a=liveFor(q),p=signedPacket(q);
    expect(check(q,a,p,time-1)).toBeNull();expect(check(q,a,p,time+1_999)).toBeNull();
    expect(check(q,a,signedPacket(q,{source:s=>({...s,recordedAt:time-1})}))).toBeNull();
    expect(check(q,a,signedPacket(q,{source:s=>({...s,recordedAt:time+2_100})}))).toBeNull();
    expect(check(q,a,p,q.expiresAt)).toBeNull(); expect(check(q,{...a,authorityUntil:time+3_000},p)).toBeNull();
    for(const role of ['sourceDelivery','targetObserver'] as const) {
      const timed={...a,[role]:{...a[role],qualifiedUntil:time+3_001}};
      expect(must(check(q,timed,p)).recheckBy).toBe(time+3_001);
      expect(check(q,timed,p,time+3_001)).toBeNull();
    }
    for(const bad of [NaN,Infinity,time+.5]) expect(check(q,a,p,bad)).toBeNull();
    expect(envDeliveryRequestDigest({...q,expiresAt:time+MAX_DELIVERY_WINDOW_MS+1})).toBeNull();
  });
  it('requires a prior and currently fresh exact pre-existing-target observation, independent of the post-delivery read',()=>{
    function requestWithTarget(patch:Partial<EnvDeliveryRequest['binding']['target']>){
      const q=makeRequest();q.binding.target={...q.binding.target,...patch};
      const scope=must(envDeliveryGrantScopeDigest(q.binding));for(const r of Object.values(q.signers))r.scopeDigest=scope;
      return q;
    }
    for(const observed of [time+1,time,time-MAX_PREEXISTING_EVIDENCE_AGE_MS,time-86_400_000]){
      expect(envDeliveryRequestDigest(requestWithTarget({preexistingObservedAt:observed}))).toBeNull();
    }
    expect(envDeliveryRequestDigest(requestWithTarget({preexistingQualifiedUntil:time}))).toBeNull();
    // At review time this target was fresh, but it becomes stale during receipt verification.
    const q=requestWithTarget({preexistingObservedAt:time-MAX_PREEXISTING_EVIDENCE_AGE_MS+3_000}),p=signedPacket(q),a=liveFor(q);
    expect(must(check(q,a,p,time+2_999)).recheckBy).toBe(time+3_000);
    expect(check(q,a,p,time+3_000)).toBeNull();
    const r=requestWithTarget({preexistingQualifiedUntil:time+2_500}),w=signedPacket(r),cur=liveFor(r);
    expect(must(check(r,cur,w,time+2_499)).recheckBy).toBe(time+2_500);expect(check(r,cur,w,time+2_500)).toBeNull();
  });
  it('won’t accept ambiguous scopes, aliases, mismatched 0047 generations, protected names, extra raw data or recursive receipts',()=>{
    const q=makeRequest(),a=liveFor(q),p=signedPacket(q);
    for(const [path,v] of [
      ['binding.source.logicalDeclaration','vault:project-A/service-http/DATABASE_URL'],['binding.source.version.key','AWS_SECRET_ACCESS_KEY'],
      ['binding.source.slotGeneration',8],['binding.source.version.versionId','not-a-uuid'],['binding.target.versionId','AWSCURRENT'],
      ['binding.target.region','custom-region-4'],['binding.target.arn',q.binding.target.arn+':AWSCURRENT'],['binding.target.arn',q.binding.target.arn+'\n'],
      ['binding.source.version.workspaceId','work/A'],['binding.configuration.finalConfigDigest',h(2)],
      ['binding.configuration.secretSetDigest',h(42)],['binding.configuration.deliveryReceipt',h(72)],['binding.configuration.rawValueDigest',h(4)],
      ['binding.source.secretValue','synthetic-not-a-value'],['binding.target.stages',['AWSCURRENT']],['finalReceiptDigest',h(999)]
    ] as [string,unknown][])expect(envDeliveryRequestDigest(changed(q,path,v))).toBeNull();
    for(const k of ['SecretString','SecretBinary','valueHash','accessKey','providerResponse','finalReceiptDigest']){
      expect(check(q,a,changed(p,'targetObservation.statement.'+k,'synthetic-not-a-value'))).toBeNull();
      expect(check(q,a,changed(p,'sourceDelivery.statement.'+k,'synthetic-not-a-value'))).toBeNull();
    }
    for (const bad of ['vault:project-A/service-http/DATABASE_URL','not-a-reference','placeholder:password@host/DATABASE_URL']) {
      const invalid={...p.sourceDelivery.statement,physicalSourceRef:bad};
      expect(envSourceDeliveryStatementBytes(invalid)).toBeNull();
      expect(envSourceEnvelopeDigest({...p.sourceDelivery,statement:invalid})).toBeNull();
    }
    for(const bad of ['not-an-arn',q.binding.target.arn+':AWSCURRENT',q.binding.target.arn.replace('/env-stage/','/%2f/')]){
      expect(envTargetObservationStatementBytes({...p.targetObservation.statement,targetArn:bad})).toBeNull();
    }
    let accessed=false;
    const hidden=Object.defineProperty(clone(p),'surprise',{get(){accessed=true;return 'ignored';}});
    expect(check(q,a,hidden)).toBeNull();expect(accessed).toBe(false);
    const sym=Object.defineProperty(clone(q),Symbol('opaque'),{value:'discard-me'});
    expect(envDeliveryRequestDigest(sym)).toBeNull();
  });
  it('keeps request digest independent of downstream receipts, current clock and field order',()=>{
    const q=makeRequest(),a=liveFor(q),first=signedPacket(q),second=signedPacket(q,{observer:s=>({...s,providerReadId:uid(71)})});
    expect(must(check(q,a,first)).requestDigest).toEqual(must(check(q,a,second)).requestDigest);
    expect(must(check(q,a,first)).receiptDigest).not.toEqual(must(check(q,a,second)).receiptDigest);
    expect(envDeliveryRequestDigest(Object.fromEntries(Object.entries(q).reverse()))).toBe(envDeliveryRequestDigest(q));
    expect(check(q,changed(a,'settlement',{state:'recorded',acceptedReceiptDigest:h(55)}),first)).toBeNull();
    expect(check(q,changed(a,'settlement',{state:'withdrawn',acceptedReceiptDigest:null}),first)).toBeNull();
  });
});
