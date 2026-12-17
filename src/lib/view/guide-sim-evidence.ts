/** Planning model only. No providers, logs, actions, timers or generated telemetry. */
import type { Service } from "@/lib/domain/types";

export const TRAFFIC_CASES = [
  { value: "current", label: "Same traffic", factor: 1 },
  { value: "p25", label: "+25%", factor: 1.25 },
  { value: "p50", label: "+50%", factor: 1.5 },
] as const;
export type DeployScenario = "pass" | "timeout";
export type PlanPhase = { name: string; steps: { title: string }[] };
export type DeployOutcome =
  | { status: "unavailable"; reason: string }
  | { status: "hypothetical"; summary: string; steps: { phase: string; count: number; projection: string }[] };

export const scalableService = (service: Service) =>
  service.ownership === "managed" && (service.kind === "web" || service.kind === "worker");

/** A user-selected configuration, not a claim that an alert diagnoses under-provisioning. */
export function suggestScale(services: readonly Service[], selected: string | undefined) {
  const eligible = services.filter(scalableService);
  const service = selected ? eligible.find(s => s.id === selected) : eligible.length === 1 ? eligible[0] : undefined;
  return service && service.replicas < 10 ? {
    serviceId: service.id,
    replicas: Math.max(1, service.replicas + 1),
    serviceName: service.name,
    basis: "draft" as const,
  } : undefined;
}

/** A single verified service measurement window, never a control-plane or load-balancer aggregate. */
export interface ScopedCpu {
  environmentId: string;
  serviceId: string;
  /** Both the telemetry and its replica reference must describe the actually running service. */
  deployedRevisionId: string;
  observedReplicas: number;
  observedAt: number;
  meanPercent: number;
  source: string;
  simulated: boolean;
  stale: boolean;
}

export type CpuProjection =
  | { source: "unavailable"; reason: string }
  | { source: "measured-baseline"; current: number; projected: number; atCapacity: boolean; observedAt: number; providerSource: string; assumption: string };

export function projectCpu(
  scope: { environmentId: string; serviceId: string; deployedRevisionId?: string },
  proposed: number, factor: number, baseline?: ScopedCpu, now = Date.now(),
): CpuProjection {
  if (!baseline || baseline.simulated || baseline.stale || !scope.deployedRevisionId
    || baseline.environmentId !== scope.environmentId || baseline.serviceId !== scope.serviceId
    || baseline.deployedRevisionId !== scope.deployedRevisionId || !baseline.source.trim()
    || !Number.isInteger(baseline.observedReplicas) || baseline.observedReplicas < 1
    || !Number.isFinite(baseline.observedAt) || baseline.observedAt > now || now - baseline.observedAt > 15 * 60_000
    || !Number.isFinite(baseline.meanPercent) || baseline.meanPercent < 0 || baseline.meanPercent > 100
    || !Number.isInteger(proposed) || proposed < 1 || !Number.isFinite(factor) || factor <= 0)
    return { source: "unavailable", reason: "No current, service-scoped CPU measurements are available for this deployment. The cost estimate can still be reviewed." };
  const modeled = baseline.meanPercent * baseline.observedReplicas / proposed * factor;
  return {
    source: "measured-baseline", current: Number(baseline.meanPercent.toFixed(1)),
    projected: Number(Math.min(100, modeled).toFixed(1)), atCapacity: modeled >= 100,
    observedAt: baseline.observedAt, providerSource: baseline.source,
    assumption: "Hypothetical estimate: identical per-replica capacity, linear CPU versus traffic and equal load distribution. No throughput or latency is promised.",
  };
}

export function modelDeployment(phases: readonly PlanPhase[], scenario: DeployScenario, blocked?: string): DeployOutcome {
  if (blocked) return { status: "unavailable", reason: blocked };
  const steps = phases.filter(p => p.steps.length > 0);
  if (!steps.length) return { status: "unavailable", reason: "The provider returned no steps for this draft and target." };
  const verify = steps.findIndex(p => p.name === "Verify");
  if (verify < 0) return { status: "unavailable", reason: "No verification step is included in this provider plan. A health-check outcome cannot be modeled." };
  return {
    status: "hypothetical",
    steps: steps.map((p,i) => ({
      phase: p.name, count: p.steps.length,
      projection: i === verify ? (scenario === "pass" ? "Assumed to pass" : "Assumed to time out")
        : i > verify && scenario === "timeout" ? "Not modeled after timeout" : "Planned",
    })),
    summary: scenario === "pass"
      ? "This scenario assumes the planned verification passes. Serving status and cutover are not verified."
      : "This scenario assumes the planned verification times out. The plan cannot tell whether traffic would change or rollback would succeed.",
  };
}

export function assessScenario(input: {
  subject: "scale" | "first-deploy" | "draft" | "release";
  serviceName: string; dependencies: readonly string[]; approval: boolean; attention: number;
  scenario: DeployScenario; blocked?: string; outcome?: DeployOutcome;
}) {
  if (input.blocked) return "The plan is blocked. Resolve the displayed blocker and read the plan again before staging or deploying.";
  if (input.subject === "scale") return input.dependencies.length
    ? "The draft connects "+input.serviceName+" with "+input.dependencies.join(", ")+". Check the connected services and resources before changing replicas; a larger replica count does not prove better performance."
    : "No direct dependencies are recorded for "+input.serviceName+". Compare the estimate and measure the service before treating scale as a capacity fix.";
  if (input.subject === "release") return input.attention > 0
    ? "Resolve the recorded validation errors on the readiness screen. A simulation does not approve a release."
    : (input.approval ? "This environment requires approval. Review readiness and request approval through the release workflow."
      : "The plan is not a readiness receipt. Review the required checks and release policy before deploying.");
  if (input.outcome?.status !== "hypothetical") return "Only the scoped plan is available. Review the inputs and provider checks without treating this as a deployment.";
  return input.scenario === "timeout"
    ? "Look at the provider checks and release policy. If a real deploy times out, confirm the actual serving revision before changing traffic or attempting recovery."
    : "Review the proposed changes, target and checks. The pass case is a hypothesis, not execution evidence.";
}
