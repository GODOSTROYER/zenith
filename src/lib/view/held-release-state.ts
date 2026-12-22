import {isOverviewAttempt,reviewRecordId} from "./overview-record-scope";
import type {Deployment} from "@/lib/domain/types";
export type HoldRecordState="held"|"released"|"uncertain";
/** The native hold has no operation, events, steps or output. A conflicting record never becomes a live result. */
export function holdRecordState(d:Deployment):HoldRecordState{
  if(d.guidedReviewHeld!==true||d.executor!=="workflow"||d.operationId!=null||!Array.isArray(d.steps)||d.steps.length||
    !Array.isArray(d.outputs)||d.outputs.length)return "uncertain";
  if(d.status==="planning"&&d.endedAt==null)return "held";
  if(d.status==="cancelled"&&typeof d.endedAt==="string"&&Number.isFinite(Date.parse(d.endedAt)))return "released";
  return "uncertain";
}
export const holdTitle={held:"Release held locally",released:"Local hold released",uncertain:"Hold status unconfirmed"} as const;

/** An environment's writer ID can name a reservation, not a running deployment. Never substitute another run for that ID. */
export function exactEnvironmentWriter(rows:readonly Deployment[],projectId:string|undefined,environmentId:string|undefined,writerId:string|undefined):Deployment|undefined{
  if(!reviewRecordId(projectId)||!reviewRecordId(environmentId)||!reviewRecordId(writerId))return;
  const matches=rows.filter(r=>r?.id===writerId);
  if(matches.length!==1||!isOverviewAttempt(matches[0],projectId,environmentId))return;
  const d=matches[0];
  if(d.guidedReviewHeld!=null&&typeof d.guidedReviewHeld!=="boolean")return;
  return d;
}
