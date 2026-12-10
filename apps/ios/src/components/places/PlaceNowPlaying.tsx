// Ownership: The now-playing line above the tab bar (review web wave 1 #16). Audio started in a viewer opened from Playground keeps
// playing after the viewer closes; without a room on screen, this is its only control. It sits just above the bar. Shown only
// while something plays (or is paused mid-way) off screen.
import type { Place } from "@parley/core";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../../theme/ThemeProvider";
import { NowPlaying } from "../room/NowPlaying";
import { tabBarHeight } from "./tabBarMetrics";

/** What a page keeps clear above the bar while the strip shows. */
export const NOW_PLAYING_ROOM = 40;

export function PlaceNowPlaying({ place }: { place: Place }) {
  const insets = useSafeAreaInsets();
  const t = useTheme();
  void place;
  return (
    <View testID="place-now-playing" pointerEvents="box-none" style={{ position: "absolute", left: 0, right: 0, bottom: tabBarHeight(insets.bottom), paddingHorizontal: 16 }}>
      <View pointerEvents="box-none" style={{ backgroundColor: t.c.ground }}>
        <NowPlaying />
      </View>
    </View>
  );
}
