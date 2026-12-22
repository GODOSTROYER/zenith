/** Internal worker-side review only. No browser route, SDK client, deployment, claim or credential lookup is registered here. */
import { z } from "zod";
import { heldManagedCapacitySchema as reservationSchema } from "./ledger-capacity";
import { verifyAwsRuntimeReadback } from "./aws-readback";
import { validateAwsBetaTarget } from "../aws-target";
import type { AwsBetaScope } from "../aws-target";
import { checkedAssignment, imageDigest, intakeTargetDigest, managedId, positive, scopeSchema, sha, stamp, witnessOf, type StoredAssignment } from "./authority";
import { managedBuildPlan, managedRuntimePlan, matchesProjection, tenantNamespace, type GrantedSecret, type ReleaseKey } from "./plan";

const releaseSchema = scopeSchema.extend({ deploymentId: managedId, revisionId: managedId });
const path = z.string().min(1).max(180).refine(p => p.split("/").every(part => /^[a-zA-Z0-9_.-]+$/.exec(part)?.[0] === part && part !== "." && part !== ".."));
const exact = (re: RegExp, max: number) => z.string().max(max).refine(s => re.exec(s)?.[0] === s);
const sourceSchema = z.strictObject({
  repositoryId: exact(/^[1-9][0-9]{0,19}$/,20), grantId: managedId, grantVersion: positive,
  commitSha: exact(/^[a-f0-9]{40}$/,40).refine(s=>s!=="0".repeat(40)), root: z.union([z.literal("."), path]), dockerfile: path,
  contextDigest: sha, archiveDigest: sha,
});
const safeName = z.string().max(64).refine(v => /^[A-Z][A-Z0-9_]{0,63}$/.exec(v)?.[0] === v)
  .refine(v => !/^(AWS_|ZENITH_|GITHUB_TOKEN$|SUPABASE_SERVICE_ROLE_KEY$|TEMPORAL_API_KEY$)/.test(v));
const requestedSecret = z.strictObject({ key: safeName, slot: exact(/^[a-z][a-z0-9-]*$/,48), version: exact(/^[A-Za-z0-9-]{32,64}$/,64) });
const reviewSchema = releaseSchema.extend({
  // This comes from the persisted, explicitly selected managed origin. Never synthesize it from the current operator record.
  mode: z.literal("fully_managed"), origin: z.literal("operator-managed-aws"), target: z.unknown(), targetDigest: sha, reviewDigest: sha,
  source: sourceSchema, port: z.number().int().min(1024).max(65535), secrets: z.array(requestedSecret).max(16),
}).refine(v => new Set(v.secrets.map(s => s.key)).size === v.secrets.length && new Set(v.secrets.map(s => s.slot)).size === v.secrets.length)
  .refine(v => v.source.root === "." || v.source.dockerfile.startsWith(v.source.root + "/"));
const observedSourceSchema = releaseSchema.extend({ source: sourceSchema, observedAt: stamp, validUntil: stamp });
const publicationSchema = releaseSchema.extend({ job: sha, policyDigest: sha, reviewDigest: sha, publisherRole: z.string().max(200),
  sourceDigest: sha, contextDigest: sha, sourceCommit: z.string().max(40), imageRepository: z.string().max(250), imageDigest,
  leaseGeneration: positive, readAt: stamp, validUntil: stamp });
const secretSchema = releaseSchema.extend({ secrets: z.array(requestedSecret.extend({ arn: z.string().max(256) })).max(16), readAt: stamp, validUntil: stamp });
const observedSchema = releaseSchema.extend({ readAt: stamp, validUntil: stamp, policyDigest: sha, job: sha,
  source: z.enum(["builder-inspector", "aws-workload-inspector"]), projection: z.unknown(),
  registeredTaskDefinitionArn: z.string().max(240).optional(), serviceTaskDefinitionArn: z.string().max(240).optional() });
const baseScope = (k: ReleaseKey): AwsBetaScope => ({ workspaceId: k.workspaceId, projectId: k.projectId, environmentId: k.environmentId });
const sameKey = (a: ReleaseKey, b: ReleaseKey) => a.workspaceId === b.workspaceId && a.projectId === b.projectId && a.environmentId === b.environmentId && a.deploymentId === b.deploymentId && a.revisionId === b.revisionId;
const current = (start: string, end: string, now: number) => Number.isFinite(now) && Date.parse(start) <= now && now - Date.parse(start) <= 60_000 && Date.parse(end) > Math.max(now, Date.parse(start));
type Refusal = "invalid_release" | "managed_assignment_unavailable" | "review_unavailable" | "target_changed" | "source_unavailable" |
  "capacity_unavailable" | "artifact_unavailable" | "secret_version_unavailable" | "readback_unconfirmed" | "authority_unavailable";
const refuse = (reason: Refusal) => ({ ok: false as const, reason, dispatchEnabled: false as const });

/** Each method reads its OWN authoritative, scoped record, in the same native worker transaction where applicable.
 * Never let a browser, untrusted build, its output, or the desired plan implement a reader.
 * The only shipped reader for operator assignments is `readPrivateManagedAssignment`; other seams remain gated.
 */
export interface ManagedAwsReaders {
  readOperatorAssignment(scope: AwsBetaScope): Promise<unknown>;
  readPersistedReview(key: ReleaseKey): Promise<unknown>;
  readCurrentSource(key: ReleaseKey): Promise<unknown>;
  readCapacityReservation(key: ReleaseKey): Promise<unknown>;
  readPublishedArtifact(key: ReleaseKey): Promise<unknown>;
  readGrantedSecretVersions(key: ReleaseKey): Promise<unknown>;
  readIndependentObservation(key: ReleaseKey, kind: "builder" | "runtime"): Promise<unknown>;
}
type ModeReaders = Pick<ManagedAwsReaders, "readOperatorAssignment" | "readPersistedReview">;
async function reviewMode(rawKey: ReleaseKey, readers: ModeReaders, clock: () => number) {
  const k = releaseSchema.safeParse(rawKey);
  if (!k.success) return refuse("invalid_release");
  const key = k.data, scope = baseScope(key), rawAssignment = await readers.readOperatorAssignment(scope);
  const review = reviewSchema.safeParse(await readers.readPersistedReview(key));
  const assignment = checkedAssignment(rawAssignment, scope, clock());
  if (!assignment) return refuse("managed_assignment_unavailable");
  if (!review.success || !sameKey(key, review.data)) return refuse("review_unavailable");
  const w = witnessOf(assignment), { controlPlaneAccountId, managedWorkloadAccountId, managedTargetId, region } = assignment.operator;
  const target = validateAwsBetaTarget({ scope, policy: { controlPlaneAccountId, managedWorkloadAccountId, managedTargetId, region },
    reviewed: review.data.target, binding: { state: "active", target: w.target } });
  if (!target.ok || target.target.kind !== "zenith-managed" || review.data.targetDigest !== intakeTargetDigest(w)) return refuse("target_changed");
  return { ok: true as const, key, assignment, review: review.data, witness: w };
}

export async function readManagedAwsModeWitness(key: ReleaseKey, readers: ModeReaders, clock: () => number = Date.now) {
  try {
    const m = await reviewMode(key, readers, clock);
    if (!m.ok) return m;
    return { ok: true as const, dispatchEnabled: false as const, witness: { ...m.witness, deploymentId: key.deploymentId,
      revisionId: key.revisionId, policyDigest: m.witness.digest } };
  } catch { return refuse("authority_unavailable"); }
}

function approvedSecrets(a: StoredAssignment, key: ReleaseKey, wanted: z.infer<typeof requestedSecret>[], raw: unknown, now: number): { grants: GrantedSecret[]; validUntil: string; readAt: string } | null {
  const p = secretSchema.safeParse(raw);
  if (!p.success || !sameKey(key, p.data) || !current(p.data.readAt, p.data.validUntil, now) || p.data.secrets.length !== wanted.length) return null;
  const prefix = `arn:aws:secretsmanager:${a.operator.region}:${a.operator.managedWorkloadAccountId}:secret:zenith-beta/${tenantNamespace(a)}/`;
  const grants: GrantedSecret[] = [];
  for (const expected of wanted) {
    const matches = p.data.secrets.filter(item => item.key === expected.key && item.slot === expected.slot && item.version === expected.version);
    if (matches.length !== 1) return null;
    const arn = matches[0].arn, wantedPrefix = prefix + expected.slot + "-";
    if (!arn.startsWith(wantedPrefix) || !/^[a-zA-Z0-9]{6}$/.test(arn.slice(wantedPrefix.length)) || arn.length !== wantedPrefix.length + 6) return null;
    grants.push({ ...expected, arn });
  }
  return { grants, readAt: p.data.readAt, validUntil: p.data.validUntil };
}
export type ManagedAwsPhase = "build-plan" | "runtime-plan" | "build-readback" | "runtime-readback";

/** Compiles or checks a managed-only required envelope. Even matched provider-record fixtures do not permit a release. */
export async function reviewManagedAwsWorkload(input: { key: ReleaseKey; readers: ManagedAwsReaders; phase: ManagedAwsPhase; now?: () => number }) {
  const { readers, phase } = input, clock = input.now ?? Date.now;
  try {
    if (!["build-plan", "runtime-plan", "build-readback", "runtime-readback"].includes(phase)) return refuse("invalid_release");
    const m = await reviewMode(input.key, readers, clock);
    if (!m.ok) return m;
    const { key, assignment, review, witness } = m;
    const source = observedSourceSchema.safeParse(await readers.readCurrentSource(key));
    if (!source.success || !sameKey(source.data, key) || !current(source.data.observedAt, source.data.validUntil, clock()) ||
        !matchesProjection(review.source, source.data.source)) return refuse("source_unavailable");
    const capacity = reservationSchema.safeParse(await readers.readCapacityReservation(key));
    if (!capacity.success || !sameKey(capacity.data, key) || capacity.data.targetDigest !== intakeTargetDigest(witness) || capacity.data.reviewDigest !== review.reviewDigest ||
      Date.parse(capacity.data.validUntil) <= clock()) return refuse("capacity_unavailable");

    const build = managedBuildPlan(assignment, key, review.source, witness.digest, review.reviewDigest);
    const runtime = phase === "runtime-plan" || phase === "runtime-readback";
    let frozenPublication: z.infer<typeof publicationSchema> | undefined, frozenGrants: GrantedSecret[] | undefined;
    let plan: ReturnType<typeof managedBuildPlan> | ReturnType<typeof managedRuntimePlan> = build;
    const fresh: {start:string;end:string}[] = [
      { start: assignment.checkedAt, end: assignment.validUntil }, { start: source.data.observedAt, end: source.data.validUntil },
    ];
    if (runtime) {
      const pub = publicationSchema.safeParse(await readers.readPublishedArtifact(key));
      if (!pub.success || !sameKey(key, pub.data) || !current(pub.data.readAt, pub.data.validUntil, clock()) ||
        pub.data.leaseGeneration !== capacity.data.leaseGeneration || pub.data.policyDigest !== witness.digest || pub.data.reviewDigest !== review.reviewDigest ||
        pub.data.job !== build.job || pub.data.publisherRole !== build.publish.role || pub.data.imageRepository !== build.publish.repositoryUri ||
        pub.data.sourceDigest !== review.source.archiveDigest || pub.data.contextDigest !== review.source.contextDigest || pub.data.sourceCommit !== review.source.commitSha)
        return refuse("artifact_unavailable");
      frozenPublication = pub.data;
      fresh.push({start:pub.data.readAt,end:pub.data.validUntil});
      let grants: GrantedSecret[] = [];
      if (review.secrets.length) {
        const checked = approvedSecrets(assignment, key, review.secrets, await readers.readGrantedSecretVersions(key), clock());
        if (!checked) return refuse("secret_version_unavailable");
        fresh.push({ start:checked.readAt,end:checked.validUntil }); grants = checked.grants; frozenGrants = grants;
      }
      plan = managedRuntimePlan(assignment, build, pub.data.imageDigest, review.port, grants);
    }
    const readback = phase === "build-readback" || phase === "runtime-readback";
    if (readback) {
      const p = observedSchema.safeParse(await readers.readIndependentObservation(key, runtime ? "runtime" : "builder"));
      if (!p.success || !sameKey(key, p.data) || !current(p.data.readAt, p.data.validUntil, clock()) || p.data.policyDigest !== witness.digest ||
        p.data.job !== build.job || p.data.source !== (runtime ? "aws-workload-inspector" : "builder-inspector") ||
        (runtime ? !verifyAwsRuntimeReadback(plan as ReturnType<typeof managedRuntimePlan>,p.data.projection,p.data.registeredTaskDefinitionArn,p.data.serviceTaskDefinitionArn) : !matchesProjection(plan,p.data.projection))) return refuse("readback_unconfirmed");
      if (!runtime && (p.data.registeredTaskDefinitionArn !== undefined || p.data.serviceTaskDefinitionArn !== undefined)) return refuse("readback_unconfirmed");
      fresh.push({start:p.data.readAt,end:p.data.validUntil});
    }
    // This is a held comparison rather than an authorization. Even so, reads above may have
    // yielded; withdraw a preview if the independent grant/binding/lease changed in between.
    const endMode = await reviewMode(key, readers, clock);
    if (!endMode.ok || endMode.witness.digest !== witness.digest || !matchesProjection(review, endMode.review)) return refuse("target_changed");
    const endSource = observedSourceSchema.safeParse(await readers.readCurrentSource(key));
    if (!endSource.success || !sameKey(key,endSource.data) || !matchesProjection(review.source,endSource.data.source) ||
      !current(endSource.data.observedAt,endSource.data.validUntil,clock())) return refuse("source_unavailable");
    const endCapacity = reservationSchema.safeParse(await readers.readCapacityReservation(key));
    if (!endCapacity.success || !matchesProjection(capacity.data,endCapacity.data)) return refuse("capacity_unavailable");
    fresh.push({start:endMode.assignment.checkedAt,end:endMode.assignment.validUntil},{start:endSource.data.observedAt,end:endSource.data.validUntil});
    if (frozenPublication) {
      const end = publicationSchema.safeParse(await readers.readPublishedArtifact(key));
      if (!end.success || !current(end.data.readAt,end.data.validUntil,clock()) ||
         !matchesProjection({...frozenPublication,readAt:end.data.readAt,validUntil:end.data.validUntil},end.data))
        return refuse("artifact_unavailable");
      fresh.push({start:end.data.readAt,end:end.data.validUntil});
    }
    if (frozenGrants) {
      const end = approvedSecrets(assignment,key,review.secrets,await readers.readGrantedSecretVersions(key),clock());
      if (!end || !matchesProjection(frozenGrants,end.grants)) return refuse("secret_version_unavailable");
      fresh.push({start:end.readAt,end:end.validUntil});
    }
    const finalNow = clock();
    if (Date.parse(capacity.data.validUntil) <= finalNow || !fresh.every(f => current(f.start, f.end, finalNow))) return refuse("authority_unavailable");
    return { ok: true as const, status: readback ? "recorded-projection-matched" as const : "desired-plan-only" as const, phase,
      dispatchEnabled: false as const, plan, policyDigest: witness.digest };
  } catch { return refuse("authority_unavailable"); }
}

/** Optional future UI projection only. Never serialize the private planner, ARN/ownership witness, tenant paths, secret references or IAM records. */
export function managedAwsReviewSummary(result: Awaited<ReturnType<typeof reviewManagedAwsWorkload>>) {
  return result.ok
    ? { ok: true as const, status: result.status, phase: result.phase, dispatchEnabled: false as const }
    : { ok: false as const, reason: result.reason, dispatchEnabled: false as const };
}
