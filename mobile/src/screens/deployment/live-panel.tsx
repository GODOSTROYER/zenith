import * as Clipboard from "expo-clipboard";
import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import { ArrowUpRight, Copy } from "lucide-react-native";
import { View } from "react-native";
import Animated, { FadeIn, FadeInDown, ReduceMotion, useReducedMotion } from "react-native-reanimated";

import { SkyBackdrop } from "@/components/brand";
import { SimulatedChip } from "@/components/domain";
import { Button, Text, useToast } from "@/components/ui";
import type { Deployment, Output } from "@/lib/types";
import { ease, useTheme } from "@/theme";

/** How far the panel rises as it arrives. */
const RISE = 12;

/** `web — https://web--staging.atlas.zenith.app` → `web`. */
const outputName = (output: Output) => (output.label.includes(" — ") ? output.label.slice(0, output.label.indexOf(" — ")) : output.label);

export interface LivePanelProps {
  deployment: Deployment;
  envName: string;
  /** the sandbox provider ran this deployment */
  sandbox: boolean;
  /** the deployment went live while this screen was open: play the one entrance */
  arrived: boolean;
}

/**
 * "Live." — the third and last place the sky appears: the moment of arrival.
 * The word and the primary URL sit on the sky, clear of the horizon; the
 * actions sit on the ground beneath it. A sandbox address says it is simulated
 * and is never offered as something to open.
 *
 * Motion: rare tier, purpose delight. One entrance (opacity + 12px rise,
 * ease-out) only when the status changed in front of the person; reduced
 * motion keeps the fade and drops the rise. No loop, no confetti.
 */
export function LivePanel({ deployment, envName, sandbox, arrived }: LivePanelProps) {
  const t = useTheme();
  const toast = useToast();
  const reduced = useReducedMotion();

  const primary = deployment.outputs.find((output) => output.kind === "url");
  const simulated = !!primary?.simulated;
  const openable = !!primary && !simulated && /^https?:\/\//i.test(primary.value);

  const copy = () => {
    if (!primary) return;
    Clipboard.setStringAsync(primary.value)
      .then((ok) => toast.show(ok ? { title: "Copied", body: primary.value } : { title: "Could not copy", body: "Select the address and copy it by hand.", tone: "warn" }))
      .catch(() => toast.show({ title: "Could not copy", body: "Select the address and copy it by hand.", tone: "warn" }));
  };

  const open = () => {
    if (!primary || !openable) return;
    WebBrowser.openBrowserAsync(primary.value)
      .catch(() => Linking.openURL(primary.value))
      .catch(() => toast.show({ title: "Could not open the address", body: "Copy it and open it in a browser.", tone: "warn" }));
  };

  const entering = !arrived
    ? undefined
    : reduced
      ? FadeIn.duration(t.duration.base).reduceMotion(ReduceMotion.Never)
      : FadeInDown.duration(t.duration.base)
          .easing(ease.out)
          .withInitialValues({ opacity: 0, transform: [{ translateY: RISE }] });

  return (
    <Animated.View entering={entering} style={{ gap: t.space.md }}>
      {/* The bottom padding keeps the words above the horizon: the glow is the landing, not a backdrop for text. */}
      <SkyBackdrop variant="panel" style={{ paddingHorizontal: t.space.xl, paddingTop: t.space.xl, paddingBottom: t.space.huge, gap: t.space.lg }}>
        <View style={{ gap: t.space.xs }}>
          <Text variant="display" tone="onSky" accessibilityRole="header">
            Live.
          </Text>
          <Text variant="secondary" tone="onSkyMute">
            {`${deployment.changeSummary.replace(/\.$/, "")} on ${envName}${sandbox ? ", simulated by the sandbox provider" : ""}.`}
          </Text>
        </View>
        {primary ? (
          <View style={{ gap: t.space.xs }}>
            <Text variant="label" tone="onSkyMute">
              {outputName(primary)}
            </Text>
            <Text variant="heading" tone="onSky" selectable>
              {primary.value}
            </Text>
          </View>
        ) : (
          <Text variant="secondary" tone="onSkyMute">
            This deployment returned no web address. Everything it produced is listed under Outputs.
          </Text>
        )}
      </SkyBackdrop>

      {simulated ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm }}>
          <SimulatedChip />
          <Text variant="secondary" tone="mute" style={{ flex: 1 }}>
            Sandbox output is simulated. This URL does not resolve.
          </Text>
        </View>
      ) : primary && !openable ? (
        <Text variant="secondary" tone="mute">
          This address has no web scheme, so it cannot be opened from here. Copy it instead.
        </Text>
      ) : null}

      {primary ? (
        <View style={{ flexDirection: "row", gap: t.space.sm }}>
          <Button title="Copy" icon={Copy} variant="secondary" onPress={copy} style={{ flex: 1 }} />
          {openable ? <Button title="Open" iconRight={ArrowUpRight} onPress={open} style={{ flex: 1 }} /> : null}
        </View>
      ) : null}
    </Animated.View>
  );
}
