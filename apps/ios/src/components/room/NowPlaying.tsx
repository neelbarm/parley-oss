// Ownership: The dock's "now playing" line: when the playing card scrolls out of view, the 32 px slot carries a
// play or pause button, the file name, elapsed and total in tabular `caption` and an X. It takes the one slot above the composer
// (it beats the suggestion) and leaves when the card is back on screen or the track ends.
import { useSyncExternalStore } from "react";
import { View } from "react-native";
import { formatDuration } from "../../lib/format";
import { haptics } from "../../lib/haptics";
import { playback, usePlayback } from "../../media/player";
import type { PlaybackSnapshot } from "../../media/playback";
import { useTheme } from "../../theme/ThemeProvider";
import { Icon } from "../icons/Icon";
import { Enter } from "../ui/Enter";
import { PressableScale } from "../ui/PressableScale";
import { Txt } from "../ui/Txt";

/** Shown while something is playing (or paused mid-way) and its card is off screen. */
export function showsNowPlaying(s: PlaybackSnapshot): boolean {
  return Boolean(s.track) && !s.onScreen && (s.status === "playing" || s.status === "loading" || (s.status === "paused" && s.positionMs > 0));
}

/** Whether the strip shows, as a boolean: a page can follow it without redrawing on every tick of the time. */
export function useNowPlayingShown(): boolean {
  const p = playback();
  const get = () => showsNowPlaying(p.getSnapshot());
  return useSyncExternalStore(p.subscribe, get, get);
}

export function NowPlaying() {
  const t = useTheme();
  const snap = usePlayback();
  if (!showsNowPlaying(snap) || !snap.track) return null;
  const track = snap.track;
  const playing = snap.status === "playing" || snap.status === "loading";
  return (
    <Enter kind="rise" exit key={track.versionId} style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 32 }}>
      <PressableScale
        testID="now-playing-toggle"
        accessibilityLabel={playing ? `Pause ${track.title}` : `Play ${track.title}`}
        onPress={() => {
          haptics.light();
          if (playing) playback().pause();
          else playback().toggle(track, async () => null);
        }}
        visualSize={{ width: 28, height: 28 }}
        style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: t.c.primary, alignItems: "center", justifyContent: "center" }}
      >
        <Icon name={playing ? "pause" : "play"} size={12} color={t.c.onPrimary} />
      </PressableScale>
      <View testID="now-playing" accessible accessibilityLabel={`Now playing: ${track.title}`} style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 10, minWidth: 0 }}>
        <Txt variant="callout" numberOfLines={1} style={{ flexShrink: 1 }}>
          {track.title}
        </Txt>
        <Txt variant="caption" tone="ink3" tabularNums>
          {snap.durationMs ? `${formatDuration(snap.positionMs)} / ${formatDuration(snap.durationMs)}` : formatDuration(snap.positionMs)}
        </Txt>
      </View>
      <PressableScale accessibilityLabel="Stop playing" onPress={() => playback().pause()} visualSize={{ width: 32, height: 32 }} style={{ width: 32, height: 32, alignItems: "center", justifyContent: "center" }}>
        <Icon name="x" size={14} color={t.c.ink2} />
      </PressableScale>
    </Enter>
  );
}
