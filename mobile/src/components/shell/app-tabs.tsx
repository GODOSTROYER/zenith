/**
 * Native tab bar — the platform's real one (UITabBar with Liquid Glass on
 * iOS 26, Material 3 bottom navigation on Android), themed from the tokens.
 * The web variant lives in `app-tabs.web.tsx`.
 *
 * Five peers: Overview · Projects · Navigator · Activity · You. Tab switches
 * never animate beyond what the platform does. The Navigator keeps the same
 * vermilion tint as its neighbours; its violet belongs inside its own screen.
 */
import { NativeTabs } from "expo-router/native-tabs";

import { useApprovals } from "@/lib/queries";
import { useTheme } from "@/theme";

export default function AppTabs() {
  const t = useTheme();
  const approvals = useApprovals();
  // Only a settled, non-empty list earns a badge: nothing while loading, nothing on error, nothing at zero.
  const pending = approvals.data?.length ?? 0;
  const badge = pending > 9 ? "9+" : String(pending);

  const label = { fontFamily: t.font.uiSemi, fontSize: t.type.label.fontSize };

  return (
    <NativeTabs
      tintColor={t.c.signal}
      backgroundColor={t.c.chrome}
      iconColor={{ default: t.c.inkFaint, selected: t.c.signal }}
      labelStyle={{ default: { ...label, color: t.c.inkFaint }, selected: { ...label, color: t.c.ink } }}
      badgeBackgroundColor={t.c.signal}
      badgeTextColor={t.c.onSignal}
      blurEffect={t.dark ? "systemChromeMaterialDark" : "systemChromeMaterialLight"}
      shadowColor={t.c.rule}
      indicatorColor={t.c.signalDim}
      rippleColor={t.c.press}
      labelVisibilityMode="labeled"
    >
      <NativeTabs.Trigger name="overview">
        <NativeTabs.Trigger.Label>Overview</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "rectangle.3.group", selected: "rectangle.3.group.fill" }} md="space_dashboard" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="projects">
        <NativeTabs.Trigger.Label>Projects</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "shippingbox", selected: "shippingbox.fill" }} md="deployed_code" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="navigator">
        <NativeTabs.Trigger.Label>Navigator</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="sparkles" md="auto_awesome" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="activity">
        <NativeTabs.Trigger.Label>Activity</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="waveform.path.ecg" md="vital_signs" />
        {pending > 0 ? <NativeTabs.Trigger.Badge>{badge}</NativeTabs.Trigger.Badge> : null}
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="account">
        <NativeTabs.Trigger.Label>You</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "person.crop.circle", selected: "person.crop.circle.fill" }} md="account_circle" />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
