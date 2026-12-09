import { Stack, useRouter } from "expo-router";
import { LockKeyhole, ShieldCheck } from "lucide-react-native";
import { useState, type ComponentProps } from "react";
import { View } from "react-native";

import { Callout, EmptyState, ErrorNote, FilterChips, RowGroup, Screen, Section, Text } from "@/components/ui";
import { plural } from "@/lib/format";
import { useBootstrap, useFindings, useProject, useSecrets } from "@/lib/queries";
import { routes } from "@/lib/routes";
import { findNode, nodeName } from "@/lib/selection";
import type { ProjectDetail, SecurityFinding } from "@/lib/types";
import { useTheme } from "@/theme";

import { FindingRow, type FindingTarget } from "./finding-row";
import { matchesFilter, postureDetail, postureSentence, reviewEnvironment, sortFindings, type FindingFilter } from "./findings";
import { SecretsSection } from "./secrets-section";
import { SecuritySkeleton } from "./security-skeleton";

/**
 * Security — what the configuration scanner found, what would fix it, and
 * which secrets the project holds (by name only).
 *
 * Focal element: the posture sentence. The phone reads and routes; fixes are
 * typed actions that run from the web app or the Navigator, so nothing on this
 * screen pretends to apply one.
 */
export function SecurityScreen({ projectId }: { projectId: string }) {
  const t = useTheme();
  const router = useRouter();
  const project = useProject(projectId);
  const findings = useFindings(projectId);
  const secrets = useSecrets(projectId);
  const readOnly = useBootstrap().data?.role === "viewer";

  const [filter, setFilter] = useState<FindingFilter>("open");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // The spinner belongs to the pull, not to background refetches.
  const [refreshing, setRefreshing] = useState(false);
  const refresh = () => {
    setRefreshing(true);
    void Promise.allSettled([project.refetch(), findings.refetch(), secrets.refetch()]).finally(() => setRefreshing(false));
  };

  const findingsBlock = (detail: ProjectDetail) => {
    if (findings.isPending) return <SecuritySkeleton />;
    if (!findings.data) return <ErrorNote error={findings.error} title="Findings did not load" onRetry={() => void findings.refetch()} />;

    const all = findings.data;
    const open = all.filter((finding) => finding.status === "open");
    const pendingCount = all.filter((finding) => finding.status === "fixed_pending_deploy").length;
    const shown = sortFindings(all.filter((finding) => matchesFilter(finding, filter)));
    const manifest = detail.project.workingManifest;

    const row = (finding: SecurityFinding) => {
      const targetId = finding.targetId;
      // A finding about an environment's policy targets the environment itself; the chip says so.
      const environment = detail.environments.find((env) => env.id === (finding.environmentId ?? targetId));
      const node = targetId ? findNode(manifest, targetId) : undefined;
      const target: FindingTarget | undefined =
        targetId && targetId !== environment?.id
          ? { name: nodeName(manifest, targetId), node: node ? { nodeType: node.nodeType, kind: node.nodeType === "route" ? "route" : node.kind } : undefined }
          : undefined;
      const planEnvironment = finding.status === "fixed_pending_deploy" ? reviewEnvironment(finding, detail.environments, detail.pendingChanges) : undefined;
      return (
        <FindingRow
          key={finding.id}
          finding={finding}
          expanded={expandedId === finding.id}
          onToggle={() => setExpandedId((current) => (current === finding.id ? null : finding.id))}
          target={target}
          environment={environment}
          readOnly={readOnly}
          onAskNavigator={() => router.push(routes.navigator(projectId))}
          onReviewPlan={planEnvironment ? () => router.push(routes.deploy(projectId, planEnvironment.id)) : undefined}
          onInspectTarget={targetId && node ? () => router.push(routes.node(projectId, targetId, finding.environmentId)) : undefined}
        />
      );
    };

    const empty = (): ComponentProps<typeof EmptyState> => {
      if (all.length === 0) {
        return { icon: ShieldCheck, title: "Nothing found", body: "The scanner has not flagged anything in this project’s configuration. That is a reading of the working copy, not a verification of live infrastructure." };
      }
      const showOpen = open.length > 0 ? { label: "Show open findings", onPress: () => setFilter("open") } : undefined;
      if (filter === "pending") return { title: "No fixes waiting on a deploy", body: "A finding moves here when its fix is in the working manifest but not yet deployed.", action: showOpen };
      if (filter === "resolved") return { title: "Nothing resolved yet", body: "Findings that were fixed and deployed, or dismissed with a reason, are kept here.", action: showOpen };
      if (pendingCount > 0) {
        return {
          icon: ShieldCheck,
          title: `${plural(pendingCount, "fix", "fixes")} waiting on a deploy`,
          body: "Nothing else is open. A fix counts as done once a deploy carries it to the environment.",
          action: { label: "Show pending fixes", onPress: () => setFilter("pending") },
        };
      }
      return { icon: ShieldCheck, title: "Nothing to review", body: "Every finding so far has been resolved or dismissed.", action: { label: "Show all findings", onPress: () => setFilter("all") } };
    };

    return (
      <>
        <View style={{ gap: t.space.sm }}>
          <Text variant="title" accessibilityRole="header">
            {postureSentence(open)}
          </Text>
          <Text variant="secondary" tone="mute">
            {postureDetail(open.length, pendingCount)}
          </Text>
        </View>
        {findings.isRefetchError ? <Callout tone="warn" title="These findings may be out of date" body="The last refresh failed, so this is the list from the previous load. Pull down to try again." /> : null}
        <View style={{ gap: t.space.md }}>
          {all.length > 0 ? (
            <FilterChips
              options={[
                { value: "open", label: "Open", count: open.length },
                { value: "pending", label: "Fixed, pending deploy", count: pendingCount > 0 ? pendingCount : undefined },
                { value: "resolved", label: "Resolved" },
                { value: "all", label: "All" },
              ]}
              value={filter}
              onChange={setFilter}
            />
          ) : null}
          <Section footnote="Scope: this project’s working configuration and environment policies. Findings are not a live vulnerability scan.">
            {shown.length === 0 ? <EmptyState {...empty()} /> : <RowGroup>{shown.map(row)}</RowGroup>}
          </Section>
        </View>
      </>
    );
  };

  const body = () => {
    if (project.isPending) return <SecuritySkeleton />;
    if (!project.data) return <ErrorNote error={project.error} title="This project did not load" onRetry={() => void project.refetch()} />;
    return (
      <>
        {readOnly ? <Callout tone="info" icon={LockKeyhole} body="You have read-only access. You can read findings and secret names here; an editor or admin runs fixes and deploys them." /> : null}
        {findingsBlock(project.data)}
        <SecretsSection secrets={secrets.data} loading={secrets.isPending} error={secrets.error} onRetry={() => void secrets.refetch()} manifest={project.data.project.workingManifest} />
      </>
    );
  };

  return (
    <>
      <Stack.Screen options={{ title: "Security" }} />
      <Screen refreshing={refreshing} onRefresh={refresh}>
        {body()}
      </Screen>
    </>
  );
}
