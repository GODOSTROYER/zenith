/** Public, names-only vocabulary. No target locator, secret, source, token or browser-supplied authority. */
import {z} from "zod";
import {EXTERNAL_CONNECTION_PROFILES} from "@/lib/beta/external-connections/families";

export const planId=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/);
/** Same inventory eligibility at the onboarding entrance and the actual settings planner. */
export function eligibleExternalServices<T extends {id:string}>(services:readonly T[] | undefined):T[]{
  if(!Array.isArray(services))return [];
  const counts=new Map<string,number>();
  for(const service of services)if(service&&planId.safeParse(service.id).success)counts.set(service.id,(counts.get(service.id)??0)+1);
  return services.filter(service=>service&&counts.get(service.id)===1);
}
// This is an expiry on a saved-record read, not a lease or approval. Allow small clock variance only.
export function planReviewFreshness(recheckBy:string,now=Date.now()):"valid"|"expired"|"invalid"{
  const t=Date.parse(recheckBy);
  if(!Number.isFinite(t)||t-now>125_000)return "invalid";
  return t<=now?"expired":"valid";
}
export const planScope=z.strictObject({workspaceId:planId,principalId:planId,projectId:planId,environmentId:planId,serviceId:planId});
export const planProfile=z.enum(EXTERNAL_CONNECTION_PROFILES).exclude(["other"]);
export const planIntent=z.enum(["attach-existing","provision-new"]);
export type PlanProfile=z.infer<typeof planProfile>;
export type PlanScope=z.infer<typeof planScope>;
const base=z.strictObject({profile:planProfile,intent:planIntent});
const open=base.extend({status:z.enum(["catalog-only","provision-not-offered","needs-review"]),next:z.enum(["inspect-recipe","bring-existing","review-source","review-target","review-bindings","review-egress","review-runtime"]),
  reason:z.enum(["no-provisioner","profile-not-qualified","source-unconfirmed","target-unconfirmed","bindings-unconfirmed","egress-unconfirmed","runtime-unconfirmed"])});
const checked=base.extend({status:z.literal("binding-records-reviewed"),next:z.enum(["confirm-postgres-mode","review-auth-scope"]),
  evidence:z.enum(["postgres-tcp-5432-only","limited-user-auth-https-443"]),recheckBy:z.string().datetime({precision:3})});
const reasons={
  "no-provisioner":"bring-existing","profile-not-qualified":"inspect-recipe","source-unconfirmed":"review-source","target-unconfirmed":"review-target",
  "bindings-unconfirmed":"review-bindings","egress-unconfirmed":"review-egress","runtime-unconfirmed":"review-runtime",
} as const;
export const publicExternalPlan=z.union([open,checked]).refine(x=>{
  if(x.intent==="provision-new")return x.status==="provision-not-offered"&&x.reason==="no-provisioner"&&x.next==="bring-existing";
  const pg=x.profile==="postgres-direct"||x.profile==="postgres-session-pooler",auth=x.profile==="supabase-auth";
  if(x.status==="binding-records-reviewed")return pg ? x.evidence==="postgres-tcp-5432-only"&&x.next==="confirm-postgres-mode"
    : auth&&x.evidence==="limited-user-auth-https-443"&&x.next==="review-auth-scope";
  if(x.next!==reasons[x.reason])return false;
  if(!(pg||auth))return x.status==="catalog-only"&&x.reason==="profile-not-qualified";
  return x.status==="needs-review"&&x.reason!=="profile-not-qualified"&&x.reason!=="no-provisioner";
});
export const planResponse=z.strictObject({ok:z.literal(true),scope:planScope,plan:publicExternalPlan});
export type PublicExternalPlan=z.infer<typeof publicExternalPlan>;
export const planProfileLabels={
  "postgres-direct":"PostgreSQL · direct","postgres-session-pooler":"PostgreSQL · session pooler","postgres-transaction-pooler":"PostgreSQL · transaction pooler",
  "supabase-auth":"Supabase Auth", "redis-valkey":"Redis or Valkey",mysql:"MySQL","mongodb-atlas":"MongoDB Atlas",s3:"Amazon S3",queue:"External message queue",
  "external-oauth-http":"External OAuth or HTTP API",smtp:"External email delivery","local-volume":"Persistent volume",
} as const satisfies Record<PlanProfile,string>;
export const planStatusLabels={"catalog-only":"Not supported for release","provision-not-offered":"No resource will be created","needs-review":"More information needed",
  "binding-records-reviewed":"Saved binding records reviewed"} as const;
export const planNextLabels={
  "inspect-recipe":"This dependency is not supported by the AWS release profile.",
  "bring-existing":"Zenith does not create this resource. You can review an existing dependency instead.",
  "review-source":"Check the staged service and its detected dependency requirements.",
  "review-target":"Review the AWS target selected for this environment.",
  "review-bindings":"Ask the operator to review this service’s versioned secret bindings.",
  "review-egress":"Ask the operator to review this environment’s outbound network policy.",
  "review-runtime":"Ask the operator to review the selected AWS runtime profile.",
  "confirm-postgres-mode":"The records cover PostgreSQL on port 5432. They do not verify pooling mode or connectivity.",
  "review-auth-scope":"The records cover limited user Auth over HTTPS. Provider reachability was not tested.",
} as const satisfies Record<PublicExternalPlan["next"],string>;
