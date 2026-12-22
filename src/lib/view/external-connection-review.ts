/**
 * Pure presentation boundary for the request ledger. It cannot create/review a request,
 * qualify an endpoint or authorize a deployment. Only pass data acquired by a freshly scoped
 * authenticated caller. Never pass raw response bodies to a client component or the DOM.
 */
import {z} from "zod";
import {manifestScopeLabel} from "./service-config-comparison";

const profile=z.enum(["postgres-direct","postgres-session-pooler","supabase-auth"]);
export type ExternalRequestProfile=z.infer<typeof profile>;
const labels={ "postgres-direct":"PostgreSQL · direct","postgres-session-pooler":"PostgreSQL · session pooler","supabase-auth":"Supabase · user authentication" } as const;
const opaque=z.string().min(1).max(2048).refine(s=>!/[\u0000-\u001f\u007f]/u.test(s));
const id=z.string().max(128).regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/);
const slug=z.string().max(80).regex(/^[a-z0-9][a-z0-9-]*$/);
const routing=z.strictObject({slug,environmentId:id,serviceId:id});
const identity=routing.extend({workspaceId:id,actorId:id,projectId:id,profile,epoch:z.number().int().nonnegative().optional()});
type RouteIdentity=z.infer<typeof identity>;
/** Local identity/epoch, not a server attestation or a credential. */
export function externalConnectionRequestScopeKey(subject:RouteIdentity):string|undefined {
  const p=identity.safeParse(subject);if(!p.success)return;
  const v=p.data;
  return JSON.stringify(["external-review.v1",v.workspaceId,v.actorId,v.projectId,v.slug,v.environmentId,v.serviceId,v.profile,v.epoch??0]);
}
const stamp=z.iso.datetime({precision:3}).refine(s=>Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s);
const token=z.string().regex(/^[a-f0-9]{64}$/);
const key=z.string().max(48).regex(/^(DATABASE_URL|POSTGRES_URL|((NEXT_PUBLIC|VITE|PUBLIC)_)?SUPABASE_(URL|ANON_KEY|PUBLISHABLE_KEY))$/);
const keys=z.array(key).min(1).max(2).refine(a=>new Set(a).size===a.length);
const keyState=z.enum(["missing","draft-only","metadata-present"]);
const fields={
  selectedKeys:keys, effect:z.literal("none"), setup:z.enum(["metadata-missing","metadata-present-unverified"]),
  keyStates:z.array(z.strictObject({key,state:keyState})).min(1).max(2)
};
const proposed=z.strictObject({...fields,proposalToken:token,expiresAt:stamp});
const persisted=z.strictObject({...fields,requestId:z.uuid(),profile,state:z.enum(["requested","operator-reviewed","withdrawn"]),
  version:z.number().int().positive().max(2147483647),requestedAt:stamp,updatedAt:stamp,canWithdraw:z.boolean()});
const rawRead=z.strictObject({scopeKey:opaque,profile,selectedKeys:keys,proposal:proposed.nullish(),request:persisted.nullish(),
  readAtMs:z.number().int().nonnegative().optional(),variablesScope:routing.optional(),
  scopeLabels:z.strictObject({project:z.string().max(128).optional(),environment:z.string().max(128).optional(),service:z.string().max(128).optional()}).optional()});
export type ExternalRequestPanelRead=z.infer<typeof rawRead>;
const duration=120_000,ms=Date.parse;
const same=(xs:string[],ys:string[])=>xs.length===ys.length&&new Set(ys).size===ys.length&&xs.every(x=>ys.includes(x));
function correctKeys(p:ExternalRequestProfile,names:string[]){
  if(p!=="supabase-auth")return names.length===1&&["POSTGRES_URL","DATABASE_URL"].includes(names[0]);
  const url=names.find(n=>/SUPABASE_URL$/.test(n)), secret=names.find(n=>/SUPABASE_(ANON|PUBLISHABLE)_KEY$/.test(n));
  return names.length===2&&!!url&&!!secret&&url.split("SUPABASE_")[0]===secret.split("SUPABASE_")[0];
}
const copy={missing:"Missing", "draft-only":"In the draft only","metadata-present":"Metadata on file"} as const;
const statuses={none:"No matching request recorded",unknown:"Request status not checked",requested:"Request recorded","operator-reviewed":"Reviewed by an operator",withdrawn:"Request withdrawn"} as const;
type Event=keyof typeof statuses;
export type ExternalReviewModel={kind:"unavailable"}|{
  kind:"scoped";scopeKey:string;profileLabel:string;project?:string;environment?:string;service?:string;
  state:Event;statusLabel:string;updatedAt?:string; keys:{key:string;label:string}[]; priorSelection?:{key:string;label:string}[];
  metadata:"missing"|"unverified"|"unknown"; keySource:"proposal"|"record"|"selection";variables?:z.infer<typeof routing>; readUntil?:number;
  proposalUntil?:number; withdrawalUntil?:number;
};
function repairLink(scopeKey:string,v:z.infer<typeof routing>|undefined,p:ExternalRequestProfile) {
  if(!v||manifestScopeLabel(v.slug,"")!==v.slug||manifestScopeLabel(v.environmentId,"")!==v.environmentId)return;
  // Real service keys from admit-runtime-draft are git- + 32 hex. They are valid scoped
  // navigation IDs, not editable display labels or credentials, and are never printed as text.
  if(manifestScopeLabel(v.serviceId,"")!==v.serviceId&&!/^git-[a-f0-9]{32}$/.test(v.serviceId))return;
  let parsed:unknown;try{parsed=JSON.parse(scopeKey);}catch{return;}
  if(!Array.isArray(parsed)||parsed.length!==9||parsed[0]!=="external-review.v1"||parsed[4]!==v.slug||parsed[5]!==v.environmentId||parsed[6]!==v.serviceId||parsed[7]!==p)return;
  const echo=externalConnectionRequestScopeKey({...v,workspaceId:parsed[1],actorId:parsed[2],projectId:parsed[3],profile:p,epoch:parsed[8]});
  return echo===scopeKey?v:undefined;
}
/**
 * expectedScopeKey is taken independently from the current signed route, NOT from its response.
 * readAtMs is a client observation timestamp for short-lived UI freshness, not authority.
 * A historical record or proposal alone is never evidence of a working cloud configuration.
 */
export function externalConnectionRequestModel(expectedScopeKey:string|null|undefined,raw:unknown,nowMs:number):ExternalReviewModel {
  const p=rawRead.safeParse(raw);
  if(!expectedScopeKey||!p.success||!Number.isFinite(nowMs)||expectedScopeKey!==p.data.scopeKey)return {kind:"unavailable"};
  const r=p.data,a=r.proposal,h=r.request,selected=r.selectedKeys;
  if(!correctKeys(r.profile,selected)||r.readAtMs!==undefined&&(r.readAtMs>nowMs||nowMs>=r.readAtMs+duration))return {kind:"unavailable"};
  // The latest request is for the profile, not necessarily today's selected keys.
  // Never let an old row replace a new proposal, or allow another request while one is open.
  if(a&&!same(selected,a.selectedKeys))return {kind:"unavailable"};
  if([a,h].some(x=>x&&(!correctKeys(r.profile,x.selectedKeys)||!same(x.selectedKeys,x.keyStates.map(k=>k.key))||
      (x.setup==="metadata-present-unverified"&&x.keyStates.some(k=>k.state!=="metadata-present")))))return {kind:"unavailable"};
  if(h&&(h.profile!==r.profile||ms(h.updatedAt)<ms(h.requestedAt)||ms(h.updatedAt)>nowMs))return {kind:"unavailable"};
  const variable=repairLink(expectedScopeKey,r.variablesScope,r.profile);
  const state:Event=h?.state??(r.request===null?"none":"unknown");
  const activeProposal=!!a&&r.readAtMs!==undefined&&ms(a.expiresAt)>nowMs&&ms(a.expiresAt)<=r.readAtMs+duration;
  const previousDifferent=!!h&&!same(h.selectedKeys,selected);
  const grade=activeProposal?a:!previousDifferent?h:null, keySource=activeProposal?"proposal":grade?"record":"selection";
  // A request is allowed to ask for help with explicitly missing scoped metadata; do not invent an inferred version.
  const canSubmit=activeProposal&&["none","withdrawn","operator-reviewed"].includes(state);
  const safeLabel=(v:string|undefined)=>v?manifestScopeLabel(v,"")||undefined:undefined;
  return {kind:"scoped",scopeKey:expectedScopeKey,profileLabel:labels[r.profile],state,statusLabel:statuses[state],
    project:safeLabel(r.scopeLabels?.project),environment:safeLabel(r.scopeLabels?.environment),service:safeLabel(r.scopeLabels?.service),
    ...(h?{updatedAt:h.updatedAt}:{}),
    ...(previousDifferent&&h?{priorSelection:h.keyStates.map(k=>({key:k.key,label:copy[k.state]}))}:{}),keys:selected.map(k=>{const item=grade?.keyStates.find(x=>x.key===k);return {key:k,label:item?copy[item.state]:"Not checked"};}),
    keySource,metadata:grade?.setup==="metadata-missing"?"missing":grade?.setup==="metadata-present-unverified"?"unverified":"unknown",
    ...(variable?{variables:variable}:{}),...(r.readAtMs===undefined?{}:{readUntil:r.readAtMs+duration}),
    ...(canSubmit&&a?{proposalUntil:ms(a.expiresAt)}:{}),
    ...(h?.state==="requested"&&h.canWithdraw&&r.readAtMs!==undefined?{withdrawalUntil:r.readAtMs+duration}:{})};
}
