/**
 * Health stubs — slice S5 (07, 27), read by the canvas (05, 24–26), the
 * service panel (11, 20, 37 failure state) and incidents (28).
 *
 * `GET /api/health/:envId` is the log simulator: services only, `ok | degraded`,
 * replicas ready/desired, one latency number, `simulated: true`. Resources get
 * nothing; there is no slow / crashed / restarting state, no memory, no exit
 * code and no restart count. Status vocabulary per PLAN D6: "Slow" only ever
 * appears from this stub and always with the example-data label.
 */
import { readStub } from "./define";
import { EXAMPLE_NOW, minutesAgo } from "./example";
import { exampleRuntime, isDesignHotspot, type NodeRef, type RuntimeProvenance } from "./shared";

export type NodeHealthState =
  | "online"
  | "slow"
  | "degraded"
  | "crashed"
  | "restarting"
  | "linked"
  | "planned"
  | "not_deployed";

export interface NodeHealth extends RuntimeProvenance {
  nodeId: string;
  state: NodeHealthState;
  /** short reason ("Slow responses", "Reached its memory limit") */
  reason?: string;
  replicas?: { ready: number; desired: number };
  /** health checks passing out of total ("0 of 3 passing") */
  checks?: { passing: number; total: number };
  memory?: { usedMiB: number; limitMiB: number; limitReachedAt?: string };
  /** "Out of memory · 137" */
  lastExit?: { reason: string; code: number; at: string };
  /** "2 since 10:00" */
  restarts?: { count: number; since: string };
}

/** A node as the health stub needs it: the manifest facts a screen already has. */
export interface HealthNode extends NodeRef {
  ownership?: "managed" | "referenced" | "external";
  /** desired replicas (`Service.replicas`), services only */
  replicas?: number;
  /** false when the node is in the draft but not in the deployed revision */
  deployed?: boolean;
}

const status = readStub(
  {
    id: "health.status",
    kind: "read",
    summary:
      "Health of every node of an environment (node id → state online / slow / degraded / crashed / restarting / linked / planned / not deployed, reason, replicas, checks passing, memory used vs limit, last exit, restarts, provenance) — resources included. Slow comes from a latency rule on a measured (or labelled simulated) p95; crashed from zero ready replicas or exit records. Aliases: services.health (37, 28), health.status (05, 07, 27).",
    screens: ["05", "07", "11", "20", "24", "25", "26", "27", "28", "37"],
    replaceWith: "GET /api/health/:envId (src/app/api/health/[envId]/route.ts, logsim) + src/lib/observability/health.ts resourceHealth",
    label: "Example health — not measured from this environment",
  },
  (
    environmentId: string,
    hints: {
      nodes: HealthNode[];
      /** example-only: force a state to exercise a screen (37 crashed, restarting). Ignored by a real endpoint. */
      exampleState?: Record<string, NodeHealthState>;
      now?: string;
    }
  ): Record<string, NodeHealth> => {
    const now = hints.now ?? EXAMPLE_NOW;
    return Object.fromEntries(
      hints.nodes.map((n): [string, NodeHealth] => {
        const base = { nodeId: n.id, simulated: true, source: "example" };
        const forced = hints.exampleState?.[n.id];
        if (!forced && n.ownership && n.ownership !== "managed") return [n.id, { ...base, state: "linked" }];
        if (!forced && n.deployed === false) return [n.id, { ...base, state: "planned" }];
        const runtime = exampleRuntime(environmentId, n);
        const desired = n.replicas ?? 1;
        const state: NodeHealthState = forced ?? (isDesignHotspot(n) ? "slow" : "online");
        const memory = { usedMiB: runtime.memoryMiB, limitMiB: runtime.memoryLimitMiB };
        switch (state) {
          case "crashed":
            return [
              n.id,
              {
                ...base,
                state,
                reason: "Reached its memory limit",
                replicas: { ready: 0, desired },
                checks: { passing: 0, total: desired },
                memory: { usedMiB: runtime.memoryLimitMiB, limitMiB: runtime.memoryLimitMiB, limitReachedAt: minutesAgo(now, 4) },
                lastExit: { reason: "Out of memory", code: 137, at: minutesAgo(now, 4) },
                restarts: { count: 2, since: minutesAgo(now, 7) },
              },
            ];
          case "restarting":
            return [n.id, { ...base, state, reason: "Restarting the same version", replicas: { ready: 0, desired }, checks: { passing: 0, total: desired }, memory }];
          default:
            return [
              n.id,
              {
                ...base,
                state,
                ...(state === "slow" ? { reason: "Slow responses" } : state === "degraded" ? { reason: "A replica is failing its checks" } : {}),
                replicas: { ready: state === "degraded" ? Math.max(0, desired - 1) : desired, desired },
                checks: { passing: state === "degraded" ? Math.max(0, desired - 1) : desired, total: desired },
                memory,
              },
            ];
        }
      })
    );
  }
);

export const health = { status } as const;
