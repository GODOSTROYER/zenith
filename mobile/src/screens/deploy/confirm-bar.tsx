import type { LucideIcon } from "lucide-react-native";

import { Button, ErrorNote, FooterBar, Input, Text } from "@/components/ui";

import { confirmAction, type ConfirmOptions } from "./confirm-action";
import { HoldButton } from "./hold-button";

export interface ConfirmBarProps {
  /** label for an ordinary press: "Deploy to staging", "Request approval", "Roll back to r9" */
  title: string;
  /** label when the action is confirmed by holding: "Hold to deploy to production" */
  holdTitle: string;
  icon?: LucideIcon;
  /** the action needs a deliberate confirmation (production) */
  deliberate: boolean;
  /** press-and-hold can be used here; otherwise a deliberate action asks in a native dialog */
  holdAvailable: boolean;
  /** the question asked when a deliberate action cannot be confirmed by holding */
  question: ConfirmOptions;
  /** one quiet line above the button: why this waits for an approver */
  note?: string;
  /** why this caller cannot execute; disables the button and says so */
  blockedReason?: string;
  loading: boolean;
  error: Error | null;
  /** optional revision message; omitted for rollbacks, which carry none */
  message?: { value: string; onChange: (next: string) => void };
  /** called once the action is confirmed; `held` is true when the hold already gave its haptic */
  onConfirm: (held: boolean) => void;
}

/** The plan's pinned footer: an optional message, the reason to pause, and the one primary action. */
export function ConfirmBar({ title, holdTitle, icon, deliberate, holdAvailable, question, note, blockedReason, loading, error, message, onConfirm }: ConfirmBarProps) {
  const blocked = !!blockedReason;

  const ask = () => {
    void confirmAction(question).then((yes) => {
      if (yes) onConfirm(false);
    });
  };

  return (
    <FooterBar>
      {message && !blocked ? (
        <Input
          value={message.value}
          onChangeText={message.onChange}
          placeholder="What is this change? (optional)"
          accessibilityLabel="Revision message, optional"
          editable={!loading}
          returnKeyType="done"
          maxLength={140}
        />
      ) : null}
      {error ? (
        <ErrorNote error={error} title="The deployment could not start" />
      ) : note && !blocked ? (
        <Text variant="meta" tone="mute">
          {note}
        </Text>
      ) : null}
      {deliberate && holdAvailable ? (
        <HoldButton title={holdTitle} icon={icon} loading={loading} disabled={blocked} disabledReason={blockedReason} onConfirm={() => onConfirm(true)} onAccessibleActivate={ask} testID="deploy-confirm" />
      ) : (
        // No haptic on the press itself: the one haptic for this action lands when the deployment starts.
        <Button title={title} icon={icon} size="lg" full haptic="none" loading={loading} disabled={blocked} disabledReason={blockedReason} onPress={deliberate ? ask : () => onConfirm(false)} testID="deploy-confirm" />
      )}
    </FooterBar>
  );
}
