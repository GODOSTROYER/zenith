import { View } from "react-native";

import { CopyField, Section } from "@/components/ui";
import type { Output } from "@/lib/types";
import { useTheme } from "@/theme";

/** Everything the deployment produced, each value copyable. Sandbox values are labelled simulated. */
export function DeploymentOutputs({ outputs }: { outputs: Output[] }) {
  const t = useTheme();
  if (outputs.length === 0) return null;
  const anySimulated = outputs.some((output) => output.simulated);

  return (
    <Section title="Outputs" footnote={anySimulated ? "Simulated values come from the sandbox provider. Nothing answers at them." : undefined}>
      <View style={{ gap: t.space.md }}>
        {outputs.map((output) => (
          <CopyField key={output.key} label={output.simulated ? `${output.label} · simulated` : output.label} value={output.value} mono={output.kind !== "text"} />
        ))}
      </View>
    </Section>
  );
}
