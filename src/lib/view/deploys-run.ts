/**
 * What the deployment page (`/p/[slug]/deploys/[deploymentId]`) shows for one
 * deployment, as pure functions the page and its tests share.
 *
 * - `chooseDeploymentView` — which layout: the live run (15), the compact
 *   restore run (38 state 2), the approval card, the result (16), the stopped
 *   page (16b), a build failure (36), rolled back, or the details layout (50).
 * - `isRollbackDeployment` — `rollbackOf` when the payload carries it, else the
 *   engine's "Roll back to rN" change summary.
 * - `releaseAddress` — the address the run and result pages show: a `url`
 *   output's reported host, else a declared route. Those are not verified public links.
 *   The only actionable address is an explicitly local, deployment-scoped rehearsal preview.
 * - `stopReason` — the one-line wording of a stop, derived from status, the
 *   failed phase and the error text; the raw text stays available.
 * - `gateControl` — role gating with the sentence a disabled control shows.
 *
 * Reads `Deployment` (`status`, `steps`, `changeSummary`, `outputs`, `error`),
 * `Route.host`, the caller's workspace role. No React.
 */
import type { Deployment, DeploymentStep, Output } from "@/lib/domain/types";
import { roleReaches, type WorkspaceRole } from "@/lib/domain/roles";
import { deployPhases, type DeployPhaseKey } from "./deploy-phases";
import type { ManifestGraph } from "./manifest-shape";

export type DeploymentViewKind =
  | "run"
  | "compact"
  | "approval"
  | "result"
  | "stopped"
  | "build-failed"
  | "rolled-back"
  | "details";

const TERMINAL = new Set<Deployment["status"]>(["succeeded", "failed", "rolled_back", "cancelled"]);

export const isTerminalStatus = (status: Deployment["status"]): boolean => TERMINAL.has(status);

/** A deployment the engine started to put an earlier revision back. */
export function isRollbackDeployment(d: Pick<Deployment, "changeSummary"> & { rollbackOf?: string }): boolean {
  return Boolean(d.rollbackOf) || /^roll(ing)? back to\b/i.test(d.changeSummary ?? "");
}

/**
 * The layout for a deployment. `view` is the `?view=` param: `details` asks
 * for the details layout (50) of a finished deployment.
 */
export function chooseDeploymentView(
  d: Pick<Deployment, "status" | "steps" | "changeSummary"> & { rollbackOf?: string },
  opts: { view?: string | null } = {}
): DeploymentViewKind {
  if (opts.view === "details" && isTerminalStatus(d.status)) return "details";
  switch (d.status) {
    case "awaiting_approval":
      return "approval";
    case "planning":
    case "applying":
    case "verifying":
    case "rolling_back":
      return isRollbackDeployment(d) ? "compact" : "run";
    case "succeeded":
      return "result";
    case "rolled_back":
      return "rolled-back";
    case "cancelled":
      return "stopped";
    case "failed": {
      const failed = deployPhases(d).find((p) => p.state === "failed");
      return failed?.key === "build" ? "build-failed" : "stopped";
    }
  }
}

/* --------------------------------- address -------------------------------- */

export interface ReleaseAddress {
  /** bare host for display: "web--staging.atlas.zenith.app" */
  host: string;
  /** Optional same-origin rehearsal preview; never inferred from a hostname or external URL. */
  previewHref?: string;
  /** true when the provider said nothing real answers there */
  simulated: boolean;
  source: "output" | "route";
}

const stripScheme = (v: string) => v.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/\/$/, "");

/** The pretty part of an output label: "web — https://web.app" → "web.app". */
function prettyOf(output: Output): string {
  const tail = output.label.includes(" — ") ? output.label.slice(output.label.indexOf(" — ") + 3) : output.value;
  return stripScheme(tail);
}

/**
 * The address a run or a result shows. A `url` output wins (what this
 * environment serves); then a `hostname` output; then the manifest's first
 * route host. `envSimulated` covers a route host on a provider that serves
 * nothing real (the Sandbox) — an unknown provider leaves it unlabelled only
 * when the output itself said it is real.
 */
export function releaseAddress(
  outputs: readonly Output[],
  manifest?: Pick<ManifestGraph, "routes"> | null,
  envSimulated?: boolean,
  deploymentId?: string
): ReleaseAddress | null {
  const url = outputs.find((o) => o.kind === "url") ?? outputs.find((o) => o.kind === "hostname");
  if (url) {
    const host = prettyOf(url);
    const simulated = url.simulated ?? envSimulated ?? false;
    // Same-origin preview owned by this run and service only. Never treat application output as a link.
    const segment = /^[a-zA-Z0-9_-]+$/;
    const preview = deploymentId && segment.test(deploymentId) && url.targetId && segment.test(url.targetId)
      ? `/preview/${deploymentId}/${url.targetId}` : undefined;
    return {
      host,
      ...(simulated && url.kind === "url" && preview && url.value === preview ? { previewHref: preview } : {}),
      simulated,
      source: "output",
    };
  }
  const route = manifest?.routes?.[0];
  if (!route) return null;
  return {
    host: route.host,
    simulated: envSimulated ?? false,
    source: "route",
  };
}

/* ---------------------------------- stop ---------------------------------- */

export interface StopReason {
  /** the step row's state word: "Timed out" | "Failed" | "Cancelled" */
  label: string;
  /** "didn't respond in time" — completes "Revision 3 …" */
  clause: string;
  /** one short line under the failed step: "The new version didn't respond." */
  detail: string;
  phase?: DeployPhaseKey;
  step?: DeploymentStep;
  /** the raw error text, for the Details disclosure */
  raw?: string;
}

const TIMEOUT = /time(d)?[\s-]?out|timeout|deadline|didn'?t respond|ETIMEDOUT/i;

export function stopReason(d: Pick<Deployment, "status" | "steps" | "error">): StopReason {
  const failed = deployPhases(d).find((p) => p.state === "failed");
  const raw = d.error ?? failed?.failedStep?.error;
  const base = { ...(failed ? { phase: failed.key, step: failed.failedStep } : {}), ...(raw ? { raw } : {}) };
  if (d.status === "cancelled") {
    return { label: "Cancelled", clause: "was cancelled", detail: "Stopped on request.", ...base };
  }
  const timedOut = raw ? TIMEOUT.test(raw) : false;
  switch (failed?.key) {
    case "build":
      return { label: timedOut ? "Timed out" : "Failed", clause: "didn't build", detail: "The build didn't finish.", ...base };
    case "deploy":
      return timedOut
        ? { label: "Timed out", clause: "didn't start in time", detail: "The new version didn't start in time.", ...base }
        : { label: "Failed", clause: "didn't start", detail: "The new version didn't start.", ...base };
    case "verify":
      return timedOut
        ? { label: "Timed out", clause: "didn't respond in time", detail: "The new version didn't respond.", ...base }
        : { label: "Failed", clause: "didn't pass its health checks", detail: "A health check failed.", ...base };
    default:
      return { label: "Failed", clause: "didn't finish deploying", detail: "The deployment stopped.", ...base };
  }
}

/**
 * The service a failed step targets, when it targets one — where "Fix health
 * check →" leads (the inspector's Configuration tab).
 */
export function failedServiceId(
  step: Pick<DeploymentStep, "targetId"> | undefined,
  manifest: Pick<ManifestGraph, "services"> | null | undefined
): string | undefined {
  const id = step?.targetId;
  if (!id || !manifest) return undefined;
  return manifest.services.some((s) => s.id === id) ? id : undefined;
}

/* --------------------------------- gating --------------------------------- */

export interface ControlGate {
  allowed: boolean;
  /** the disabled control's explanation; undefined when allowed */
  reason?: string;
}

/**
 * Whether the caller's role reaches the action's role. An unknown role
 * (demo mode, bootstrap not loaded) is allowed — the server decides.
 */
export function gateControl(
  have: WorkspaceRole | null | undefined,
  need: WorkspaceRole,
  what: string
): ControlGate {
  if (roleReaches(have, need)) return { allowed: true };
  return {
    allowed: false,
    reason: `${what} needs the ${need} role and you are ${have} in this workspace. Ask a workspace admin to raise your role in Settings → Members.`,
  };
}

/* -------------------------------- durations ------------------------------- */

/** The design's short durations: "4s", "19s", "1m 05s". */
export function shortDuration(ms: number | undefined): string | undefined {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return undefined;
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${String(s % 60).padStart(2, "0")}s`;
}

/** Wall-clock of the whole run: first step start to last step end (or the record's own times). */
export function runDurationMs(d: Pick<Deployment, "steps" | "startedAt" | "endedAt">): number | undefined {
  const t = (iso?: string) => (iso ? new Date(iso).getTime() : NaN);
  const starts = d.steps.map((s) => t(s.startedAt)).filter(Number.isFinite);
  const ends = d.steps.map((s) => t(s.endedAt)).filter(Number.isFinite);
  const start = Number.isFinite(t(d.startedAt)) ? t(d.startedAt) : starts.length ? Math.min(...starts) : NaN;
  const end = Number.isFinite(t(d.endedAt)) ? t(d.endedAt) : ends.length ? Math.max(...ends) : NaN;
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? end - start : undefined;
}
