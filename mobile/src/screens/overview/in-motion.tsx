import { useRouter } from "expo-router";
import { View } from "react-native";

import { deployLabel, DeployStatusPill, deployTone } from "@/components/domain";
import { ProgressBar, Section, Text } from "@/components/ui";
import { routes } from "@/lib/routes";
import { useTheme } from "@/theme";

import { placeLabel, type Motion } from "./glance";
import { Ledger } from "./ledger";
import { LedgerRow } from "./ledger-row";
import { PlaceLine } from "./place-line";

/** Deployments that are moving right now. Rendered only while there is one. */
export function InMotion({ moving }: { moving: Motion[] }) {
  const t = useTheme();
  const router = useRouter();
  return (
    <Section title="In motion" style={{ paddingHorizontal: t.space.gutter }}>
      <Ledger>
        {moving.map((motion) => (
          <MotionRow key={motion.deployment.id} motion={motion} onPress={() => router.push(routes.deployment(motion.deployment.id))} />
        ))}
      </Ledger>
    </Section>
  );
}

function MotionRow({ motion, onPress }: { motion: Motion; onPress: () => void }) {
  const t = useTheme();
  const { deployment, project, environment } = motion;
  const total = deployment.steps.length;
  // A skipped step is settled; it will not run.
  const settled = deployment.steps.filter((step) => step.status === "done" || step.status === "skipped").length;
  const running = deployment.steps.find((step) => step.status === "running");
  const doing = running?.title ?? deployment.changeSummary;
  const progress = total > 0 ? `${settled} of ${total} steps done` : "steps not planned yet";

  return (
    <LedgerRow onPress={onPress} label={`${deployLabel(deployment.status)}: ${placeLabel(project, environment)}. ${doing}. ${progress}.`} hint="Opens the live deployment">
      <View style={{ flex: 1, gap: t.space.sm }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.md }}>
          <View style={{ flex: 1 }}>
            <PlaceLine project={project} environment={environment} variant="bodyStrong" tone="ink" />
          </View>
          <View>
            <DeployStatusPill status={deployment.status} />
          </View>
        </View>
        {/* The bar takes the deployment's status tone; vermilion is kept for decisions. */}
        <ProgressBar value={total > 0 ? settled / total : 0} tone={deployTone(deployment.status)} />
        <View style={{ flexDirection: "row", alignItems: "baseline", gap: t.space.md }}>
          <Text variant="secondary" tone="mute" numberOfLines={1} style={{ flex: 1 }}>
            {doing}
          </Text>
          {total > 0 ? (
            <Text variant="monoSmall" tone="mute" tabular>
              {`${settled}/${total}`}
            </Text>
          ) : null}
        </View>
      </View>
    </LedgerRow>
  );
}
