// Ownership: Video preview on the web build (DESIGN-V4 §9.6a) — the first frame as the poster (`#t=0.001`, metadata only),
// a 44 owner-ink play button centred and the duration on a glass capsule bottom-right. Tap plays inline with sound and
// the browser's own controls; starting it pauses any audio. A failed load re-mints the link once and resumes where it was.
import type { ParticipantHandle, VersionPreview } from "@parley/core";
import { useEffect, useId, useRef, useState, type ComponentRef } from "react";
import { View } from "react-native";
import { formatDuration } from "../../lib/format";
import { useOnScreen } from "../../lib/useOnScreen";
import { playback } from "../../media/player";
import { useTheme } from "../../theme/ThemeProvider";
import { PressableScale } from "../ui/PressableScale";
import { Txt } from "../ui/Txt";
import { PlayGlyph } from "./glyphs";
import { MediaBox, PreviewError, useFileUrl } from "./media";
import { StopPress } from "./StopPress";

export type VideoPreviewProps = {
  artifactId: string;
  /** Null until the version list arrives: the box is reserved, play waits. */
  versionId: string | null;
  title: string;
  author: ParticipantHandle;
  preview: VersionPreview | null | undefined;
  /** Viewer: taller box (no 320 cap). */
  large?: boolean;
};

export function VideoPreview({ versionId, title, preview, large = false }: VideoPreviewProps) {
  const t = useTheme();
  const ref = useRef<ComponentRef<typeof View>>(null);
  const video = useRef<HTMLVideoElement | null>(null);
  const resumeAt = useRef(0);
  const onScreen = useOnScreen(ref);
  const { url, failed, renew } = useFileUrl(versionId, onScreen);
  const [started, setStarted] = useState(false);
  // Each element claims under its own key: the card and the viewer may hold the same version (both stay mounted).
  const key = `video:${useId()}`;

  useEffect(() => () => playback().releaseExternal(key), [key]);

  if (failed) return <PreviewError />;

  const start = () => {
    const v = video.current;
    if (!v) return;
    setStarted(true);
    v.controls = true;
    playback().claimExternal(key, () => v.pause());
    void v.play().catch(() => undefined);
  };

  return (
    <StopPress>
      <View ref={ref}>
        <MediaBox w={preview?.width ?? 16} h={preview?.height ?? 9} max={large ? 520 : undefined} testID="preview-video" style={{ backgroundColor: "#000" }}>
          {url ? (
            <video
              ref={video}
              src={`${url}#t=0.001`}
              preload="metadata"
              playsInline
              aria-label={title}
              // The poster fills its box (no hairline slivers); once playing, the whole frame shows.
              style={{ width: "100%", height: "100%", objectFit: started ? "contain" : "cover", display: "block", background: "#000" }}
              onPlay={(e) => {
                const v = e.currentTarget;
                playback().claimExternal(key, () => v.pause());
              }}
              onTimeUpdate={(e) => {
                resumeAt.current = e.currentTarget.currentTime;
              }}
              onLoadedMetadata={(e) => {
                if (resumeAt.current > 0) e.currentTarget.currentTime = resumeAt.current;
              }}
              onError={() => {
                if (started) {
                  const v = video.current;
                  // An expired link mid-play: the new URL loads, then playback continues from the same second.
                  if (v) v.addEventListener("loadedmetadata", () => void v.play().catch(() => undefined), { once: true });
                }
                renew();
              }}
            />
          ) : null}
          {!started ? (
            <>
              <PressableScale
                testID="video-play"
                accessibilityLabel={`Play ${title}`}
                onPress={start}
                disabled={!url}
                dimWhenDisabled={false}
                style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center" }}
              >
                <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: t.c.media, alignItems: "center", justifyContent: "center" }}>
                  <PlayGlyph size={18} color="#FFFFFF" />
                </View>
              </PressableScale>
              {preview?.durationMs ? (
                <View pointerEvents="none" style={{ position: "absolute", right: 8, bottom: 8 }}>
                  {/* The duration chip is solid thick (Mac glass review 7a: nothing scrolls under it, rule 25), ink 1, the lifted edges. */}
                  <View style={{ height: 22, paddingHorizontal: 8, borderRadius: 11, justifyContent: "center", backgroundColor: t.c.media }}>
                    <Txt variant="caption" color="#FFFFFF" tabularNums>
                      {formatDuration(preview.durationMs)}
                    </Txt>
                  </View>
                </View>
              ) : null}
            </>
          ) : null}
        </MediaBox>
      </View>
    </StopPress>
  );
}
