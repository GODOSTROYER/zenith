import * as Linking from "expo-linking";
import { useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { ExternalLink } from "lucide-react-native";
import { View } from "react-native";

import { deployLabel, EnvChip, ProviderBadge, RevisionTag, SimulatedChip } from "@/components/domain";
import { Button, CopyField, IconButton, StatusDot, Text, useToast, type StatusTone } from "@/components/ui";
import { plural, rev, timeAgo } from "@/lib/format";
import { useApprovals } from "@/lib/queries";
import { routes } from "@/lib/routes";
import type { CloudConnection, Environment, Output, ProviderInfo } from "@/lib/types";
import { useTheme } from "@/theme";

import { browsableUrl, type EnvironmentPhase, type EnvironmentStatus } from "./environment-status";

const TITLE: Record<EnvironmentPhase, string> = {
  live: "Live",
  deploying: "Deploying…",
  rolling_back: "Rolling back…",
  awaiting_approval: "Awaiting approval",
  failed: "Failed",
  not_deployed: "Not deployed yet",
};

/** Status axis only — vermilion never means a state. */
const TONE: Record<EnvironmentPhase, StatusTone> = {
  live: "ok",
  deploying: "info",
  rolling_back: "info",
  awaiting_approval: "warn",
  failed: "err",
  not_deployed: "neutral",
};

/** When it happened and who did it, for the line beside the revision tag. */
function whenLine({ phase, deployment }: EnvironmentStatus): string | undefined {
  if (!deployment) return undefined;
  const ended = timeAgo(deployment.endedAt ?? deployment.createdAt);
  if (phase === "deploying" || phase === "rolling_back") return `Started ${timeAgo(deployment.startedAt ?? deployment.createdAt)} by ${deployment.actor.name}`;
  if (phase === "awaiting_approval") return `Requested ${timeAgo(deployment.createdAt)} by ${deployment.actor.name}`;
  if (phase === "failed") return `Stopped ${ended}`;
  if (deployment.status === "succeeded") return `Deployed ${ended} by ${deployment.actor.name}`;
  // Live or not deployed, with a latest deployment that changed nothing.
  return `Last deploy ${deployLabel(deployment.status).toLowerCase()} ${ended}`;
}

export interface EnvironmentHeroProps {
  environment: Environment;
  status: EnvironmentStatus;
  connection?: CloudConnection;
  provider?: ProviderInfo;
  /** addresses of what the environment serves now */
  urls: Output[];
}

/** The decision this deployment waits on: straight to its approval when one is listed, otherwise to the record. */
function ApprovalAction({ deploymentId }: { deploymentId: string }) {
  const router = useRouter();
  const approvals = useApprovals();
  const approval = approvals.data?.find((item) => item.deploymentId === deploymentId);
  return <Button title="Review approval" full onPress={() => router.push(approval ? routes.approval(approval.id) : routes.deployment(deploymentId))} />;
}

/**
 * The screen's focal element: the selected environment's state in words, what
 * it serves and where, and — when a deployment is moving, waiting or failed —
 * the one way into it.
 */
export function EnvironmentHero({ environment, status, connection, provider, urls }: EnvironmentHeroProps) {
  const t = useTheme();
  const router = useRouter();
  const toast = useToast();
  const { phase, deployment, liveRevision, targetRevision } = status;

  const shownRevision = phase === "live" || phase === "not_deployed" ? liveRevision : targetRevision;
  const when = whenLine(status);
  const where = [environment.region, connection?.label].filter(Boolean).join(" · ");
  const servingElsewhere = phase !== "live" && phase !== "not_deployed" && liveRevision && liveRevision.id !== targetRevision?.id;

  const summary =
    phase === "live"
      ? liveRevision?.message
      : phase === "not_deployed"
        ? `Nothing is running in ${environment.name} yet.`
        : phase === "failed"
          ? (deployment?.error ?? deployment?.changeSummary)
          : deployment?.changeSummary;

  const url = urls[0];
  const openUrl = async () => {
    if (!url) return;
    const href = browsableUrl(url.value);
    try {
      await WebBrowser.openBrowserAsync(href);
    } catch {
      try {
        await Linking.openURL(href);
      } catch {
        toast.show({ title: "Could not open the URL", body: "Copy it and open it in a browser instead.", tone: "err" });
      }
    }
  };

  return (
    <View style={{ gap: t.space.lg }}>
      <View style={{ gap: t.space.sm }}>
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: t.space.sm }}>
          <EnvChip name={environment.name} envClass={environment.class} />
          {where ? (
            <Text variant="meta" tone="faint" numberOfLines={1} style={{ flexShrink: 1 }}>
              {where}
            </Text>
          ) : null}
          {provider && provider.availability !== "available" ? <ProviderBadge provider={provider.id} availability={provider.availability} /> : null}
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.md }}>
          <StatusDot tone={TONE[phase]} pulse={phase === "deploying" || phase === "rolling_back"} size={10} />
          <Text variant="title" accessibilityRole="header" style={{ flexShrink: 1 }}>
            {TITLE[phase]}
          </Text>
        </View>

        {shownRevision || when ? (
          <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: t.space.sm }}>
            {shownRevision ? <RevisionTag number={shownRevision.number} /> : null}
            {when ? (
              <Text variant="meta" tone="mute" tabular style={{ flexShrink: 1 }}>
                {when}
              </Text>
            ) : null}
          </View>
        ) : null}

        {summary ? (
          <Text variant="secondary" tone="mute" numberOfLines={3} selectable={phase === "failed"}>
            {summary}
          </Text>
        ) : null}

        {servingElsewhere ? (
          <Text variant="secondary" tone="mute">
            {phase === "failed" ? "Still serving " : "Serving "}
            <Text variant="mono" tone="mute">
              {rev(liveRevision?.number)}
            </Text>
            {phase === "failed" ? "." : " in the meantime."}
          </Text>
        ) : null}
      </View>

      {url ? (
        <View style={{ gap: t.space.sm }}>
          <View style={{ flexDirection: "row", alignItems: "flex-end", gap: t.space.sm }}>
            <View style={{ flex: 1 }}>
              <CopyField label="Live URL" value={url.value} />
            </View>
            <IconButton icon={ExternalLink} label={url.simulated ? "Open live URL — unavailable for simulated output" : "Open live URL in the browser"} filled disabled={!!url.simulated} onPress={openUrl} />
          </View>
          {url.simulated ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm }}>
              <SimulatedChip />
              <Text variant="meta" tone="faint" style={{ flex: 1 }}>
                A sandbox address. Nothing is served there to open.
              </Text>
            </View>
          ) : null}
          {urls.length > 1 ? (
            <Text variant="meta" tone="faint">
              {`${plural(urls.length - 1, "more address", "more addresses")} listed under Deploys.`}
            </Text>
          ) : null}
        </View>
      ) : null}

      {deployment && (phase === "deploying" || phase === "rolling_back") ? (
        <Button title="Watch progress" variant="secondary" size="sm" style={{ alignSelf: "flex-start" }} onPress={() => router.push(routes.deployment(deployment.id))} />
      ) : null}
      {deployment && phase === "awaiting_approval" ? <ApprovalAction deploymentId={deployment.id} /> : null}
      {deployment && phase === "failed" ? (
        <Button title="View deployment" variant="secondary" size="sm" style={{ alignSelf: "flex-start" }} onPress={() => router.push(routes.deployment(deployment.id))} />
      ) : null}
    </View>
  );
}
