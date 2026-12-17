"use client";
import { api } from "@/lib/client/api";
import type { ActionPlan } from "@/lib/actions/core";
import type { Subject } from "@/lib/view/guide-sim-model";
import { assessScenario, modelDeployment, projectCpu, type CpuProjection, type DeployOutcome, type DeployScenario, type PlanPhase } from "@/lib/view/guide-sim-evidence";

export interface SimulationInput {
  subject: Subject; projectId: string; envId: string; serviceId?: string;
  serviceName: string; from: number; to: number; factor: number;
  scenario: DeployScenario; neighbors: string[]; attention: number;
  draftHash?: string; deployedRevisionId?: string;
}
export interface SimulationReport {
  plan: ActionPlan; projection?: CpuProjection; outcome?: DeployOutcome;
  note: string; phases: string[]; providerBlock?: string;
}

export function scalingPreviewBinding(envId: string, draftHash?: string, deployedRevisionId?: string) {
  return draftHash && envId ? { environmentId: envId, draftHash, deployedRevisionId: deployedRevisionId ?? null } : undefined;
}

export async function preview(input: SimulationInput, signal: AbortSignal): Promise<ActionPlan> {
  const scale = input.subject === "scale";
  if (scale && !input.serviceId) throw new Error("Select a service to simulate scaling.");
  const scope = { projectId: input.projectId, environmentId: input.envId };
  return (await api<{ plan: ActionPlan }>("/api/actions/" + (scale ? "ops.scaleService" : "deploy.plan"), {
    method: "POST", signal, body: JSON.stringify({ mode: "plan", scope,
      input: scale
        ? { ...scope, serviceId: input.serviceId, replicas: input.to, previewBinding: scalingPreviewBinding(input.envId,input.draftHash,input.deployedRevisionId) }
        : { ...scope, expectedDraftHash: input.draftHash,
          ...(input.draftHash ? { expectedDeployedRevisionId: input.deployedRevisionId ?? null } : {}) } }),
  })).plan;
}

export async function runSimulation(input: SimulationInput, signal: AbortSignal, progress: (value:number)=>void): Promise<SimulationReport> {
  const plan = await preview(input,signal);
  signal.throwIfAborted();
  progress(1);
  const facts = { subject: input.subject, serviceName: input.serviceName, approval: plan.requiresApproval,
    dependencies: input.neighbors, attention: input.attention, scenario: input.scenario };
  if (plan.blocked) {
    progress(2);
    return { plan, phases: [], note: assessScenario({ ...facts, blocked: plan.blocked }) };
  }
  if (input.subject === "scale") {
    // Product A has no authoritative service/traffic telemetry binding. The
    // control plane's fabric does not authorize looking up a service by name.
    const projection = projectCpu(
      { environmentId: input.envId, serviceId: input.serviceId!, deployedRevisionId: input.deployedRevisionId },
      input.to, input.factor
    );
    progress(2);
    return { plan, projection, phases: [], note: assessScenario(facts) };
  }
  const provider = await api<{ phases?: PlanPhase[]; blocked?: string }>("/api/environments/"+encodeURIComponent(input.envId)+"/plan-steps", {
    method: "POST", signal, body: JSON.stringify({ revisionSource: "working", expectedDraftHash: input.draftHash,
      ...(input.draftHash ? { expectedDeployedRevisionId: input.deployedRevisionId ?? null } : {}) }),
  });
  signal.throwIfAborted();
  const outcome = modelDeployment(provider.phases ?? [], input.scenario, provider.blocked);
  progress(2);
  return { plan, outcome, phases: provider.phases?.map(p => p.name) ?? [], providerBlock: provider.blocked,
    note: assessScenario({ ...facts, outcome, blocked: provider.blocked }) };
}
