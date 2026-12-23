/**
 * Server-only planning boundary. Subject comes from an authenticated server, never a
 * request-body identity. This module cannot provision, connect, probe, publish, or grant.
 */
import {z} from 'zod';
import type {Sql} from '@/lib/controlplane/types';
import {digest} from '@/lib/controlplane/digest';
import {readReviewedGithubSource} from '@/lib/sources/github/release-source-witness';
import {inspectPlanningBindingRecords,type ExecutionConfigScope} from '../execution-config/private';
import {readCustomerExecutionPolicy} from '../customer-execution/policy';
import {customerEgressQualified} from '../customer-execution/egress';
import {readQualifiedManagedContext} from '../managed-aws/execution/policy';
import {approvedRelays} from '../managed-aws/execution/egress';
import {dbNow, hash, id, isObj, millis, sha} from '../release-intake/contracts';
import {storedEvidence} from '../release-intake/evidence';
import {confirmedManagedChoice} from '../release-intake/managed-intent-store';
import {EXTERNAL_CONNECTION_PROFILES, getExternalProfile, type ExternalConnectionFamily, type ExternalConnectionProfile} from './families';

export type ExternalConnectionPlanScope = {projectId:string; environmentId:string; serviceId:string};
export type ExternalConnectionPlanInput = ExternalConnectionPlanScope & {profile:ExternalConnectionProfile;intent:'attach-existing'|'provision-new'};
export type ExternalConnectionPlanSubject = {workspaceId:string; actorId:string};
const identifier = z.string().min(1).max(128).regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/);
const subjectSchema = z.strictObject({workspaceId:identifier, actorId:identifier});
const inputSchema = z.strictObject({projectId:identifier, environmentId:identifier, serviceId:identifier,
  profile:z.enum(EXTERNAL_CONNECTION_PROFILES), intent:z.enum(['attach-existing','provision-new'])});
const confirmSchema = inputSchema.extend({expectedReview:z.string().regex(/^[0-9a-f]{64}$/)});
const action = {
  'inspect-recipe': 'Read the dependency recipe. It cannot configure this environment.',
  'bring-existing': 'Create the resource separately if needed. This planner cannot create it.',
  'review-source': 'Review the selected service and stage its supported dependency requirements.',
  'review-target': 'Ask a workspace administrator to review this environment’s AWS target.',
  'review-bindings': 'Ask an operator to review the exact versioned bindings for this service and environment.',
  'review-egress': 'Ask an operator to review the narrow destination policy for this environment.',
  'review-runtime': 'Ask an operator to review the selected AWS runtime profile.',
  'confirm-postgres-mode': 'Confirm direct or session pooling separately. These records attest only PostgreSQL on port 5432.',
  'review-auth-scope': 'Review the limited user Auth operations. This does not check provider reachability.',
} as const;
type Next = keyof typeof action;
type Common = {ok:true;profile:ExternalConnectionProfile;family:ExternalConnectionFamily;intent:ExternalConnectionPlanInput['intent'];
  planningOnly:true; effect:'none'; next:Next; nextAction:string};
export type ExternalConnectionPlan = Common & (
  | {status:'provision-not-offered'|'catalog-only'|'needs-review'; reason:
      'no-provisioner'|'profile-not-qualified'|'source-unconfirmed'|'target-unconfirmed'|'bindings-unconfirmed'|
      'egress-unconfirmed'|'runtime-unconfirmed'; review:null; recheckBy:null}
  | {status:'binding-records-reviewed'; evidence:'postgres-tcp-5432-only'|'limited-user-auth-https-443';
      mode:'customer-owned'|'zenith-managed'; profileVariantVerified:false; review:string; recheckBy:string;
      confirmation:'not-confirmed'|'records-unchanged'});
export type ExternalConnectionPlanResult = ExternalConnectionPlan | {ok:false;code:'invalid_input'|'not_authorized'|'stale_review'|'unavailable'};
const failure = (code:Extract<ExternalConnectionPlanResult,{ok:false}>['code']):ExternalConnectionPlanResult=>({ok:false,code});
const untilMs = 120_000;
type Row = Record<string,unknown>;

async function inspect(tx:Sql, who:ExternalConnectionPlanSubject, q:ExternalConnectionPlanInput):Promise<ExternalConnectionPlanResult> {
  const catalog = getExternalProfile(q.profile);
  if (!catalog) return failure('invalid_input');
  const {workspaceId,actorId}=who, {projectId,environmentId,serviceId}=q, {family}=catalog;
  const pg=q.profile==='postgres-direct'||q.profile==='postgres-session-pooler';
  const native=q.intent==='attach-existing'&&(pg||q.profile==='supabase-auth');
  // Same response for a missing principal, foreign workspace, unknown service, duplicate service,
  // or wrong project/environment. Do not read source, credentials or provider data for catalog-only intents.
  const rows=await tx.query<Row>(`select m.version mv,p.version pv,e.version ev,
    m.xmin::text mf,p.xmin::text pf,e.xmin::text ef,e.connection_id,
    case when $6::boolean then e.data else null end as env,
    case when $6::boolean then p.data->'workingManifest' else null end as manifest
    from public.members m join public.projects p on p.workspace_id=m.workspace_id
    join public.environments e on e.workspace_id=p.workspace_id and e.project_id=p.id
    where m.workspace_id=$1 and m.id=$2 and m.role='admin' and p.id=$3 and e.id=$4 and
    1=(select count(*) from jsonb_array_elements(case when jsonb_typeof(p.data->'workingManifest'->'services')='array'
      then p.data->'workingManifest'->'services' else '[]'::jsonb end) as svc where svc->>'id'=$5)
    for share of m,p,e`,[workspaceId,actorId,projectId,environmentId,serviceId,native]);
  if (rows.length!==1) return failure('not_authorized');
  const row=rows[0];
  const common = (next:Next):Common=>({ok:true,profile:q.profile,family,intent:q.intent,planningOnly:true,effect:'none',next,nextAction:action[next]});
  type Negative=Extract<ExternalConnectionPlan,{review:null}>;
  const note=(status:Negative['status'],reason:Negative['reason'],next:Next):Negative=>({...common(next),status,reason,review:null,recheckBy:null});
  if (q.intent==='provision-new') return note('provision-not-offered','no-provisioner','bring-existing');
  if (!native) return note('catalog-only','profile-not-qualified','inspect-recipe');

  const env=row.env, manifest=row.manifest, sc={workspaceId,projectId,environmentId};
  if (!isObj(manifest)||!Array.isArray(manifest.services)||manifest.services.length!==1) return note('needs-review','source-unconfirmed','review-source');
  const svc=manifest.services[0];
  if (!isObj(svc)||svc.id!==serviceId||svc.kind!=='web'||!isObj(svc.source)||svc.source.type!=='git'||!sha(svc.source.ref)||
      typeof svc.source.repo!=='string'||typeof svc.source.dockerfile!=='string'||!svc.source.dockerfile||
      !hash(svc.source.contextDigest)||(svc.source.contextDir!==undefined&&typeof svc.source.contextDir!=='string'))
    return note('needs-review','source-unconfirmed','review-source');
  const src=svc.source;
  const source=await readReviewedGithubSource(tx,{workspaceId,projectId,serviceId,source:{
    type:'git',repo:String(src.repo),ref:String(src.ref),dockerfile:String(src.dockerfile),
    contextDigest:String(src.contextDigest),contextDir:typeof src.contextDir==='string'?src.contextDir:undefined}});
  if (!source.ok||!hash(source.digest)||source.witness.commitSha!==src.ref||
      source.witness.requirements?.state!=='complete'||!source.witness.requirements.dependencies.includes(pg?'postgres':'supabase-auth'))
    return note('needs-review','source-unconfirmed','review-source');
  const mode=!isObj(env)?null:env.managementMode==='zenith_managed'?'customer-owned':env.managementMode==='fully_managed'?'zenith-managed':null;
  if (!mode||!isObj(env)) return note('needs-review','target-unconfirmed','review-target');
  const target=await storedEvidence.target(tx,sc,mode);
  if (!target||target.target.kind!==mode||!hash(target.digest)||target.target.workspaceId!==workspaceId||
      target.target.projectId!==projectId||target.target.environmentId!==environmentId||!id(target.target.region)||
      target.target.region!==env.region||!/^\d{12}$/.test(target.target.accountId))
    return note('needs-review','target-unconfirmed','review-target');
  if (target.target.kind==='zenith-managed') {
    if (row.connection_id!==null||!await confirmedManagedChoice(tx,sc,env,{...target,target:target.target}))
      return note('needs-review','target-unconfirmed','review-target');
  } else if (!id(row.connection_id)||(env.target!==undefined&&(!isObj(env.target)||env.target.provider!=='aws'||env.target.region!==target.target.region))) {
    return note('needs-review','target-unconfirmed','review-target');
  }
  const targetDigest=digest({target:target.target,witness:target.digest});
  // The operator's provider-policy pin must still match the selected mode; a template is never authority.
  const [pin]=await tx.query<Row>(`select version, xmin::text as fence,valid_until,provider_policy_digest,target_digest
    from zenith_execution.policies where workspace_id=$1 and project_id=$2 and environment_id=$3
    and mode=$4 and enabled and valid_until>clock_timestamp() for share`,[workspaceId,projectId,environmentId,mode]);
  if (!pin||pin.target_digest!==targetDigest||!hash(pin.provider_policy_digest)) return note('needs-review','runtime-unconfirmed','review-runtime');
  const customer=mode==='customer-owned'?await readCustomerExecutionPolicy(tx,sc):null;
  const managed=mode==='zenith-managed'?await readQualifiedManagedContext(tx,sc):null;
  const driver=customer??managed;
  if (!driver||!hash(driver.digest)||driver.targetDigest!==targetDigest||driver.digest!==pin.provider_policy_digest)
    return note('needs-review','runtime-unconfirmed','review-runtime');
  const scope:ExecutionConfigScope={...sc,serviceId,sourceDigest:source.digest,commitSha:source.witness.commitSha,mode,manifest,
    region:target.target.region,accountId:target.target.accountId};
  const parts=await inspectPlanningBindingRecords(tx,scope);
  if (!parts.ok) {
    if (parts.code==='egress_unavailable') return note('needs-review','egress-unconfirmed','review-egress');
    if (parts.code==='source_requirements_unavailable'||parts.code==='unsupported_requirements') return note('needs-review','source-unconfirmed','review-source');
    return note('needs-review','bindings-unconfirmed','review-bindings');
  }
  const config=parts.summary;
  if (config.externalCount<1||config.secretCount<1||![config.configDigest,config.requirementsDigest,config.secretSetDigest].every(hash)||
      (mode==='customer-owned'&&customer?.port!==config.port))
    return note('needs-review','bindings-unconfirmed','review-bindings');
  const [{epoch}={}]=await tx.query<{epoch:number}>('select platform.current_recovery_epoch()::integer as epoch');
  if (!Number.isSafeInteger(epoch)||epoch===undefined||epoch<0) return failure('unavailable');
  const now=await dbNow(tx);
  // Use the same canonical private proof checks as execution, with a fresh DB time and the
  // exact matched relay expiry (not a broad account-policy expiry). Return no private parts.
  const egress=parts.egress, relayExpiries:number[]=[];
  if (!egress.some(e=>e.kind===(pg?'postgres':'supabase-auth'))) return note('needs-review','egress-unconfirmed','review-egress');
  if (customer) {
    if (customer.accountId!==scope.accountId||customer.region!==scope.region||!hash(customer.networkReviewDigest)||
        !customerEgressQualified(customer,egress,now)) return note('needs-review','egress-unconfirmed','review-egress');
    if (egress.some(e=>e.kind==='supabase-auth')) {
      const gateway=customer.authGateway?.body;
      // Legacy broad v1 enrollments cannot attest the four restricted user Auth operations.
      if (!gateway||String(gateway.protocol)!=='customer-supabase-auth-relay.v2') return note('needs-review','egress-unconfirmed','review-egress');
      relayExpiries.push(millis(gateway.validUntil));
    }
  } else if (managed&&managed.assignment.operator.managedWorkloadAccountId===scope.accountId&&managed.assignment.operator.region===scope.region) {
    const relays=approvedRelays(managed.assignment,managed.qualification,egress,config.configDigest,config.secretSetDigest,now);
    if (!relays||relays.length!==egress.length) return note('needs-review','egress-unconfirmed','review-egress');
    relayExpiries.push(...relays.map(r=>millis(r.qualificationUntil)));
  } else return note('needs-review','egress-unconfirmed','review-egress');
  const until=Math.min((Math.floor(now/untilMs)+1)*untilMs,...relayExpiries,...[target.validUntil,pin.valid_until,driver.validUntil,config.validUntil].map(millis));
  if (!Number.isFinite(until)||until<=now) return note('needs-review','runtime-unconfirmed','review-runtime');
  const recheckBy=new Date(until).toISOString();
  const review=digest({purpose:'zenith.external-connection.plan-only.v1',who,q,epoch,recheckBy,mode,
    member:[row.mv,row.mf],project:[row.pv,row.pf],environment:[row.ev,row.ef],
    driver:[driver.digest,pin.version,pin.fence],targetDigest,source:source.digest,
    requirements:config.requirementsDigest,configuration:config.configDigest,secretSet:config.secretSetDigest});
  return {...common(pg?'confirm-postgres-mode':'review-auth-scope'),status:'binding-records-reviewed',
    evidence:pg?'postgres-tcp-5432-only':'limited-user-auth-https-443',mode,profileVariantVerified:false,
    review,recheckBy,confirmation:'not-confirmed'};
}

export async function reviewExternalConnectionPlan(db:Sql,subject:ExternalConnectionPlanSubject,input:ExternalConnectionPlanInput):Promise<ExternalConnectionPlanResult> {
  const who=subjectSchema.safeParse(subject), q=inputSchema.safeParse(input);
  if (!who.success||!q.success) return failure('invalid_input');
  try {return await db.tx(tx=>inspect(tx,who.data,q.data));} catch {return failure('unavailable');}
}

/** A fresh, non-writing reread. The receipt is never accepted as a credential by another subsystem. */
export async function confirmExternalConnectionPlan(db:Sql,subject:ExternalConnectionPlanSubject,input:ExternalConnectionPlanInput&{expectedReview:string}):Promise<ExternalConnectionPlanResult> {
  const who=subjectSchema.safeParse(subject), parsed=confirmSchema.safeParse(input);
  if (!who.success||!parsed.success) return failure('invalid_input');
  const {expectedReview,...q}=parsed.data;
  try {
    return await db.tx(async tx=>{
      const current=await inspect(tx,who.data,q);
      if (!current.ok) return current;
      if (current.status!=='binding-records-reviewed'||current.review!==expectedReview) return failure('stale_review');
      return {...current,confirmation:'records-unchanged' as const};
    });
  } catch {return failure('unavailable');}
}
