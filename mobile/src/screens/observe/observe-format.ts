/** Wording and number formatting for the Observe screen: what each signal means, in plain terms. */
import type { Tone } from "@/components/ui";
import { compact, timeAgo } from "@/lib/format";
import type { EnvironmentHealth, HealthState, MetricKind, MetricRange, MetricSeries, ServiceHealth } from "@/lib/types";

const STATE_WORD: Record<HealthState, string> = {
  healthy: "healthy",
  degraded: "degraded",
  down: "down",
  unknown: "not reporting",
  not_deployed: "not deployed",
};

/** "1 of 2 replicas ready" */
export const replicasReady = (service: ServiceHealth) =>
  `${service.readyReplicas} of ${service.desiredReplicas} ${service.desiredReplicas === 1 ? "replica" : "replicas"} ready`;

/**
 * The one sentence the screen leads with: "All 3 services healthy", or the
 * service that is not and why, or how many need attention.
 */
export function healthSentence(health: EnvironmentHealth): { headline: string; detail?: string } {
  const { services } = health;
  const first = services[0];
  if (!first) return { headline: "No services are running here" };

  const troubled = services.filter((service) => service.state !== "healthy");
  const worst = troubled[0];
  if (!worst) return { headline: services.length === 1 ? `${first.name} is healthy` : `All ${services.length} services healthy` };

  if (troubled.length === 1) {
    const countsReplicas = worst.state === "degraded" || worst.state === "down";
    return {
      headline: countsReplicas ? `${worst.name} is ${STATE_WORD[worst.state]} — ${replicasReady(worst)}` : `${worst.name} is ${STATE_WORD[worst.state]}`,
      detail: worst.note,
    };
  }
  return {
    headline: `${troubled.length} of ${services.length} services need attention`,
    detail: troubled.map((service) => `${service.name} ${STATE_WORD[service.state]}`).join(" · "),
  };
}

/** "checked 20s ago" — seconds matter here: health is polled every 20s. */
export function checkedAgo(iso: string, now: number): string {
  const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (seconds < 5) return "checked just now";
  if (seconds < 60) return `checked ${seconds}s ago`;
  return `checked ${timeAgo(iso, now)}`;
}

type Unit = MetricSeries["unit"];

/** A metric value split into its figure and unit, so the figure can lead. Fixed decimals keep tabular figures from jittering. */
export function metricParts(value: number, unit: Unit): { figure: string; unit: string } {
  switch (unit) {
    case "rpm":
      return { figure: compact(value), unit: "rpm" };
    case "ms":
      return value >= 10_000 ? { figure: (value / 1000).toFixed(1), unit: "s" } : { figure: `${Math.round(value)}`, unit: "ms" };
    case "MB":
      return value >= 1024 ? { figure: (value / 1024).toFixed(1), unit: "GB" } : { figure: `${Math.round(value)}`, unit: "MB" };
    case "%":
      return { figure: value >= 100 ? `${Math.round(value)}` : value.toFixed(value >= 10 ? 1 : 2), unit: "%" };
  }
}

/** "184 ms", "0.42%" — for chart axes and scrub labels. */
export function metricText(value: number, unit: Unit): string {
  const parts = metricParts(value, unit);
  return parts.unit === "%" ? `${parts.figure}%` : `${parts.figure} ${parts.unit}`;
}

/** Latency and error rate have a good direction; traffic and resource use do not. */
const LOWER_IS_BETTER: MetricKind[] = ["latency_p95", "error_rate"];

const RANGE_SPOKEN: Record<MetricRange, string> = { "1h": "hour", "24h": "24 hours", "7d": "7 days" };

export interface DeltaReading {
  direction: "up" | "down" | "flat";
  /** tone by meaning, not by direction: more requests is neutral, more errors is not */
  tone: Tone;
  /** "12% vs previous 24h" */
  text: string;
  /** the same, for a screen reader */
  spoken: string;
}

export function readDelta(kind: MetricKind, deltaPct: number, range: MetricRange): DeltaReading {
  const size = Math.abs(deltaPct);
  if (!Number.isFinite(deltaPct) || size < 1) {
    return { direction: "flat", tone: "mute", text: `Flat vs previous ${range}`, spoken: `flat against the previous ${RANGE_SPOKEN[range]}` };
  }
  const direction = deltaPct > 0 ? "up" : "down";
  const percent = size >= 1000 ? "999+" : size >= 10 ? `${Math.round(size)}` : size.toFixed(1);
  let tone: Tone = "mute";
  if (LOWER_IS_BETTER.includes(kind)) tone = direction === "down" ? "ok" : kind === "error_rate" && size >= 50 ? "err" : "warn";
  return {
    direction,
    tone,
    text: `${percent}% vs previous ${range}`,
    spoken: `${direction} ${percent} percent against the previous ${RANGE_SPOKEN[range]}`,
  };
}
