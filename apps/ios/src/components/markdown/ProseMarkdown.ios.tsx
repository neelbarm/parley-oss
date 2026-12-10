// Ownership: Prose markdown on iPhone — react-native-enriched-markdown (native text, streaming fade; selectable only in the viewer).
// Input is pre-neutralised by core (`prepareProseMarkdown`): no raw HTML, every `![` escaped, mentions as inert links.
import { EnrichedMarkdownText, type MarkdownStyle } from "react-native-enriched-markdown";
import { useMemo } from "react";
import { useMotionPrefs, useTheme } from "../../theme/ThemeProvider";
import { fontFamily, SERIF_FAMILY } from "../../theme/fonts";
import { radius, type } from "../../theme/theme";
import type { ProseMarkdownProps } from "./ProseMarkdown";

export type { ProseMarkdownProps };

/** Agent text may never trigger a network fetch: every markdown image resolves to an empty URI (placeholder, no request). */
export const BLOCK_IMAGE_SOURCE = () => Promise.resolve({ uri: "" });

export function ProseMarkdown({ markdown, onLink, streaming, selectable, document, editorial }: ProseMarkdownProps) {
  const t = useTheme();
  const { reduceMotion } = useMotionPrefs();
  const style = useMemo<MarkdownStyle>(() => {
    // v6: Inter `body` (or `read` in a document) in `ink.body`; bold is 600 in ink 1; inline code on surface 2; no italics.
    const body = document ? type.read : type.body;
    const sans = fontFamily("sans", 400);
    const bold = fontFamily("sans", 600);
    const ink = document ? t.c.inkBody : t.c.inkBody;
    return {
      paragraph: { fontFamily: sans, fontSize: body.fontSize, lineHeight: body.lineHeight, color: ink, marginBottom: document ? 10 : 6 },
      h1: editorial ? { fontFamily: SERIF_FAMILY, fontSize: 28, lineHeight: 32, color: t.c.ink1, marginBottom: 10 } : { fontFamily: fontFamily("sans", 700), fontSize: 28, lineHeight: 34, color: t.c.ink1, marginBottom: 12 },
      h2: editorial ? { fontFamily: SERIF_FAMILY, fontSize: 28, lineHeight: 32, color: t.c.ink1, marginBottom: 8 } : { fontFamily: bold, fontSize: 17, lineHeight: 22, color: t.c.ink1, marginBottom: 6 },
      h3: editorial ? { fontFamily: SERIF_FAMILY, fontSize: 20, lineHeight: 24, color: t.c.ink1, marginBottom: 6 } : { fontFamily: bold, fontSize: body.fontSize, lineHeight: body.lineHeight, color: t.c.ink1, marginBottom: 4 },
      list: { fontFamily: sans, fontSize: body.fontSize, lineHeight: body.lineHeight, color: ink, markerColor: t.c.ink3, bulletColor: t.c.ink3 },
      blockquote: { borderColor: "transparent", borderWidth: 0, color: t.c.ink2, gapWidth: 12 },
      code: { fontFamily: fontFamily("mono", 500), fontSize: 13, color: t.c.ink1, backgroundColor: t.c.s2, borderColor: t.c.hairline },
      codeBlock: { fontFamily: fontFamily("mono", 400), fontSize: 13, lineHeight: 20, backgroundColor: t.c.s1, borderRadius: radius.card, padding: 12, color: t.c.code.dim },
      strong: { fontFamily: bold, color: t.c.ink1 },
      em: { fontFamily: bold, fontStyle: "normal", color: t.c.ink1 },
      link: { color: t.c.ink1, underline: true },
      linkVariants: { "^parley://mention/": { color: t.c.ink1, underline: false, fontFamily: bold } },
    };
  }, [t, document, editorial]);
  return (
    <EnrichedMarkdownText
      markdown={markdown}
      markdownStyle={style}
      flavor="github"
      selectable={Boolean(selectable)}
      allowFontScaling
      enableLinkPreview={false}
      streamingAnimation={Boolean(streaming) && !reduceMotion}
      resolveImageSource={BLOCK_IMAGE_SOURCE}
      onLinkPress={({ url }) => onLink(url)}
      onLinkLongPress={({ url }) => onLink(url)}
    />
  );
}
