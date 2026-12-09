import { View } from "react-native";

import { Chip } from "@/components/ui";

import { GIMBAL_PRESENTATION, type GimbalPresentation } from "./gimbal-state";

export interface GimbalStatusProps {
  state: GimbalPresentation;
  /** replaces the default wording; the icon and tone still come from `state` */
  label?: string;
}

/**
 * The status label + icon that always accompanies the character. This is the
 * accessible meaning of Gimbal: it survives without motion, colour or sight,
 * and a change of state is announced politely.
 */
export function GimbalStatus({ state, label }: GimbalStatusProps) {
  const info = GIMBAL_PRESENTATION[state];
  const text = label ?? info.label;
  return (
    <View accessible role="status" aria-live="polite" aria-label={`Navigator status: ${text}`} style={{ alignSelf: "flex-start" }}>
      <Chip label={text} tone={info.tone} icon={info.icon} />
    </View>
  );
}
