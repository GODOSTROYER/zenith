import { Stack, useRouter } from "expo-router";
import { FileJson, Lock } from "lucide-react-native";
import { useState } from "react";
import { View } from "react-native";

import { EnvChip } from "@/components/domain";
import { Divider, EmptyState, ErrorNote, Icon, Row, Screen, Section, SegmentedControl, Skeleton, SkeletonRows, Surface, Text } from "@/components/ui";
import { plural } from "@/lib/format";
import { haptic } from "@/lib/haptics";
import { useProject } from "@/lib/queries";
import { routes } from "@/lib/routes";
import type { ProjectDetail } from "@/lib/types";
import { useTheme } from "@/theme";

import { ManifestJson } from "./manifest-json";
import { isEmptyManifest, manifestSentence } from "./manifest-labels";
import { ManifestOutline } from "./manifest-outline";

type SourceView = "outline" | "json";

const VIEWS: { value: SourceView; label: string }[] = [
  { value: "outline", label: "Outline" },
  { value: "json", label: "JSON" },
];

/**
 * Source — the system as code, read-only on the phone.
 * Focal element: the manifest ledger. Everything above it is one sentence.
 */
export function SourceScreen({ projectId }: { projectId: string }) {
  const project = useProject(projectId);
  const [pulling, setPulling] = useState(false);

  const refresh = () => {
    setPulling(true);
    void project.refetch().finally(() => setPulling(false));
  };

  return (
    <>
      <Stack.Screen options={{ title: "Source" }} />
      <Screen refreshing={pulling} onRefresh={refresh}>
        {project.data ? <Source detail={project.data} /> : project.error ? <ErrorNote error={project.error} onRetry={() => void project.refetch()} title="The manifest did not load" /> : <Loading />}
      </Screen>
    </>
  );
}

function Source({ detail }: { detail: ProjectDetail }) {
  const t = useTheme();
  const router = useRouter();
  const [view, setView] = useState<SourceView>("outline");

  const { project, environments, pendingChanges } = detail;
  const manifest = project.workingManifest;
  const pending = environments.filter((environment) => (pendingChanges[environment.id] ?? 0) > 0);
  // The file a share produces is exactly the text shown.
  const json = JSON.stringify(manifest, null, 2);

  return (
    <>
      <View style={{ gap: t.space.xs }}>
        <Text variant="heading">{manifestSentence(manifest)}</Text>
        <Text variant="monoSmall" tone="faint">{`manifest v${manifest.version} · working copy`}</Text>
      </View>

      {pending.length > 0 ? (
        <Section title="Not yet applied">
          <Surface proposed padded={false}>
            {pending.map((environment, index) => (
              <View key={environment.id}>
                {index > 0 ? <Divider inset={t.space.lg} /> : null}
                <Row
                  title={plural(pendingChanges[environment.id] ?? 0, "undeployed change")}
                  subtitle="Review the plan and its cost before anything applies."
                  trailing={<EnvChip name={environment.name} envClass={environment.class} />}
                  onPress={() => router.push(routes.deploy(project.id, environment.id))}
                />
              </View>
            ))}
          </Surface>
        </Section>
      ) : null}

      <SegmentedControl
        options={VIEWS}
        value={view}
        onChange={(next) => {
          haptic.select();
          setView(next);
        }}
      />

      {view === "json" ? (
        <ManifestJson json={json} slug={project.slug} />
      ) : isEmptyManifest(manifest) ? (
        <EmptyState icon={FileJson} title="This manifest is empty" body="Nothing is declared yet. Add a service on the web and it appears here as soon as it is saved." />
      ) : (
        <ManifestOutline manifest={manifest} onOpenNode={(nodeId) => router.push(routes.node(project.id, nodeId))} />
      )}

      <View style={{ flexDirection: "row", gap: t.space.sm, alignItems: "flex-start" }}>
        <View style={{ paddingTop: t.space.hair }}>
          <Icon icon={Lock} tone="faint" size={14} />
        </View>
        <Text variant="meta" tone="faint" style={{ flex: 1 }}>
          Read-only on mobile. Edit the manifest on the web; every edit becomes a plan before it applies.
        </Text>
      </View>
    </>
  );
}

function Loading() {
  const t = useTheme();
  return (
    <>
      <View style={{ gap: t.space.sm }}>
        <Skeleton width="85%" height={20} />
        <Skeleton width="45%" height={12} />
      </View>
      <Skeleton height={40} radius={t.radius.control} />
      <SkeletonRows count={3} />
      <SkeletonRows count={2} />
    </>
  );
}
