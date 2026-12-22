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
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {checkedRequestedAttempt, type RunReadEnvelope} from "@/lib/view/history-attempt-scope";
import {reviewRecordId} from "@/lib/view/overview-record-scope";
import {redactText} from "@/lib/observability/redact";
import {followsStatus} from "@/lib/domain/deployment-status";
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

export interface DeploymentRunScope {
  workspaceId:string;principalId:string;projectId:string;environmentIds:readonly string[];explicitEnv?:string|null;readOnly:boolean;
}
/** The dispatcher keys this hook by actor/role/project/run/intent. The metadata response additionally proves which record was returned. */
export function useDeploymentRun(deploymentId: string,scope?:DeploymentRunScope): DeploymentRun {
  const valid=!!scope&&reviewRecordId(scope.workspaceId)&&reviewRecordId(scope.principalId)&&reviewRecordId(scope.projectId)&&reviewRecordId(deploymentId)&&
    (scope.explicitEnv==null || reviewRecordId(scope.explicitEnv)&&scope.environmentIds.includes(scope.explicitEnv));
  const path=valid?`/api/deployments/${encodeURIComponent(deploymentId)}`:null;
  const args=valid?new URLSearchParams({workspace:scope.workspaceId,principal:scope.principalId,project:scope.projectId,...(scope.explicitEnv?{env:scope.explicitEnv}:{})}):undefined;
  const url=path&&args?path+"?"+args:null;
  const [pollMs, setPollMs] = useState(POLL_MS);
  const { data, error, loading, refresh } = useJson<RunReadEnvelope>(url, pollMs);
  let selected:Deployment|undefined;
  if(valid&&!error&&data)try{selected=checkedRequestedAttempt({workspaceId:scope.workspaceId,projectId:scope.projectId,environmentId:scope.explicitEnv??""},deploymentId,data,scope.environmentIds,scope.explicitEnv);}catch{/* No foreign, replaced or malformed receipt authorizes reads. */}
  const [patch, setPatch] = useState<Patch>(EMPTY);
  const [logs, setLogs] = useState<RunLogLine[]>([]);
  const queued = useRef<RunLogLine[]>([]);
  const highSeq=useRef(-1), allowed=useRef(false);
  const held=selected?.guidedReviewHeld===true,explicit=selected?.executionProtocol==="explicit-v1";
  const streamAllowed=!!selected&&!explicit&&!held&&!scope?.readOnly&&!TERMINAL.has(selected.status)&&!(patch.status&&TERMINAL.has(patch.status));
  useLayoutEffect(()=>{allowed.current=streamAllowed;return()=>{allowed.current=false;};},[streamAllowed]);
  const flushTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    setPatch(EMPTY);
    setLogs([]);
    setPollMs(POLL_MS);
    queued.current = [];
    highSeq.current=-1;
    return () => {
      clearTimeout(flushTimer.current);
      flushTimer.current = undefined;
    };
  }, [url]);

  // useEventStream already holds the latest callback in a ref.
  const onEvent = (type:string,payload:unknown) => {
      const e = payload as DeploymentEvent;
      if (!allowed.current || !e || e.deploymentId !== deploymentId||e.type!==type||!Number.isSafeInteger(e.seq)||e.seq<=highSeq.current||e.seq<0) return;
      if(e.type==="status"&&!["planning","awaiting_approval","applying","verifying","succeeded","failed","rolling_back","rolled_back","cancelled"].includes(e.status))return;
      if(e.type==="step"&&(!selected?.steps.some(s=>s.id===e.stepId)||!["pending","running","done","failed","skipped"].includes(e.status)))return;
      if(e.type==="output"&&(!e.output||typeof e.output.key!=="string"||typeof e.output.value!=="string"||typeof e.output.label!=="string"||!["url","hostname","connection","text"].includes(e.output.kind)))return;
      if(e.type==="log"&&(typeof e.line!=="string"||!["provider","info"].includes(e.stream)))return;
      highSeq.current=e.seq;
      if (type === "log" && e.type === "log") {
        if(typeof e.ts!=="string"||!Number.isFinite(Date.parse(e.ts)))return;
        queued.current.push({ seq:e.seq,ts:e.ts,stepId:e.stepId,stream:e.stream,line:redactText(e.line.slice(0,4096)).text });
        if(queued.current.length>MAX_LINES)queued.current.splice(0,queued.current.length-MAX_LINES);
        if (!flushTimer.current)
          flushTimer.current = setTimeout(() => {
            const incoming = queued.current;
            queued.current = [];
            flushTimer.current = undefined;
            if(!allowed.current)return;
            setLogs((prev) => {
              const next = [...prev, ...incoming].sort((a, b) => a.seq - b.seq);
              return next.length > MAX_LINES ? next.slice(-MAX_LINES) : next;
            });
          }, FLUSH_MS);
        return;
      }
      setPatch((p) => {
        if (type === "status" && e.type === "status") return selected&&followsStatus(p.status??selected.status,e.status)?{...p,status:e.status}:p;
        if (type === "step" && e.type === "step") {
          const prior=p.steps[e.stepId]?.status??selected?.steps.find(s=>s.id===e.stepId)?.status;
          if(prior&&(FINISHED_STEP.has(prior)||prior==="running"&&e.status==="pending"))return p;
          const t = p.times[e.stepId] ?? {};
          const times =
            e.status === "running"
              ? { ...t, startedAt: t.startedAt ?? e.ts }
              : FINISHED_STEP.has(e.status)
                ? { ...t, endedAt: t.endedAt ?? e.ts }
                : t;
          return {
            ...p,
            steps: { ...p.steps, [e.stepId]: { status: e.status, ...(typeof e.error==="string" ? { error:redactText(e.error.slice(0,2048)).text } : {}) } },
            times: { ...p.times, [e.stepId]: times },
          };
        }
        if (type === "output" && e.type === "output")
          return { ...p, outputs: [...p.outputs.filter((o) => o.key !== e.output.key), e.output] };
        return p;
      });
    };

  const { connected } = useEventStream(streamAllowed&&path&&args ? path+"/events?"+args : null, EVENTS,onEvent,()=>{if(allowed.current)refresh();});

  const recordStatus=selected?.status;
  // Poll until the record itself is terminal; the stream reaching a terminal
  // status first asks for one fresh read so durations and outputs land.
  useEffect(() => {
    setPollMs(!valid||held||explicit||scope?.readOnly||error||data&&!recordStatus||recordStatus&&TERMINAL.has(recordStatus)?0:POLL_MS);
  }, [recordStatus,held,explicit,valid,scope?.readOnly,error,data]);
  const streamedTerminal = patch.status !== undefined && TERMINAL.has(patch.status);
  useEffect(() => {
    if (!held && !explicit && streamedTerminal) refresh();
  }, [held, explicit, streamedTerminal, refresh]);

  const deployment = useMemo<Deployment | null>(() => {
    const base=selected;
    if (!base) return null;
    if (base.guidedReviewHeld === true || base.executionProtocol === "explicit-v1") return base; // Their dedicated ledger/evidence, never a legacy event patch, is authoritative.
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
  }, [selected, patch]);

  return {
    deployment,
    logs:streamAllowed?logs:[],
    streamOpen:streamAllowed&&connected,
    error:error??(!valid||data&&!selected?{status:404}:undefined),
    loading:valid&&!data&&!error&&loading,
    refresh,
  };
}
