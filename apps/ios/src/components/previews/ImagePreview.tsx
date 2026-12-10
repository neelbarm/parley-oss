// Ownership: Image preview — the picture fills the card's media box (cover, max 320 tall), loaded lazily through the
// signed URL with the stored width/height reserved. A failed load re-mints once, then shows one sentence. On the web a
// picture already in the blob cache shows at once on remount, with no new link and no new download.
import { Image } from "expo-image";
import { useRef, useState, type ComponentRef } from "react";
import { View } from "react-native";
import type { VersionPreview } from "@parley/core";
import { useOnScreen } from "../../lib/useOnScreen";
import { cachedImage, useImageSrc } from "../../media/imageSrc";
import { MediaBox, PreviewError, useFileUrl } from "./media";

export function ImagePreview({ versionId, preview, title }: { versionId: string | null; preview: VersionPreview | null | undefined; title: string }) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const onScreen = useOnScreen(ref);
  const [inCache] = useState(() => cachedImage(versionId) !== null);
  const { url, failed, renew } = useFileUrl(versionId, onScreen && !inCache);
  const src = useImageSrc(versionId, url, preview?.bytes);
  if (failed) return <PreviewError />;
  return (
    <View ref={ref}>
      <MediaBox w={preview?.width} h={preview?.height} testID="preview-image">
        {src ? (
          <Image
            source={{ uri: src }}
            contentFit="cover"
            transition={0}
            style={{ width: "100%", height: "100%" }}
            accessibilityLabel={title}
            onError={renew}
          />
        ) : null}
      </MediaBox>
    </View>
  );
}
