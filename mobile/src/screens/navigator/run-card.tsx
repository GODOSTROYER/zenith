import { useRouter } from "expo-router";
import { View } from "react-native";

import { SimulatedChip, TimeAgo } from "@/components/domain";
import { GimbalStatus, gimbalStateForRun } from "@/components/gimbal";
import { Button, Divider, ErrorNote, ProgressBar, Surface, Text } from "@/components/ui";
import { routes } from "@/lib/routes";
import type { NavigatorRun } from "@/lib/types";
import { useTheme } from "@/theme";

import { LinkRow } from "./link-row";
import { cancelBlock, isCancellable, isEnded, stepProgress, type RunAccess } from "./run-model";
import { RunSteps } from "./run-steps";
import { useRunActions } from "./use-run-actions";

/**
 * The run in front of you: the goal, where it stands, and its plan. A plan
 * that is waiting for approval is a proposed change, so it carries the
 * proposed rail until it is applied or abandoned.
 */
export function RunCard({ run, access }: { run: NavigatorRun; access: RunAccess }) {
  const t = useTheme();
  const router = useRouter();
  const actions = useRunActions(run);
  const state = gimbalStateForRun(run);
  const progress = stepProgress(run);
  const cancelReason = cancelBlock(access);

  return (
    <Surface proposed={run.status === "awaiting_approval"}>
      <View style={{ gap: t.space.sm }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: t.space.sm }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm, flexShrink: 1 }}>
            <GimbalStatus state={state} />
            {run.verification?.simulated ? <SimulatedChip /> : null}
          </View>
          <TimeAgo iso={run.endedAt ?? run.createdAt} />
        </View>
        <Text variant="heading" selectable>
          {run.goal}
        </Text>
      </View>

      {progress.started && progress.total > 0 ? (
        <View accessibilityRole="progressbar" accessibilityLabel="Completed plan steps" accessibilityValue={{ min: 0, max: progress.total, now: progress.done }} style={{ gap: t.space.sm }}>
          <ProgressBar value={progress.done / progress.total} tone="nav" />
          <Text variant="monoSmall" tone="mute" tabular>
            {`${progress.done} / ${progress.total} steps done`}
          </Text>
        </View>
      ) : null}

      <Divider />

      <RunSteps run={run} access={access} actions={actions} />

      {isEnded(run) && run.summary ? (
        <>
          <Divider />
          <View style={{ gap: t.space.xs }}>
            <Text variant="label" tone="faint">
              {run.status === "done" ? "What changed" : run.status === "cancelled" ? "Cancelled" : "The run stopped"}
            </Text>
            {run.verification?.simulated ? <Text variant="secondary">This run includes simulated deployment results. Live provider state has not been verified.</Text> : null}
            <Text variant="secondary" tone="mute" selectable numberOfLines={6}>
              {run.summary}
            </Text>
          </View>
        </>
      ) : null}

      {actions.cancelError ? <ErrorNote error={actions.cancelError} title="The run was not cancelled" /> : null}

      <View style={{ gap: t.space.xs }}>
        {isCancellable(run) ? (
          <Button title="Cancel run" variant="secondary" full loading={actions.cancelling} disabled={Boolean(cancelReason)} disabledReason={cancelReason} onPress={actions.cancel} testID="navigator-cancel" />
        ) : null}
        <LinkRow label="Open run" accessibilityLabel="Open this run's full record" onPress={() => router.push(routes.navigatorRun(run.id))} />
      </View>
    </Surface>
  );
}
