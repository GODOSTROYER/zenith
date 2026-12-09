import { useState } from "react";

import { PhaseTimeline } from "@/components/domain";
import { Section } from "@/components/ui";
import { duration, plural } from "@/lib/format";
import type { Deployment, DeploymentStep } from "@/lib/types";

import { appliedCount } from "./deployment-copy";

export interface TimelineRecordProps {
  deployment: Deployment;
  /** the step whose log is being read, if one was picked */
  selectedStepId: string | undefined;
  /** tapping a step reads its log */
  onStepPress: (step: DeploymentStep) => void;
}

/**
 * The timeline as a record: the four phases at a glance, every step on
 * request. A failed deployment opens expanded so the step that stopped it is
 * in view.
 */
export function TimelineRecord({ deployment, selectedStepId, onStepPress }: TimelineRecordProps) {
  const failed = deployment.steps.some((step) => step.status === "failed");
  const [expanded, setExpanded] = useState(failed);
  const total = deployment.steps.length;
  if (total === 0) return null;

  const applied = appliedCount(deployment.steps);
  const pending = deployment.status === "awaiting_approval";
  const span = deployment.startedAt && deployment.endedAt ? ` in ${duration(deployment.startedAt, deployment.endedAt)}` : "";

  return (
    <Section
      title="Timeline"
      action={{ label: expanded ? "Show phases only" : "Show every step", onPress: () => setExpanded((open) => !open) }}
      footnote={pending ? `${plural(total, "step")} will run once this is approved.` : `${applied} of ${plural(total, "step")} finished${span}.`}>
      {expanded ? <PhaseTimeline steps={deployment.steps} selectedStepId={selectedStepId} onStepPress={pending ? undefined : onStepPress} /> : <PhaseTimeline steps={deployment.steps} compact />}
    </Section>
  );
}
