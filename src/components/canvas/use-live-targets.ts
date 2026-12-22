"use client";
/**
 * Node ids a running deployment of the selected environment is touching right
 * now — the map pulses them (`.edge-live`, `live` on a node).
 *
 * Ported from the old deploy dock (`deploy/live-progress.tsx`, `DeploymentView`
 * → `onLiveTargets`): steps with `status === "running"` and a `targetId`, none
 * while a non-terminal deployment carries an `error` (it needs inspection, not
 * a pulse). Source: `useProjectData().deployments` (newest deployment per
 * environment, from /api/bootstrap) picks the deployment; its steps are read
 * from `GET /api/deployments/:id` → `{ deployment }`, polled every 1.5 s only
 * while that deployment is running. Empty array otherwise.
 */
import { useEffect,useMemo,useState } from "react";
import { useProjectData } from "@/components/shell/project-context";
import {useShellOptional} from "@/components/shell/shell-context";
import {exactEnvironmentWriter} from "@/lib/view/held-release-state";
import {reviewRecordId} from "@/lib/view/overview-record-scope";
import {checkedRequestedAttempt,sameAttemptIdentity,type RunReadEnvelope} from "@/lib/view/history-attempt-scope";
import { useJson } from "@/lib/client/api";
import type { Deployment, DeploymentStatus } from "@/lib/domain/types";

/** Statuses during which a step can be touching a node. `awaiting_approval` touches nothing yet. */
export const RUNNING_STATUSES: readonly DeploymentStatus[] = ["planning", "applying", "verifying", "rolling_back"];

export const LIVE_POLL_MS = 1500;

export const isRunningDeployment = (d: Pick<Deployment, "status"|"guidedReviewHeld"> | undefined): boolean =>
  Boolean(d && (d.guidedReviewHeld===false || d.guidedReviewHeld==null) && RUNNING_STATUSES.includes(d.status));

/**
 * The running deployment of one environment: the environment's lease holder
 * (`activeDeploymentId`) when known, else the newest running one for it.
 */
export function runningDeploymentFor(
  deployments: readonly Deployment[],
  environmentId: string | undefined,
  activeDeploymentId?:string,
  projectId?:string
):Deployment|undefined {
  if(!reviewRecordId(environmentId))return;
  const inEnv=deployments.filter(d=>d?.environmentId===environmentId);
  // Old pure callers without a project are safe only when a single project owns all candidates.
  const owners=new Set(inEnv.map(d=>d.projectId));
  const project=projectId??(owners.size===1?inEnv[0]?.projectId:undefined);
  if(!reviewRecordId(project))return;
  if(activeDeploymentId!=null){
    const d=exactEnvironmentWriter(deployments,project,environmentId,activeDeploymentId);
    return isRunningDeployment(d)?d:undefined;
  }
  // Keep the ordinary newest-active fallback only when no writer was supplied; don't look past a newer hold.
  const candidates=inEnv.filter(d=>d.projectId===project&&RUNNING_STATUSES.includes(d.status));
  if(candidates.some(d=>!Number.isFinite(Date.parse(d.createdAt))))return;
  const ordered=candidates.slice().sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt));
  if(!ordered.length||ordered[1]&&Date.parse(ordered[0].createdAt)===Date.parse(ordered[1].createdAt))return;
  const d=exactEnvironmentWriter(deployments,project,environmentId,ordered[0].id);
  return isRunningDeployment(d)?d:undefined;
}

/** Node ids the deployment's running steps target, de-duplicated, in step order. */
export function liveTargetsOf(deployment: Pick<Deployment, "status" | "steps" | "error"|"guidedReviewHeld"> | undefined): string[] {
  if (!deployment || !isRunningDeployment(deployment) || !Array.isArray(deployment.steps) || !deployment.steps.every(s=>s&&Number.isSafeInteger(s.seq)&&s.seq>=0)) return [];
  if (deployment.error) return []; // needs inspection — the dock stopped pulsing here too
  const ids: string[] = [];
  for (const s of [...deployment.steps].sort((a, b) => a.seq - b.seq))
    if (s.status === "running" && reviewRecordId(s.targetId) && !ids.includes(s.targetId)) ids.push(s.targetId);
  return ids;
}

const NONE: string[] = [];

export function useLiveTargets(): string[] {
  const {deployments,selectedEnv,project}=useProjectData(), shell=useShellOptional(),boot=shell?.boot;
  const ws=boot?.workspace?.id,actor=boot?.user?.id??(boot?.auth?.configured===false?"local":undefined);
  const admitted=!shell?.error&&reviewRecordId(ws)&&reviewRecordId(actor)&&["viewer","editor","admin"].includes(boot?.role??"")&&
    !!project&&project.workspaceId===ws&&selectedEnv?.projectId===project.id;
  const running=admitted?runningDeploymentFor(deployments,selectedEnv?.id,selectedEnv?.activeDeploymentId,project.id):undefined;
  const fence=running?JSON.stringify([ws,actor,boot?.role,running.projectId,running.environmentId,running.id,running.revisionId,running.operationId,running.createdAt]):"";
  const [withheld,setWithheld]=useState("");
  const url=running&&fence!==withheld?`/api/deployments/${encodeURIComponent(running.id)}?`+new URLSearchParams({
    workspace:ws!,principal:actor!,project:running.projectId,env:running.environmentId}):null;
  const {data,error}=useJson<RunReadEnvelope>(url,url?LIVE_POLL_MS:0);
  let detail:Deployment|undefined;
  if(url&&running&&data&&!error)try{
    const d=checkedRequestedAttempt({workspaceId:ws!,projectId:running.projectId,environmentId:running.environmentId},
      running.id,data,[running.environmentId],running.environmentId);
    if(sameAttemptIdentity(d,running))detail=d;
  }catch{/* No inference from a different deployment, environment or malformed record. */}
  const observedHeld=detail?.guidedReviewHeld===true;
  useEffect(()=>{if(observedHeld&&fence)setWithheld(fence);},[observedHeld,fence]);
  // On mismatch/denial, don't briefly pulse another environment's targets. A newer exact held record also stops polling.
  const source=url&&!error&&!observedHeld?(data?detail:running):undefined;
  const key = liveTargetsOf(source).join("\u0000");
  // Stable identity while the set is unchanged, so the map does not rebuild per poll.
  return useMemo(() => (key ? key.split("\u0000") : NONE), [key]);
}
