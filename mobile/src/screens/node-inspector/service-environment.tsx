import { View } from "react-native";

import { Divider, Section, Surface, Text } from "@/components/ui";
import type { EnvVar } from "@/lib/types";
import { useTheme } from "@/theme";

/** A plain value is never sent to this screen's text: the dots stand for "set, not shown". */
const MASK = "••••••••";

/** A service's environment variables: keys only. Values stay masked; secrets show the name they reference. */
export function ServiceEnvironment({ env }: { env: EnvVar[] }) {
  const t = useTheme();
  return (
    <Section title="Environment variables" footnote={env.length > 0 ? "Values are not shown on this device. Secrets are held by reference, never copied into the manifest." : undefined}>
      {env.length === 0 ? (
        <Text variant="secondary" tone="mute">
          No environment variables are set on this service.
        </Text>
      ) : (
        <Surface padded={false}>
          {env.map((variable, index) => {
            const stated = variable.secretRef ? `secret: ${variable.secretRef}` : variable.value === undefined ? "not set" : MASK;
            const spoken = variable.secretRef ? `secret ${variable.secretRef}` : variable.value === undefined ? "not set" : "value hidden";
            return (
              <View key={variable.key}>
                {index > 0 ? <Divider inset={t.space.lg} /> : null}
                <View accessible accessibilityLabel={`${variable.key}, ${spoken}`} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: t.space.lg, paddingHorizontal: t.space.lg, paddingVertical: t.space.md }}>
                  <Text variant="mono" selectable numberOfLines={1} style={{ flexShrink: 1 }}>
                    {variable.key}
                  </Text>
                  <Text variant="monoSmall" tone={variable.secretRef ? "mute" : "faint"} numberOfLines={1} style={{ flexShrink: 1 }}>
                    {stated}
                  </Text>
                </View>
              </View>
            );
          })}
        </Surface>
      )}
    </Section>
  );
}
