import type { Href } from "expo-router";
import { View } from "react-native";

import { DeployStatusPill } from "@/components/domain";
import { Divider, Row, Section, Skeleton, Surface, Text } from "@/components/ui";
import { plural } from "@/lib/format";
import { useDeployment, useNavigatorRun } from "@/lib/queries";
import { routes } from "@/lib/routes";
import type { Approval } from "@/lib/types";
import { useTheme } from "@/theme";

/**
 * What the decision is about, read from the record it points at: the plan a
 * deployment would apply, or the step the Navigator wants to run. The link is
 * there from the first frame; the summary fills in when its record loads.
 */
export function ApprovalContext({ approval, onOpen }: { approval: Approval; onOpen: (href: Href) => void }) {
  const t = useTheme();
  const deployment = useDeployment(approval.deploymentId);
  const run = useNavigatorRun(approval.runId);
  const step = run.data?.steps.find((candidate) => candidate.id === approval.stepId);
  const { deploymentId, runId } = approval;

  if (!deploymentId && !runId) return null;

  return (
    <View style={{ gap: t.space.xl }}>
      {deploymentId ? (
        <Section title="Plan">
          <Surface proposed padded={false}>
            <View style={{ padding: t.space.lg, gap: t.space.sm }}>
              {deployment.data ? (
                <>
                  <Text variant="body" selectable>
                    {deployment.data.changeSummary}
                  </Text>
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: t.space.md }}>
                    <Text variant="meta" tone="faint" tabular>
                      {`${plural(deployment.data.steps.length, "step")} will run`}
                    </Text>
                    <DeployStatusPill status={deployment.data.status} />
                  </View>
                </>
              ) : deployment.error ? (
                <Text variant="secondary" tone="mute">
                  The plan summary did not load. The full deployment is one tap below.
                </Text>
              ) : (
                <Lines />
              )}
            </View>
            <Divider />
            <Row title="View deployment" subtitle="Every change and step, before you decide." onPress={() => onOpen(routes.deployment(deploymentId))} />
          </Surface>
        </Section>
      ) : null}

      {runId ? (
        <Section title="Navigator run">
          <Surface padded={false}>
            <View style={{ padding: t.space.lg, gap: t.space.sm }}>
              {step ? (
                <>
                  <Text variant="bodyStrong" selectable>
                    {step.title}
                  </Text>
                  <Text variant="secondary" tone="mute" selectable>
                    {step.rationale}
                  </Text>
                </>
              ) : run.data ? (
                <Text variant="secondary" tone="mute" selectable>
                  {run.data.goal}
                </Text>
              ) : run.error ? (
                <Text variant="secondary" tone="mute">
                  The step's rationale did not load. The full run is one tap below.
                </Text>
              ) : (
                <Lines />
              )}
            </View>
            <Divider />
            <Row title="View run" subtitle="The goal, every step and why." onPress={() => onOpen(routes.navigatorRun(runId))} />
          </Surface>
        </Section>
      ) : null}
    </View>
  );
}

function Lines() {
  return (
    <>
      <Skeleton width="90%" />
      <Skeleton width="55%" height={12} />
    </>
  );
}
