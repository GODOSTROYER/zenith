"use client";
/**
 * Build / Deploy / Verify for one deployment, in the design's three densities
 * over the kit `StepList` and `deployPhases()`:
 *
 * - `live` (15 / 15b / 15c) — "Deployment steps", the segmented bar, numbered
 *   rows with "In progress" / "Waiting" or the finished group's duration;
 * - `summary` (16 / 16b / 36) — "Deployment steps" with the total on the
 *   right, ticked rows with durations, the failed group in red with
 *   `renderFailure(phase)` under it;
 * - `compact` (36 state 2, 38 state 2) — the bar and radio-style rows with
 *   "Done" / "Running" / "Next", the running group showing its current step.
 */
import type { ReactNode } from "react";
import type { Deployment } from "@/lib/domain/types";
import { Step, StepList } from "@/components/ui/step-list";
import { deployPhases, type DeployPhase, type DeployPhaseKey } from "@/lib/view/deploy-phases";
import { runDurationMs, shortDuration, stopReason } from "@/lib/view/deploys-run";
import { cx } from "@/lib/format";

export type DeployStepsVariant = "live" | "summary" | "compact";

export interface DeployStepsProps {
  deployment: Pick<Deployment, "status" | "steps" | "error" | "startedAt" | "endedAt">;
  variant: DeployStepsVariant;
  /** label group 1 "Prepare" (a rollback rebuilds nothing) */
  rollback?: boolean;
  /** content under a failed group (summary): the short reason, a fix link */
  renderFailure?: (phase: DeployPhase) => ReactNode;
  /** replace a group's subtitle, e.g. compact Prepare → "Revision 2" */
  subtitles?: Partial<Record<DeployPhaseKey, ReactNode>>;
  /** heading level of "Deployment steps" (live, summary); default h2 */
  headingLevel?: "h2" | "h3";
  className?: string;
}

const COMPACT_PENDING: Record<DeployPhaseKey, string> = {
  build: "Prepare the release",
  deploy: "Start the new revision",
  verify: "Check health before switching",
};

/** The running group's current engine step, for the compact subtitle. */
function currentStepTitle(phase: DeployPhase): string | undefined {
  return phase.steps.find((s) => s.status === "running")?.title ?? undefined;
}

export function DeploySteps({
  deployment,
  variant,
  rollback = false,
  renderFailure,
  subtitles,
  headingLevel: Heading = "h2",
  className,
}: DeployStepsProps) {
  // A successful workflow can contain no steps in a phase (e.g. a database-only
  // revision has no HTTPS checks). Empty history is not a completed action.
  const phases = deployPhases(deployment, { rollback }).filter((phase) =>
    variant !== "summary" || deployment.status !== "succeeded" || phase.steps.length > 0
  );

  if (variant === "compact") {
    return (
      <StepList variant="checklist" progress label="Deployment steps" className={cx("[&_ol>li]:!border-t-0", className)}>
        {phases.map((p) => {
          const meta =
            p.state === "done" ? "Done" : p.state === "active" ? "Running" : p.state === "failed" ? "Failed" : p.state === "skipped" ? "Skipped" : "Next";
          const subtitle =
            subtitles?.[p.key] ??
            (p.state === "active" ? (currentStepTitle(p) ?? COMPACT_PENDING[p.key]) : p.state === "done" ? p.subtitle : p.state === "failed" ? stopReason(deployment).detail : COMPACT_PENDING[p.key]);
          return (
            <Step
              key={p.key}
              state={p.state}
              title={<span className={p.state === "pending" ? "text-ink-mute" : undefined}>{p.label}</span>}
              description={subtitle}
              meta={
                <span
                  className={cx(
                    "text-[13px] font-medium",
                    p.state === "done" ? "text-ok" : p.state === "active" ? "text-signal-text" : p.state === "failed" ? "text-err" : "text-ink-mute"
                  )}
                >
                  {meta}
                </span>
              }
            />
          );
        })}
      </StepList>
    );
  }

  const summary = variant === "summary";
  const total = summary ? shortDuration(runDurationMs(deployment)) : undefined;
  const reason = phases.some((p) => p.state === "failed") ? stopReason(deployment) : undefined;

  return (
    <section aria-label="Deployment steps" className={cx("min-w-0", className)}>
      <div className={cx("flex items-baseline justify-between gap-4", summary ? "mb-7" : "mb-6")}>
        <Heading className="text-[18px] font-semibold leading-6 text-ink">Deployment steps</Heading>
        {total && <span className="text-[13px] tabular-nums text-ink-mute">{total}</span>}
      </div>
      {phases.length === 0 && <p className="text-[14px] text-ink-mute">No deployment steps were recorded.</p>}
      <StepList variant={summary ? "check" : "numbered"} progress={!summary} label="Deployment steps">
        {phases.map((p) => {
          const duration = p.state === "done" || p.state === "failed" ? shortDuration(p.durationMs) : undefined;
          const meta =
            p.state === "failed"
              ? (reason?.label ?? "Failed")
              : p.state === "skipped"
                ? "Skipped"
                : duration;
          const failure = p.state === "failed" && renderFailure ? renderFailure(p) : undefined;
          return (
            <Step
              key={p.key}
              state={p.state}
              title={p.label}
              description={
                subtitles?.[p.key] ?? (p.state === "failed" ? (failure ? undefined : reason?.detail) : p.subtitle)
              }
              meta={meta}
            >
              {failure}
            </Step>
          );
        })}
      </StepList>
    </section>
  );
}
