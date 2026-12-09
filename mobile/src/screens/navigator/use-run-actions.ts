import { haptic } from "@/lib/haptics";
import { useApproveNavigatorStep, useCancelNavigatorRun } from "@/lib/queries";
import type { NavigatorRun, NavigatorStep } from "@/lib/types";

import { confirm } from "./confirm";

export interface RunActions {
  approve: (step: NavigatorStep) => void;
  /** the step whose approval is in flight, if any */
  approvingStepId: string | undefined;
  approveError: Error | null;
  retryApprove: (() => void) | undefined;
  /** asks first, then stops the run before its next step */
  cancel: () => void;
  cancelling: boolean;
  cancelError: Error | null;
}

/** Approve and cancel for one run: the same typed, audited calls from the tab and the detail screen. */
export function useRunActions(run: NavigatorRun | undefined): RunActions {
  const approveStep = useApproveNavigatorStep();
  const cancelRun = useCancelNavigatorRun();
  const runId = run?.id;
  const executing = run?.status === "executing";

  // Mutation state outlives the run it was about; only report what belongs to this one.
  const approveMine = approveStep.variables?.runId === runId;
  const cancelMine = cancelRun.variables === runId;

  // No haptic here: the Approve button fires its own `commit` with the press.
  const send = (stepId: string) => {
    if (!runId) return;
    approveStep.mutate({ runId, stepId });
  };

  return {
    approve: (step) => send(step.id),
    approvingStepId: approveMine && approveStep.isPending ? approveStep.variables?.stepId : undefined,
    approveError: approveMine ? approveStep.error : null,
    retryApprove: approveMine && approveStep.variables ? () => send(approveStep.variables!.stepId) : undefined,
    cancel: () => {
      if (!runId) return;
      confirm({
        title: "Cancel this run?",
        message: executing
          ? "The run stops before its next step. A step already in flight finishes and is recorded; completed changes stay applied."
          : "This abandons the plan. Nothing is running, so the steps that never started are marked not run.",
        confirmLabel: "Cancel run",
        cancelLabel: "Keep run",
        destructive: true,
        onConfirm: () => {
          haptic.commit();
          cancelRun.mutate(runId);
        },
      });
    },
    cancelling: cancelMine && cancelRun.isPending,
    cancelError: cancelMine ? cancelRun.error : null,
  };
}
