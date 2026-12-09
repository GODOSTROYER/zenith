import { Stack } from "expo-router";
import { Check } from "lucide-react-native";
import { useColorScheme, View } from "react-native";

import { Icon, PressableScale, Screen, Section, Text } from "@/components/ui";
import { haptic } from "@/lib/haptics";
import { useTheme, useThemePreference, type ThemeName, type ThemePreference } from "@/theme";

import { ThemeSwatch } from "./theme-swatch";

interface Option {
  value: ThemePreference;
  label: string;
  description: string;
  themes: ThemeName[];
}

/** How the app looks. Each option previews itself in its own tokens; choosing one applies at once. */
export function AppearanceScreen() {
  const t = useTheme();
  const { preference, setPreference } = useThemePreference();
  const device = useColorScheme() === "light" ? "Light" : "Dark";

  const options: Option[] = [
    { value: "system", label: "System", description: `Follows this device. Currently ${device}.`, themes: ["light", "dark"] },
    { value: "light", label: "Light", description: "Porcelain and ink. Always light.", themes: ["light"] },
    { value: "dark", label: "Dark", description: "Warm olive surfaces. Always dark.", themes: ["dark"] },
    { value: "amoled", label: "AMOLED Dark", description: "True black for OLED screens. Brand and status colours match Dark.", themes: ["amoled"] },
  ];

  const choose = (next: ThemePreference) => {
    if (next === preference) return;
    haptic.select();
    setPreference(next);
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: "Appearance" }} />
      <Section footnote="Stored on this device. It does not change how Zenith looks on the web or on your other devices.">
        <View accessibilityRole="radiogroup" style={{ gap: t.space.md }}>
          {options.map((option) => {
            const selected = option.value === preference;
            return (
              <PressableScale
                key={option.value}
                testID={`appearance-${option.value}`}
                accessibilityLabel={`${option.label}. ${option.description}${selected ? " Selected." : ""}`}
                onPress={() => choose(option.value)}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: t.space.lg,
                  // Concentric: card radius = swatch radius + this padding.
                  padding: t.space.xs,
                  paddingRight: t.space.lg,
                  borderRadius: t.radius.card,
                  borderCurve: "continuous",
                  borderWidth: 1,
                  borderColor: selected ? t.c.signal : t.c.rule,
                  backgroundColor: t.c.surface,
                }}>
                <ThemeSwatch themes={option.themes} />
                <View style={{ flex: 1, gap: t.space.hair }}>
                  <Text variant="bodyStrong">{option.label}</Text>
                  <Text variant="secondary" tone="mute">
                    {option.description}
                  </Text>
                </View>
                <View
                  style={{
                    width: t.space.gutter,
                    height: t.space.gutter,
                    borderRadius: t.radius.pill,
                    alignItems: "center",
                    justifyContent: "center",
                    borderWidth: selected ? 0 : 1,
                    borderColor: t.c.controlRule,
                    backgroundColor: selected ? t.c.signal : "transparent",
                  }}>
                  {selected ? <Icon icon={Check} tone="onSignal" size={12} strokeWidth={3} /> : null}
                </View>
              </PressableScale>
            );
          })}
        </View>
      </Section>
    </Screen>
  );
}
