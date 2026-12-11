// Ownership: One shelf row (iPhone): a 72 x 48 thumbnail (radius 6, hairline), the title in `body` 500, the kind
// and the author's dot and name in `label` 400 ink 3, the time at the right in `caption`; 8 above and below on a hairline.
// The thumbnail is a miniature of the artifact itself drawn in the thumb palette from what the list already carries (a stored
// waveform, the kind), only while the row is on screen: no extra read. Never an icon on a tile, never a gradient.
import { useRef, type ComponentRef } from "react";
import { View } from "react-native";
import { PARTICIPANT_DEFAULTS } from "@parley/core";
import { useOnScreen } from "../../lib/useOnScreen";
import { shelfCaps, waveformBars, type ShelfItem } from "../../places/shelf";
import { suggestionsLine } from "../../suggest/model";
import { placeholderPeaks } from "../previews/AudioPreview";
import { fontFamily } from "../../theme/fonts";
import { useTheme } from "../../theme/ThemeProvider";
import { hueFor, radius } from "../../theme/theme";
import { formatStamp } from "../../lib/format";
import { PressableScale } from "../ui/PressableScale";
import { Txt } from "../ui/Txt";
import { Avatar } from "../ui/Avatar";

type Render = "doc" | "table" | "code" | "page" | "pdf" | "image" | "video" | "map" | "board" | "audio";

/** Which reduced render a kind draws (QA W-D 18: an icon is never the thumbnail). */
export function thumbRenderOf(kind: string): Render {
  if (kind === "audio") return "audio";
  if (kind === "video") return "video";
  if (kind === "image" || kind === "svg") return "image";
  if (kind === "pdf") return "pdf";
  if (kind === "map") return "map";
  if (kind === "board") return "board";
  if (kind === "csv" || kind === "office" || kind === "table") return "table";
  if (kind === "code" || kind === "json") return "code";
  if (kind === "link" || kind === "html" || kind === "app") return "page";
  return "doc";
}

/** A map, board or list drawn from its stored shape: a map's root and branches as bars with the author's dot, a board's columns with chips, a list's rows with round boxes. */
function LiveThumb({ item }: { item: ShelfItem }) {
  const t = useTheme();
  const shape = item.liveShape!;
  const ink = t.c.thumb.ink;
  const faint = t.c.thumb.faint;
  const nodes = shape.nodes;
  const bar = (key: number, left: number, top: number, width: number, node: (typeof nodes)[number], h = 5) => (
    <View key={key} style={{ position: "absolute", left, top, width, height: h, borderRadius: 2, backgroundColor: t.c.thumb.line, borderLeftWidth: node.unseen ? 2 : 0, borderLeftColor: hueFor(t, node.author) }}>
      {node.author !== "owner" ? <View style={{ position: "absolute", left: 1.5, top: 1, width: 3, height: 3, borderRadius: 2, backgroundColor: hueFor(t, node.author) }} /> : null}
    </View>
  );
  if (item.kind === "board") {
    const cols = nodes.map((n, i) => ({ n, i })).filter((x) => x.n.depth === 1).slice(0, 3);
    return (
      <View style={{ width: 66, height: 40 }}>
        {cols.map(({ i }, ci) => {
          const cards = nodes.filter((x) => x.parent === i).slice(0, 3);
          return (
            <View key={i} style={{ position: "absolute", left: ci * 22, top: 0, width: 20 }}>
              <View style={{ height: 2, backgroundColor: ink, opacity: 0.55, marginBottom: 3, borderRadius: 1 }} />
              {cards.map((cn, k) => (
                <View key={k} style={{ height: 7, marginBottom: 2.5, borderRadius: 2, backgroundColor: t.c.thumb.line, borderLeftWidth: cn.unseen ? 2 : 0, borderLeftColor: hueFor(t, cn.author) }} />
              ))}
              <View style={{ height: 0 }} />
            </View>
          );
        })}
      </View>
    );
  }
  if (item.kind === "list") {
    const rows = nodes.filter((n) => n.done !== undefined || n.depth > 1 || nodes.every((x) => x.done === undefined)).slice(0, 4);
    return (
      <View style={{ width: 62, gap: 4 }}>
        {rows.map((n, k) => (
          <View key={k} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <View style={{ width: 7, height: 7, borderRadius: 4, borderWidth: 1, borderColor: ink, backgroundColor: n.done ? ink : "transparent", opacity: n.done ? 0.7 : 0.6 }} />
            <View style={{ height: 3, width: 14 + ((n.text.length * 5) % 30), borderRadius: 2, backgroundColor: n.done ? faint : ink, opacity: n.done ? 0.6 : 0.5 }} />
          </View>
        ))}
      </View>
    );
  }
  // Map: the first nodes as indented bars, parents first.
  const shown = nodes.slice(0, 7);
  return (
    <View style={{ width: 66, height: 40 }}>
      {shown.map((n, i) => bar(i, 2 + (n.depth - 1) * 9, 1 + i * 5.6, Math.max(14, Math.min(40, 8 + n.text.length * 1.4)), n, 4.5))}
    </View>
  );
}

function Line({ w, h = 2, c, ml = 0, o = 1 }: { w: number; h?: number; c: string; ml?: number; o?: number }) {
  return <View style={{ width: w, height: h, borderRadius: h / 2, backgroundColor: c, marginLeft: ml, opacity: o }} />;
}

/**
 * The thumbnail: a reduced render of the object's shape at 64 x 42 in the 6 px well — a document's title
 * weight over its lines, a table's rules, code's indents, a page's bar, a PDF page, a frame for pictures and video, a
 * map's nodes, the stored waveform for audio. Drawn from what the list carries; nothing is read for it.
 */
export function ShelfThumb({ item }: { item: ShelfItem }) {
  const t = useTheme();
  const ref = useRef<ComponentRef<typeof View>>(null);
  const visible = useOnScreen(ref);
  const render = thumbRenderOf(item.kind);
  const bars = visible && render === "audio" ? (item.preview?.waveform ? waveformBars(item.preview.waveform, 22) : waveformBars(placeholderPeaks(item.id), 22)) : [];
  const hue = t.c.thumb.dim;
  const ink = t.c.thumb.ink;
  const faint = t.c.thumb.faint;
  // A miniature of the object itself, set at the mock's 240 x 160 and scaled down: its title and first lines, its
  // code, its table's rows. Drawn from the excerpt the list carries; nothing is read for it.
  const ex = item.excerpt;
  const mini = ex ? (
    <View style={{ width: 240, height: 160, padding: 16, paddingHorizontal: 18, transform: [{ scale: 0.3 }], transformOrigin: "0 0" } as never}>
      {ex.rows ? (
        <View style={{ marginHorizontal: -18, marginTop: -2 }}>
          {ex.rows.map((r, ri) => (
            <View key={ri} style={{ flexDirection: "row", gap: 6, paddingHorizontal: 18, paddingVertical: 5.5, borderTopWidth: ri ? 1 : 0, borderTopColor: t.c.thumb.line }}>
              {r.map((c, ci) => (
                <Txt key={ci} style={{ flex: 1, fontSize: ri === 0 ? 9.5 : 10.5, lineHeight: 15, color: ri === 0 ? faint : ci === 0 ? ink : hue, fontFamily: fontFamily("sans", 400) }} numberOfLines={1}>
                  {c}
                </Txt>
              ))}
            </View>
          ))}
        </View>
      ) : render === "code" ? (
        ex.lines.map((l, i) => (
          <Txt key={i} numberOfLines={1} style={{ fontSize: 10, lineHeight: 16.5, color: hue, fontFamily: fontFamily("mono", 400) }}>
            {l.replace(/^ +/, (m) => "\u00a0".repeat(m.length)) || "\u00a0"}
          </Txt>
        ))
      ) : (
        <>
          {ex.title ? (
            <Txt numberOfLines={1} style={{ fontSize: 14, lineHeight: 18, marginBottom: 7, color: ink, fontFamily: fontFamily("sans", 600) }}>
              {ex.title}
            </Txt>
          ) : null}
          {ex.lines.map((l, i) => (
            <Txt key={i} numberOfLines={2} style={{ fontSize: 10.5, lineHeight: 16, marginBottom: 6, color: hue, fontFamily: fontFamily("sans", 400) }}>
              {l}
            </Txt>
          ))}
        </>
      )}
    </View>
  ) : null;
  const body = (() => {
    if (mini) return mini;
    if (item.liveShape) return <LiveThumb item={item} />;
    switch (render) {
      case "audio":
        return (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 1.5, height: 26 }}>
            {(bars.length ? bars : Array.from({ length: 22 }, (_, i) => 0.25 + 0.2 * Math.abs(Math.sin(i * 1.7)))).map((h, i) => (
              <View key={i} style={{ width: 1.5, height: Math.max(2, Math.round(h * 26)), borderRadius: 1, backgroundColor: bars.length ? ink : faint }} />
            ))}
          </View>
        );
      case "table":
        return (
          <View style={{ width: 46, gap: 0 }}>
            {[0, 1, 2, 3].map((r) => (
              <View key={r} style={{ flexDirection: "row", gap: 4, paddingVertical: 2.5, borderBottomWidth: r === 0 ? 1 : 0.5, borderBottomColor: r === 0 ? hue : t.c.thumb.line }}>
                <Line w={18} c={r === 0 ? hue : faint} />
                <Line w={10} c={r === 0 ? hue : faint} />
                <Line w={10} c={r === 0 ? hue : faint} />
              </View>
            ))}
          </View>
        );
      case "code":
        return (
          <View style={{ width: 44, gap: 3.5 }}>
            <Line w={8} c={ink} />
            <Line w={26} c={faint} ml={6} />
            <Line w={20} c={hue} ml={12} o={0.55} />
            <Line w={30} c={faint} ml={6} />
            <Line w={8} c={ink} />
          </View>
        );
      case "page":
        return (
          <View style={{ width: 48, height: 32, borderRadius: 3, overflow: "hidden", boxShadow: `0 0 0 0.5px ${faint}` }}>
            <View style={{ height: 6, backgroundColor: t.c.thumb.line }} />
            <View style={{ padding: 4, gap: 3 }}>
              <Line w={26} h={3} c={ink} />
              <Line w={38} c={faint} />
              <Line w={32} c={faint} />
            </View>
          </View>
        );
      case "pdf":
        return (
          <View style={{ width: 26, height: 34, backgroundColor: t.c.thumb.ground, borderRadius: 2, borderWidth: 0.5, borderColor: hue, padding: 4, gap: 2.5 }}>
            <Line w={14} h={2.5} c={ink} />
            <Line w={18} c={faint} />
            <Line w={16} c={faint} />
            <Line w={18} c={faint} />
          </View>
        );
      case "image":
        return (
          <View style={{ width: 64, height: 42, backgroundColor: t.c.thumb.line, justifyContent: "flex-end" }}>
            <View style={{ position: "absolute", right: 12, top: 8, width: 7, height: 7, borderRadius: 4, backgroundColor: faint }} />
            <View style={{ height: 14, marginHorizontal: -8, borderTopLeftRadius: 30, borderTopRightRadius: 40, backgroundColor: faint }} />
          </View>
        );
      case "video":
        return (
          <View style={{ width: 64, height: 42, backgroundColor: t.c.thumb.deep, alignItems: "center", justifyContent: "center" }}>
            <View style={{ width: 0, height: 0, marginLeft: 2, borderTopWidth: 6, borderBottomWidth: 6, borderLeftWidth: 10, borderTopColor: "transparent", borderBottomColor: "transparent", borderLeftColor: "rgba(255, 255, 255, 0.85)" }} />
          </View>
        );
      case "map":
      case "board":
        return (
          <View style={{ width: 46, height: 30 }}>
            <View style={{ position: "absolute", left: 6, top: 6, width: 22, height: 1, backgroundColor: faint, transform: [{ rotate: "18deg" }] }} />
            <View style={{ position: "absolute", left: 24, top: 18, width: 16, height: 1, backgroundColor: faint, transform: [{ rotate: "-25deg" }] }} />
            {[[2, 2], [24, 10], [36, 20], [8, 22]].map(([x, y], i) => (
              <View key={i} style={{ position: "absolute", left: x, top: y, width: 9, height: 7, borderRadius: 2, backgroundColor: i === 1 ? hue : t.c.thumb.ground, opacity: i === 1 ? 0.7 : 1, boxShadow: `0 0 0 0.5px ${ink}` }} />
            ))}
          </View>
        );
      default:
        return (
          <View style={{ width: 44, gap: 3.5 }}>
            <Line w={30} h={3} c={ink} />
            <Line w={44} c={faint} />
            <Line w={38} c={faint} />
            <Line w={42} c={faint} />
          </View>
        );
    }
  })();
  return (
    <View ref={ref} testID="shelf-thumb" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: 72, height: 48, borderRadius: radius.chip, backgroundColor: t.c.thumb.ground, borderWidth: 1, borderColor: t.c.hairline, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
      {visible ? mini ? <View style={{ position: "absolute", left: 0, top: 0 }}>{body}</View> : <View style={{ transform: [{ scale: 1.12 }] }}>{body}</View> : null}
    </View>
  );
}

/** ". 3 new" once others changed it since the owner opened it; a live object whose rings outlast opening keeps the bare ". New". */
export function newWords(item: Pick<ShelfItem, "changesSinceSeen" | "liveShape">): string {
  if ((item.changesSinceSeen ?? 0) > 0) return `. ${item.changesSinceSeen} new`;
  return item.liveShape && item.liveShape.unseen > 0 ? ". New" : "";
}

export function ShelfRow({ item, last, onOpen }: { item: ShelfItem; last: boolean; onOpen: (item: ShelfItem) => void }) {
  const t = useTheme();
  const caps = shelfCaps(item);
  const kind = caps.charAt(0).toUpperCase() + caps.slice(1);
  // A document with suggestions waiting, or the room ledger with proposals: the server counts proposals, so that is all this says.
  const second = suggestionsLine(item.openProposals ?? 0, item.kind, Boolean(item.ledger));
  return (
    <PressableScale
      testID={`shelf-${item.key}`}
      accessibilityRole="button"
      accessibilityLabel={`${item.title}, ${caps}, in ${item.roomName}`}
      onPress={() => onOpen(item)}
      minHit={44}
      pressedStyle={{ backgroundColor: t.c.pressed }}
      style={{ minHeight: 64, flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8, borderBottomWidth: last ? 0 : 1, borderBottomColor: t.c.hairline }}
    >
      <ShelfThumb item={item} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt variant="body" weight={500} numberOfLines={1}>
          {item.title}
        </Txt>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Txt variant="label" weight={400} tone="ink3" numberOfLines={1} style={{ flexShrink: 1 }}>
            {kind}
            {newWords(item)}
          </Txt>
          <Avatar handle={item.author} px={16} />
          <Txt variant="label" weight={400} tone="ink3" numberOfLines={1}>
            {item.resultCard ? "Parley" : item.author === "owner" ? "You" : PARTICIPANT_DEFAULTS[item.author].displayName}
          </Txt>
        </View>
        {second ? (
          <Txt testID={`shelf-${item.key}-second`} variant="label" weight={400} tone="ink2" numberOfLines={1}>
            {second}
          </Txt>
        ) : null}
      </View>
      <Txt variant="caption" tone="ink3" tabularNums>
        {formatStamp(item.updatedAt)}
      </Txt>
    </PressableScale>
  );
}
