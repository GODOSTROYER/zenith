/**
 * Simulation stubs — slice S10 (60 Simulation setup, 61 Simulation canvas,
 * 62 Simulation results), and the canvas "Simulate API scaling" suggestion (05).
 *
 * The cost half is real: every action has a side-effect-free plan mode
 * (`ops.scaleService`, `deploy.plan` → costDeltaUsd). The load half is not:
 * Product A has no request rate or CPU, no traffic presets, no projection model
 * and no outcome scenarios. "Simulation" here is the what-if mode, not the
 * Sandbox provider's `simulated` flag. Affected nodes are a pure selector, and
 * `simulation.run` is client composition of plan calls plus these reads.
 */
import { readStub } from "./define";
import { EXAMPLE_NOW, round, seeded, shiftMinutes } from "./example";
import { exampleRuntime, type SeriesPoint } from "./shared";

export interface SimulationSuggestion {
  /** "Simulate API scaling" */
  label: string;
  serviceId: string;
  change: { kind: "scale"; replicasFrom: number; replicasTo: number };
}

export interface TrafficPreset {
  id: "current" | "p25" | "p50";
  /** "Current", "+25%", "+50%" */
  label: string;
  factor: number;
}

export interface TrafficPresets {
  presets: TrafficPreset[];
  /** today's request rate, null when unknown */
  currentRps: number | null;
  /** measured = a real metrics source; simulated = generated; unavailable = no data ("Traffic level is an assumption") */
  source: "measured" | "simulated" | "unavailable";
}

export interface UtilizationProjection {
  metric: "cpu";
  unit: "%";
  /** "Estimated CPU usage 94% → 71%" */
  current: number | null;
  projected: number | null;
  live: SeriesPoint[] | null;
  projectedSeries: SeriesPoint[] | null;
  /** "Assumes the same traffic, split evenly across four replicas." */
  assumption: string;
  source: "measured" | "simulated" | "unavailable";
}

export type DeployScenario = "pass" | "timeout";

export interface DeployOutcome {
  scenario: DeployScenario;
  steps: { phase: "build" | "deploy" | "verify"; title: string; projected: "done" | "failed" | "skipped" }[];
  /** which revision would serve traffic afterwards */
  liveAfter: "new" | "previous";
  /** "If checks pass — The first version could start serving requests. Nothing has been deployed." */
  summary: string;
}

export type SimulationAssessInput =
  | { kind: "scale"; serviceName: string; cpuFrom: number | null; cpuTo: number | null; dependents: string[] }
  | { kind: "first-deploy" | "draft"; scenario: DeployScenario }
  | { kind: "release"; attentionCount: number };

export interface SimulationAssessment {
  text: string;
  basis: "rules";
}

const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

const suggest = readStub(
  {
    id: "simulation.suggest",
    kind: "read",
    summary:
      "The what-if worth offering for an open alert (\"Simulate API scaling\"): the service and the change to try (scale from N to N+1 replicas for a latency/CPU alert). Deterministic rules over the alert kind and the service's replicas.",
    screens: ["05", "28"],
    replaceWith: "AlertEvent (src/lib/alerts) + Service.replicas; ChangeRehearsal (src/components/spatial/change-rehearsal.tsx)",
    label: "Example suggestion",
  },
  (_environmentId: string, _alertEventId: string, hints: { serviceId: string; serviceName?: string; replicas?: number }): SimulationSuggestion => {
    const name = hints.serviceName ?? "API";
    const from = hints.replicas ?? 3;
    return {
      label: `Simulate ${name.length <= 3 ? name.toUpperCase() : name} scaling`,
      serviceId: hints.serviceId,
      change: { kind: "scale", replicasFrom: from, replicasTo: from + 1 },
    };
  }
);

const trafficPresets = readStub(
  {
    id: "simulation.trafficPresets",
    kind: "read",
    summary:
      "Traffic levels to simulate for a service (current, +25 %, +50 %) and today's request rate with its source — measured from an observability source, simulated, or unavailable (then the level is an assumption and the UI says so).",
    screens: ["60"],
    replaceWith: "src/lib/observability/query.ts (real sources only)",
    label: "Traffic level is an assumption — no request data for this environment",
  },
  (environmentId: string, serviceId: string, hints: { name?: string } = {}): TrafficPresets => ({
    presets: [
      { id: "current", label: "Current", factor: 1 },
      { id: "p25", label: "+25%", factor: 1.25 },
      { id: "p50", label: "+50%", factor: 1.5 },
    ],
    currentRps: exampleRuntime(environmentId, { id: serviceId, name: hints.name ?? serviceId }).rps,
    source: "simulated",
  })
);

const projectUtilization = readStub(
  {
    id: "simulation.projectUtilization",
    kind: "read",
    summary:
      "Project a service's CPU after a replica or traffic change: current and projected utilisation, a live series and a projected series for the chart, the assumption in words, and the source (measured / simulated / unavailable — then hide the chart). First model: load split evenly, CPU × (from / to) × traffic factor.",
    screens: ["62"],
    replaceWith: "none — no CPU in Product A (src/lib/logsim); portable metric cpu.utilization (src/lib/observability/types.ts)",
    label: "Projected from example metrics — no CPU data for this environment",
  },
  (
    input: { environmentId: string; serviceId: string; replicasFrom: number; replicasTo: number; trafficFactor: number },
    hints: { name?: string; now?: string } = {}
  ): UtilizationProjection => {
    const now = hints.now ?? EXAMPLE_NOW;
    const current = exampleRuntime(input.environmentId, { id: input.serviceId, name: hints.name ?? input.serviceId }).cpuPct;
    const projected = Math.min(100, round((current * input.replicasFrom * input.trafficFactor) / Math.max(1, input.replicasTo)));
    const r = seeded("simulation.projectUtilization", input);
    const live: SeriesPoint[] = Array.from({ length: 16 }, (_, i) => ({
      t: shiftMinutes(now, i - 15),
      v: i === 15 ? current : round(current * (0.9 + r.next() * 0.12)),
    }));
    const projectedSeries: SeriesPoint[] = Array.from({ length: 16 }, (_, i) => ({
      t: shiftMinutes(now, i),
      v: i === 0 ? current : i >= 4 ? projected : round(current + ((projected - current) * i) / 4),
    }));
    const word = NUMBER_WORDS[input.replicasTo] ?? String(input.replicasTo);
    const traffic = input.trafficFactor === 1 ? "the same traffic" : `${round((input.trafficFactor - 1) * 100)}% more traffic`;
    return {
      metric: "cpu",
      unit: "%",
      current,
      projected,
      live,
      projectedSeries,
      assumption: `Assumes ${traffic}, split evenly across ${word} replicas.`,
      source: "simulated",
    };
  }
);

const deployOutcome = readStub(
  {
    id: "simulation.deployOutcome",
    kind: "read",
    summary:
      "What a deployment would do under a scenario (checks pass / health check times out), derived from the plan steps without running anything: the Build / Deploy / Verify steps with their projected result, which revision serves traffic afterwards, and one plain summary.",
    screens: ["60", "61", "62"],
    replaceWith: "POST /api/environments/[id]/plan-steps (writes nothing)",
    label: "Scenario — assumes the checks pass or time out",
  },
  (_environmentId: string, scenario: DeployScenario, hints: { firstDeploy?: boolean } = {}): DeployOutcome => {
    const pass = scenario === "pass";
    return {
      scenario,
      steps: [
        { phase: "build", title: "Prepare the release", projected: "done" },
        { phase: "deploy", title: "Start the new revision", projected: "done" },
        { phase: "verify", title: "Check service health", projected: pass ? "done" : "failed" },
      ],
      liveAfter: pass ? "new" : "previous",
      summary: pass
        ? hints.firstDeploy
          ? "The first version could start serving requests. Nothing has been deployed."
          : "The proposed change could replace the live version after health checks pass."
        : hints.firstDeploy
          ? "The health check would time out and nothing would go live. Your draft stays saved."
          : "The health check would time out and the live version would keep serving traffic.",
    };
  }
);

const assess = readStub(
  {
    id: "simulation.assess",
    kind: "read",
    summary:
      "Gimbal's note on a simulation result from deterministic rules (never a model): e.g. after scaling, point at dependents with a fixed size (\"Check database capacity before deploying.\"); for a release with open checks, send the person to readiness.",
    screens: ["62"],
    replaceWith: "none — rules beside the simulation panel",
    label: "Gimbal's note follows example rules",
  },
  (input: SimulationAssessInput): SimulationAssessment => {
    switch (input.kind) {
      case "scale": {
        const db = input.dependents.find((d) => /postgres|sql|database|db/i.test(d)) ?? input.dependents[0];
        return {
          text: `The extra replica should ease CPU load.${db ? ` Check ${/postgres|sql|db/i.test(db) ? "database" : db} capacity before deploying.` : ""}`,
          basis: "rules",
        };
      }
      case "release":
        return {
          text:
            input.attentionCount > 0
              ? "Resolve outstanding checks on the readiness screen. Revisit the estimate if you edit the draft."
              : "Every check passes. Review the estimate before you deploy.",
          basis: "rules",
        };
      default:
        return {
          text:
            input.kind === "first-deploy"
              ? "Confirm your source and hosting settings before starting the first deployment."
              : "Check the services that depend on this change before deploying.",
          basis: "rules",
        };
    }
  }
);

export const simulation = { suggest, trafficPresets, projectUtilization, deployOutcome, assess } as const;
