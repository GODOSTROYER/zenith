import { View } from "react-native";

import { Button, ErrorNote, FooterBar, Text } from "@/components/ui";
import { useTheme } from "@/theme";

import type { Decision } from "./decision-labels";

export interface DecisionBarProps {
  /** the decision in flight, if one is */
  pending: Decision | undefined;
  /** why this member cannot decide; undefined when they can */
  lockedReason: string | undefined;
  /** the last attempt's failure; the sheet stays open so it can be retried */
  error: Error | null;
  onDecide: (decision: Decision) => void;
}

/**
 * A decision has one haptic, and it fires when the server has recorded it —
 * not on the press. Spread because the kit's `haptic` prop is still landing;
 * once it has, this is just `haptic="none"`.
 */
const SILENT_PRESS = { haptic: "none" } as const;

/** Reject on the left, Approve under the thumb. One reason line when neither is available. */
export function DecisionBar({ pending, lockedReason, error, onDecide }: DecisionBarProps) {
  const t = useTheme();
  const locked = !!lockedReason;

  return (
    <FooterBar>
      {error && !pending ? <ErrorNote error={error} title="The decision was not recorded" /> : null}
      <View style={{ flexDirection: "row", gap: t.space.md }}>
        <View style={{ flex: 1 }}>
          <Button {...SILENT_PRESS} title="Reject" variant="secondary" full loading={pending === "reject"} disabled={locked || pending === "approve"} onPress={() => onDecide("reject")} testID="approval-reject" />
        </View>
        <View style={{ flex: 1.5 }}>
          <Button {...SILENT_PRESS} title="Approve" variant="primary" full loading={pending === "approve"} disabled={locked || pending === "reject"} onPress={() => onDecide("approve")} testID="approval-approve" />
        </View>
      </View>
      {lockedReason ? (
        <Text variant="meta" tone="faint" align="center">
          {lockedReason}
        </Text>
      ) : null}
    </FooterBar>
  );
}
