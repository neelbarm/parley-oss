// Ownership: Shared preview parts: the reserved media box (flush under the card header, surface 2 while it loads,
// no shimmer), the one-sentence error, and the hook that mints a card's signed URL once it is on screen and re-mints once when
// a load fails (an expired link).
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { View, type ViewStyle } from "react-native";
import { useRoomActions } from "../../data/RoomContext";
import { useTheme } from "../../theme/ThemeProvider";
import { Txt } from "../ui/Txt";

/** Media is flush with the card's edges under its header (v6 has no inset). */
export const MEDIA_INSET = 0;
export const MEDIA_RADIUS = 0;
/** Tallest a preview box gets in the thread on iPhone (V4 §9.6a). */
export const MEDIA_MAX_HEIGHT = 280;
export const PDF_MAX_HEIGHT = 220;

export function useOutline(): string {
  const t = useTheme();
  return t.isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(0, 0, 0, 0.10)";
}

/** Height of a box `width` wide for a `w × h` source, capped (the stored size is reserved so nothing jumps). */
export function reservedHeight(width: number, w: number | null | undefined, h: number | null | undefined, max: number = MEDIA_MAX_HEIGHT): number {
  const ratio = w && h && w > 0 && h > 0 ? h / w : 3 / 4;
  return Math.round(Math.min(max, Math.max(120, width * ratio)));
}

export function MediaBox({
  w,
  h,
  max = MEDIA_MAX_HEIGHT,
  children,
  testID,
  style,
}: {
  w: number | null | undefined;
  h: number | null | undefined;
  max?: number;
  children?: ReactNode;
  testID?: string;
  style?: ViewStyle;
}) {
  const t = useTheme();
  const [width, setWidth] = useState(0);
  const height = width ? reservedHeight(width, w, h, max) : undefined;
  return (
    <View
      testID={testID}
      onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))}
      style={[
        {
          width: "100%",
          borderRadius: MEDIA_RADIUS,
          overflow: "hidden",
          backgroundColor: t.c.s2,
          ...(height ? { height } : { aspectRatio: w && h ? Math.max(w / h, 1 / 1.6) : 4 / 3 }),
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export const PREVIEW_ERROR = "Couldn't load the preview.";

export function PreviewError({ text = PREVIEW_ERROR }: { text?: string }) {
  return (
    <Txt variant="callout" tone="danger" style={{ marginTop: 3 }}>
      {text}
    </Txt>
  );
}

/**
 * The card's signed URL: minted once `enabled` (on screen), `renew()` after a failed load re-mints once (the link may
 * have expired) and reports `failed` on the second failure.
 */
export function useFileUrl(versionId: string | null, enabled: boolean): { url: string | null; failed: boolean; renew: () => void } {
  const actions = useRoomActions();
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const renewed = useRef(false);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  useEffect(() => {
    if (!versionId || !enabled || url) return;
    void actions.fileUrl(versionId).then((u) => {
      if (!alive.current) return;
      if (u) setUrl(u);
      else setFailed(true);
    });
  }, [versionId, enabled, url, actions]);
  const renew = useCallback(() => {
    if (!versionId) return;
    if (renewed.current) {
      setFailed(true);
      return;
    }
    renewed.current = true;
    void actions.fileUrl(versionId, { fresh: true }).then((u) => {
      if (!alive.current) return;
      if (u) setUrl(u);
      else setFailed(true);
    });
  }, [versionId, actions]);
  return { url, failed, renew };
}
