import type { NavigatorRun } from "@/lib/domain/types";
import type { Parsing } from "./llm";

export interface GimbalScope {
  workspaceId: string;
  projectId?: string;
  environmentId?: string;
  serviceId?: string;
  deploymentId?: string;
  alertId?: string;
}

export type AskReply =
  | { kind: "run"; run: NavigatorRun; parsing: Parsing }
  | { kind: "answer"; text: string; basis: "recorded" }
  | { kind: "unavailable"; reason: string };

export function isRecordQuestion(prompt: string, scope: GimbalScope): boolean {
  const question = prompt.trim().replace(/[?!.]+$/, "").toLowerCase();
  if (scope.deploymentId && /^(why (did|was) this deployment (stop|fail|roll(ed)? back)|what changed in this deployment|show this deployment)$/.test(question)) return true;
  if (scope.alertId && /^(why did this alert fire|show this alert)$/.test(question)) return true;
  if (scope.serviceId && /^(show this service|why did it stop|what is this service)$/.test(question)) return true;
  return /^(show (the )?(selected|current) environment|what (is running|is deployed) here|what environment is selected|show (my |the )?open alerts|is this environment healthy)$/.test(question);
}
