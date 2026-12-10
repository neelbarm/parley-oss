// Ownership: The viewer body for stored files (DESIGN-V4 §9.6a, §9.7): the image at full size (pinch to zoom in the
// viewer's scroll view), the audio player large, the video inline, the PDF read page by page on the web, and documents
// handed to the system ("Open in…" on iPhone, a new tab on the web). Only the app's own signed links are opened.
import type { ArtifactKind, ParticipantHandle, VersionPreview } from "@parley/core";
import { Image } from "expo-image";
import { useEffect, useRef, useState } from "react";
import { Platform, Share, View } from "react-native";
import { useRoom } from "../../data/RoomContext";
import { formatBytes, formatDuration } from "../../lib/format";
import { useImageSrc } from "../../media/imageSrc";
import { officeWord } from "../../room/artifactPreview";
import { AudioPreview } from "../previews/AudioPreview";
import { MEDIA_RADIUS, useOutline } from "../previews/media";
import { VideoPreview } from "../previews/VideoPreview";
import { Button } from "../ui/Buttons";
import { Txt } from "../ui/Txt";
import { PdfReader } from "./PdfReader";

export const OPEN_FILE_LABEL = Platform.OS === "web" ? "Open the file" : "Open in…";

/** Hands the signed file to the system: a new tab on the web (no opener, no referrer), the share sheet on iPhone. */
export async function openFile(url: string, title: string): Promise<void> {
  if (Platform.OS === "web") {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  await Share.share({ url, title }).catch(() => undefined);
}

type Props = { artifactId: string; versionId: string; kind: ArtifactKind; title: string; author: ParticipantHandle; preview: VersionPreview | null | undefined };

/** A second failed load within this long of a re-mint is a real failure, not an expired link. */
const RENEW_GAP_MS = 30_000;

export function FileViewer({ artifactId, versionId, kind, title, author, preview }: Props) {
  const { actions } = useRoom();
  const outline = useOutline();
  // What the image and the PDF reader draw from: set once, replaced only after their own load fails (an expired link),
  // so the minute poll never reloads the picture or redraws the pages.
  const [shownUrl, setShownUrl] = useState<string | null>(null);
  // What "Open" hands to the system: re-read every minute, since file links live 5 minutes.
  const [openUrl, setOpenUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const lastRenew = useRef(0);

  useEffect(() => {
    let alive = true;
    const load = () =>
      void actions.fileUrl(versionId).then((u) => {
        if (!alive) return;
        if (!u) return setFailed(true);
        setOpenUrl((prev) => (prev === u ? prev : u));
        setShownUrl((prev) => prev ?? u);
      });
    load();
    const id = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [actions, versionId]);

  const renew = () => {
    const now = Date.now();
    if (now - lastRenew.current < RENEW_GAP_MS) return setFailed(true);
    lastRenew.current = now;
    void actions.fileUrl(versionId, { fresh: true }).then((u) => {
      if (!u) return setFailed(true);
      setShownUrl(u);
      setOpenUrl(u);
    });
  };
  const url = openUrl;
  // The card's picture is usually in the web blob cache already: the viewer shows it without a second download.
  const imageSrc = useImageSrc(kind === "image" ? versionId : null, shownUrl, preview?.bytes);

  const facts = [
    preview?.durationMs ? formatDuration(preview.durationMs) : null,
    preview?.width && preview?.height ? `${preview.width} × ${preview.height}` : null,
    kind === "pdf" && preview?.pageCount ? `${preview.pageCount} ${preview.pageCount === 1 ? "page" : "pages"}` : null,
    preview?.bytes ? formatBytes(preview.bytes) : null,
  ].filter(Boolean);

  const openButton = (
    <Button label={OPEN_FILE_LABEL} icon="external" disabled={!url} onPress={() => url && void openFile(url, title)} />
  );

  const body = (() => {
    if (failed) {
      return (
        <Txt variant="body" tone="ink2">
          This file didn't load. Check the connection and open it again.
        </Txt>
      );
    }
    switch (kind) {
      case "image": {
        const ratio = preview?.width && preview?.height ? preview.width / preview.height : 4 / 3;
        return (
          <View style={{ width: "100%", aspectRatio: ratio, borderRadius: MEDIA_RADIUS, overflow: "hidden", boxShadow: `0 0 0 1px ${outline}` }}>
            {imageSrc ? <Image source={{ uri: imageSrc }} contentFit="contain" style={{ width: "100%", height: "100%" }} accessibilityLabel={title} onError={renew} /> : null}
          </View>
        );
      }
      case "audio":
        return <AudioPreview artifactId={artifactId} versionId={versionId} title={title} author={author} preview={preview} large />;
      case "video":
        return <VideoPreview artifactId={artifactId} versionId={versionId} title={title} author={author} preview={preview} large />;
      case "pdf":
        return Platform.OS === "web" && shownUrl ? (
          <View style={{ gap: 14 }}>
            <PdfReader url={shownUrl} title={title} pageCount={preview?.pageCount ?? null} onFailed={renew} />
            <View style={{ alignSelf: "flex-start" }}>{openButton}</View>
          </View>
        ) : (
          <View style={{ gap: 12, alignItems: "flex-start" }}>
            <Txt variant="body" tone="ink2">
              Opens with the system viewer.
            </Txt>
            {openButton}
          </View>
        );
      default:
        return (
          <View style={{ gap: 12, alignItems: "flex-start" }}>
            <Txt variant="body" tone="ink2">
              {kind === "office" ? `${officeWord(preview?.mime)}. Parley doesn't draw documents; open it with the system.` : "Parley doesn't draw this kind of file; open it with the system."}
            </Txt>
            {openButton}
          </View>
        );
    }
  })();

  return (
    <View style={{ gap: 12 }}>
      {body}
      {facts.length ? (
        <Txt variant="caption" tone="ink3" tabularNums>
          {facts.join(", ")}
        </Txt>
      ) : null}
    </View>
  );
}
