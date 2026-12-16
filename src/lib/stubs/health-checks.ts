/**
 * Health-check stubs — slice S7 (40 Health checks).
 *
 * Only the path is a manifest field (`Service.healthPath`, edited by
 * `system.updateService`; it cannot be cleared yet). Expected status, interval,
 * timeout, grace period and failure threshold are hardcoded per provider
 * (AWS 30 s / 3, GCP 30 s / 5 s / 3). There is no on-demand check run.
 */
import { readStub, writeStub } from "./define";
import { EXAMPLE_NOW, minutesAgo } from "./example";
import type { ProgressStep } from "./shared";

export interface HealthCheckSettings {
  serviceId: string;
  enabled: boolean;
  /** "/health" (real: Service.healthPath) */
  path: string;
  expectStatus: number;
  intervalSec: number;
  timeoutSec: number;
  /** startup grace period before checks count */
  graceSec: number;
  /** "Stop after 3 in a row" */
  failureThreshold: number;
  /** provider_default = the values are the provider's fixed defaults, not stored settings */
  source: "provider_default" | "manifest";
  /** last result ("Healthy · HTTP 200 in 96 ms") */
  lastResult?: { healthy: boolean; httpStatus?: number; latencyMs: number; at: string; simulated: boolean };
}

export type HealthCheckStepKey = "build_ready" | "waiting" | "verify";

export interface HealthCheckRun {
  runId: string;
  serviceId: string;
  status: "running" | "passed" | "failed" | "cancelled";
  /** Build ready → Waiting for a response /health → Verify the response 200 (40 state 2) */
  steps: ProgressStep<HealthCheckStepKey>[];
  timeoutSec: number;
  graceSec: number;
  simulated: boolean;
}

export interface HealthCheckInput {
  enabled: boolean;
  path: string;
  expectStatus: number;
  intervalSec: number;
  timeoutSec: number;
  graceSec: number;
  failureThreshold: number;
}

const settings = readStub(
  {
    id: "healthChecks.settings",
    kind: "read",
    summary:
      "A service's health-check settings — path, expected status, interval, timeout, startup grace, failure threshold, on/off — and the last result with HTTP status and latency. Needs a manifest block `health?: { path, expectStatus, intervalSec, timeoutSec, graceSec, failureThreshold }` honoured by every provider emitter; today only `healthPath` exists and the rest are provider defaults.",
    screens: ["40"],
    replaceWith: "Service.healthPath (src/lib/domain/types.ts); provider emitters (AWS interval 30 / threshold 3, GCP period 30 / timeout 5)",
    label: "Provider defaults — health-check timing isn't configurable yet",
  },
  (_projectId: string, serviceId: string, hints: { healthPath?: string; now?: string } = {}): HealthCheckSettings => ({
    serviceId,
    enabled: true,
    path: hints.healthPath ?? "/health",
    expectStatus: 200,
    intervalSec: 15,
    timeoutSec: 5,
    graceSec: 30,
    failureThreshold: 3,
    source: "provider_default",
    lastResult: { healthy: true, httpStatus: 200, latencyMs: 96, at: minutesAgo(hints.now ?? EXAMPLE_NOW, 1), simulated: true },
  })
);

const saveSettings = writeStub<[projectId: string, serviceId: string, input: HealthCheckInput]>({
  id: "healthChecks.saveSettings",
  kind: "write",
  summary:
    "Save health-check settings on a service (manifest `health` block) through system.updateService; `enabled: false` clears the path (UpdateService must accept `healthPath: null`). Takes effect on the next deploy.",
  screens: ["40"],
  replaceWith: "system.updateService { healthPath } (src/lib/actions/defs/system/services.ts)",
  label: "Only the health-check path can be saved today",
});

const runCheck = writeStub<[environmentId: string, serviceId: string]>({
  id: "healthChecks.runCheck",
  kind: "write",
  summary: "Run the service's health check once against the running revision (or a starting one) and return { runId } to follow with healthChecks.run.",
  screens: ["40"],
  replaceWith: "none",
  label: "Running a health check on demand isn't available yet",
});

const run = readStub(
  {
    id: "healthChecks.run",
    kind: "read",
    summary: "Progress of one on-demand health check: Build ready → Waiting for a response → Verify the response, with overall status and the timeout and grace in force.",
    screens: ["40"],
    replaceWith: "none",
    label: "Example check progress",
  },
  (_environmentId: string, runId: string, hints: { serviceId?: string; path?: string } = {}): HealthCheckRun => ({
    runId,
    serviceId: hints.serviceId ?? "",
    status: "running",
    steps: [
      { key: "build_ready", label: "Build ready", detail: "The service has started.", status: "done" },
      { key: "waiting", label: "Waiting for a response", detail: hints.path ?? "/health", status: "running" },
      { key: "verify", label: "Verify the response", detail: "200", status: "pending" },
    ],
    timeoutSec: 5,
    graceSec: 30,
    simulated: true,
  })
);

const cancelRun = writeStub<[environmentId: string, runId: string]>({
  id: "healthChecks.cancelRun",
  kind: "write",
  summary: "Stop an on-demand health check that has not finished.",
  screens: ["40"],
  replaceWith: "none",
  label: "Cancelling a health check isn't available yet",
});

export const healthChecks = { settings, saveSettings, runCheck, run, cancelRun } as const;
