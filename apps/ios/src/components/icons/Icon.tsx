// Ownership: The one icon component: Lucide geometry from core's v6 icon ids, drawn through react-native-svg
// with the rendered stroke for the size (`iconStroke`), round caps and joins, no fill except Play. No SF Symbols, no emoji.
import type { V6IconName } from "@parley/core";
import { memo } from "react";
import { View } from "react-native";
import Svg, { Circle, Line, Path, Rect } from "react-native-svg";
import { iconStrokeFor } from "../../theme/theme";
import { LUCIDE_PATHS, type LucideEl } from "./lucidePaths";

/** Lucide glyphs the v6 mock set does not have (core's list mirrors the mocks, so they live here): the aside lock and the ask's group mark. */
const EXTRA_PATHS: Record<string, readonly LucideEl[]> = {
  lock: [["r", 3, 11, 18, 11, 2], ["p", "M7 11V7a5 5 0 0 1 10 0v4"]],
  users: [["p", "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"], ["c", 9, 7, 4], ["p", "M22 21v-2a4 4 0 0 0-3-3.87"], ["p", "M16 3.13a4 4 0 0 1 0 7.75"]],
  // FINISH: "Not met" in the finish line (Lucide circle-x).
  "circle-x": [["c", 12, 12, 10], ["p", "m15 9-6 6"], ["p", "m9 9 6 6"]],
};

export type AnyIconName = V6IconName | "lock" | "users" | "circle-x";

export type IconProps = {
  name: AnyIconName;
  size?: number;
  color: string;
  /** Rendered stroke in px; by default from the size (`iconStrokeFor`). */
  stroke?: number;
};

export const Icon = memo(function Icon({ name, size = 18, color, stroke: strokeProp }: IconProps) {
  const stroke = strokeProp ?? iconStrokeFor(size);
  // Absolute stroke width: the design states the rendered px, the viewBox is 24.
  const strokeWidth = (stroke * 24) / size;
  const fill = name === "play" ? color : "none";
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: size, height: size }}>
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={name === "play" ? "none" : color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
        {(EXTRA_PATHS[name] ?? LUCIDE_PATHS[name] ?? []).map((el, i) => {
          if (el[0] === "p") return <Path key={i} d={el[1]} fill={fill} />;
          if (el[0] === "c") return <Circle key={i} cx={el[1]} cy={el[2]} r={el[3]} fill={fill} />;
          if (el[0] === "r") return <Rect key={i} x={el[1]} y={el[2]} width={el[3]} height={el[4]} rx={el[5]} fill={fill} />;
          return <Line key={i} x1={el[1]} y1={el[2]} x2={el[3]} y2={el[4]} />;
        })}
      </Svg>
    </View>
  );
});
