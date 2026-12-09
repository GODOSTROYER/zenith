import { Stack, useRouter } from "expo-router";
import { Info, Maximize2, Minimize2, Waypoints } from "lucide-react-native";
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { Pressable, useWindowDimensions, View, type LayoutChangeEvent } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SimulatedChip } from "@/components/domain";
import { Button, EmptyState, ErrorNote, FilterChips, IconButton, Screen, Text } from "@/components/ui";
import { plural, rev } from "@/lib/format";
import { haptic } from "@/lib/haptics";
import { isTerminal, useBootstrap, useDeployment, useHealth, useProject } from "@/lib/queries";
import { routes } from "@/lib/routes";
import { latestDeployment, pickEnvironment, sortEnvironments } from "@/lib/selection";
import { useTheme } from "@/theme";

import { baselineOf, buildMapModel } from "./graph-model";
import { setInspectedNode, useInspectedNode } from "./inspected-node";
import { layoutSystemMap } from "./layout";
import { MapCanvas } from "./map-canvas";
import { MapLegend } from "./map-legend";
import { MapSkeleton } from "./map-skeleton";
import { MapViewport } from "./map-viewport";
import { mapMetrics, MIN_ZOOM } from "./metrics";
import type { MapView } from "./viewport-types";

/** The inspector sheet's resting detent (see the `node/[nodeId]` route options): the share of the screen it covers. */
const SHEET_DETENT = 0.55;

export interface SystemMapScreenProps {
  projectId: string;
  /** the environment whose health and deployed revision the map is read against */
  environmentId?: string;
}

/**
 * The system map. Focal element: the graph itself — routes, services and
 * resources in three tiers, laid out from the working manifest and nothing
 * else. Health and the proposed rail are read against the chosen environment.
 */
export function SystemMapScreen({ projectId, environmentId }: SystemMapScreenProps) {
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const project = useProject(projectId);
  const boot = useBootstrap();
  const environments = sortEnvironments(project.data?.environments ?? []);
  const environment = pickEnvironment(environments, environmentId);
  const health = useHealth(environment?.id);
  // The shell payload is polled slowly, so a deployment in flight is followed step by step.
  const latest = environment ? latestDeployment(boot.data, environment.id) : undefined;
  const followed = useDeployment(latest && !isTerminal(latest.status) ? latest.id : undefined);
  const deployment = followed.data ?? latest;
  const selectedId = useInspectedNode(projectId);
  const [legendOpen, setLegendOpen] = useState(false);
  const [view, setView] = useState<MapView>("actual");
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);

  const measure = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setBox((current) => (current && current.width === width && current.height === height ? current : { width, height }));
  };

  // When the followed deployment settles, what is deployed has changed: read it again.
  const settled = !!followed.data && isTerminal(followed.data.status);
  const resync = useEffectEvent(() => {
    void project.refetch();
    void health.refetch();
    void boot.refetch();
  });
  useEffect(() => {
    if (settled) resync();
  }, [settled]);

  let body: ReactNode;

  if (project.data) {
    const { project: record, revisions, pendingChanges } = project.data;
    const deployedRevision = revisions.find((revision) => revision.id === environment?.deployedRevisionId);
    const baseline = baselineOf(environment, revisions);

    const applying = deployment?.status === "applying" || deployment?.status === "verifying";
    const runningTargets = applying ? deployment.steps.filter((step) => step.status === "running").map((step) => step.targetId) : [];

    const model = buildMapModel({ manifest: record.workingManifest, baseline, health: health.data, deployed: !!environment?.deployedRevisionId, runningTargets });

    if (model.empty) {
      body = (
        <EmptyState
          icon={Waypoints}
          title="This project has no services yet."
          body="The map is drawn from the manifest. Add a service on the web workbench or ask the Navigator, and it appears here."
          action={{ label: "Ask the Navigator", onPress: () => router.push(routes.navigator(projectId)) }}
        />
      );
    } else {
      const open = (nodeId: string) => {
        haptic.tap();
        setInspectedNode(projectId, nodeId);
        router.push(routes.node(projectId, nodeId, environment?.id));
      };

      const pending = environment ? (pendingChanges[environment.id] ?? 0) : 0;
      let caption: string;
      if (!environment) caption = "Showing the working manifest. This project has no environment yet.";
      else if (baseline === null) caption = `Nothing is deployed to ${environment.name} yet. Every node here is proposed.`;
      else if (baseline === undefined) caption = `Showing the working manifest. The revision ${environment.name} runs could not be compared.`;
      else if (model.proposed === 0 && model.removed.length === 0) caption = `Matches ${rev(deployedRevision?.number)}, the revision ${environment.name} runs.`;
      else {
        const parts = [model.proposed > 0 ? plural(model.proposed, "proposed node") : "", model.removed.length > 0 ? `${plural(model.removed.length, "removal")} not drawn` : ""].filter(Boolean);
        caption = `Against ${rev(deployedRevision?.number)}: ${parts.join(", ")}.`;
      }
      const reviewable = !!environment && (pending > 0 || model.proposed > 0 || model.removed.length > 0);

      const width = box?.width ?? window.width;
      const layout = layoutSystemMap(
        model.nodes.map((node) => ({ id: node.id, tier: node.tier })),
        model.edges.map((edge) => ({ id: edge.id, from: edge.from, to: edge.to, label: edge.label })),
        width,
        mapMetrics(window.fontScale),
      );
      // Room under the last row for the home indicator and the floating control.
      const contentHeight = layout.height + insets.bottom + t.space.huge;
      const fitScale = box ? Math.max(MIN_ZOOM, Math.min(1, box.height / contentHeight)) : 1;
      const fitted = view === "fit" && fitScale < 1;
      const refresh = () => Promise.all([project.refetch(), health.refetch(), boot.refetch()]);

      body = (
        <View style={{ flex: 1 }}>
          <View style={{ paddingTop: t.space.sm, paddingBottom: t.space.md, gap: t.space.sm, borderBottomWidth: 1, borderBottomColor: t.c.rule }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm, paddingRight: t.space.md }}>
              {environment ? (
                <FilterChips
                  options={environments.map((e) => ({ value: e.id, label: e.name, tone: e.class === "production" ? ("prod" as const) : undefined }))}
                  value={environment.id}
                  onChange={(next) => router.setParams({ environmentId: next })}
                  style={{ flex: 1 }}
                  contentContainerStyle={{ paddingLeft: t.space.gutter, paddingRight: t.space.sm }}
                />
              ) : (
                <View style={{ flex: 1 }} />
              )}
              <IconButton icon={Info} label={legendOpen ? "Hide the legend" : "Show the legend"} filled={legendOpen} haptic="tap" onPress={() => setLegendOpen((isOpen) => !isOpen)} />
            </View>

            <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", columnGap: t.space.md, rowGap: t.space.xs, paddingHorizontal: t.space.gutter }}>
              <Text variant="meta" tone="mute" tabular style={{ flexShrink: 1 }}>
                {caption}
              </Text>
              {health.data?.simulated ? <SimulatedChip /> : null}
              {reviewable && environment ? (
                <Pressable accessibilityRole="link" accessibilityLabel={`Review the plan for ${environment.name}`} hitSlop={t.space.md} onPress={() => router.push(routes.deploy(projectId, environment.id))}>
                  <Text variant="meta" tone="signal" style={{ fontFamily: t.font.uiSemi }}>
                    Review plan
                  </Text>
                </Pressable>
              ) : null}
              {health.error && !health.data ? (
                <Pressable accessibilityRole="button" accessibilityLabel="Health could not be read. Try again" hitSlop={t.space.md} onPress={() => void health.refetch()}>
                  <Text variant="meta" tone="warn">
                    Health could not be read. Try again
                  </Text>
                </Pressable>
              ) : null}
            </View>

            {legendOpen ? <MapLegend environmentName={environment?.name} /> : null}
          </View>

          <View style={{ flex: 1 }} onLayout={measure}>
            {box ? (
              <MapViewport
                contentWidth={layout.width}
                contentHeight={contentHeight}
                width={box.width}
                height={box.height}
                view={view}
                fitScale={fitScale}
                onFree={() => setView("free")}
                focus={selectedId ? layout.byId[selectedId] : null}
                obstructed={Math.max(0, Math.min(window.height * SHEET_DETENT, box.height - t.hit * 2))}
                refreshing={project.isRefetching}
                onRefresh={refresh}>
                <MapCanvas model={model} layout={layout} selectedId={selectedId} onSelect={open} />
              </MapViewport>
            ) : null}
            <View style={{ position: "absolute", right: t.space.gutter, bottom: insets.bottom + t.space.lg, borderRadius: t.radius.control, borderCurve: "continuous", boxShadow: t.shadowRaised }}>
              <Button
                title={fitted ? "Actual size" : "Fit"}
                icon={fitted ? Minimize2 : Maximize2}
                variant="secondary"
                size="sm"
                haptic="tap"
                accessibilityHint={fitted ? "Shows the map at full size." : "Scales the map to show all of it."}
                onPress={() => setView(fitted ? "actual" : "fit")}
              />
            </View>
          </View>
        </View>
      );
    }
  } else if (project.error) {
    body = (
      <View style={{ padding: t.space.gutter }}>
        <ErrorNote error={project.error} title="The system could not be loaded" onRetry={() => void project.refetch()} />
      </View>
    );
  } else {
    body = <MapSkeleton />;
  }

  return (
    <Screen scroll={false} padded={false}>
      <Stack.Screen options={{ title: "System" }} />
      {body}
    </Screen>
  );
}
