/** Finite, value-free public vocabulary. Nothing in this ledger is a live receipt. */
import { z } from "zod";

export const RELEASE_MODE = ["customer-owned", "zenith-managed"] as const;
export const observationCodes = {
  build: ["build_started", "build_finished", "build_failed"],
  rollout: ["rollout_started", "rollout_stopped", "rollout_finished"],
  https: ["identity_correlated", "reachability_only", "identity_mismatch", "observation_stale", "not_observed"],
  monitor: ["health_reported", "health_failed", "signal_unavailable"],
  recovery: ["prior_capsule_matched", "retained_inputs_unavailable", "no_predecessor", "recovery_not_proven"],
  cleanup: ["absence_observed", "retained_assets", "inventory_unconfirmed"],
} as const;
export type ObservationSource = keyof typeof observationCodes;
export type ObservationCode = (typeof observationCodes)[ObservationSource][number];
export function allowedObservation(source: unknown, code: unknown): boolean {
  return typeof source === "string" && Object.hasOwn(observationCodes, source) && typeof code === "string" &&
    (observationCodes[source as ObservationSource] as readonly string[]).includes(code);
}
export const Id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/);
export const Digest = z.string().regex(/^[a-f0-9]{64}$/);
export const ImageDigest = z.string().regex(/^sha256:[a-f0-9]{64}$/);
export const Iso = z.iso.datetime({offset:true}).refine(s=>Number.isFinite(Date.parse(s)));
export const Tuple = z.strictObject({workspaceId:Id, projectId:Id, environmentId:Id, deploymentId:Id, revisionId:Id});
export const Witness = Tuple.extend({
  mode:z.enum(RELEASE_MODE), generation:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  reviewDigest:Digest, sourceDigest:Digest, targetDigest:Digest, dispatchId:z.uuid(),
});
export type ReleaseTuple=z.infer<typeof Tuple>;
export type ReleaseWitness=z.infer<typeof Witness>;
export type ObservationNote={source:ObservationSource;code:ObservationCode;sequence:number;observedAt:string};
export function sameWitness(a:ReleaseWitness,b:unknown):boolean {
  const parsed=Witness.safeParse(b);
  return parsed.success && (Object.keys(Witness.shape) as (keyof ReleaseWitness)[]).every(k=>a[k]===parsed.data[k]);
}
export type PublicRecoveryState = "not-verified";
const noteShape=z.strictObject({source:z.enum(["build","rollout","https","monitor","recovery","cleanup"]),
  code:z.string(),sequence:z.number().int().min(1).max(2147483647),observedAt:Iso})
  .refine(n=>allowedObservation(n.source,n.code));
const readShape=z.strictObject({scope:Tuple,mode:z.enum(RELEASE_MODE),origin:z.literal("local-rehearsal"),
  available:z.number().int().min(0).max(256),capped:z.boolean(),entries:z.array(noteShape).max(32)});
export type ObservationSnapshot = {
  scope:ReleaseTuple;mode:(typeof RELEASE_MODE)[number];origin:"local-rehearsal";
  available:number;capped:boolean;entries:ObservationNote[];
  publicServing:"not-verified";providerOutput:"not-collected";rollback:PublicRecoveryState;cleanup:"not-verified";
};
export function readObservationSnapshot(raw:unknown,scope:ReleaseTuple): ObservationSnapshot | undefined {
  const parsed=readShape.safeParse(raw);
  if(!parsed.success)return;
  const r=parsed.data;
  if((Object.keys(Tuple.shape) as (keyof ReleaseTuple)[]).some(k=>r.scope[k]!==scope[k])||
    r.entries.length!==Math.min(32,r.available)||(r.available===256&&!r.capped))return;
  const seen=new Set<string>();
  for(const n of r.entries){
    const id=n.source+":"+n.sequence;if(seen.has(id))return;seen.add(id);
  }
  return {...r,entries:r.entries.map(n=>({...n,code:n.code as ObservationCode})),
    publicServing:"not-verified",providerOutput:"not-collected",rollback:"not-verified",cleanup:"not-verified"};
}
