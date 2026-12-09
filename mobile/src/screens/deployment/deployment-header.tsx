import type { ReactNode } from "react";
import { View } from "react-native";

import { ActorDot, CostDelta, DeployStatusPill, EnvChip, RevisionTag, SimulatedChip } from "@/components/domain";
import { Divider, Text } from "@/components/ui";
import { clock, dayLabel } from "@/lib/format";
import { isTerminal } from "@/lib/queries";
import type { Deployment, Environment } from "@/lib/types";
import { useTheme } from "@/theme";

import { Elapsed } from "./elapsed";

export interface DeploymentHeaderProps {
  deployment: Deployment;
  projectName: string | undefined;
  environment: Environment | undefined;
  revisionNumber: number | undefined;
  /** the sandbox provider ran (or is running) this deployment */
  simulated: boolean;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: t.space.lg, paddingVertical: t.space.sm }}>
      <Text variant="secondary" tone="mute">
        {label}
      </Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm, flexShrink: 1 }}>{children}</View>
    </View>
  );
}

/** Where, what and who: the quiet block above whatever the deployment is doing now. */
export function DeploymentHeader({ deployment, projectName, environment, revisionNumber, simulated }: DeploymentHeaderProps) {
  const t = useTheme();
  const waiting = deployment.status === "awaiting_approval";
  const done = isTerminal(deployment.status);
  const began = deployment.startedAt ?? deployment.createdAt;

  return (
    <View style={{ gap: t.space.md }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: t.space.sm }}>
        <Text variant="bodyStrong" numberOfLines={1} style={{ flexShrink: 1 }}>
          {projectName ?? "Project"}
        </Text>
        {environment ? <EnvChip name={environment.name} envClass={environment.class} /> : null}
        <RevisionTag number={revisionNumber} />
        {simulated ? <SimulatedChip /> : null}
        <View style={{ marginLeft: "auto" }}>
          <DeployStatusPill status={deployment.status} />
        </View>
      </View>

      <Text variant="body" selectable>
        {deployment.changeSummary}
      </Text>

      <View>
        <Divider />
        <Fact label={waiting ? "Requested by" : "Started by"}>
          <ActorDot actor={deployment.actor} />
        </Fact>
        <Divider />
        <Fact label={waiting ? "Requested" : "Started"}>
          <Text variant="mono" tabular>{`${dayLabel(began)} ${clock(began)}`}</Text>
        </Fact>
        <Divider />
        <Fact label={waiting ? "Waiting" : done ? "Duration" : "Elapsed"}>
          <Elapsed startIso={waiting ? deployment.createdAt : done && !deployment.endedAt ? undefined : began} endIso={waiting ? undefined : deployment.endedAt} />
        </Fact>
        <Divider />
        <Fact label="Cost change">
          <CostDelta usd={deployment.estCostDeltaUsd} size="mono" />
          <Text variant="meta" tone="faint">
            estimate
          </Text>
        </Fact>
        <Divider />
      </View>
    </View>
  );
}
