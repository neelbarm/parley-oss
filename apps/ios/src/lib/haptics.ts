// Ownership: Haptic vocabulary for Parley's signature moments; no-ops off iOS.
import * as Haptics from "expo-haptics";
import { Platform } from "react-native";

const enabled = Platform.OS === "ios";

function run(fn: () => Promise<void>): void {
  if (!enabled) return;
  fn().catch(() => undefined);
}

export const haptics = {
  /** Moment 1: send. */
  send: () => run(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
  /** Moment 7 + mention pick + segmented changes. */
  selection: () => run(() => Haptics.selectionAsync()),
  /** Moment 9: pin lands on the Now shelf. */
  pin: () => run(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)),
  /** Moment 8: only when a checklist reaches 100%. */
  success: () => run(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
  warning: () => run(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)),
  light: () => run(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
};
