// Ownership: Web guard for controls inside a card (player, waveform, video, the keep menu): their clicks stay theirs and never
// also open the viewer through the card's link. The card's content takes no pointer (NEST: the open target lies under it),
// so a control turns pointers back on for itself.
import type { ReactNode } from "react";
import { View, type ViewStyle } from "react-native";

export function StopPress({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
  const props = { onClick: stop, onKeyDown: stop } as Record<string, unknown>;
  return (
    <View style={[{ pointerEvents: "auto" }, style]} {...props}>
      {children}
    </View>
  );
}
