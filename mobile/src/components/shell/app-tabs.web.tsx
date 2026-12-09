/**
 * Web tab bar: the chrome surface with a hairline on top, five peers centred at
 * phone width. The selected tab is ink, and the stretch of hairline above it
 * turns vermilion — the horizon, lit where you are. Tab switches do not
 * animate. The native variant (`app-tabs.tsx`) is the platform's own bar.
 */
import { TabList, TabSlot, TabTrigger, Tabs, type TabTriggerSlotProps } from "expo-router/ui";
import { Activity, Boxes, CircleUser, LayoutDashboard, Sparkles, type LucideIcon } from "lucide-react-native";
import { useState, type ComponentProps } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "@/components/ui";
import { useApprovals } from "@/lib/queries";
import { routes } from "@/lib/routes";
import { useTheme } from "@/theme";

const TABS = [
  { name: "overview", href: routes.overview(), label: "Overview", icon: LayoutDashboard },
  { name: "projects", href: routes.projects(), label: "Projects", icon: Boxes },
  { name: "navigator", href: routes.navigator(), label: "Navigator", icon: Sparkles },
  { name: "activity", href: routes.activity(), label: "Activity", icon: Activity },
  { name: "account", href: routes.account(), label: "You", icon: CircleUser },
] as const;

/** Content width of the bar: a phone's worth, centred in a desktop browser. */
const BAR_MAX_WIDTH = 560;
const BAR_HEIGHT = 56;
const ICON_SIZE = 22;
const INDICATOR_WIDTH = 24;
/** 14pt of figure inside a 2pt ring of chrome, so the count reads as separate from the icon. */
const BADGE_SIZE = 18;
const BADGE_RING = 2;

export default function AppTabs() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const approvals = useApprovals();
  // Only a settled, non-empty list earns a badge: nothing while loading, nothing on error, nothing at zero.
  const pending = approvals.data?.length ?? 0;

  return (
    <Tabs style={{ flex: 1, backgroundColor: t.c.ground }}>
      <TabSlot style={{ flex: 1 }} />

      <View style={{ backgroundColor: t.c.chrome, borderTopWidth: 1, borderTopColor: t.c.rule, paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right }}>
        <View role="tablist" aria-label="Sections" style={{ flexDirection: "row", width: "100%", maxWidth: BAR_MAX_WIDTH, alignSelf: "center", paddingHorizontal: t.space.xs }}>
          {TABS.map((tab) => (
            <TabTrigger key={tab.name} name={tab.name} asChild>
              <TabItem label={tab.label} icon={tab.icon} badge={tab.name === "activity" ? pending : 0} />
            </TabTrigger>
          ))}
        </View>
      </View>

      {/* Declares the routes; the bar above is what people see. */}
      <TabList style={{ display: "none" }}>
        {TABS.map((tab) => (
          <TabTrigger key={tab.name} name={tab.name} href={tab.href} />
        ))}
      </TabList>
    </Tabs>
  );
}

interface TabItemProps extends Omit<TabTriggerSlotProps, "ref"> {
  ref?: ComponentProps<typeof Pressable>["ref"];
  label: string;
  icon: LucideIcon;
  /** pending approvals; 0 shows nothing */
  badge?: number;
}

/** One tab. `TabTrigger asChild` supplies `isFocused`, the press handlers, `href` and the ref. */
function TabItem({ label, icon: Icon, badge = 0, isFocused = false, style: _triggerStyle, children: _children, ref, ...trigger }: TabItemProps) {
  const t = useTheme();
  const [hovered, setHovered] = useState(false);
  const tone = isFocused ? "ink" : hovered ? "mute" : "faint";
  const color = isFocused ? t.c.ink : hovered ? t.c.inkMute : t.c.inkFaint;
  const count = badge > 9 ? "9+" : String(badge);

  return (
    <Pressable
      {...trigger}
      ref={ref}
      role="tab"
      aria-selected={isFocused}
      aria-label={badge > 0 ? `${label}, ${badge} pending ${badge === 1 ? "approval" : "approvals"}` : label}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      // the radius and inset offset only shape the keyboard focus ring
      style={{ flex: 1, minWidth: t.hit, height: BAR_HEIGHT, alignItems: "center", justifyContent: "center", borderRadius: t.radius.control, outlineOffset: -t.space.hair }}
    >
      {({ pressed }) => (
        <>
          {/* the lit stretch of horizon: sits on the bar's top hairline */}
          {isFocused ? <View style={{ position: "absolute", top: -1, width: INDICATOR_WIDTH, height: 2, borderRadius: 1, backgroundColor: t.c.signal }} /> : null}
          <View
            style={{
              alignItems: "center",
              justifyContent: "center",
              gap: t.space.hair,
              minWidth: t.hit + t.space.xl,
              height: t.hit,
              paddingHorizontal: t.space.sm,
              borderRadius: t.radius.control,
              borderCurve: "continuous",
              backgroundColor: pressed || (hovered && !isFocused) ? t.c.press : undefined,
            }}
          >
            <View style={{ width: ICON_SIZE, height: ICON_SIZE }}>
              <Icon size={ICON_SIZE} color={color} strokeWidth={isFocused ? 2 : 1.75} />
              {badge > 0 ? (
                <View
                  style={{
                    position: "absolute",
                    top: -(t.space.xs + t.space.hair),
                    left: ICON_SIZE / 2 + t.space.hair,
                    minWidth: BADGE_SIZE,
                    height: BADGE_SIZE,
                    paddingHorizontal: t.space.hair,
                    alignItems: "center",
                    justifyContent: "center",
                    borderRadius: t.radius.pill,
                    borderWidth: BADGE_RING,
                    borderColor: t.c.chrome,
                    backgroundColor: t.c.signal,
                  }}
                >
                  <Text variant="label" tone="onSignal" tabular style={{ textTransform: "none", letterSpacing: 0 }}>
                    {count}
                  </Text>
                </View>
              ) : null}
            </View>
            <Text variant="label" tone={tone} numberOfLines={1} style={{ textTransform: "none", letterSpacing: 0 }}>
              {label}
            </Text>
          </View>
        </>
      )}
    </Pressable>
  );
}
