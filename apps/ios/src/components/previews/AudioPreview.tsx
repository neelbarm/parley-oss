// Ownership: Audio preview — a 32 px play/pause disc in `primary.fill` (the one filled round button inside a
// card), the waveform filling the row (2 wide, 2 apart, radius 1, up to 48 bars; played part ink 1, the rest ink 3), and
// "0:42 / 3:18" in tabular `caption` beside it. Tap or drag the waveform to seek (44 pt tall target; VoiceOver adjusts it in 5 s
// steps). One thing plays at a time; the first play of audio without a stored waveform draws it and saves it once.
import { WAVEFORM_PEAK_COUNT, type ParticipantHandle, type VersionPreview } from "@parley/core";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { View, type GestureResponderEvent, type LayoutChangeEvent } from "react-native";
import { useRoomActions } from "../../data/RoomContext";
import { formatDuration } from "../../lib/format";
import { haptics } from "../../lib/haptics";
import { useOnScreen } from "../../lib/useOnScreen";
import { decodeAudioPeaks } from "../../media/decodeAudio";
import { playback, useTrackView } from "../../media/player";
import { ensureWaveform, shouldDecodeWaveform, usableWaveform } from "../../media/waveform";
import { useTheme } from "../../theme/ThemeProvider";
import { PressableScale } from "../ui/PressableScale";
import { Txt } from "../ui/Txt";
import { PauseGlyph, PlayGlyph } from "./glyphs";
import { StopPress } from "./StopPress";
import { useFileUrl } from "./media";

const BAR_W = 2;
const BAR_GAP = 2;
const WAVE_H = 28;
const SEEK_STEP_MS = 5000;

/** Bar height for a stored peak (0–255); flat 2 px bars until a waveform exists. */
export function barHeight(peak: number | null, max: number = WAVE_H): number {
  if (peak === null) return 2;
  return Math.round(2 + (Math.max(0, Math.min(255, peak)) / 255) * (max - 2));
}

/** Bars that fit `width` (2 wide, 2 apart), between 12 and the stored 48. */
export function barCountFor(width: number): number {
  return Math.max(12, Math.min(WAVEFORM_PEAK_COUNT, Math.floor((width + BAR_GAP) / (BAR_W + BAR_GAP))));
}

/** A deterministic stand-in drawn before the real waveform exists (a seeded shape from the file's id), so the row is never a dotted line. */
export function placeholderPeaks(seed: string, n: number = WAVEFORM_PEAK_COUNT): number[] {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return Array.from({ length: n }, (_, i) => {
    h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
    const swell = 0.35 + 0.65 * Math.abs(Math.sin((i / n) * Math.PI * 1.6 + (h % 7)));
    return Math.round(255 * Math.min(1, swell * (0.45 + ((h >>> 8) % 100) / 180)));
  });
}

/** The stored peaks reduced to `n` bars, each the loudest of its bucket. */
export function fitPeaks(peaks: readonly number[], n: number): number[] {
  if (n >= peaks.length) return [...peaks];
  return Array.from({ length: n }, (_, i) => {
    const from = Math.floor((i * peaks.length) / n);
    const to = Math.max(from + 1, Math.floor(((i + 1) * peaks.length) / n));
    return Math.max(...peaks.slice(from, to));
  });
}

export function Waveform({
  peaks,
  progress,
  height = WAVE_H,
  durationMs,
  positionMs,
  onSeek,
  label,
}: {
  peaks: number[] | null;
  progress: number;
  height?: number;
  durationMs: number | null;
  positionMs: number;
  onSeek: (fraction: number) => void;
  label: string;
}) {
  const t = useTheme();
  const full = WAVEFORM_PEAK_COUNT * (BAR_W + BAR_GAP) - BAR_GAP;
  const [boxW, setBoxW] = useState(full);
  // As many bars as fit the row (the stored 48 peaks, max per bucket), so the time fits beside it on a phone card.
  const count = barCountFor(boxW);
  const bars = peaks ? fitPeaks(peaks, count) : null;
  const played = Math.round(progress * count);
  const fractionAt = (e: GestureResponderEvent) => Math.max(0, Math.min(1, e.nativeEvent.locationX / boxW));
  const total = durationMs ?? 0;
  const step = (dir: 1 | -1) => {
    if (total) onSeek(Math.max(0, Math.min(1, (positionMs + dir * SEEK_STEP_MS) / total)));
  };
  // Web keyboard: the waveform takes focus (with the app's focus ring) and arrows move 5 s, like VoiceOver's adjust.
  const keys = {
    onKeyDown: (e: { key: string; preventDefault: () => void }) => {
      const dir = e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 0;
      if (!dir) return;
      e.preventDefault();
      step(dir);
    },
  } as Record<string, unknown>;
  return (
    <View
      testID="waveform"
      focusable
      {...keys}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: Math.round(total / 1000), now: Math.round(positionMs / 1000), text: `${formatDuration(positionMs)} of ${formatDuration(total)}` }}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={(e) => step(e.nativeEvent.actionName === "increment" ? 1 : -1)}
      onLayout={(e: LayoutChangeEvent) => setBoxW(Math.max(1, e.nativeEvent.layout.width))}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={(e) => onSeek(fractionAt(e))}
      onResponderMove={(e) => onSeek(fractionAt(e))}
      style={{ flex: 1, minWidth: 0, maxWidth: full, height: Math.max(44, height), justifyContent: "center", cursor: "pointer" } as never}
    >
      <View pointerEvents="none" style={{ flexDirection: "row", alignItems: "center", gap: BAR_GAP, height, overflow: "hidden" }}>
        {Array.from({ length: count }, (_, i) => (
          <View
            key={i}
            style={{ width: BAR_W, height: barHeight(bars ? (bars[i] ?? 0) : null, height), borderRadius: 1, backgroundColor: i < played ? t.c.ink1 : t.c.ink3 }}
          />
        ))}
      </View>
    </View>
  );
}

export type AudioPreviewProps = {
  artifactId: string;
  /** Null until the version list arrives: the row is drawn, play and seek wait. */
  versionId: string | null;
  title: string;
  author: ParticipantHandle;
  preview: VersionPreview | null | undefined;
  /** Viewer: bigger button and taller bars. */
  large?: boolean;
};

export function AudioPreview({ artifactId, versionId, title, author, preview, large = false }: AudioPreviewProps) {
  const t = useTheme();
  const actions = useRoomActions();
  const snap = useTrackView(versionId);
  const ready = versionId !== null;
  const vid = versionId ?? "";
  const ref = useRef<ComponentRef<typeof View>>(null);
  const onScreen = useOnScreen(ref, "0px");
  const { url } = useFileUrl(versionId, onScreen);
  const [drawn, setDrawn] = useState<number[] | null>(null);
  const peaks = usableWaveform(preview?.waveform) ?? drawn;
  const mine = ready && snap.mine;
  const playing = mine && (snap.status === "playing" || snap.status === "loading");
  const durationMs = (mine ? snap.durationMs : null) ?? preview?.durationMs ?? null;
  const positionMs = mine ? snap.positionMs : ready ? playback().positionOf(vid) : 0;
  const progress = durationMs ? Math.min(1, positionMs / durationMs) : 0;

  useEffect(() => {
    if (versionId) playback().setOnScreen(versionId, onScreen);
  }, [versionId, onScreen]);
  useEffect(() => () => void (versionId && playback().setOnScreen(versionId, false)), [versionId]);

  const urlFor = (id: string, fresh: boolean) => actions.fileUrl(id, { fresh });

  const toggle = () => {
    if (!versionId) return;
    haptics.light();
    playback().toggle({ versionId, artifactId, title, author, durationMs: preview?.durationMs ?? null }, urlFor, url);
    if (!peaks && shouldDecodeWaveform(preview)) {
      void (async () => {
        const u = url ?? (await actions.fileUrl(versionId));
        if (!u) return;
        const p = await ensureWaveform({ artifactId, versionId, url: u }, { decode: decodeAudioPeaks, save: actions.saveWaveform });
        if (p) setDrawn(p);
      })();
    }
  };

  const seek = (fraction: number) => {
    if (!durationMs || !versionId) return;
    playback().seek(versionId, fraction * durationMs);
  };

  const btn = large ? 44 : 32;
  return (
    <StopPress>
      <View ref={ref} style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <PressableScale
          testID="audio-toggle"
          accessibilityLabel={`${playing ? "Pause" : "Play"} ${title}`}
          disabled={!ready}
          dimWhenDisabled={false}
          onPress={toggle}
          style={{ width: btn, height: btn, borderRadius: btn / 2, backgroundColor: t.c.primary, alignItems: "center", justifyContent: "center" }}
        >
          {playing ? <PauseGlyph size={large ? 18 : 14} color={t.c.onPrimary} /> : <PlayGlyph size={large ? 18 : 14} color={t.c.onPrimary} />}
        </PressableScale>
        <View testID="audio-row" style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 12 }}>
          <Waveform
            peaks={peaks ?? placeholderPeaks(versionId ?? title)}
            progress={progress}
            height={large ? 40 : WAVE_H}
            durationMs={durationMs}
            positionMs={positionMs}
            onSeek={seek}
            label={`${title}, position`}
          />
          <Txt testID="audio-time" variant="caption" tone="ink3" tabularNums numberOfLines={1} style={{ flexShrink: 0 }}>
            {`${formatDuration(positionMs)} / ${durationMs ? formatDuration(durationMs) : "–:––"}`}
          </Txt>
        </View>
      </View>
      {mine && snap.status === "error" && snap.error ? (
        <Txt variant="callout" tone="danger" style={{ marginTop: 6 }} accessibilityLiveRegion="polite">
          {snap.error}
        </Txt>
      ) : null}
    </StopPress>
  );
}
