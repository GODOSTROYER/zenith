import { View } from "react-native";

import { ErrorNote, Skeleton, Text } from "@/components/ui";
import type { NavigatorRun } from "@/lib/types";
import { useTheme } from "@/theme";

import { approvableSteps, approveBlock, type RunAccess } from "./run-model";
import { StepCard } from "./step-card";
import type { RunActions } from "./use-run-actions";

export interface RunStepsProps {
  run: NavigatorRun;
  access: RunAccess;
  actions: RunActions;
  /** the run detail shows results and recorded inputs; the tab keeps to the plan */
  detailed?: boolean;
}

/** A run's plan as a vertical sequence on a rail, with approval where the run is waiting for it. */
export function RunSteps({ run, access, actions, detailed }: RunStepsProps) {
  const t = useTheme();
  const approvable = new Set(approvableSteps(run).map((step) => step.id));

  if (run.steps.length === 0) {
    return run.status === "planning" ? (
      <View accessibilityLabel="The Navigator is preparing the plan" style={{ gap: t.space.md }}>
        <Skeleton width="60%" />
        <Skeleton width="85%" height={12} />
        <Skeleton width="45%" height={12} />
      </View>
    ) : (
      <Text variant="secondary" tone="mute">
        This run recorded no steps.
      </Text>
    );
  }

  return (
    <View style={{ gap: t.space.md }}>
      <View>
        {run.steps.map((step, index) => (
          <StepCard
            key={step.id}
            run={run}
            step={step}
            last={index === run.steps.length - 1}
            detailed={detailed}
            approval={
              approvable.has(step.id)
                ? {
                    onApprove: () => actions.approve(step),
                    busy: actions.approvingStepId === step.id,
                    blockedReason: approveBlock(step, access) ?? (actions.approvingStepId && actions.approvingStepId !== step.id ? "Another step is being approved. This one is next." : undefined),
                  }
                : undefined
            }
          />
        ))}
      </View>
      {actions.approveError ? <ErrorNote error={actions.approveError} title="The step was not approved" onRetry={actions.retryApprove} /> : null}
    </View>
  );
}
