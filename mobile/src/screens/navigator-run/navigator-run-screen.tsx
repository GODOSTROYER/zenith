/**
 * One Navigator run, as recorded: where it stands, the plan it followed, and
 * the evidence for its outcome. Focal element: the goal under the character.
 */
import { Stack, useRouter } from "expo-router";
import { Compass } from "lucide-react-native";
import { View } from "react-native";

import { SimulatedChip } from "@/components/domain";
import { gimbalStateForRun } from "@/components/gimbal";
import { Button, Callout, Divider, EmptyState, ErrorNote, KeyValue, ProgressBar, Row, RowGroup, Screen, Section, Skeleton, SkeletonRows, Text } from "@/components/ui";
import type { ZenithError } from "@/lib/client/contract";
import { clock, dayLabel, duration, plural, timeAgo } from "@/lib/format";
import { useBootstrap, useNavigatorRun } from "@/lib/queries";
import { routes } from "@/lib/routes";
import type { NavigatorRun } from "@/lib/types";
import { GimbalHero } from "@/screens/navigator/gimbal-hero";
import { cancelBlock, describeRun, isCancellable, isEnded, stepProgress, type RunAccess } from "@/screens/navigator/run-model";
import { RunSteps } from "@/screens/navigator/run-steps";
import { usePullRefresh } from "@/screens/navigator/use-pull-refresh";
import { useRunActions } from "@/screens/navigator/use-run-actions";
import { useTheme } from "@/theme";

import { VerificationReceipt } from "./verification-receipt";

const GIMBAL_SIZE = 96;

const stamp = (iso: string) => `${dayLabel(iso)}, ${clock(iso)}`;

export function NavigatorRunScreen({ runId }: { runId: string | undefined }) {
  const t = useTheme();
  const router = useRouter();
  const runQuery = useNavigatorRun(runId);
  const boot = useBootstrap();
  const { refreshing, onRefresh } = usePullRefresh(() => runQuery.refetch());

  const run = runQuery.data;
  const notFound = !runId || (runQuery.error as ZenithError | null)?.status === 404;
  const access: RunAccess = { role: boot.data?.role ?? null, autonomy: boot.data?.settings.autonomy };
  const projectName = run ? boot.data?.projects.find((project) => project.id === run.projectId)?.name : undefined;

  return (
    <>
      <Stack.Screen options={{ title: "Run" }} />
      <Screen refreshing={refreshing} onRefresh={runId ? onRefresh : undefined}>
        {run ? (
          <RunDetail run={run} access={access} projectName={projectName} interrupted={Boolean(runQuery.error)} />
        ) : notFound ? (
          <EmptyState
            icon={Compass}
            title="Run not found"
            body="This run is not recorded in this workspace. It may belong to another workspace or another server."
            action={{ label: "Open the Navigator", onPress: () => router.replace(routes.navigator()) }}
          />
        ) : runQuery.error ? (
          <ErrorNote error={runQuery.error} title="This run could not be loaded" onRetry={() => void runQuery.refetch()} />
        ) : (
          <View style={{ gap: t.space.xl }}>
            <View style={{ alignItems: "center", gap: t.space.md }}>
              <Skeleton width={GIMBAL_SIZE} height={GIMBAL_SIZE} radius={t.radius.pill} />
              <Skeleton width={112} height={22} />
              <Skeleton width="80%" height={28} />
              <Skeleton width="60%" height={12} />
            </View>
            <SkeletonRows count={4} />
          </View>
        )}
      </Screen>
    </>
  );
}

function RunDetail({ run, access, projectName, interrupted }: { run: NavigatorRun; access: RunAccess; projectName: string | undefined; interrupted: boolean }) {
  const t = useTheme();
  const router = useRouter();
  const actions = useRunActions(run);
  const state = gimbalStateForRun(run);
  const progress = stepProgress(run);
  const ended = isEnded(run);
  const cancelReason = cancelBlock(access);

  return (
    <>
      <GimbalHero
        state={state}
        size={GIMBAL_SIZE}
        description={describeRun(state, run)}
        caption={`Started ${timeAgo(run.createdAt)}${run.endedAt ? ` · ran ${duration(run.createdAt, run.endedAt)}` : ""}`}>
        <Text variant="title" align="center" selectable>
          {run.goal}
        </Text>
      </GimbalHero>

      {interrupted ? <Callout tone="warn" title="Live updates are interrupted" body="The last recorded state is shown. Execution may still be continuing; pull down to read it again." /> : null}

      {ended && run.summary ? (
        <Section title={run.status === "done" ? "What changed" : run.status === "cancelled" ? "Cancelled" : "The run stopped"}>
          {run.verification?.simulated ? (
            <View style={{ gap: t.space.sm }}>
              <SimulatedChip />
              <Text variant="body">This run includes simulated deployment results. Live provider state has not been verified for the whole run.</Text>
            </View>
          ) : null}
          <Text variant={run.verification?.simulated ? "secondary" : "body"} tone={run.verification?.simulated ? "mute" : "ink"} selectable>
            {run.summary}
          </Text>
        </Section>
      ) : null}

      <Section title="Plan" footnote="Each executed step runs with the approver's permissions and is recorded in the audit trail.">
        {progress.started && progress.total > 0 ? (
          <View accessibilityRole="progressbar" accessibilityLabel="Completed plan steps" accessibilityValue={{ min: 0, max: progress.total, now: progress.done }} style={{ gap: t.space.sm, paddingBottom: t.space.sm }}>
            <ProgressBar value={progress.done / progress.total} tone="nav" />
            <Text variant="monoSmall" tone="mute" tabular>
              {`${progress.done} / ${progress.total} steps done`}
            </Text>
          </View>
        ) : run.steps.length > 0 ? (
          <Text variant="meta" tone="faint" tabular style={{ paddingBottom: t.space.sm }}>
            {`${plural(run.steps.length, "step")}, none started`}
          </Text>
        ) : null}

        <RunSteps run={run} access={access} actions={actions} detailed />

        {actions.cancelError ? <ErrorNote error={actions.cancelError} title="The run was not cancelled" /> : null}
        {isCancellable(run) ? (
          <Button title="Cancel run" variant="secondary" full loading={actions.cancelling} disabled={Boolean(cancelReason)} disabledReason={cancelReason} onPress={actions.cancel} style={{ marginTop: t.space.sm }} testID="navigator-run-cancel" />
        ) : null}
      </Section>

      <Section title="Verification">
        <VerificationReceipt run={run} />
      </Section>

      <Section title="Record">
        <View>
          <KeyValue label="Started" value={stamp(run.createdAt)} />
          <Divider />
          {run.endedAt ? (
            <>
              <KeyValue label="Ended" value={stamp(run.endedAt)} />
              <Divider />
              <KeyValue label="Duration" value={duration(run.createdAt, run.endedAt)} mono />
              <Divider />
            </>
          ) : null}
          <KeyValue label="Run" value={run.id} mono />
        </View>
      </Section>

      <RowGroup>
        <Row title="Plan a follow-up" subtitle={projectName ? `Open the Navigator for ${projectName}` : "Open the Navigator for this project"} onPress={() => router.push(routes.navigator(run.projectId))} />
        <Row title={projectName ?? "Project"} subtitle="Open the project this run belongs to" onPress={() => router.push(routes.project(run.projectId))} />
      </RowGroup>
    </>
  );
}
