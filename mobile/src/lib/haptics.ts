import * as Haptics from "expo-haptics";

/**
 * One haptic per user action, on the same frame as the visual, never the only
 * feedback. No-ops on web and wherever haptics are unavailable.
 */
const safe = (run: () => Promise<void>) => {
  if (process.env.EXPO_OS === "web") return;
  run().catch(() => {});
};

export const haptic = {
  /** a value ticked past a step: segmented control, dial, picker */
  select: () => safe(() => Haptics.selectionAsync()),
  /** something snapped home or a press committed */
  tap: () => safe(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
  /** a consequential action fired: deploy, rollback, approve */
  commit: () => safe(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)),
  success: () => safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
  warning: () => safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)),
  error: () => safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)),
};
