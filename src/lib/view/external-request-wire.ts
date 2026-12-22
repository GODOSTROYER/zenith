/** Private-to-the-signed-caller request receipts; only finite public key names and bounded record metadata. */
import {z} from "zod";
import {planId,planScope} from "./scoped-external-plan";
export const requestProfile=z.enum(["postgres-direct","postgres-session-pooler","supabase-auth"]);
export type RequestProfile=z.infer<typeof requestProfile>;
export const requestUuid=z.string().regex(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
export const requestToken=z.string().regex(/^[a-f0-9]{64}$/),requestVersion=z.number().int().positive().max(2);
export const requestKey=z.string().max(48).regex(/^(DATABASE_URL|POSTGRES_URL|((NEXT_PUBLIC|VITE|PUBLIC)_)?SUPABASE_(URL|ANON_KEY|PUBLISHABLE_KEY))$/);
const keySet=z.array(requestKey).min(1).max(2).refine(arr=>arr.every((v,j)=>j===0||arr[j-1]<v));
export function keysForRequest(profile:RequestProfile,keys:readonly string[]):boolean{
  if(profile!=="supabase-auth")return keys.length===1&&["DATABASE_URL","POSTGRES_URL"].includes(keys[0]);
  if(keys.length!==2)return false;
  return ["","NEXT_PUBLIC_","PUBLIC_","VITE_"].some(prefix=>keys.includes(prefix+"SUPABASE_URL")&&["ANON_KEY","PUBLISHABLE_KEY"].some(kind=>keys.includes(prefix+"SUPABASE_"+kind)));
}
const stamp=z.iso.datetime({precision:3}).refine(s=>Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s);
const keyState=z.strictObject({key:requestKey,state:z.enum(["missing","draft-only","metadata-present"])});
const metadata=z.strictObject({selectedKeys:keySet,setup:z.enum(["metadata-missing","metadata-present-unverified"]),keyStates:z.array(keyState).min(1).max(2)});
const metadataConsistent=(r:z.infer<typeof metadata>)=>
  r.selectedKeys.length===r.keyStates.length&&r.selectedKeys.every(k=>r.keyStates.filter(v=>v.key===k).length===1)&&
  (r.setup!=="metadata-present-unverified"||r.keyStates.every(v=>v.state==="metadata-present"));
export const orderProposal=metadata.extend({profile:requestProfile,proposalToken:requestToken,expiresAt:stamp,effect:z.literal("none")})
  .refine(r=>metadataConsistent(r)&&keysForRequest(r.profile,r.selectedKeys));
export const orderRecord=metadata.extend({requestId:requestUuid,profile:requestProfile,state:z.enum(["requested","withdrawn","operator-reviewed"]),
  version:requestVersion,requestedAt:stamp,updatedAt:stamp,canWithdraw:z.boolean(),effect:z.literal("none")})
  .refine(r=>metadataConsistent(r)&&keysForRequest(r.profile,r.selectedKeys)&&Date.parse(r.updatedAt)>=Date.parse(r.requestedAt)&&(!r.canWithdraw||r.state==="requested"));
export type OrderRecord=z.infer<typeof orderRecord>;export type OrderProposal=z.infer<typeof orderProposal>;
export const orderBase=z.strictObject({environmentId:planId,serviceId:planId,profile:requestProfile});
export const orderQuery=z.discriminatedUnion("view",[
  orderBase.extend({view:z.literal("keys")}),
  orderBase.extend({view:z.literal("status"),requestId:requestUuid.optional()}),
  orderBase.extend({view:z.literal("proposal"),selectedKeys:keySet})
]).refine(v=>v.view!=="proposal"||keysForRequest(v.profile,v.selectedKeys));
export const orderWrite=z.discriminatedUnion("operation",[
  orderBase.extend({operation:z.literal("submit"),requestId:requestUuid,proposalToken:requestToken,selectedKeys:keySet}),
  orderBase.extend({operation:z.literal("withdraw"),requestId:requestUuid,expectedVersion:requestVersion})
]).refine(v=>v.operation!=="submit"||keysForRequest(v.profile,v.selectedKeys));
const common=z.strictObject({ok:z.literal(true),scope:planScope,profile:requestProfile,requestEnabled:z.boolean()});
export const orderReply=z.discriminatedUnion("view",[
  common.extend({view:z.literal("keys"),eligibleKeySets:z.array(keySet).max(8)}),
  common.extend({view:z.literal("proposal"),proposal:orderProposal}),
  common.extend({view:z.literal("status"),request:orderRecord.nullable()})
]).refine(v=>v.view==="keys"?v.eligibleKeySets.every(ks=>keysForRequest(v.profile,ks))&&new Set(v.eligibleKeySets.map(ks=>ks.join("/"))).size===v.eligibleKeySets.length
  :v.view==="proposal"?v.proposal.profile===v.profile:v.request===null||v.request.profile===v.profile);
export type OrderReply=z.infer<typeof orderReply>;
export const orderCodes=z.enum(["invalid_input","unavailable","source_unconfirmed","target_unconfirmed","bindings_unconfirmed","keys_not_allowed","stale_proposal","request_conflict","state_changed","review_held","request_paused","verification_required"]);
export type OrderCode=z.infer<typeof orderCodes>;
