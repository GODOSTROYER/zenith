import { Stack, useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { RoleChip } from "@/components/domain";
import { CopyField, ErrorNote, KeyValue, Row, RowGroup, Screen, Section, Skeleton, SkeletonRows, Surface, Text } from "@/components/ui";
import { useAlerts, useBootstrap, useProject } from "@/lib/queries";
import { routes } from "@/lib/routes";
import type { ProjectDetail } from "@/lib/types";
import { useTheme } from "@/theme";

import { AlertChannels } from "./alert-channels";
import { AlertRules } from "./alert-rules";
import { EnvironmentGroup } from "./environment-group";
import { alertRuleGate, dateLabel, originLabel } from "./settings-labels";

/**
 * Project settings on the phone: what the project is, where each environment
 * runs and what guards it, and the one thing worth changing from anywhere —
 * whether an alert rule is on. Everything else is read here and edited on the web.
 */
export function ProjectSettingsScreen({ projectId }: { projectId: string }) {
  const project = useProject(projectId);
  const boot = useBootstrap();
  const alerts = useAlerts(projectId);
  const [pulling, setPulling] = useState(false);

  const refresh = () => {
    setPulling(true);
    void Promise.all([project.refetch(), boot.refetch(), alerts.refetch()]).finally(() => setPulling(false));
  };

  return (
    <>
      <Stack.Screen options={{ title: "Settings" }} />
      <Screen refreshing={pulling} onRefresh={refresh}>
        {project.data ? <Settings detail={project.data} /> : project.error ? <ErrorNote error={project.error} onRetry={() => void project.refetch()} title="This project's settings did not load" /> : <Loading />}
      </Screen>
    </>
  );
}

function Settings({ detail }: { detail: ProjectDetail }) {
  const t = useTheme();
  const router = useRouter();
  const boot = useBootstrap();
  const alerts = useAlerts(detail.project.id);

  const { project, environments, revisions } = detail;
  const bootFailed = !boot.data && !!boot.error;
  const role = boot.data?.role;
  const lockedReason = bootFailed ? "Your role in this workspace did not load. Pull down to try again." : alertRuleGate(role, boot.data?.catalog);

  return (
    <>
      <Section title="Project">
        <Surface>
          <View>
            <KeyValue label="Name" value={project.name} />
            <KeyValue label="Slug" value={project.slug} mono />
            {boot.data ? <KeyValue label="Workspace" value={boot.data.workspace.name} /> : null}
            <KeyValue label="Created" value={dateLabel(project.createdAt)} />
            <KeyValue label="Origin" value={originLabel(project.origin)} />
            {role ? (
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: t.space.lg, paddingVertical: t.space.xs }}>
                <Text variant="secondary" tone="mute">
                  Your role
                </Text>
                <RoleChip role={role} />
              </View>
            ) : null}
          </View>
          <CopyField label="Project ID" value={project.id} />
        </Surface>
      </Section>

      <Section title={`Environments · ${environments.length}`} footnote="Read-only on mobile. Regions, connections and policies are edited on the web, where every change is previewed as a plan first.">
        {environments.length === 0 ? (
          <Text variant="secondary" tone="faint">
            No environments yet. Create one on the web to give this project somewhere to run.
          </Text>
        ) : (
          <View style={{ gap: t.space.md }}>
            {environments.map((environment) => (
              <EnvironmentGroup
                key={environment.id}
                environment={environment}
                deployedRevision={revisions.find((revision) => revision.id === environment.deployedRevisionId)?.number}
                connections={boot.data?.connections}
                connectionsFailed={bootFailed}
                providers={boot.data?.providers ?? []}
                onOpenConnection={(connectionId) => router.push(routes.connection(connectionId))}
              />
            ))}
          </View>
        )}
      </Section>

      <Section title="Alert rules" footnote={alerts.data ? (lockedReason ?? "Thresholds and new rules are edited on the web, under Observe.") : undefined}>
        {alerts.data ? (
          <AlertRules projectId={project.id} rules={alerts.data.rules} environments={environments} channels={boot.data?.settings.alertChannels} lockedReason={lockedReason} onChanged={() => alerts.refetch()} />
        ) : alerts.error ? (
          <ErrorNote error={alerts.error} onRetry={() => void alerts.refetch()} title="Alert rules did not load" />
        ) : (
          <SkeletonRows count={2} />
        )}
      </Section>

      <Section title="Delivery channels" footnote={boot.data ? "Shared by the whole workspace. A channel holds a credential, so channels are managed on the web." : undefined}>
        {boot.data ? <AlertChannels channels={boot.data.settings.alertChannels} /> : boot.error ? <ErrorNote error={boot.error} onRetry={() => void boot.refetch()} title="Workspace settings did not load" /> : <SkeletonRows count={2} />}
      </Section>

      <Section title="Export" footnote="The Terraform and operations README for an environment are generated on the web.">
        <RowGroup>
          <Row title="Manifest source" subtitle="Read the manifest, or share it as JSON." onPress={() => router.push(routes.source(project.id))} />
        </RowGroup>
      </Section>
    </>
  );
}

function Loading() {
  const t = useTheme();
  return (
    <>
      <View style={{ gap: t.space.sm }}>
        <Skeleton width="25%" height={12} />
        <SkeletonRows count={3} />
      </View>
      <View style={{ gap: t.space.sm }}>
        <Skeleton width="35%" height={12} />
        <SkeletonRows count={4} />
      </View>
      <View style={{ gap: t.space.sm }}>
        <Skeleton width="30%" height={12} />
        <SkeletonRows count={2} />
      </View>
    </>
  );
}
