/**
 * Pure selectors for 08 Deploys: which deployment is the live release, which
 * stopped one the header points at, what one deployment changed (the impact
 * headline and its monthly estimate) and the "Today at 09:41 UTC · 38 seconds"
 * line. No React, no fetch — the screen hands in what it has loaded.
 *
 * Reads `Deployment.status/revisionId/previousRevisionId/startedAt/endedAt/
 * createdAt/estCostDeltaUsd/steps`, `Environment.deployedRevisionId` and the
 * two revision manifests from `GET /api/revisions/:id`.
 */
import type { AnyManifest, Deployment, Environment } from "@/lib/domain/types";
import { diffManifests } from "@/lib/domain/graph";
import { v1View } from "@/lib/resources/upgrade";
import { deploymentOutcome } from "./deploy-phases";

/* ------------------------------ live / stopped ----------------------------- */

/**
 * The deployment that put the environment's live revision there: the newest
 * succeeded deployment of `deployedRevisionId`. Undefined when nothing is live
 * or that deployment is not in the loaded window.
 */
export function liveDeploymentOf(
  list: readonly Deployment[] | undefined,
  env: Pick<Environment, "deployedRevisionId"> | undefined
): Deployment | undefined {
  const live = env?.deployedRevisionId;
  if (!list || !live) return undefined;
  return list.find((d) => d.status === "succeeded" && d.revisionId === live);
}

export interface StoppedPointer {
  id: string;
  /** "Build failed" when the Build phase stopped it, else "Deployment stopped" */
  label: string;
}

/**
 * The header's "● Build failed ›": only when the newest deployment in the
 * environment stopped (failed or cancelled). An older failure that a later
 * deployment already replaced is history, not something to act on.
 */
export function stoppedPointer(list: readonly Deployment[] | undefined): StoppedPointer | undefined {
  const newest = list?.[0];
  if (!newest || (newest.status !== "failed" && newest.status !== "cancelled")) return undefined;
  const outcome = deploymentOutcome(newest);
  return { id: newest.id, label: outcome.failedPhase === "build" ? "Build failed" : "Deployment stopped" };
}

/* --------------------------------- timing --------------------------------- */

const pad = (n: number) => String(n).padStart(2, "0");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Today at 09:41 UTC", "Yesterday at 18:02 UTC", "Dec 4 at 12:47 UTC" (UTC days). */
export function utcDayTime(iso: string, now: number = Date.now()): string | undefined {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return undefined;
  const day = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const diffDays = Math.round((day(new Date(now)) - day(t)) / 86_400_000);
  const when =
    diffDays === 0
      ? "Today"
      : diffDays === 1
        ? "Yesterday"
        : `${MONTHS[t.getUTCMonth()]} ${t.getUTCDate()}${t.getUTCFullYear() === new Date(now).getUTCFullYear() ? "" : `, ${t.getUTCFullYear()}`}`;
  return `${when} at ${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())} UTC`;
}

/** "38 seconds", "1 second", "2 minutes 5 seconds", "1 hour 3 minutes". */
export function spokenDuration(ms: number): string | undefined {
  if (!Number.isFinite(ms) || ms < 0) return undefined;
  const s = Math.max(0, Math.round(ms / 1000));
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (s < 60) return unit(s, "second");
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${unit(m, "minute")} ${unit(s % 60, "second")}` : unit(m, "minute");
  const h = Math.floor(m / 60);
  return m % 60 ? `${unit(h, "hour")} ${unit(m % 60, "minute")}` : unit(h, "hour");
}

/** The detail's time line: when it started (UTC) and, once finished, how long it took. */
export function deploymentTiming(
  d: Pick<Deployment, "startedAt" | "endedAt" | "createdAt">,
  now: number = Date.now()
): { when: string | undefined; took: string | undefined } {
  const when = utcDayTime(d.startedAt ?? d.createdAt, now);
  const start = d.startedAt ? new Date(d.startedAt).getTime() : NaN;
  const end = d.endedAt ? new Date(d.endedAt).getTime() : NaN;
  const took = Number.isFinite(start) && Number.isFinite(end) ? spokenDuration(end - start) : undefined;
  return { when, took };
}

/* --------------------------------- impact --------------------------------- */

export interface ImpactHeadline {
  /** "web instances", "Services", "Resources" */
  label: string;
  before: string;
  after: string;
  /** the service the headline is about, when it is about one — "View impact on <name>" */
  serviceName?: string;
}

/**
 * The one change worth a headline between the revision a deployment replaced
 * and the one it deployed (map 08 "API instances 1→3"): a replica change, then
 * a change in how many services or resources run, then a size change, then
 * "Changes 0 → N". `previous` undefined means the first deployment.
 */
export function impactHeadline(previous: AnyManifest | undefined, next: AnyManifest): ImpactHeadline | undefined {
  const after = v1View(next);
  const before = previous ? v1View(previous) : undefined;
  const services = { before: before?.services.length ?? 0, after: after.services.length };
  const resources = { before: before?.resources.length ?? 0, after: after.resources.length };
  if (!before) {
    if (services.after > 0) return { label: "Services", before: "0", after: String(services.after) };
    if (resources.after > 0) return { label: "Resources", before: "0", after: String(resources.after) };
    return undefined;
  }
  const changes = diffManifests(previous!, next).items;
  const updates = changes.filter((c) => c.op === "update" && c.nodeType === "service");
  for (const u of updates) {
    const replicas = u.fields?.find((f) => f.field === "replicas");
    if (replicas && typeof replicas.after === "number")
      return { label: `${u.nodeName} instances`, before: String(replicas.before ?? 1), after: String(replicas.after), serviceName: u.nodeName };
  }
  if (services.before !== services.after) return { label: "Services", before: String(services.before), after: String(services.after) };
  if (resources.before !== resources.after) return { label: "Resources", before: String(resources.before), after: String(resources.after) };
  for (const u of updates) {
    const size = u.fields?.find((f) => f.field === "size");
    if (size && typeof size.after === "string")
      return { label: `${u.nodeName} size`, before: String(size.before ?? "small"), after: size.after, serviceName: u.nodeName };
  }
  if (changes.length === 0) return { label: "Changes", before: "—", after: "none" };
  return { label: "Changes", before: "0", after: String(changes.length) };
}

export type CostImpact =
  /** the live release: today's estimate for the running revision, and before it by the stored delta */
  | { kind: "before_after"; beforeUsd: number; afterUsd: number }
  /** any other deployment: only the change it carried is recorded */
  | { kind: "delta"; deltaUsd: number };

/**
 * The "Monthly estimate" cell. Before/after totals are not stored with a
 * deployment; the change it carried is (`estCostDeltaUsd`). For the live
 * release the environment's priced changeset gives today's running estimate
 * (`cost.currentMonthlyUsd`), so before = after − delta. Everything else shows
 * the recorded change only.
 */
export function costImpact(
  d: Pick<Deployment, "estCostDeltaUsd">,
  opts: { live: boolean; currentMonthlyUsd?: number }
): CostImpact | undefined {
  const delta = d.estCostDeltaUsd;
  if (!Number.isFinite(delta)) return undefined;
  if (opts.live && typeof opts.currentMonthlyUsd === "number" && Number.isFinite(opts.currentMonthlyUsd))
    return { kind: "before_after", beforeUsd: Math.max(0, opts.currentMonthlyUsd - delta), afterUsd: opts.currentMonthlyUsd };
  return { kind: "delta", deltaUsd: delta };
}

/** Whole dollars as the design draws them ("$49"); cents only under $10. */
export function shortUsd(n: number): string {
  if (!Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  const body = abs >= 10 ? `$${Math.round(abs).toLocaleString("en-US")}` : `$${abs.toFixed(2)}`;
  return n < 0 ? `−${body}` : body;
}

/** The revision cards' "16 min ago", "3 hours ago", "1 day ago", then "Dec 4". */
export function cardAgo(iso: string, now: number = Date.now()): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return iso;
  const s = Math.max(0, Math.floor((now - t) / 1000));
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(s / 3600);
  if (h < 24) return `${h} hour${h === 1 ? "" : "s"} ago`;
  const d = Math.round(s / 86400);
  if (d < 30) return `${d} day${d === 1 ? "" : "s"} ago`;
  const date = new Date(t);
  const sameYear = date.getUTCFullYear() === new Date(now).getUTCFullYear();
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}${sameYear ? "" : `, ${date.getUTCFullYear()}`}`;
}
