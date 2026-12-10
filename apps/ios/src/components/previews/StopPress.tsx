// Ownership: Native: nested pressables already keep their own touches, so this is a plain container.
import type { ReactNode } from "react";
import { View, type ViewStyle } from "react-native";

export function StopPress({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  return <View style={style}>{children}</View>;
}
