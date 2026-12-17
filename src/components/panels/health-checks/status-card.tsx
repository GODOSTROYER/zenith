"use client";
/**
 * The card at the top of 40: the service's health in this environment, from
 * `GET /api/health/[envId]` (the log simulator — always labelled Simulated),
 * and the request the check makes. No HTTP status code exists anywhere, so the
 * design's "HTTP 200" is not shown.
 */
import { StatusDot } from "@/components/ui/status-dot";
import { SimulatedChip } from "@/components/screens/badges";
import type { HealthStatusCard } from "@/lib/view/service-flows-health";
import { cx } from "@/lib/format";

export interface StatusCardProps {
  card: HealthStatusCard | null;
  /** the path the check requests, or null when unset */
  path: string | null;
  /** health payload still loading */
  loading?: boolean;
  /** the health read failed */
  error?: string;
}

export function StatusCard({ card, path, loading = false, error }: StatusCardProps) {
  const title = error ? "Health unavailable" : card ? card.title : "Checking…";
  const detail = error
    ? `${error} Try again in a moment.`
    : card
      ? card.detail
      : "Asking the environment for this service's health.";
  const tone = error ? "idle" : card ? card.tone : "idle";
  return (
    <div
      aria-live="polite"
      aria-busy={loading || undefined}
      className="mt-5 rounded-card border border-line bg-inset px-4 py-3.5"
    >
      <div className="flex min-w-0 items-center justify-between gap-3">
        <p className="flex min-w-0 items-center gap-2 text-[15.5px] font-semibold leading-6 text-ink">
          <StatusDot status={tone} label={title} pulse={loading ? false : undefined} />
          <span className="truncate">{title}</span>
          {card?.simulated && !error && <SimulatedChip title="Health on this screen comes from the log simulator, not a real probe." />}
        </p>
        <p className="shrink-0 font-mono text-[12.5px] text-ink-mute">
          {path ? <><span className="mr-1.5">GET</span><span className="text-ink">{path}</span></> : <span className="text-ink-faint">No path set</span>}
        </p>
      </div>
      <p className={cx("mt-1 text-[13.5px] leading-5 text-ink-mute", loading && !card && "animate-pulse")}>{detail}</p>
    </div>
  );
}
