/**
 * The Navigator tab.
 *
 * Deliberately not a chat window: a goal produces a typed plan, the plan is
 * approved step by step, and execution is the same audited action path the
 * rest of the product uses. Focal element: the composer. The character above
 * it reports typed run state; everything below is the record.
 */
import { Stack, useRouter } from "expo-router";
import { FolderPlus } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Keyboard, RefreshControl, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import Animated, { FadeInDown } from "react-native-reanimated";

import { gimbalStateForRun, type GimbalPresentation } from "@/components/gimbal";
import { EmptyState, ErrorNote, Screen, Section, Skeleton, SkeletonRows } from "@/components/ui";
import { timeAgo } from "@/lib/format";
import { haptic } from "@/lib/haptics";
import { useBootstrap, useNavigatorRun, useNavigatorRuns, useStartNavigatorRun } from "@/lib/queries";
import { routes } from "@/lib/routes";
import { ease, useTheme } from "@/theme";

import { AutonomyDial } from "./autonomy-dial";
import { Composer } from "./composer";
import { GimbalHero } from "./gimbal-hero";
import { ProjectScope } from "./project-scope";
import { RunCard } from "./run-card";
import { RunHistory } from "./run-history";
import { describeRun, isEnded, isLive, newestFirst, planBlock, type RunAccess } from "./run-model";
import { usePullRefresh } from "./use-pull-refresh";

const GIMBAL_SIZE = 120;

export function NavigatorScreen({ projectId: requestedProjectId }: { projectId?: string }) {
  const t = useTheme();
  const router = useRouter();
  const boot = useBootstrap();

  const [goal, setGoal] = useState("");
  // A pick only holds for the link that brought you here; a new `projectId` param wins again.
  const [pick, setPick] = useState<{ forRequest: string | undefined; projectId: string }>();
  // The run started from this screen stays in front of you after it ends.
  const [session, setSession] = useState<{ projectId: string; runId: string }>();

  const projects = boot.data?.projects ?? [];
  const known = (id: string | undefined) => (id !== undefined && projects.some((project) => project.id === id) ? id : undefined);
  const projectId = known(pick && pick.forRequest === requestedProjectId ? pick.projectId : undefined) ?? known(requestedProjectId) ?? projects[0]?.id;

  const runsQuery = useNavigatorRuns(projectId);
  const start = useStartNavigatorRun();

  const runs = newestFirst(runsQuery.data ?? []);
  const liveInList = runs.find(isLive);
  const sessionRunId = session && session.projectId === projectId ? session.runId : undefined;
  const sessionEntry = runs.find((run) => run.id === sessionRunId);
  // Follow this session's run; once it has ended, a run that is still live takes its place.
  const activeId = sessionRunId && !(sessionEntry && isEnded(sessionEntry) && liveInList) ? sessionRunId : liveInList?.id;

  const activeQuery = useNavigatorRun(activeId);
  const listEntry = runs.find((run) => run.id === activeId);
  const justStarted = start.data && start.data.id === activeId ? start.data : undefined;
  const activeRun = activeId ? (activeQuery.data ?? listEntry ?? justStarted) : undefined;

  // The followed run is polled while it moves; the list is not. When the two
  // disagree about its status, the list is the stale one — re-read it once.
  const followedStatus = activeQuery.data?.status;
  const listedStatus = listEntry?.status;
  const refetchRuns = runsQuery.refetch;
  useEffect(() => {
    if (followedStatus && listedStatus && followedStatus !== listedStatus) void refetchRuns();
  }, [followedStatus, listedStatus, refetchRuns]);

  const { refreshing, onRefresh } = usePullRefresh(() =>
    Promise.all([boot.refetch(), projectId ? runsQuery.refetch() : undefined, activeId ? activeQuery.refetch() : undefined]),
  );

  const planning = start.isPending && start.variables?.projectId === projectId;
  const shownRun = activeRun ?? runs[0];
  const state: GimbalPresentation = planning ? "planning" : gimbalStateForRun(shownRun);
  const runsUnknown = Boolean(runsQuery.error) && !runsQuery.data;
  const description = planning
    ? describeRun("planning", undefined)
    : runsUnknown
      ? "Run state could not be loaded for this project, so the Navigator's last position is unknown."
      : describeRun(state, shownRun);
  const caption = !planning && shownRun && !activeRun ? `Last run · ${timeAgo(shownRun.endedAt ?? shownRun.createdAt)}` : undefined;

  const access: RunAccess = { role: boot.data?.role ?? null, autonomy: boot.data?.settings.autonomy };
  const startError = start.error && start.variables?.projectId === projectId ? start.error : null;

  const submit = () => {
    const text = goal.trim();
    if (!text || !projectId || start.isPending) return;
    Keyboard.dismiss();
    haptic.tap();
    start.mutate(
      { projectId, goal: text },
      {
        onSuccess: (run) => {
          setSession({ projectId: run.projectId, runId: run.id });
          setGoal("");
        },
      },
    );
  };

  const runEnter = FadeInDown.duration(t.duration.base)
    .easing(ease.out)
    .withInitialValues({ opacity: 0, transform: [{ translateY: t.space.sm }] });

  return (
    <>
      <Stack.Screen options={{ title: "Navigator" }} />
      <Screen scroll={false} padded={false}>
        {/* The composer is a text field in the middle of a scrolling page: the
            scroller follows the keyboard's real frame so the field and its
            Plan button stay above it. */}
        <KeyboardAwareScrollView
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          bottomOffset={t.space.huge * 3}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={t.c.inkMute} />}
          contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingTop: t.space.lg, paddingBottom: t.space.xxxl, gap: t.space.xl }}>
          {boot.isPending ? (
            <View style={{ gap: t.space.xl }}>
              <View style={{ alignItems: "center", gap: t.space.md }}>
                <Skeleton width={GIMBAL_SIZE} height={GIMBAL_SIZE} radius={t.radius.pill} />
                <Skeleton width={112} height={22} />
              </View>
              <Skeleton height={t.space.huge + t.space.xxxl} radius={t.radius.control} />
              <SkeletonRows count={3} />
            </View>
          ) : !boot.data ? (
            <ErrorNote error={boot.error} title="The Navigator could not load" onRetry={() => void boot.refetch()} />
          ) : !projectId ? (
            <EmptyState
              icon={FolderPlus}
              title="No projects yet"
              body="The Navigator plans changes for one project at a time. Create a project and it can start from there."
              action={{ label: "New project", onPress: () => router.push(routes.newProject()) }}
            />
          ) : (
            <>
              <ProjectScope projects={projects} value={projectId} onChange={(next) => setPick({ forRequest: requestedProjectId, projectId: next })} />

              <GimbalHero state={state} size={GIMBAL_SIZE} description={description} caption={caption} loading={runsQuery.isPending && !planning} />

              <View style={{ gap: t.space.md }}>
                <Composer value={goal} onChange={setGoal} onSubmit={submit} busy={start.isPending} blockedReason={planBlock(access)} />
                {startError ? <ErrorNote error={startError} title="The Navigator could not plan that" onRetry={goal.trim() ? submit : undefined} /> : null}
              </View>

              {activeRun ? (
                <Animated.View key={activeRun.id} entering={runEnter}>
                  <RunCard run={activeRun} access={access} />
                </Animated.View>
              ) : null}

              <AutonomyDial level={boot.data.settings.autonomy} role={access.role} workspaceName={boot.data.workspace.name} />

              <Section title="Run history">
                {runsQuery.isPending ? (
                  <SkeletonRows count={3} />
                ) : runsUnknown ? (
                  <ErrorNote error={runsQuery.error} title="Run history is unavailable" onRetry={() => void runsQuery.refetch()} />
                ) : (
                  <RunHistory runs={runs.filter((run) => run.id !== activeRun?.id)} hasActiveRun={Boolean(activeRun)} />
                )}
              </Section>
            </>
          )}
        </KeyboardAwareScrollView>
      </Screen>
    </>
  );
}
