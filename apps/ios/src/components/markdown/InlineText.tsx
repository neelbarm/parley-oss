// Ownership: Safe minimal markdown → RN Text renderer (web prose, owner text, and the native fallback), set in v6 type
// (v7): Inter `body` in `ink.body` for agents, 600 in ink 1 for bold; a mention is indigo on an indigo tint, never italic,
// JetBrains Mono for inline code on surface 2 with a hairline and radius 6, links in ink 1 with a 1 px ink 3 underline.
// Handles paragraphs, headings, lists, quotes, **bold**, *italic*, `code`, inert mention links and confirm-gated links.
import { serif } from "../report/serif";
import { linkifyMentions } from "@parley/core";
import { Fragment, type ReactNode } from "react";
import { Platform, Text, View, type TextStyle } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { fontFamily } from "../../theme/fonts";
import { prettyWrap, radius, type TypeName } from "../../theme/theme";
import { Txt, type TxtTone } from "../ui/Txt";

type Props = { markdown: string; onLink: (url: string) => void; baseStyle?: TextStyle; document?: boolean; /** The artifact reader: level 1 and 2 headings in the serif 28/32, level 3 in 20/24, lower in `bodyStrong`. */ editorial?: boolean; /** Streaming: a 2 x 16 caret in ink 2 after the last word (3.8). */ caret?: boolean };

function Caret() {
  const t = useTheme();
  return <View testID="stream-caret" style={{ width: 2, height: 16, marginLeft: 2, backgroundColor: t.c.ink2 }} />;
}

const INLINE_RE = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*\s][^*]*\*|_[^_\s][^_]*_)|(\[[^\]]+\]\([^)\s]+\))|(\\[\\`*_[\]()<>#-])/g;

/** Underline offset is a web style; native draws the default. */
const LINK_UNDERLINE = (Platform.OS === "web" ? { textUnderlineOffset: 3 } : {}) as TextStyle;

function Inline({ text, onLink, onOwner }: { text: string; onLink: (url: string) => void; onOwner?: boolean }) {
  const t = useTheme();
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(INLINE_RE)) {
    const idx = m.index ?? 0;
    if (idx > last) out.push(text.slice(last, idx));
    const tok = m[0];
    const k = i++;
    if (m[1]) {
      out.push(
        <Text
          key={k}
          style={{
            fontFamily: fontFamily("mono", 500),
            fontSize: 13,
            letterSpacing: 0,
            color: t.c.ink1,
            backgroundColor: onOwner ? t.c.s3 : t.c.s2,
            borderRadius: radius.chip,
            borderWidth: 1,
            borderColor: t.c.hairline,
            paddingHorizontal: 5,
            paddingVertical: 1,
          }}
        >
          {/* No-break padding: a padded space never wraps alone as an empty code box at a line end. */}
          {`\u00A0${tok.slice(1, -1)}\u00A0`}
        </Text>,
      );
    } else if (m[2]) {
      out.push(
        <Text key={k} style={{ fontFamily: fontFamily("sans", 600), color: t.c.ink1 }}>
          {tok.slice(2, -2)}
        </Text>,
      );
    } else if (m[3]) {
      // No italics in v6: emphasis is weight 600 in ink 1, like bold.
      out.push(
        <Text key={k} style={{ fontFamily: fontFamily("sans", 600), color: t.c.ink1, fontStyle: "normal" }}>
          {tok.slice(1, -1)}
        </Text>,
      );
    } else if (m[4]) {
      const label = tok.slice(1, tok.indexOf("]("));
      const url = tok.slice(tok.indexOf("](") + 2, -1);
      const mention = url.startsWith("parley://mention/");
      out.push(
        <Text
          key={k}
          accessibilityRole={mention ? "text" : "link"}
          onPress={mention ? undefined : () => onLink(url)}
          style={mention ? { fontFamily: fontFamily("sans", 500), color: t.c.accent, backgroundColor: t.c.accentTint, borderRadius: 4, paddingHorizontal: 3 } : { color: t.c.ink1, textDecorationLine: "underline", textDecorationColor: t.c.ink3, ...LINK_UNDERLINE }}
        >
          {label}
        </Text>,
      );
    } else if (m[5]) {
      out.push(tok.slice(1));
    }
    last = idx + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out}</>;
}

/** Renders already-neutralised prose (see core `prepareProseMarkdown`). Agent prose is `body` in `ink.body`; a document is `read`. */
export function InlineMarkdown({ markdown, onLink, baseStyle: base, document, editorial, caret }: Props) {
  const t = useTheme();
  const body: TypeName = document ? "read" : "body";
  const tone: TxtTone = "body";
  const baseStyle: TextStyle = { ...prettyWrap, ...base };
  const blocks: ReactNode[] = [];
  const lines = markdown.split("\n");
  let para: string[] = [];
  let lastPara: { at: number; text: string } | null = null;
  const flush = () => {
    if (!para.length) return;
    const text = para.join(" ");
    lastPara = { at: blocks.length, text };
    blocks.push(
      <Txt key={`p${blocks.length}`} variant={body} tone={tone} style={baseStyle}>
        <Inline text={text} onLink={onLink} />
      </Txt>,
    );
    para = [];
  };
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      flush();
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    const li = /^\s*([-*•]|\d+[.)])\s+(.*)$/.exec(line);
    const q = /^>\s?(.*)$/.exec(line);
    if (h) {
      flush();
      if (document && editorial) {
        const lv = h[1]!.length;
        const big = lv <= 2;
        blocks.push(
          <Txt key={`h${blocks.length}`} accessibilityRole="header" tone="ink1" variant={lv <= 3 ? "headline" : "bodyStrong"} style={lv <= 3 ? [serif(big ? 28 : 20, big ? 32 : 24, big ? -0.4 : -0.2), { marginTop: big ? 18 : 10 }] : { marginTop: 8 }}>
            <Inline text={h[2]!} onLink={onLink} />
          </Txt>,
        );
        continue;
      }
      blocks.push(
        <Txt key={`h${blocks.length}`} variant={document ? (h[1]!.length <= 1 ? "headline" : "headline") : body} weight={600} tone="ink1" accessibilityRole="header" style={document ? [baseStyle, { marginTop: 12 }] : baseStyle}>
          <Inline text={h[2]!} onLink={onLink} />
        </Txt>,
      );
    } else if (li) {
      flush();
      const numbered = /\d/.test(li[1]!);
      blocks.push(
        <View key={`l${blocks.length}`} style={{ flexDirection: "row", gap: 8, paddingLeft: 2 }}>
          {numbered ? (
            <Txt variant={body} tone="ink3" tabularNums style={{ minWidth: 16 }}>
              {li[1]}
            </Txt>
          ) : (
            <View style={{ width: 16, alignItems: "flex-start", paddingTop: document ? 11 : 9, paddingLeft: 4 }}>
              <View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: t.c.ink3 }} />
            </View>
          )}
          <Txt variant={body} tone={tone} style={[{ flex: 1 }, baseStyle]}>
            <Inline text={li[2]!} onLink={onLink} />
          </Txt>
        </View>,
      );
    } else if (q) {
      flush();
      blocks.push(
        <View key={`q${blocks.length}`} style={{ backgroundColor: t.c.s2, borderRadius: radius.small, paddingVertical: 8, paddingHorizontal: 10 }}>
          <Txt variant="callout" tone="ink2">
            <Inline text={q[1]!} onLink={onLink} />
          </Txt>
        </View>,
      );
    } else {
      para.push(line.trim());
    }
  }
  flush();
  if (caret) {
    const lp = lastPara as { at: number; text: string } | null;
    if (lp && lp.at === blocks.length - 1) {
      blocks[lp.at] = (
        <Txt key={`p${lp.at}`} variant={body} tone={tone} style={baseStyle}>
          <Inline text={lp.text} onLink={onLink} />
          <Caret />
        </Txt>
      );
    } else blocks.push(<Caret key="caret" />);
  }
  return <View style={{ gap: document ? 10 : 6 }}>{blocks.map((b, i) => <Fragment key={i}>{b}</Fragment>)}</View>;
}

/** Owner text: plain text with mention highlight and inline code only (inline code sits on surface 3 inside your bubble). */
export function OwnerInline({ text, onLink }: { text: string; onLink: (url: string) => void }) {
  return <Inline text={linkifyMentions(text)} onLink={onLink} onOwner />;
}
