// Ownership: The room card's picture of the page: a real miniature of the reader's first screen, drawn by the same Hero at
// 0.7634 scale (300 of 393), not an image. From `tasks.card`'s `resultPreview` alone: the title, the lede, up to four figures. With no lede
// and no figure (today's text) it adds the first section heading and its first tile. It always ends on a whole element, draws no chips bar and
// no buttons, and takes no touches of its own: the whole thumbnail is one target that opens the reader.
import type { Preview } from "@parley/core";
import { View } from "react-native";
import { useState } from "react";
import { useTheme } from "../../theme/ThemeProvider";
import { radius } from "../../theme/theme";
import { Hero, type HeroModel } from "./Hero";
import { Tile } from "./Points";
import { Txt } from "../ui/Txt";
import { capFirst, serif } from "./serif";

export const THUMB_W = 300;
const FULL_W = 393;
export const THUMB_SCALE = THUMB_W / FULL_W;

export function heroFromPreview(p: Preview, by: { handle: string; name: string }, meta: string, fallbackTitle: string): HeroModel {
  return { by, meta, title: p.title ?? fallbackTitle, ...(p.lede ? { lede: p.lede } : {}), ...(p.figures.length ? { figures: p.figures } : {}) };
}

export function ReportThumb({ preview, by, meta, fallbackTitle }: { preview: Preview; by: { handle: string; name: string }; meta: string; fallbackTitle: string }) {
  const t = useTheme();
  const [h, setH] = useState(0);
  const hero = heroFromPreview(preview, by, meta, fallbackTitle);
  const bare = !preview.lede && preview.figures.length === 0;
  return (
    <View testID="report-thumb" style={{ width: THUMB_W, height: h ? Math.ceil(h * THUMB_SCALE) : 220, overflow: "hidden", backgroundColor: t.c.ground }} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View onLayout={(e) => setH(e.nativeEvent.layout.height)} style={{ width: FULL_W, transform: [{ scale: THUMB_SCALE }], transformOrigin: "0% 0%" } as object}>
        <Hero hero={hero} />
        {bare && preview.first ? (
          <View style={{ paddingHorizontal: 20, paddingTop: 18, paddingBottom: 20 }}>
            <Txt style={[serif(28, 32, -0.4), { color: t.c.ink1 }]}>{preview.first.heading}</Txt>
            <View style={{ marginTop: 14 }}>
              {/* The outline row in its box, as the page draws it (v7: one row is the first and has no top line). */}
              <View style={{ borderWidth: 1, borderColor: t.c.line2, borderRadius: radius.card, overflow: "hidden", backgroundColor: t.c.s1 }}>
                <Tile first label={preview.first.point.label ?? preview.first.heading}>
                  {preview.first.point.text ? <Txt variant="body" tone="body" style={{ marginTop: 4 }}>{capFirst(preview.first.point.text)}</Txt> : null}
                </Tile>
              </View>
            </View>
          </View>
        ) : null}
      </View>
    </View>
  );
}

