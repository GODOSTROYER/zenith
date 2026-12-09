import { Stack, useRouter } from "expo-router";
import { Layers, Sparkles } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import Animated, { FadeIn, ReduceMotion } from "react-native-reanimated";

import { Button, EmptyState, ErrorNote, IconButton, Screen } from "@/components/ui";
import type { ZenithError } from "@/lib/client/contract";
import { haptic } from "@/lib/haptics";
import { useAlerts, useBootstrap, useCost, useDeployments, useFindings, useHealth, useMetrics, useProject } from "@/lib/queries";
import { routes } from "@/lib/routes";
import { latestDeployment, pickEnvironment, sortEnvironments } from "@/lib/selection";
import { ease, useTheme } from "@/theme";

import { EnvironmentHero } from "./environment-hero";
import { describeEnvironment, servingDeployment, toLoadable, urlOutputs } from "./environment-status";
import { EnvironmentSwitcher } from "./environment-switcher";
import { ExploreList } from "./explore-list";
import { FiringAlerts } from "./firing-alerts";
import { PendingChanges } from "./pending-changes";
import { ProjectHomeSkeleton } from "./project-home-skeleton";
import { VitalsLedger } from "./vitals-ledger";

/**
 * Project home — the hub every project flow starts from.
 *
 * Focal element: the selected environment's state in words, and the one action
 * available for it (review the plan, review the approval, or watch the deploy).
 * Everything else is a ledger row or a way out.
 */
export function ProjectHomeScreen({ projectId, environmentId }: { projectId: string; environmentId?: string }) {
  const t = useTheme();
  const router = useRouter();
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const project = useProject(projectId);
  const boot = useBootstrap();
  const detail = project.data;

  // Selection is local: the route param only seeds it, production is the default.
  const environments = sortEnvironments(detail?.environments ?? []);
  const environment = pickEnvironment(environments, pickedId ?? environmentId);
  const envId = environment?.id;
  const latest = envId ? latestDeployment(boot.data, envId) : undefined;

  const health = useHealth(envId);
  const cost = useCost(envId);
  const metrics = useMetrics(envId, "24h");
  const findings = useFindings(detail ? projectId : undefined);
  const alerts = useAlerts(detail ? projectId : undefined);
  // Bootstrap carries only the latest deployment. When that one did not succeed
  // but the environment still serves something, the live URL is further back.
  const servesOlder = !!environment?.deployedRevisionId && !!latest && latest.status !== "succeeded";
  const history = useDeployments(servesOlder ? envId : undefined);

  // The project payload (deployed revision, pending counts) is not polled; the
  // bootstrap is. When a deployment of this project changes state, catch up.
  const signature = boot.data
    ? boot.data.deployments
        .filter((deployment) => deployment.projectId === projectId)
        .map((deployment) => `${deployment.id}:${deployment.status}`)
        .join("|")
    : null;
  const seenSignature = useRef(signature);
  const refetchProject = project.refetch;
  useEffect(() => {
    if (signature === null || seenSignature.current === signature) return;
    const first = seenSignature.current === null;
    seenSignature.current = signature;
    if (!first) void refetchProject({ cancelRefetch: false });
  }, [signature, refetchProject]);

  const onRefresh = () => {
    setRefreshing(true);
    const jobs: Promise<unknown>[] = [project.refetch(), boot.refetch()];
    if (detail) jobs.push(findings.refetch(), alerts.refetch());
    if (envId) jobs.push(health.refetch(), cost.refetch(), metrics.refetch());
    if (servesOlder) jobs.push(history.refetch());
    void Promise.all(jobs).finally(() => setRefreshing(false));
  };

  const onPickEnvironment = (nextId: string) => {
    if (nextId === envId) return;
    haptic.select();
    setPickedId(nextId);
  };

  const error = (!detail && project.error) || (!boot.data && boot.error) || null;
  const notFound = !detail && (project.error as ZenithError | null)?.status === 404;
  const loading = project.isPending || boot.isPending;
  const title = detail?.project.name ?? boot.data?.projects.find((candidate) => candidate.id === projectId)?.name ?? (error ? "Project" : "");

  const status = environment && detail ? describeEnvironment(environment, latest, detail.revisions) : undefined;
  const connection = boot.data?.connections.find((candidate) => candidate.id === environment?.connectionId);
  const provider = boot.data?.providers.find((candidate) => candidate.id === connection?.provider);
  const firing = (alerts.data?.events ?? []).filter((event) => event.environmentId === envId && !event.resolvedAt && !event.acknowledgedAt);

  return (
    <>
      <Stack.Screen
        options={{
          title,
          headerRight: detail ? () => <IconButton icon={Sparkles} label="Ask the Navigator about this project" tone="nav" onPress={() => router.push(routes.navigator(projectId))} /> : undefined,
        }}
      />
      <Screen refreshing={refreshing} onRefresh={onRefresh}>
        {error ? (
          <>
            <ErrorNote
              error={error}
              title={notFound ? "Project not found" : "Could not load this project"}
              onRetry={() => {
                void project.refetch();
                void boot.refetch();
              }}
            />
            <Button
              title="Back to projects"
              variant="secondary"
              style={{ alignSelf: "flex-start" }}
              onPress={() => (router.canGoBack() ? router.back() : router.replace(routes.projects()))}
            />
          </>
        ) : loading || !detail ? (
          <ProjectHomeSkeleton />
        ) : (
          <>
            {environment && status ? (
              <>
                <EnvironmentSwitcher environments={environments} value={environment.id} onChange={onPickEnvironment} />
                {/* Keyed by environment: a new selection fades in (opacity only), so the swap never reads as a jump. */}
                <Animated.View key={environment.id} entering={FadeIn.duration(t.duration.base).easing(ease.out).reduceMotion(ReduceMotion.Never)} style={{ gap: t.space.xl }}>
                  <EnvironmentHero environment={environment} status={status} connection={connection} provider={provider} urls={urlOutputs(servingDeployment(environment, latest, history.data))} />
                  <FiringAlerts events={firing} />
                  <PendingChanges projectId={projectId} environment={environment} count={detail.pendingChanges[environment.id] ?? 0} status={status} role={boot.data?.role} />
                  <VitalsLedger
                    projectId={projectId}
                    environmentId={environment.id}
                    health={toLoadable(health)}
                    metrics={toLoadable(metrics, metrics.isPlaceholderData)}
                    cost={toLoadable(cost)}
                  />
                </Animated.View>
              </>
            ) : (
              <EmptyState
                icon={Layers}
                title="No environments yet"
                body="This project has nowhere to deploy to. Add an environment in project settings."
                action={{ label: "Open settings", onPress: () => router.push(routes.projectSettings(projectId)) }}
              />
            )}
            <ExploreList project={detail.project} revisions={detail.revisions} environmentId={envId} latest={latest} findings={toLoadable(findings)} />
          </>
        )}
      </Screen>
    </>
  );
}
