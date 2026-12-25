/**
 * The release ports of a managed AWS environment, behind the same interfaces every provider implements. The release
 * activities keep their order, gates, provenance and evidence; only what touches the cloud is different.
 */
import type { DriverContext } from "@/lib/drivers/types";
import { StepFailedError } from "@/lib/execution/errors";
import type { BuildPort, MigrationsPort, WorkloadsPort } from "@/lib/execution/ports";
import type { ContainerServiceSpec } from "@/lib/resources/specs";
import type { ResourceNode } from "@/lib/resources/types";
import { createManagedAwsBuildPort } from "./build/launch";
import { deployManagedEnvironment, prepareManagedEnvironment } from "./deploy";
import { readLive, type ManagedServiceSpec } from "./environment";
import { ManagedAwsError } from "./errors";
import { managedOperationOf } from "./facade";
import type { ManagedScope } from "./names";
import type { ManagedOperation } from "./session";

const ROLLOUT_TIMEOUT_MS = 20 * 60_000;

function operationOf(ctx: DriverContext): ManagedOperation {
  const op = managedOperationOf(ctx.session);
  if (!op || op.target.scope.workspaceId !== ctx.workspaceId || op.target.scope.environmentId !== ctx.environmentId || op.operationId !== ctx.operationId) throw new StepFailedError("The managed AWS session does not belong to this operation.");
  return op;
}

/** A refusal is definitive. What could not be read back stays an unknown outcome, so it is never reported as unchanged. */
async function settled<T>(run: () => Promise<T>): Promise<T> {
  try { return await run(); }
  catch (e) { if (e instanceof ManagedAwsError && e.code !== "readback_failed") throw new StepFailedError(e.message); throw e; }
}

export function managedServiceSpec(node: ResourceNode, image: string): ManagedServiceSpec {
  const s = node.spec as unknown as ContainerServiceSpec;
  const environment: Record<string, string> = {};
  for (const e of s.env ?? []) {
    if (!("value" in e)) throw new StepFailedError("Zenith Managed AWS does not support secrets yet. Remove the secret, or deploy to your own cloud account.");
    environment[e.key] = e.value;
  }
  return { image, port: s.port ?? 0, healthPath: s.healthPath ?? "/", vcpu: s.vcpu, memoryMb: s.memoryMb, replicas: s.replicas, environment, secrets: [] };
}

export interface ManagedReleaseOptions { claimHost?: (scope: ManagedScope, host: string) => Promise<void>; pollMs?: number; now?: () => Date; workDir?: string; rolloutTimeoutMs?: number }

export function createManagedReleasePorts(options: ManagedReleaseOptions): { build: BuildPort; workloads: WorkloadsPort; migrations: MigrationsPort } {
  const build = createManagedAwsBuildPort({ operation: async ctx => operationOf(ctx), pollMs: options.pollMs, now: options.now, workDir: options.workDir });
  return {
    build: {
      startBuild: (ctx, input) => settled(async () => { await prepareManagedEnvironment(operationOf(ctx)); return build.startBuild(ctx, input); }),
      waitForBuild: (ctx, handle, opts) => settled(() => build.waitForBuild(ctx, handle, opts)),
    },
    workloads: {
      deployImage: (ctx, node, image) => settled(async () => {
        const op = operationOf(ctx), claim = options.claimHost;
        if (!claim) throw new StepFailedError("This worker has no Zenith Managed AWS account composed; nothing was deployed.");
        const done = await deployManagedEnvironment(op, {
          spec: managedServiceSpec(node, image.uri), slug: node.address.split("/")[1] ?? "app", claimHost: host => claim(op.target.scope, host),
          timeoutMs: options.rolloutTimeoutMs ?? ROLLOUT_TIMEOUT_MS, pollMs: options.pollMs, signal: ctx.signal,
        });
        if (done.state !== "serving") throw new StepFailedError(`The service did not reach a serving state (${done.state.replace("_", " ")}${done.problems.length ? `: ${done.problems.slice(0, 3).join("; ")}` : ""}); it may be partially rolled out.`);
        return { detail: "Every running task reports the released image." };
      }),
      waitSteady: (ctx) => settled(async () => { const live = await readLive(operationOf(ctx)); return { steady: live.state === "serving", detail: live.state }; }),
      readServing: async (ctx) => {
        const live = await readLive(operationOf(ctx));
        return { supported: true, steady: live.state === "serving", ...(live.state === "serving" && live.runningDigest ? { digest: live.runningDigest } : {}), detail: live.problems.join("; ") || live.state };
      },
    },
    migrations: { async runOneOffTask() { throw new StepFailedError("Zenith Managed AWS does not support release commands yet; nothing was run."); } },
  };
}
