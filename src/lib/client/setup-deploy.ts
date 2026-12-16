"use client";
/**
 * One deployment, kept current: the `GET /api/deployments/:id` snapshot folded
 * with its SSE event log (`/api/deployments/:id/events`). The same approach as
 * the Deploys detail (`p/[slug]/deploys/deployment-detail.tsx`): a status event
 * only moves the deployment forward (`followsStatus`), a finished step never
 * goes back to running, and the stream's `done` refetches the final snapshot
 * (its `error`, `endedAt`). A finished deployment opens no stream at all.
 */
import { useCallback, useEffect, useState } from "react";
import { streamedPollMs, useEventStream, useJson, type ApiError } from "@/lib/client/api";
import { followsStatus } from "@/lib/domain/deployment-status";
import type { Deployment, DeploymentEvent, DeploymentStatus, StepStatus } from "@/lib/domain/types";

/** The named SSE events that change what the first-deploy screen shows (logs are not shown there). */
export const DEPLOYMENT_STREAM_EVENTS = ["status", "step", "output"];

const TERMINAL: ReadonlySet<DeploymentStatus> = new Set(["succeeded", "failed", "rolled_back", "cancelled"]);
const FINISHED_STEP: ReadonlySet<StepStatus> = new Set(["done", "failed", "skipped"]);

/** Poll while the stream is not delivering (no EventSource, reconnecting); 0 once it is. */
const FALLBACK_POLL_MS = 3000;

/** Fold one stream event into the deployment. Pure, exported for tests. */
export function applyDeploymentEvent(prev: Deployment, type: string, raw: unknown): Deployment {
  const e = raw as DeploymentEvent;
  if (!e || e.deploymentId !== prev.id) return prev;
  if (type === "status" && e.type === "status")
    return followsStatus(prev.status, e.status) && prev.status !== e.status ? { ...prev, status: e.status } : prev;
  if (type === "step" && e.type === "step")
    return {
      ...prev,
      steps: prev.steps.map((s) =>
        s.id === e.stepId && !(FINISHED_STEP.has(s.status) && !FINISHED_STEP.has(e.status))
          ? { ...s, status: e.status, error: e.error ?? s.error }
          : s
      ),
    };
  if (type === "output" && e.type === "output")
    return prev.outputs.some((o) => o.key === e.output.key) ? prev : { ...prev, outputs: [...prev.outputs, e.output] };
  return prev;
}

export interface DeploymentStream {
  deployment: Deployment | undefined;
  loading: boolean;
  error: ApiError | undefined;
  /** the SSE stream is delivering */
  streaming: boolean;
  refresh: () => void;
}

export function useDeploymentStream(deploymentId: string | null): DeploymentStream {
  const [streaming, setStreaming] = useState(false);
  const snapshot = useJson<{ deployment: Deployment }>(
    deploymentId ? `/api/deployments/${encodeURIComponent(deploymentId)}` : null,
    // A finished deployment does not change; one in flight is polled only while the stream is quiet.
    0
  );
  const fetched = snapshot.data?.deployment;
  const [dep, setDep] = useState<Deployment | undefined>(fetched);

  useEffect(() => {
    // A fresh snapshot wins unless the stream already moved further on.
    setDep((prev) => {
      if (!fetched) return prev && prev.id === deploymentId ? prev : undefined;
      if (!prev || prev.id !== fetched.id) return fetched;
      return followsStatus(prev.status, fetched.status) ? fetched : prev;
    });
  }, [fetched, deploymentId]);

  const live = dep ? !TERMINAL.has(dep.status) : false;
  const { refresh } = snapshot;

  const onEvent = useCallback((type: string, raw: unknown) => {
    setStreaming(true);
    setDep((prev) => (prev ? applyDeploymentEvent(prev, type, raw) : prev));
  }, []);

  const onDone = useCallback(() => {
    setStreaming(false);
    refresh();
  }, [refresh]);

  const { connected } = useEventStream(
    live && dep ? `/api/deployments/${encodeURIComponent(dep.id)}/events` : null,
    DEPLOYMENT_STREAM_EVENTS,
    onEvent,
    onDone
  );

  useEffect(() => {
    if (!connected) setStreaming(false);
  }, [connected]);

  // Fallback poll: only while in flight and the stream is not delivering.
  useEffect(() => {
    const ms = live ? streamedPollMs(streaming, FALLBACK_POLL_MS) : 0;
    if (!ms) return;
    const t = setInterval(refresh, ms);
    return () => clearInterval(t);
  }, [live, streaming, refresh]);

  return {
    deployment: dep && dep.id === deploymentId ? dep : undefined,
    loading: snapshot.loading && !dep,
    error: snapshot.error,
    streaming,
    refresh,
  };
}
