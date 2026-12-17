/**
 * Health checks panel (screen 40) — pure helpers.
 *
 * Reads:
 *   - `Service.healthPath` (the only stored health-check setting; edited by
 *     `system.updateService { serviceId, healthPath }`), `Service.kind`,
 *     `Service.port`, `Service.ownership`
 *   - `serviceStatus()` (this folder) over `GET /api/health/[envId]` — the log
 *     simulator: always `simulated`, no HTTP status code, optional `latencyMs`
 *   - the environment's changeset item for the service (a path saved but not deployed)
 *   - the `healthChecks.*` stubs (`src/lib/stubs/health-checks.ts`) for every
 *     other setting, and for the example check run
 *
 * What providers do without a path: AWS and the sandbox probe "/", GCP falls
 * back to a TCP startup probe (emitters.ts:977, cloud-run-service.ts:127).
 */
import type { ChangeItem, Resource, Service } from "@/lib/domain/types";
import { roleReaches, type WorkspaceRole } from "@/lib/domain/roles";
import type { ServiceHealthLike, ServiceStatusView } from "./service-status";

/* --------------------------------- target --------------------------------- */

export type HealthTarget =
  | { kind: "missing"; id: string | undefined }
  | { kind: "resource"; resource: Pick<Resource, "id" | "name" | "kind"> }
  | { kind: "linked"; service: Service }
  | { kind: "no_http"; service: Service }
  | { kind: "service"; service: Service };

/**
 * What the `service` param points at, and whether a health check can apply.
 * Health checks are HTTP probes: a service that serves nothing over HTTP (a
 * worker or cron job without a port) has nothing to probe.
 */
export function healthTarget(
  manifest: { services: readonly Service[]; resources: readonly Pick<Resource, "id" | "name" | "kind">[] },
  id: string | undefined
): HealthTarget {
  if (!id) return { kind: "missing", id };
  const service = manifest.services.find((s) => s.id === id);
  if (!service) {
    const resource = manifest.resources.find((r) => r.id === id);
    return resource ? { kind: "resource", resource } : { kind: "missing", id };
  }
  if (service.ownership === "referenced" || service.ownership === "external") return { kind: "linked", service };
  if (service.kind === "cron" || service.kind !== "web" && service.port === undefined) return { kind: "no_http", service };
  return { kind: "service", service };
}

/** The empty-state copy for every target that is not a checkable service. */
export function healthTargetNotice(target: Exclude<HealthTarget, { kind: "service" }>): { title: string; body: string } {
  switch (target.kind) {
    case "missing":
      return target.id
        ? { title: "Service not found", body: "This service isn't in the project any more. It may have been removed or renamed." }
        : { title: "No service selected", body: "Health checks belong to one service. Pick a service on the canvas, then open its health checks." };
    case "resource":
      return {
        title: `${target.resource.name} has no health checks`,
        body: "Databases and other resources don't serve an HTTP path, so there is nothing for Zenith to request. Their status comes from the provider.",
      };
    case "linked":
      return {
        title: `${target.service.name} is linked, not deployed by Zenith`,
        body: "Zenith doesn't run this service, so it doesn't check it. Health checks belong to whoever deploys it.",
      };
    case "no_http":
      return {
        title: `${target.service.name} doesn't serve HTTP`,
        body: "Health checks request a path over HTTP. Workers and scheduled jobs without a port have nothing to request — the provider restarts them when they exit.",
      };
  }
}

/* ---------------------------------- path ---------------------------------- */

/** Shown when `healthPath` is unset: what the providers fall back to. */
export const DEFAULT_PROBE_NOTE = "Not set — providers request / (Google Cloud checks the port instead)";

export type HealthPathCheck = { ok: true; value: string } | { ok: false; error: string };

/** Validate a typed path. The action accepts any string, so the panel holds the line. */
export function checkHealthPath(raw: string): HealthPathCheck {
  const value = raw.trim();
  if (!value) return { ok: false, error: "Enter a path, such as /health. Health checks can't be switched off yet." };
  if (!value.startsWith("/")) return { ok: false, error: "Start the path with /, such as /health." };
  if (/\s/.test(value)) return { ok: false, error: "A path can't contain spaces." };
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value) || value.startsWith("//"))
    return { ok: false, error: "Enter only the path, not a full address." };
  if (value.length > 200) return { ok: false, error: "Keep the path under 200 characters." };
  return { ok: true, value };
}

/** True when `draft` is a valid path that differs from what the service stores. */
export function healthPathChanged(stored: string | undefined, draft: string): boolean {
  const check = checkHealthPath(draft);
  return check.ok && check.value !== (stored ?? "");
}

/** The input for `system.updateService` — only the path; nothing else on this screen is stored. */
export function healthPathUpdateInput(serviceId: string, draft: string): { serviceId: string; healthPath: string } {
  const check = checkHealthPath(draft);
  return { serviceId, healthPath: check.ok ? check.value : draft };
}

/**
 * The path saved in the working copy but not yet in this environment: the
 * changeset's `update` item for the service with a `healthPath` field.
 */
export function pendingHealthPath(
  items: readonly Pick<ChangeItem, "op" | "nodeId" | "fields">[] | undefined,
  serviceId: string
): { before: string | undefined; after: string | undefined } | null {
  const item = items?.find((i) => i.nodeId === serviceId && i.op === "update");
  const field = item?.fields?.find((f) => f.field === "healthPath");
  if (!field) return null;
  const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
  return { before: str(field.before), after: str(field.after) };
}

/* ------------------------------ edit access ------------------------------- */

export interface HealthEditAccess {
  canEdit: boolean;
  /** why the edit controls are disabled */
  reason?: string;
}

/** Updating a service needs the editor (Developer) role; `null` is demo / signed out. */
export function healthEditAccess(role: WorkspaceRole | null | undefined): HealthEditAccess {
  if (roleReaches(role, "editor")) return { canEdit: true };
  return {
    canEdit: false,
    reason: "Viewers can see health checks but not change them. Ask a workspace admin or developer.",
  };
}

/* ------------------------------ status card ------------------------------- */

export type HealthTone = "ok" | "warn" | "err" | "idle" | "info";

export interface HealthStatusCard {
  /** D6 status word */
  title: string;
  tone: HealthTone;
  /** second line: latency / replicas / why nothing is known */
  detail: string;
  /** true when it comes from the log simulator — the card must say "Simulated" */
  simulated: boolean;
}

/**
 * The status card at the top of 40. The design's "Healthy · HTTP 200 in 96 ms"
 * becomes the D6 word plus what the simulator really reports: a latency and
 * replica counts. There is no HTTP status code anywhere, so none is shown.
 */
export function healthStatusCard(input: {
  status: ServiceStatusView;
  health: Pick<ServiceHealthLike, "latencyMs"> | undefined;
  environmentName: string;
  serviceName: string;
}): HealthStatusCard {
  const { status, health, environmentName, serviceName } = input;
  const tone: HealthTone = status.tone;
  switch (status.state) {
    case "not_deployed":
      return { title: "Not deployed", tone, simulated: false, detail: `Nothing runs in ${environmentName} yet. Checks start with the first deploy.` };
    case "planned":
      return { title: "Planned", tone, simulated: false, detail: `${serviceName} isn't in ${environmentName} yet. Checks start once it's deployed.` };
    case "linked":
      return { title: "Linked", tone, simulated: false, detail: "Zenith doesn't deploy this service, so it doesn't check it." };
    default:
      break;
  }
  if (status.label === "Deployed")
    return { title: "Deployed", tone: "idle", simulated: false, detail: "No health answer for this service yet." };
  const parts: string[] = [];
  if (status.state === "online" && health?.latencyMs !== undefined) parts.push(`Responded in ${Math.round(health.latencyMs)} ms`);
  if (status.state !== "online" && status.reason) parts.push(status.reason);
  if (status.replicas) parts.push(status.replicas);
  if (status.state === "crashed" && parts.length === 0) parts.push("No replica is ready.");
  return { title: status.label, tone, simulated: status.simulated, detail: parts.join(" · ") || "Responding." };
}

/* -------------------------------- formatting ------------------------------- */

/** "15 s", "2 min" — the design writes seconds with a thin space. */
export function formatSeconds(sec: number): string {
  if (sec >= 120 && sec % 60 === 0) return `${sec / 60} min`;
  return `${sec} s`;
}

/** "3 in a row" */
export const formatThreshold = (n: number): string => `${n} in a row`;

/* ------------------------------- example run ------------------------------ */

export type HealthRunStepState = "done" | "active" | "pending" | "failed" | "skipped";

/** Stub step status → kit `Step` state. */
export function runStepState(status: "done" | "running" | "pending" | "failed" | "skipped"): HealthRunStepState {
  return status === "running" ? "active" : status;
}

/** The run view's heading for the run's overall status. */
export function runHeading(status: "running" | "passed" | "failed" | "cancelled"): { title: string; tone: HealthTone | "running" } {
  switch (status) {
    case "running":
      return { title: "Starting", tone: "running" };
    case "passed":
      return { title: "Passed", tone: "ok" };
    case "failed":
      return { title: "Failed", tone: "err" };
    case "cancelled":
      return { title: "Cancelled", tone: "idle" };
  }
}
