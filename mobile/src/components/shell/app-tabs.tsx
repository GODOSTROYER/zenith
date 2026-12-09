/**
 * Native tab bar (the platform's real one). The web variant lives in
 * `app-tabs.web.tsx`. FOUNDATION STUB — the brand/chrome work package owns this.
 */
import { NativeTabs } from "expo-router/native-tabs";

import { useTheme } from "@/theme";

export default function AppTabs() {
  const t = useTheme();
  return (
    <NativeTabs backgroundColor={t.c.chrome} tintColor={t.c.signal} labelStyle={{ selected: { color: t.c.ink } }}>
      <NativeTabs.Trigger name="overview">
        <NativeTabs.Trigger.Label>Overview</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="circle.grid.2x2" md="dashboard" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="projects">
        <NativeTabs.Trigger.Label>Projects</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="shippingbox" md="deployed_code" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="navigator">
        <NativeTabs.Trigger.Label>Navigator</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="sparkles" md="auto_awesome" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="activity">
        <NativeTabs.Trigger.Label>Activity</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="waveform.path.ecg" md="monitor_heart" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="account">
        <NativeTabs.Trigger.Label>You</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="person.crop.circle" md="account_circle" />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
