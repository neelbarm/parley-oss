// Ownership: Video preview in the iPhone build — a dark reserved box with the 44 owner-ink play button and the duration
// capsule; tap loads the signed URL into expo-video and plays inline with the system controls (no poster frame yet:
// generating one needs the file, which waits for the tap). Starting it pauses any audio.
import type { ParticipantHandle, VersionPreview } from "@parley/core";
import { useVideoPlayer, VideoView } from "expo-video";
import { useEffect, useId, useState } from "react";
import { View } from "react-native";
import { useRoomActions } from "../../data/RoomContext";
import { formatDuration } from "../../lib/format";
import { playback } from "../../media/player";
import { useTheme } from "../../theme/ThemeProvider";
import { PressableScale } from "../ui/PressableScale";
import { Txt } from "../ui/Txt";
import { PlayGlyph } from "./glyphs";
import { MediaBox, PreviewError } from "./media";

export type VideoPreviewProps = {
  artifactId: string;
  versionId: string | null;
  title: string;
  author: ParticipantHandle;
  preview: VersionPreview | null | undefined;
  large?: boolean;
};

export function VideoPreview({ versionId, title, preview, large = false }: VideoPreviewProps) {
  const t = useTheme();
  const actions = useRoomActions();
  const player = useVideoPlayer(null);
  const [started, setStarted] = useState(false);
  const [failed, setFailed] = useState(false);
  // Each mounted player claims under its own key: the card and the viewer may hold the same version.
  const key = `video:${useId()}`;

  useEffect(() => {
    const sub = player.addListener("playingChange", ({ isPlaying }) => {
      if (isPlaying) playback().claimExternal(key, () => player.pause());
    });
    return () => {
      sub.remove();
      playback().releaseExternal(key);
    };
  }, [player, key]);

  if (failed) return <PreviewError />;

  const start = async () => {
    if (!versionId) return;
    const url = await actions.fileUrl(versionId);
    if (!url) return setFailed(true);
    setStarted(true);
    player.replace({ uri: url });
    player.play();
  };

  return (
    <MediaBox w={preview?.width ?? 16} h={preview?.height ?? 9} max={large ? 520 : undefined} testID="preview-video" style={{ backgroundColor: "#000" }}>
      {started ? <VideoView player={player} nativeControls contentFit="contain" style={{ width: "100%", height: "100%" }} /> : null}
      {!started ? (
        <>
          <PressableScale
            accessibilityLabel={`Play ${title}`}
            disabled={!versionId}
            dimWhenDisabled={false}
            onPress={() => void start()}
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
  );
}
