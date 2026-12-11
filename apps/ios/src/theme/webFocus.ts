// Ownership: Web-preview focus ring for text fields (2px focus token, rounded), a no-op on iPhone.
import { Platform, type TextStyle } from "react-native";

export function webFocusRing(color: string, radiusPx: number): TextStyle {
  if (Platform.OS !== "web") return {};
  return { outlineColor: color, outlineWidth: 1.5, outlineOffset: 2, borderRadius: radiusPx } as unknown as TextStyle;
}
