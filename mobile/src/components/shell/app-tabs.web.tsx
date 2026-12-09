/** Web tab bar. FOUNDATION STUB — the brand/chrome work package owns this. */
import { TabList, TabSlot, TabTrigger, Tabs } from "expo-router/ui";
import { View } from "react-native";

import { Text } from "@/components/ui";
import { useTheme } from "@/theme";

const TABS = [
  { name: "overview", href: "/overview", label: "Overview" },
  { name: "projects", href: "/projects", label: "Projects" },
  { name: "navigator", href: "/navigator", label: "Navigator" },
  { name: "activity", href: "/activity", label: "Activity" },
  { name: "account", href: "/account", label: "You" },
] as const;

export default function AppTabs() {
  const t = useTheme();
  return (
    <Tabs>
      <TabSlot style={{ flex: 1 }} />
      <TabList style={{ backgroundColor: t.c.chrome, borderTopWidth: 1, borderTopColor: t.c.rule, justifyContent: "space-around", paddingVertical: t.space.md }}>
        {TABS.map((tab) => (
          <TabTrigger key={tab.name} name={tab.name} href={tab.href}>
            <View style={{ minWidth: 56, minHeight: 44, alignItems: "center", justifyContent: "center" }}>
              <Text variant="meta" tone="mute">
                {tab.label}
              </Text>
            </View>
          </TabTrigger>
        ))}
      </TabList>
    </Tabs>
  );
}
