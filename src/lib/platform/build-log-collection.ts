/**
 * Saves a build's output while the worker waits for that build, so it is there even if nobody opened the deployment.
 *
 * It wraps the build port and runs beside the wait, never in it: nothing here is awaited by the build, every error
 * ends here, and the workflow sees the same activity with the same result. If the worker stops, the next worker or
 * the next person who opens the deployment carries on from the last saved line.
 */
import type { DriverContext } from "@/lib/drivers/types";
import type { BuildPort } from "@/lib/execution";
import { workerStoreScope } from "@/lib/execution/product-port";
import type { Actor } from "@/lib/domain/types";
import { q } from "@/lib/db/store";
import { refreshBuildLogs, type BuildLogRequest } from "@/lib/observability/build-logs";
import { buildLogScope } from "@/lib/observability/live-scope";
import type { ProviderOutput } from "@/lib/view/deployment-log-journal";

/** Policy decides for the collector itself; it gives no reader access to what it saved. */
export const BUILD_LOG_ACTOR: Actor = { type: "system", id: "build-logs", name: "Zenith build log collection" };

interface Options { refresh?: (req: BuildLogRequest) => Promise<ProviderOutput>; everyMs?: number; afterMs?: number }
interface Job { waiting: number; until: number }

const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms).unref?.(); });

function scopeOf(ctx: DriverContext): BuildLogRequest | undefined {
  const env = q.environment(ctx.environmentId);
  if (!env || q.project(env.projectId)?.workspaceId !== ctx.workspaceId) return;
  const deployment = q.deploymentsOf(env.id).find((d) => d.operationId === ctx.operationId);
  return deployment && buildLogScope(ctx.workspaceId, BUILD_LOG_ACTOR, deployment);
}

export function collectingBuildLogs<P extends { build: BuildPort }>(ports: P, { refresh = refreshBuildLogs, everyMs = 10_000, afterMs = 120_000 }: Options = {}): P {
  const jobs = new Map<string, Job>();

  const collect = async (ctx: DriverContext, job: Job) => {
    // One store snapshot for the whole wait: only ids that do not change are read from it.
    await workerStoreScope(async () => {
      const scope = scopeOf(ctx);
      while (scope) {
        const { state, reason } = await refresh(scope);
        if (state === "unavailable" && !reason?.retryable) return;
        if (!job.waiting && (state === "collected" || state === "not-collected" || Date.now() >= job.until)) return;
        await pause(everyMs);
      }
    });
  };

  /** Several services of one operation build at once; one collector covers them all. */
  const start = (ctx: DriverContext): (() => void) => {
    const key = JSON.stringify([ctx.workspaceId, ctx.operationId]);
    let job = jobs.get(key);
    if (job) job.waiting++;
    else {
      const mine = job = { waiting: 1, until: Infinity };
      jobs.set(key, mine);
      void collect(ctx, mine).catch(() => undefined).finally(() => { if (jobs.get(key) === mine) jobs.delete(key); });
    }
    const held = job;
    return () => { held.waiting--; held.until = Date.now() + afterMs; };
  };

  return { ...ports, build: { ...ports.build, async waitForBuild(ctx, handle, opts) {
    // Only CodeBuild output is collected.
    const stop = ctx.provider === "aws" && ctx.operationId ? start(ctx) : undefined;
    try { return await ports.build.waitForBuild(ctx, handle, opts); }
    finally { stop?.(); }
  } } };
}
