import Constants from "expo-constants";
import { Stack } from "expo-router";
import { View } from "react-native";

import { Wordmark } from "@/components/brand";
import { Divider, Screen, Section, Text } from "@/components/ui";
import { useTheme } from "@/theme";

/** What this app does not do, or only approximates. Said once, plainly. */
const REAL_ON_MOBILE: { title: string; body: string }[] = [
  { title: "The demo workspace is simulated", body: "Sample data and a simulated engine. Its deploys run end to end, and nothing is provisioned anywhere." },
  { title: "Costs are estimates", body: "Every figure comes from Zenith's cost model, not from a cloud bill." },
  { title: "AWS is in Preview", body: "Real Terraform export. No AWS API calls, no in-app apply." },
  { title: "Some work stays on the web", body: "Editing manifests, inviting members and setting up cloud connections." },
];

/** What Zenith is, which build this is, and what the phone does not do. */
export function AboutScreen() {
  const t = useTheme();
  const version = Constants.expoConfig?.version;
  return (
    <Screen>
      <Stack.Screen options={{ title: "About" }} />

      <View style={{ gap: t.space.lg, paddingTop: t.space.sm }}>
        <Wordmark size={28} draw />
        <View style={{ gap: t.space.sm }}>
          <Text variant="title">Your stack, clearly in view.</Text>
          <Text variant="mono" tone="faint" tabular selectable>
            {version ? `Version ${version}` : "Version unknown"}
          </Text>
        </View>
      </View>

      <Text variant="body" tone="mute">
        Zenith is a bring-your-own-cloud deployment and operations platform for small teams and solo builders. Every change becomes a readable plan with a visible cost before it applies, and every deploy leaves a rollback
        point.
      </Text>

      <Section title="What is real on mobile">
        <View>
          {REAL_ON_MOBILE.map((item, index) => (
            <View key={item.title}>
              {index > 0 ? <Divider /> : null}
              <View style={{ gap: t.space.hair, paddingVertical: t.space.md }}>
                <Text variant="bodyStrong">{item.title}</Text>
                <Text variant="secondary" tone="mute">
                  {item.body}
                </Text>
              </View>
            </View>
          ))}
        </View>
      </Section>
    </Screen>
  );
}
