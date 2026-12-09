import { View } from "react-native";

import { Section, Text } from "@/components/ui";
import { plural, titleCase } from "@/lib/format";
import type { DeployPlan, DeploymentPhase } from "@/lib/types";
import { useTheme } from "@/theme";

const PHASES: DeploymentPhase[] = ["prepare", "provision", "release", "verify"];

/**
 * The ordered steps the deployment would run, by phase. Deliberately quiet and
 * without status marks: nothing has run. The same steps become the timeline
 * once the deployment starts.
 */
export function PlanSteps({ steps, simulated }: { steps: DeployPlan["steps"]; simulated: boolean }) {
  const t = useTheme();
  if (steps.length === 0) return null;
  const numbered = steps.map((step, index) => ({ ...step, n: index + 1 }));

  return (
    <Section title={`What will run · ${plural(steps.length, "step")}`} footnote={simulated ? "The sandbox provider simulates these steps. No real infrastructure changes." : undefined}>
      <View style={{ gap: t.space.lg }}>
        {PHASES.map((phase) => {
          const group = numbered.filter((step) => step.phase === phase);
          if (group.length === 0) return null;
          return (
            <View key={phase} style={{ gap: t.space.xs }}>
              <Text variant="secondary" tone="mute">
                {titleCase(phase)}
              </Text>
              {group.map((step) => (
                <View key={step.n} style={{ flexDirection: "row", gap: t.space.md, paddingVertical: t.space.hair }}>
                  <Text variant="monoSmall" tone="faint" tabular style={{ minWidth: t.space.xl, textAlign: "right" }}>
                    {step.n}
                  </Text>
                  <Text variant="secondary" tone="mute" style={{ flex: 1 }}>
                    {step.title}
                  </Text>
                </View>
              ))}
            </View>
          );
        })}
      </View>
    </Section>
  );
}
