/** Bound, deterministic reads alongside (not in place of) the existing typed-action planner. */
import { db } from "@/lib/db/store";
import type { AlertEvent, Deployment, Environment, Project, Service } from "@/lib/domain/types";
import { ApiError } from "@/lib/server/context";
import { isRecordQuestion, type AskReply, type GimbalScope } from "./ask-types";

export interface BoundGimbal {
  project: Project;
  environment?: Environment;
  service?: Service;
  deployment?: Deployment;
  alert?: AlertEvent;
}

export function resolveGimbalScope(wire: GimbalScope, selectedWorkspaceId: string): BoundGimbal | undefined {
  const missing = () => new ApiError("The requested Gimbal context was not found in the selected project and environment.", 404, {
    fix: "Open Gimbal from the project or record you meant to inspect.",
  });
  if (wire.workspaceId !== selectedWorkspaceId) throw missing();
  if (!wire.projectId) {
    if (wire.environmentId || wire.serviceId || wire.deploymentId || wire.alertId) throw missing();
    return undefined;
  }
  const d = db();
  const project = d.projects.find(p => p.id === wire.projectId && p.workspaceId === selectedWorkspaceId);
  if (!project) throw missing();
  const deployment = wire.deploymentId && d.deployments.find(p => p.id === wire.deploymentId && p.projectId === project.id) || undefined;
  const alert = wire.alertId && d.alertEvents.find(p => p.id === wire.alertId && p.projectId === project.id) || undefined;
  if (wire.deploymentId && !deployment || wire.alertId && !alert) throw missing();
  const envId = wire.environmentId ?? deployment?.environmentId ?? alert?.environmentId;
  const environment = envId ? d.environments.find(e => e.id === envId && e.projectId === project.id) : undefined;
  if (envId && !environment || deployment && deployment.environmentId !== envId || alert && alert.environmentId !== envId) throw missing();
  const service = wire.serviceId ? project.workingManifest.services.find(s => s.id === wire.serviceId) : undefined;
  if (wire.serviceId && !service) throw missing();
  return { project, environment, service, deployment, alert };
}

const answer = (value: string): AskReply => ({ kind: "answer", basis: "recorded", text: value });

export function answerFromRecords(prompt: string, requested: GimbalScope, bound: BoundGimbal): AskReply | undefined {
  if (!isRecordQuestion(prompt, requested)) return undefined;
  // Exact preference for the record requested by the question, not merely the
  // first ID supplied in a URL. Avoid echoing free-form alert/proxy/model text.
  const p = prompt.toLowerCase();
  const env = bound.environment;
  if (p.includes("this deployment") && bound.deployment) {
    const d = bound.deployment;
    const stopped = d.steps.find(s => s.status === "failed");
    const planned = d.steps.length;
    const finished = d.steps.filter(s => s.status === "done").length;
    return answer("Recorded deployment in " + (env?.name ?? "this environment") + ": " + d.status.replaceAll("_", " ")
      + ". " + finished + " of " + planned + " recorded steps finished."
      + (stopped ? " First failed phase: " + stopped.phase + "." : "")
      + " Open the deployment trace to inspect the precise step and available evidence.");
  }
  if (p.includes("this alert") && bound.alert) {
    const a = bound.alert;
    const rule = db().alertRules.find(r => r.id === a.ruleId && r.projectId === a.projectId && r.environmentId === a.environmentId);
    return answer((a.resolvedAt ? "Resolved" : "Open") + " " + a.severity + "-severity alert in " + (env?.name ?? "this environment")
      + (rule ? ": " + rule.kind.replaceAll("_", " ") : "") + "."
      + (a.simulated ? " The underlying signal is simulated or estimated, not measured." : " Check the recorded event details before attributing cause."));
  }
  if (bound.service && /this service|did it stop/.test(p))
    return answer(bound.service.name + " is a " + bound.service.kind + " service with " + bound.service.replicas + " replicas in the working draft."
      + " That is the configuration, not live health or a diagnosis. Open the deployment trace and environment logs for evidence.");
  if (!env) return { kind: "unavailable", reason: "Choose an environment before asking about its deployment or alerts." };
  if (/healthy|open alerts/.test(p)) {
    const count = db().alertEvents.filter(a => a.projectId === bound.project.id && a.environmentId === env.id && !a.resolvedAt).length;
    return answer(env.name + " has " + count + " recorded open " + (count === 1 ? "alert" : "alerts")
      + ". The absence of recorded alerts does not establish healthy services; measured health is not available here.");
  }
  const revision = env.deployedRevisionId
    ? db().revisions.find(r => r.id === env.deployedRevisionId && r.projectId === bound.project.id) : undefined;
  return answer("Selected environment: " + env.name + ". " + (revision
    ? "Zenith records revision r" + revision.number + " as deployed."
    : env.deployedRevisionId ? "The recorded revision details are unavailable." : "No deployed revision is recorded.")
    + " This is recorded state, not independent runtime verification.");
}
