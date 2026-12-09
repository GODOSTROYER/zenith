import { RotateCcw } from "lucide-react-native";
import { useMemo } from "react";
import { View } from "react-native";

import { Button, Callout, ErrorNote } from "@/components/ui";
import { plural, rev, titleCase } from "@/lib/format";
import type { Deployment } from "@/lib/types";
import { useTheme } from "@/theme";

import { appliedCount } from "./deployment-copy";

export interface OutcomeBlockProps {
  /** a deployment that stopped without going live: failed, cancelled or rolled back */
  deployment: Deployment;
  envName: string;
  previousNumber: number | undefined;
  /** present when there is an earlier revision to return to */
  onRollBack: (() => void) | undefined;
  onReview: () => void;
}

/**
 * How a deployment ended when it did not go live. A failure names the step,
 * the error and the way out; a cancel or a rollback is a neutral record.
 */
export function OutcomeBlock({ deployment, envName, previousNumber, onRollBack, onReview }: OutcomeBlockProps) {
  const t = useTheme();
  const failedStep = deployment.steps.find((step) => step.status === "failed");
  const applied = appliedCount(deployment.steps);
  const canRollBack = !!onRollBack;

  const stayed = applied === 0 ? "No step reported completion." : `${plural(applied, "step")} had already finished and stayed applied.`;
  const wayBack = canRollBack
    ? `Rolling back returns ${envName} to ${previousNumber === undefined ? "the revision it ran before" : rev(previousNumber)}.`
    : `This was the first deployment to ${envName}, so there is no earlier revision to return to. Fix the working manifest and deploy again.`;

  // The error and its way out travel together: `fix` is the line ErrorNote prints in ink.
  const message = deployment.error ?? failedStep?.error ?? "A step failed and the deployment stopped. The log for that step says why.";
  const fix = `${stayed} ${wayBack}`;
  const error = useMemo(() => Object.assign(new Error(message), { fix }), [message, fix]);

  const rollBackTitle = previousNumber === undefined ? "Roll back" : `Roll back to ${rev(previousNumber)}`;

  if (deployment.status === "rolled_back") {
    // A rollback is a recovery that already happened: a neutral record, with the cause if there was one.
    const cause = failedStep ? `Stopped at “${failedStep.title}”: ${message} ` : deployment.error ? `${deployment.error} ` : "";
    const back = `${titleCase(envName)} is back on ${previousNumber === undefined ? "the revision it ran before" : rev(previousNumber)}.`;
    return (
      <View style={{ gap: t.space.md }}>
        <Callout tone="neutral" title="Rolled back" body={`${cause}${back}`} />
        <Button title="Review plan again" variant="secondary" full onPress={onReview} />
      </View>
    );
  }

  if (deployment.status === "cancelled")
    return (
      <View style={{ gap: t.space.md }}>
        <Callout tone="neutral" title="Cancelled" body={`Stopped on request. Nothing further will be applied. ${stayed}${applied > 0 ? ` ${wayBack}` : ""}`} />
        <Button title="Review plan again" variant="secondary" full onPress={onReview} />
        {applied > 0 && onRollBack ? <Button title={rollBackTitle} icon={RotateCcw} variant="secondary" full onPress={onRollBack} /> : null}
      </View>
    );

  return (
    <View style={{ gap: t.space.md }}>
      <ErrorNote error={error} title={failedStep ? `Stopped at “${failedStep.title}”` : "The deployment failed"} />
      {onRollBack ? <Button title={rollBackTitle} icon={RotateCcw} full onPress={onRollBack} /> : null}
      <Button title="Review plan again" variant="secondary" full onPress={onReview} />
    </View>
  );
}
