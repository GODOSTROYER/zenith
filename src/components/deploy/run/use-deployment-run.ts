"use client";
/**
 * One deployment, watched: the record from `GET /api/deployments/:id`, the
 * event stream `/api/deployments/:id/events` (replayed from seq 0, resumed
 * from the last seq on reconnect, so a refresh mid-deploy loses nothing), the
 * two reconciled with `reconcileDeployment`, and the record re-polled until it
 * is terminal.
 *
 * Lifted from `DeploymentView` (`live-progress.tsx`) and `DeploymentDetail`
 * (`deploys/deployment-detail.tsx`) — copied, not imported, because those
 * retire with the old canvas dock and Deploys rail. Log bursts are committed
 * once per 120ms window and de-duplicated by seq, as there.
 *
 * Step start/end times: the record carries them, but between polls a step the
 * stream just moved has none yet. The stream's own `ts` fills them in, so the
 * narration and durations do not wait for the next poll.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useEventStream, useJson } from "@/lib/client/api";
import type { Deployment, DeploymentEvent, DeploymentStatus, Output, StepStatus } from "@/lib/domain/types";
import { reconcileDeployment } from "@/components/deploy/deployment-state";
import type { RunLogLine } from "@/lib/view/deploys-narrate";

export type { RunLogLine };

const EVENTS = ["status", "step", "log", "output"];
const TERMINAL = new Set<DeploymentStatus>(["succeeded", "failed", "rolled_back", "cancelled"]);
const FINISHED_STEP = new Set<StepStatus>(["done", "failed", "skipped"]);
/** a long deployment must not grow the tab's memory without bound */
const MAX_LINES = 5000;
const POLL_MS = 1500;
const FLUSH_MS = 120;

interface Patch {
  status?: DeploymentStatus;
  steps: Record<string, { status: StepStatus; error?: string }>;
  times: Record<string, { startedAt?: string; endedAt?: string }>;
  outputs: Output[];
}

const EMPTY: Patch = { steps: {}, times: {}, outputs: [] };

export interface DeploymentRun {
  /** reconciled record; null until the first read lands (or when it failed) */
  deployment: Deployment | null;
  /** every `log` event so far, oldest first */
  logs: RunLogLine[];
  /** the event stream is connected right now */
  streamOpen: boolean;
  /** the last record read failed (an `ApiError`; `status === 404` for a missing id) */
  error: unknown;
  /** no record yet and the first read is still in flight */
  loading: boolean;
  refresh: () => void;
}

export function useDeploymentRun(deploymentId: string): DeploymentRun {
  const url = deploymentId ? `/api/deployments/${encodeURIComponent(deploymentId)}` : null;
  const [pollMs, setPollMs] = useState(POLL_MS);
  const { data, error, loading, refresh } = useJson<{ deployment: Deployment }>(url, pollMs);
  const [patch, setPatch] = useState<Patch>(EMPTY);
  const [logs, setLogs] = useState<RunLogLine[]>([]);
  const queued = useRef<RunLogLine[]>([]);
  const seen = useRef(new Set<number>());
  const flushTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    setPatch(EMPTY);
    setLogs([]);
    setPollMs(POLL_MS);
    queued.current = [];
    seen.current = new Set();
    return () => {
      clearTimeout(flushTimer.current);
      flushTimer.current = undefined;
    };
  }, [deploymentId]);

  const onEvent = useCallback(
    (type: string, payload: unknown) => {
      const e = payload as DeploymentEvent;
      if (!e || e.deploymentId !== deploymentId) return;
      if (type === "log" && e.type === "log") {
        if (seen.current.has(e.seq)) return;
        seen.current.add(e.seq);
        queued.current.push({ seq: e.seq, ts: e.ts, stepId: e.stepId, stream: e.stream, line: e.line });
        if (!flushTimer.current)
          flushTimer.current = setTimeout(() => {
            const incoming = queued.current;
            queued.current = [];
            flushTimer.current = undefined;
            setLogs((prev) => {
              const next = [...prev, ...incoming].sort((a, b) => a.seq - b.seq);
              return next.length > MAX_LINES ? next.slice(-MAX_LINES) : next;
            });
          }, FLUSH_MS);
        return;
      }
      setPatch((p) => {
        if (type === "status" && e.type === "status") return { ...p, status: e.status };
        if (type === "step" && e.type === "step") {
          const t = p.times[e.stepId] ?? {};
          const times =
            e.status === "running"
              ? { ...t, startedAt: t.startedAt ?? e.ts }
              : FINISHED_STEP.has(e.status)
                ? { ...t, endedAt: t.endedAt ?? e.ts }
                : t;
          return {
            ...p,
            steps: { ...p.steps, [e.stepId]: { status: e.status, ...(e.error ? { error: e.error } : {}) } },
            times: { ...p.times, [e.stepId]: times },
          };
        }
        if (type === "output" && e.type === "output")
          return { ...p, outputs: [...p.outputs.filter((o) => o.key !== e.output.key), e.output] };
        return p;
      });
    },
    [deploymentId]
  );

  const { connected } = useEventStream(url ? `${url}/events` : null, EVENTS, onEvent, refresh);

  const recordStatus = data?.deployment?.id === deploymentId ? data.deployment.status : undefined;
  // Poll until the record itself is terminal; the stream reaching a terminal
  // status first asks for one fresh read so durations and outputs land.
  useEffect(() => {
    setPollMs(recordStatus && TERMINAL.has(recordStatus) ? 0 : POLL_MS);
  }, [recordStatus]);
  const streamedTerminal = patch.status !== undefined && TERMINAL.has(patch.status);
  useEffect(() => {
    if (streamedTerminal) refresh();
  }, [streamedTerminal, refresh]);

  const deployment = useMemo<Deployment | null>(() => {
    const base = data?.deployment;
    if (!base || base.id !== deploymentId) return null;
    const merged = reconcileDeployment(base, patch);
    return {
      ...merged,
      steps: merged.steps.map((s) => {
        const t = patch.times[s.id];
        if (!t) return s;
        return {
          ...s,
          ...(s.startedAt || !t.startedAt ? {} : { startedAt: t.startedAt }),
          ...(s.endedAt || !t.endedAt || !FINISHED_STEP.has(s.status) ? {} : { endedAt: t.endedAt }),
        };
      }),
    };
  }, [data, patch, deploymentId]);

  return {
    deployment,
    logs,
    streamOpen: connected,
    error: deployment ? (error ?? undefined) : error,
    loading: !deployment && (loading || (!error && !data)),
    refresh,
  };
}
