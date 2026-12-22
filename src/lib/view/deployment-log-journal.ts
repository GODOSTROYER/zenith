import type { DeploymentStatus, StepStatus } from "@/lib/domain/types";

export type DeploymentLogView = "deployment" | "build";
export type DeploymentLogOrigin = "workflow-journal" | "engine-journal";

export interface DeploymentJournalLine {
  seq: number;
  ts: string;
  stepId: string;
  stream: "info" | "provider";
  line: string;
  /** Association with a single structured failed step, not a log-line severity. */
  fromFailedStep?:true;
}

export const DEPLOYMENT_LOG_LIMIT = 100;

export interface DeploymentLogSnapshot {
  deploymentId: string;
  view: DeploymentLogView;
  origin: DeploymentLogOrigin;
  providerOutput: "not-collected";
  runStatus: DeploymentStatus;
  buildStep: StepStatus | null;
  /** Older lines, or local journal bytes outside the bounded read, may be missing. */
  limited: boolean;
  lines: DeploymentJournalLine[];
  /** Present on the scoped V3 recorded-journal API. */
  scope?:JournalScope;checkedAt?:string;partial?:boolean;cursor?:string;nextCursor?:string;
}

export type JournalScope = {
  workspaceId:string;principalId:string;role:"viewer"|"editor"|"admin";
  projectId:string;environmentId:string;deploymentId:string;revisionId:string;
};
export interface JournalWindow extends DeploymentLogSnapshot {
  scope:JournalScope;checkedAt:string;partial:boolean;cursor?:string;nextCursor?:string;
}
export const JOURNAL_LOADED_LIMIT=300;
export const journalId=(x:unknown):x is string=>typeof x==="string"&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(x);
export const journalCursor=(x:unknown):x is string=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,512}$/.test(x);
export const journalScopeKeys=["workspaceId","principalId","role","projectId","environmentId","deploymentId","revisionId"] as const;
export function sameJournalScope(want:JournalScope,got?:Partial<JournalScope>):boolean{return !!got&&journalScopeKeys.every(k=>got[k]===want[k]);}
