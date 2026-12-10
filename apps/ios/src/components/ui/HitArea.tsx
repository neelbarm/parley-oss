// Ownership: The 44 pt touch target on the web. react-native-web ignores `hitSlop`, so a pressable whose visual
// is smaller carries this transparent child, reaching `top/bottom/left/right` px past its edges: presses on it are presses
// on the pressable (it is a DOM child), and layout does not move. Native keeps `hitSlop` and draws nothing.
import { Platform, View } from "react-native";

export type Slop = { top: number; bottom: number; left: number; right: number };

export function slopFor(minHit: number, width: number | null | undefined, height: number | null | undefined): Slop {
  const v = height != null ? Math.max(0, (minHit - height) / 2) : 0;
  const h = width != null ? Math.max(0, (minHit - width) / 2) : 0;
  return { top: v, bottom: v, left: h, right: h };
}

export function HitArea({ slop, web = Platform.OS === "web" }: { slop: Slop; web?: boolean }) {
  if (!web || (slop.top <= 0 && slop.bottom <= 0 && slop.left <= 0 && slop.right <= 0)) return null;
  return <View testID="hit-area" style={{ position: "absolute", top: 0 - slop.top || 0, bottom: 0 - slop.bottom || 0, left: 0 - slop.left || 0, right: 0 - slop.right || 0 }} />;
}
