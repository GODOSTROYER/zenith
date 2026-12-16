/**
 * Alert stubs — slice S5 (27 Alerts and health: "Alert thresholds").
 *
 * Alert rules, events, acknowledgement and recent alerts are real
 * (`src/lib/alerts`, `/api/projects/[id]/alerts`). The kinds are not: only
 * health_degraded, deploy_failed, budget_exceeded and replicas_below exist.
 * Latency, CPU and error-rate rules need new `AlertKind`s and a metrics source
 * to evaluate against.
 */
import { readStub, writeStub } from "./define";

export type MetricAlertKind = "latency_p95_above" | "cpu_above" | "error_rate_above";

export interface MetricAlertThreshold {
  kind: MetricAlertKind;
  /** "API response time", "CPU usage", "Failed requests" */
  label: string;
  threshold: number;
  unit: "ms" | "%";
  /** service the rule watches; absent = every service */
  serviceId?: string;
  enabled: boolean;
  /** false until a metrics source exists: the rule row says "Not evaluated — no metrics source" */
  evaluated: boolean;
}

const thresholds = readStub(
  {
    id: "alerts.thresholds",
    kind: "read",
    summary:
      "Metric alert rules for an environment — p95 response time above N ms, CPU above N %, failed requests above N % — with the service they watch, on/off, and whether they can be evaluated (a metrics source exists). Needs new AlertKind values in ALERT_KINDS and an evaluator over metrics.current.",
    screens: ["27"],
    replaceWith: "src/lib/alerts/index.ts (AlertKind, ALERT_KINDS specs, evaluator); GET /api/projects/[id]/alerts",
    label: "Example thresholds — these alerts aren't evaluated yet",
  },
  (_projectId: string, _environmentId: string, hints: { serviceId?: string } = {}): MetricAlertThreshold[] => {
    const scope = hints.serviceId ? { serviceId: hints.serviceId } : {};
    return [
      { kind: "latency_p95_above", label: "API response time", threshold: 1000, unit: "ms", ...scope, enabled: true, evaluated: false },
      { kind: "cpu_above", label: "CPU usage", threshold: 85, unit: "%", ...scope, enabled: true, evaluated: false },
      { kind: "error_rate_above", label: "Failed requests", threshold: 2, unit: "%", ...scope, enabled: true, evaluated: false },
    ];
  }
);

const setThreshold = writeStub<
  [projectId: string, environmentId: string, input: { kind: MetricAlertKind; threshold: number; serviceId?: string; enabled: boolean }]
>({
  id: "alerts.setThreshold",
  kind: "write",
  summary:
    "Create or update a metric alert rule (latency, CPU, error rate) through alerts.createRule / alerts.updateRule once the new kinds exist.",
  screens: ["27"],
  replaceWith: "alerts.createRule / alerts.updateRule actions + alert-dialogs.tsx",
  label: "Latency, CPU and error alerts aren't available yet",
});

export const alerts = { thresholds, setThreshold } as const;
