/**
 * The release pipeline wired into the deploy activities (PROD-LIFE-10). `release.ts` calls these
 * around `deployWorkloads` and `runMigrations`; every function is a no-op unless the composition
 * supplied `deps.releaseSafety`.
 *
 *   decideRollbacks  for a code rollback, before anything changes: the exact recorded release to
 *                  restore for every service, or a refusal
 *   beginRuns      before ANY rollout effect: bind each digest, verify provenance, refuse an
 *                  unsupported progressive rollout, refuse an unsafe code rollback, and stop at a
 *                  migration that has no independent human approval
 *   rolloutRun     the rollout itself: rolling replace, or staged canary steps with a bake
 *   finishRuns     after the migration: readiness, cutover (100%), readback of the serving digest
 *   proveRelease   at application verification: tie each checked hostname to the digest the release bound
 *   abortCanaries  best effort: put canary traffic back on the previous revision (code only)
 *
 * A code rollback (`deployment.rollback`) reaches here as kind `rollback`: it restores a digest
 * that already served, never runs a migration, and never touches data. Where the provider adapter can
 * restore a recorded release, the digest comes back with the configuration and the secret versions it
 * was verified with, or the rollback is refused.
 */
import type { DriverContext } from "@/lib/drivers/types";
import type { ManifestV2 } from "@/lib/resources/manifest-v2";
import type { ArtifactSpec } from "@/lib/resources/specs";
import type { ResourceNode } from "@/lib/resources/types";
import { digest } from "@/lib/controlplane/digest";
import { accountableId, canarySteps, decideRollback, matchesTarget, recordedProofOf, recordedRelease, ReleaseSafetyError, type ReleaseRun, type RestoreTarget, type ReleaseSafetyService } from "@/lib/release-safety";
import { PROOF_STATEMENT, restorePortOf, servingProofOf, type HostProof, type HostProofInput, type ServingReadback } from "@/lib/release-safety/serving";
import type { LoadBalancerSpec } from "@/lib/resources/specs";
import type { ResourceGraph } from "@/lib/resources/types";
import { mapLimit } from "./concurrency";
import { resolveConnection, type ExecContext } from "./context";
import { StepFailedError } from "./errors";
import type { Runtime } from "./runtime";
import { driverContext, OBSERVE_CAPABILITY, withProviderSession } from "./session";
import { safeText } from "./text";

type ReleaseDecl = NonNullable<ManifestV2["release"]>;
export type ImageRef = { imageUri: string; digest: string };

export const isRollbackOperation = (ec: Pick<ExecContext, "op">): boolean => ec.op.capability === "deployment.rollback";

/** Definitive refusals cross the activity boundary as `StepFailedError` (nothing was changed before them). */
export function asStepFailure(err: unknown): never {
  if (err instanceof ReleaseSafetyError) throw new StepFailedError(err.message);
  throw err;
}

const isMigrateService = (release: ReleaseDecl | undefined, node: ResourceNode): boolean =>
  !!release?.migrate && (node.address === `container_service/${release.migrate.service}` || node.address === `scheduled_job/${release.migrate.service}`);

const key = (...parts: unknown[]): string => digest(parts).slice(0, 32);

export async function beginRuns(
  rt: Runtime,
  ec: ExecContext,
  input: { targets: ResourceNode[]; images: Map<string, ImageRef>; release: ReleaseDecl | undefined; ctxFor: (node: ResourceNode) => DriverContext; workloads: NonNullable<Runtime["d"]["workloads"]>; restores?: ReadonlyMap<string, RestoreTarget>; admissions?: Map<string, () => Promise<{ evidenceRef: string }>> }
): Promise<Map<string, ReleaseRun>> {
  const safety = rt.d.releaseSafety;
  const runs = new Map<string, ReleaseRun>();
  if (!safety) return runs;
  const rollback = isRollbackOperation(ec);
  for (const node of input.targets) {
    const image = input.images.get(node.address);
    if (!image?.digest) {
      throw new StepFailedError(`${node.address} has no pinned image digest, so a digest-bound release cannot be created. Pin the image by its sha256 digest. Nothing was deployed.`);
    }
    const restore = input.restores?.get(node.address);
    if (restore && restore.imageDigest !== image.digest) throw new StepFailedError(`${node.address} was given a different image than the release being restored. Nothing was deployed.`);
    const artifact = node.spec.artifact as ArtifactSpec | undefined;
    const ctx = input.ctxFor(node);
    const wantsProgressive = !rollback && node.kind === "container_service" && input.release?.rollout?.strategy === "progressive";
    const migrate = !rollback && isMigrateService(input.release, node) ? input.release!.migrate! : undefined;
    try {
      const run = await safety.begin({
        workspaceId: ec.workspaceId,
        projectId: ec.product.project.id,
        environmentId: ec.environmentId,
        operationId: ec.op.id,
        ...(ec.product.revision?.id ? { revisionId: ec.product.revision.id } : {}),
        serviceAddress: node.address,
        provider: node.provider,
        nodeKind: node.kind,
        kind: rollback ? "rollback" : "deploy",
        imageUri: image.imageUri,
        imageDigest: image.digest,
        sourceDigest: ec.approvedSourceSnapshots?.find((s) => s.serviceAddress === node.address)?.archiveDigest,
        origin: artifact?.type === "built" ? "built" : "pinned",
        ...(artifact?.type === "built" && input.admissions?.get(node.address) ? { builtAdmission: input.admissions.get(node.address)! } : {}),
        requestedBy: accountableId(ec.op.principal),
        ...(restore ? { restoresRunId: restore.releaseRunId } : {}),
        ...(migrate ? { migration: { commandDigest: digest(migrate.command), declared: migrate.class } } : {}),
        ...(wantsProgressive ? { rollout: input.release!.rollout } : {}),
        ...(wantsProgressive ? { progressive: await input.workloads.progressive?.support(ctx, node).catch(() => ({ supported: false as const, reason: "The provider could not report weighted traffic support." })) } : {}),
      });
      runs.set(node.address, run);
    } catch (e) {
      asStepFailure(e);
    }
  }
  return runs;
}

const httpsHosts = (graph: ResourceGraph, service: string): string[] =>
  [...new Set(graph.nodes.filter((n) => n.kind === "load_balancer").flatMap((n) => (n.spec as Partial<LoadBalancerSpec>).routes ?? []).filter((r) => r.tls && r.target === service).map((r) => r.host.toLowerCase()))].sort();

/** After a restore: is what runs now what was recorded? True when nothing was recorded to compare with. */
async function restoredExactly(safety: ReleaseSafetyService, run: ReleaseRun, running: NonNullable<ServingReadback["effective"]>): Promise<boolean> {
  const recorded = run.restoresRunId ? (await safety.store.getRun(run.workspaceId, run.restoresRunId))?.readback?.effective : undefined;
  if (!recorded || recorded.secrets.some((s) => !s.versionId)) return true;
  return matchesTarget(running, { imageDigest: recorded.imageDigest, configurationDigest: recorded.configurationDigest, secrets: recorded.secrets.map((s) => ({ ...s, versionId: s.versionId! })) });
}

/**
 * The restore target of every service of a code rollback, or a `StepFailedError` naming why one of them cannot be
 * restored. Read-only, under an observe session. Call it before the first effect of the operation. Empty when the
 * operation is not a rollback or the provider adapter cannot restore a recorded release.
 */
export async function decideRollbacks(rt: Runtime, ec: ExecContext, graph: ResourceGraph, signal: AbortSignal): Promise<Map<string, RestoreTarget>> {
  const targets = new Map<string, RestoreTarget>();
  const safety = rt.d.releaseSafety;
  const restorer = restorePortOf(rt.d.workloads);
  if (!safety || !restorer || !isRollbackOperation(ec)) return targets;
  const services = graph.nodes.filter((n) => n.ownership === "managed" && (n.kind === "container_service" || n.kind === "scheduled_job"))
    // A scheduled job always refuses; say that rather than the first other reason.
    .sort((a, b) => Number(b.kind === "scheduled_job") - Number(a.kind === "scheduled_job"));
  if (services.length === 0) return targets;
  const refuse = (service: string, reason: string): never => {
    throw new StepFailedError(`${service} was not rolled back: ${reason}`);
  };
  const connection = await resolveConnection(rt, ec);
  return withProviderSession(rt, ec, { purpose: "observe", capability: OBSERVE_CAPABILITY, connection }, async (session) => {
    for (const node of services) {
      const ctx = driverContext(rt, ec, session, signal, { node });
      if (!restorer.supported(ctx)) continue;
      const scope = { workspaceId: ec.workspaceId, environmentId: ec.environmentId, serviceAddress: node.address };
      const revisionId = ec.product.revision?.id;
      const restore = revisionId ? await safety.lastServedForRevision(scope.workspaceId, scope.environmentId, node.address, revisionId) : null;
      const recorded = {
        scope, revisionId, restore,
        current: await safety.currentRelease(scope.workspaceId, scope.environmentId, node.address),
        code: restore ? await safety.rollbackSafety({ ...scope, targetDigest: restore.imageDigest }) : { allowed: false },
        proof: restore ? recordedProofOf((await rt.d.evidence.find({ workspaceId: ec.workspaceId, operationId: restore.operationId, kind: "http_probe" }))?.summary, restore) : ("not_recorded" as const),
      };
      const known = recordedRelease(recorded);
      if (!known.ok) return refuse(node.address, known.reason);
      const decision = decideRollback({ ...recorded, facts: await restorer.readFacts(ctx, node, { imageUri: restore!.imageUri, release: known.effective }) });
      if (!decision.ok) return refuse(node.address, decision.reason);
      targets.set(node.address, decision.target);
    }
    return targets;
  });
}

/** What went wrong after an effect may have started: a definitive refusal is `failed`, anything else `uncertain`. */
async function settle(safety: ReleaseSafetyService, run: ReleaseRun, err: unknown): Promise<never> {
  const text = safeText(err instanceof Error ? err.message : "unknown", 300);
  if (err instanceof StepFailedError || err instanceof ReleaseSafetyError) await safety.fail(run, text).catch(() => undefined);
  else await safety.uncertain(run, text).catch(() => undefined);
  throw err;
}

export async function rolloutRun(
  rt: Runtime,
  ec: ExecContext,
  input: { run: ReleaseRun; node: ResourceNode; image: ImageRef; restore?: RestoreTarget; ctx: DriverContext; workloads: NonNullable<Runtime["d"]["workloads"]>; signal: AbortSignal; steadyTimeoutMs: number }
): Promise<ReleaseRun> {
  const safety = rt.d.releaseSafety!;
  const { node, image, ctx, workloads } = input;
  let run = input.run;
  try {
    if (run.rollout.strategy === "progressive" && run.kind === "deploy") {
      const p = workloads.progressive;
      if (!p) throw new StepFailedError("Progressive rollout is not available on this worker.");
      await p.stageCandidate(ctx, node, { uri: image.imageUri, digest: image.digest }, { idempotencyKey: key(ec.op.id, "stage", node.address, image.digest) });
      for (const percent of canarySteps(run.rollout)) {
        const moved = await p.setTrafficPercent(ctx, node, { candidateDigest: image.digest, percent, idempotencyKey: key(ec.op.id, "traffic", node.address, image.digest, percent) });
        run = await safety.markDeployed(run, { percent: moved.observedPercent, detail: `candidate serving ${moved.observedPercent}% of traffic` });
        rt.log("info", "canary step", { service: node.address, percent: moved.observedPercent });
        if (run.rollout.bakeSec > 0) await rt.sleep(run.rollout.bakeSec * 1000, input.signal);
      }
      return run;
    }
    const restorer = input.restore ? restorePortOf(workloads) : undefined;
    if (input.restore && !restorer) throw new StepFailedError("This worker cannot restore a recorded release.");
    if (input.restore && restorer) await restorer.restore(ctx, node, input.restore);
    else await workloads.deployImage(ctx, node, { uri: image.imageUri, digest: image.digest }, { idempotencyKey: key(ec.op.id, "deploy", node.address, image.digest) });
    if (node.kind === "container_service") {
      const steady = await workloads.waitSteady(ctx, node, { timeoutMs: input.steadyTimeoutMs });
      if (!steady.steady) {
        throw new StepFailedError(`${node.address} did not reach steady state (${safeText(steady.detail ?? "no detail", 200)}); it may be partially rolled out and reconcile will observe the environment.`);
      }
    }
    return await safety.markDeployed(run, { percent: 100, detail: input.restore ? "recorded release restored with its configuration and secret versions" : run.kind === "rollback" ? "previous digest restored" : "candidate replaced the serving digest" });
  } catch (e) {
    return settle(safety, run, e);
  }
}

/** Move traffic back for a canary that will not complete. Never throws; never touches data. */
export async function abortCanary(rt: Runtime, run: ReleaseRun, node: ResourceNode, ctx: DriverContext): Promise<void> {
  if (run.rollout.strategy !== "progressive" || run.kind !== "deploy" || run.rollout.percent >= 100) return;
  try {
    await rt.d.workloads?.progressive?.abort(ctx, node, { candidateDigest: run.imageDigest });
    rt.log("info", "canary aborted", { service: node.address });
  } catch (e) {
    rt.log("error", "canary abort failed; traffic may still be split", { service: node.address, error: safeText(e instanceof Error ? e.message : "unknown", 200) });
  }
}

/** Readiness, cutover and readback for one run whose migration step is behind it. */
export async function finishRun(
  rt: Runtime,
  ec: ExecContext,
  input: { run: ReleaseRun; node: ResourceNode; graph: ResourceGraph; ctx: DriverContext; workloads: NonNullable<Runtime["d"]["workloads"]>; steadyTimeoutMs: number }
): Promise<ReleaseRun> {
  const safety = rt.d.releaseSafety!;
  const { node, ctx, workloads } = input;
  let run = input.run;
  if (run.state === "readback_verified" || run.state === "cut_over_unverified") return run;
  try {
    if (run.state === "deployed") run = await safety.markMigrated(run, { ran: false, detail: "no migration for this service" });
    if (run.state === "migrated") run = await safety.markReady(run, run.rollout.strategy === "progressive" ? "canary baked and migration complete" : "steady state reached and migration complete");
    if (run.state === "ready") {
      if (run.rollout.strategy === "progressive" && run.kind === "deploy") {
        const p = workloads.progressive;
        if (!p) throw new StepFailedError("Progressive rollout is not available on this worker.");
        await p.setTrafficPercent(ctx, node, { candidateDigest: run.imageDigest, percent: 100, idempotencyKey: key(ec.op.id, "traffic", node.address, run.imageDigest, 100) });
        if (node.kind === "container_service") {
          const steady = await workloads.waitSteady(ctx, node, { timeoutMs: input.steadyTimeoutMs });
          if (!steady.steady) throw new StepFailedError(`${node.address} did not reach steady state after cutover (${safeText(steady.detail ?? "no detail", 200)}).`);
        }
      }
      run = await safety.markCutOver(run, run.kind === "rollback" ? "previous digest serving all traffic" : "candidate serving all traffic");
    }
    if (run.state === "cut_over") {
      let read: ServingReadback;
      try {
        read = workloads.readServing ? await workloads.readServing(ctx, node) : { supported: false };
      } catch {
        // A read that threw is a reading nobody has, which is different from an adapter that cannot read.
        read = { supported: true, steady: false, detail: "The provider's serving state could not be read." };
      }
      if (read.effective) read = { ...read, effective: { ...read.effective, hosts: httpsHosts(input.graph, node.address) } };
      if (run.kind === "rollback" && read.effective && !(await restoredExactly(safety, run, read.effective))) {
        read = { supported: true, steady: false, detail: "The image is serving, but not with the configuration and secret versions of the release being restored." };
      }
      run = await safety.recordReadback(run, { supported: read.supported, observedDigest: read.digest, readable: read.steady !== false, detail: read.detail, effective: read.effective });
      if (run.state === "failed") throw new StepFailedError(`${node.address} reports a different image than the release bound after cutover (${safeText(run.reason ?? "", 200)}). Nothing was reverted; investigate before redeploying.`);
      if (run.kind === "rollback") await markReplaced(safety, run);
    }
    return run;
  } catch (e) {
    await abortCanary(rt, run, node, ctx);
    return settle(safety, run, e);
  }
}

/** A finished code rollback marks the release it replaced as rolled back, and says data was not changed. */
async function markReplaced(safety: ReleaseSafetyService, rollbackRun: ReleaseRun): Promise<void> {
  const served = await safety.list(rollbackRun.workspaceId, { environmentId: rollbackRun.environmentId, serviceAddress: rollbackRun.serviceAddress, limit: 20 });
  const replaced = served.find((r) => r.id !== rollbackRun.id && r.imageDigest !== rollbackRun.imageDigest && ["cut_over", "readback_verified", "cut_over_unverified"].includes(r.state));
  if (replaced) await safety.markRolledBack(replaced.workspaceId, replaced.id, `Code rolled back to ${rollbackRun.imageDigest.slice(0, 19)}; data was not changed.`).catch(() => undefined);
}

/* ------------------------------ proof per host ----------------------------- */

export interface RouteProof {
  service: string;
  host: string;
  /** what the user would open */
  url: string;
  releaseRunId: string;
  imageDigest: string;
  /** the route that stands for the host: `/`, or the first one when no route covers `/` */
  primary: boolean;
  /**
   * proven         the running revision answered for this URL
   * contradicted   something else is served, or the hostname does not answer correctly
   * unknown        could not be established
   * not_supported  the provider has no way to establish it; reachability is all there is
   */
  result: "proven" | "contradicted" | "unknown" | "not_supported";
  /** fixed code of the link that decided it */
  code?: string;
  proof?: HostProof;
}

export { PROOF_STATEMENT };

const under = (path: string, prefix: string): boolean => prefix === "/" || path === prefix || path.startsWith(`${prefix.replace(/\/+$/, "")}/`);

/**
 * One result for every HTTPS route of a checked host whose service this operation released. Empty when the operation
 * released nothing (a restart or a scale), because then there is no approved digest to compare with.
 */
export async function proveRelease(rt: Runtime, ec: ExecContext, graph: ResourceGraph, hosts: ReadonlySet<string>, signal: AbortSignal): Promise<RouteProof[]> {
  if (!rt.d.releaseSafety || hosts.size === 0) return [];
  const runs = new Map((await rt.d.releaseSafety.list(ec.workspaceId, { operationId: ec.op.id, limit: 100 })).map((r) => [r.serviceAddress, r]));
  const routes = graph.nodes.filter((n) => n.kind === "load_balancer").flatMap((n) => (n.spec as Partial<LoadBalancerSpec>).routes ?? []).filter((r) => r.tls && hosts.has(r.host.toLowerCase()));
  const work = routes.flatMap((route) => {
    const run = runs.get(route.target);
    const service = graph.nodes.find((n) => n.address === route.target);
    if (!run || !service) return [];
    const host = route.host.toLowerCase();
    const siblings = routes.filter((r) => r.host.toLowerCase() === host);
    const prefix = route.pathPrefix || "/";
    const health = route.healthPath?.startsWith("/") && under(route.healthPath, prefix) ? route.healthPath : undefined;
    const base: Omit<RouteProof, "result"> = { service: service.address, host, url: `https://${host}${prefix}`, releaseRunId: run.id, imageDigest: run.imageDigest, primary: route === (siblings.find((r) => r.pathPrefix === "/") ?? siblings[0]) };
    const input: HostProofInput = { graph, service, host, path: health ?? prefix, healthPath: health !== undefined || prefix === "/", urlPath: prefix, approvedDigest: run.imageDigest };
    return [{ run, service, base, input }];
  });
  const prover = servingProofOf(rt.d.workloads);
  const settled = work.map((w): RouteProof | undefined => {
    if (!prover || w.run.readback?.status === "unsupported") return { ...w.base, result: "not_supported" };
    // Without a verified readback there is no reading that the approved digest was ever serving.
    if (w.run.state !== "readback_verified") return { ...w.base, result: "unknown", code: "release_not_read_back" };
    return undefined;
  });
  if (!prover || settled.every((r) => r !== undefined)) return settled as RouteProof[];
  const connection = await resolveConnection(rt, ec);
  return withProviderSession(rt, ec, { purpose: "observe", capability: OBSERVE_CAPABILITY, connection }, (session) =>
    mapLimit(work, rt.limits.concurrency, async (w, index): Promise<RouteProof> => {
      const known = settled[index];
      if (known) return known;
      try {
        const proof = await prover.proveServing(driverContext(rt, ec, session, signal, { node: w.service }), w.input);
        const code = proof.links.at(-1)?.code;
        const result = proof.verdict === "unproven" ? (code === "not_supported" ? "not_supported" : "unknown") : proof.verdict;
        return { ...w.base, result, ...(code ? { code } : {}), proof };
      } catch (err) {
        if (signal.aborted) throw err;
        rt.log("warn", "a hostname could not be proven", { service: w.service.address, error: safeText(err instanceof Error ? err.message : "unknown", 200) });
        return { ...w.base, result: "unknown", code: "read_failed" };
      }
    }));
}
