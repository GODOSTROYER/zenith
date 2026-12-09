import { useRouter } from "expo-router";
import { SearchX } from "lucide-react-native";
import { useEffect, type ReactNode } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { healthTone, NodeIcon, nodeKindLabel, type NodeKind } from "@/components/domain";
import { Button, Chip, EmptyState, ErrorNote, Screen, SheetHeader, SkeletonRows, Surface, Text } from "@/components/ui";
import { rev } from "@/lib/format";
import { useBootstrap, useHealth, useProject } from "@/lib/queries";
import { routes } from "@/lib/routes";
import { findNode, pickEnvironment, sortEnvironments } from "@/lib/selection";
import type { HealthState, Ownership } from "@/lib/types";
import { baselineOf, nodeChange, OWNERSHIP_LABEL } from "@/screens/system-map/graph-model";
import { clearInspectedNode, setInspectedNode } from "@/screens/system-map/inspected-node";
import { useTheme } from "@/theme";

import { resourceSummary, routeSummary, serviceSummary } from "./explain";
import { NodeBindings } from "./node-bindings";
import { ResourceInspector } from "./resource-inspector";
import { RouteInspector } from "./route-inspector";
import { ServiceInspector } from "./service-inspector";

export interface NodeInspectorScreenProps {
  projectId: string;
  nodeId: string;
  /** the environment health and the deployed revision are read against */
  environmentId?: string;
}

/**
 * The node inspector sheet: one service, resource or route explained in plain
 * language. Focal element: the sentence under the name — what this node is
 * and does — then its state, its facts and what it is bound to.
 */
export function NodeInspectorScreen({ projectId, nodeId, environmentId }: NodeInspectorScreenProps) {
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const project = useProject(projectId);
  const boot = useBootstrap();
  const environment = pickEnvironment(sortEnvironments(project.data?.environments ?? []), environmentId);
  const health = useHealth(environment?.id);

  // While this sheet is up, the map behind it treats the node as selected.
  useEffect(() => {
    setInspectedNode(projectId, nodeId);
    return () => clearInspectedNode(projectId, nodeId);
  }, [projectId, nodeId]);

  const close = () => (router.canGoBack() ? router.back() : router.replace(routes.system(projectId, environment?.id)));

  let title = "Node";
  let subtitle: string | undefined;
  let body: ReactNode;

  if (project.data) {
    const manifest = project.data.project.workingManifest;
    const node = findNode(manifest, nodeId);
    if (!node) {
      body = <EmptyState icon={SearchX} title="This node is no longer in the manifest." body="It was removed from the working manifest, or the link is out of date." action={{ label: "Close", onPress: close }} />;
    } else {
      const kind: NodeKind = node.nodeType === "route" ? "route" : node.kind;
      const ownership: Ownership = node.nodeType === "route" ? "managed" : node.ownership;
      const name = node.nodeType === "route" ? node.host : node.name;
      title = name;
      subtitle = nodeKindLabel(kind);

      const deployedRevision = project.data.revisions.find((revision) => revision.id === environment?.deployedRevisionId);
      const change = nodeChange(manifest, baselineOf(environment, project.data.revisions), nodeId);
      const difference = !change || !environment ? undefined : change.kind === "new" ? `Not deployed to ${environment.name} yet. The next deploy there creates it.` : `Differs from ${rev(deployedRevision?.number)} on ${environment.name}: ${change.fields.join(", ")}. Nothing is applied until you deploy.`;

      const reported = node.nodeType === "service" ? health.data?.services.find((service) => service.serviceId === node.id)?.state : undefined;
      const state: HealthState | undefined = node.nodeType !== "service" || !health.data || !environment ? undefined : !environment.deployedRevisionId ? "not_deployed" : (reported ?? "unknown");

      const summary = node.nodeType === "service" ? serviceSummary(node) : node.nodeType === "resource" ? resourceSummary(node) : routeSummary(manifest, node);
      const reviewPlan = environment ? () => router.push(routes.deploy(projectId, environment.id)) : undefined;

      body = (
        <>
          <View style={{ gap: t.space.md }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.md }}>
              <NodeIcon kind={kind} size={t.hit} tone={state ? healthTone(state) : "neutral"} />
              <Text variant="body" selectable style={{ flex: 1 }}>
                {summary}
              </Text>
            </View>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: t.space.sm }}>
              <Chip label={OWNERSHIP_LABEL[ownership]} outline={ownership !== "managed"} />
              {change ? <Chip label={change.kind === "new" ? "Proposed, new" : "Proposed change"} tone="signal" /> : null}
            </View>
          </View>

          {/* A service says this in its Scale section, next to the controls that cause it. */}
          {difference && node.nodeType !== "service" ? (
            <Surface proposed>
              <Text variant="secondary" selectable>
                {difference}
              </Text>
              <Button title="Review plan" size="sm" full onPress={reviewPlan} />
            </Surface>
          ) : null}

          {node.nodeType === "service" ? (
            <ServiceInspector
              projectId={projectId}
              service={node}
              environment={environment}
              health={{ data: health.data, loading: health.isPending, error: health.error, retry: () => void health.refetch() }}
              role={boot.data?.role}
              difference={difference}
              onReviewPlan={reviewPlan}
              onOpenLogs={environment ? () => router.push(routes.logs(projectId, environment.id, node.id)) : undefined}
              onOpenMetrics={environment ? () => router.push(routes.observe(projectId, environment.id)) : undefined}
            />
          ) : node.nodeType === "resource" ? (
            <ResourceInspector resource={node} />
          ) : (
            <RouteInspector route={node} />
          )}

          <NodeBindings manifest={manifest} nodeId={nodeId} onOpen={(otherId) => router.replace(routes.node(projectId, otherId, environment?.id))} />
        </>
      );
    }
  } else if (project.error) {
    body = <ErrorNote error={project.error} title="This node could not be loaded" onRetry={() => void project.refetch()} />;
  } else {
    body = <SkeletonRows count={5} />;
  }

  return (
    <Screen padded={false} keyboardAware={false} style={{ backgroundColor: t.c.overlay }} contentStyle={{ paddingBottom: t.space.xxxl + (process.env.EXPO_OS === "ios" ? 0 : insets.bottom) }}>
      <SheetHeader title={title} subtitle={subtitle} onClose={close} />
      <View style={{ paddingHorizontal: t.space.gutter, paddingTop: t.space.xs, gap: t.space.xl }}>{body}</View>
    </Screen>
  );
}
