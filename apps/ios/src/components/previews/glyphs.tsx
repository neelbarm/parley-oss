// Ownership: The solid play and pause glyphs that sit inside the owner-ink round buttons (the icon set's play/pause are
// outlined circles, which would double the button's own circle). Rounded joins, optically centred (play nudged right).
import { View } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";

export function PlayGlyph({ size, color }: { size: number; color: string }) {
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: size, height: size, marginLeft: size * 0.1 }}>
      <Svg width={size} height={size} viewBox="0 0 20 20">
        <Path d="M6 3.6c0-.86.93-1.4 1.68-.97l9.4 5.4a1.12 1.12 0 0 1 0 1.94l-9.4 5.4A1.12 1.12 0 0 1 6 14.4z" fill={color} transform="translate(0 1)" />
      </Svg>
    </View>
  );
}

export function PauseGlyph({ size, color }: { size: number; color: string }) {
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: size, height: size }}>
      <Svg width={size} height={size} viewBox="0 0 20 20">
        <Rect x="4.5" y="3.5" width="4" height="13" rx="1.2" fill={color} />
        <Rect x="11.5" y="3.5" width="4" height="13" rx="1.2" fill={color} />
      </Svg>
    </View>
  );
}
