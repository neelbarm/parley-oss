// Ownership: "On the table" (in the V6 look): the one or two things others changed since the owner last looked, above the shelf. A sheet is a
// hairline outline with no fill. Its first line is Parley's own ("3 new from Muse since 9:10 AM"); a map, board or list is drawn from its stored
// shape with a 1.5 px ring on what is unseen; a document shows its title and the first words of it as plain text. Nothing is read for a sheet
// (it is drawn from the Playground list). The table is absent when nothing changed; an open suggestion alone never puts a thing here. The iPhone
// holds two, the Mac three.
import { liveName, onTheTable, type ParticipantHandle } from "@parley/core";
import { View } from "react-native";
import { formatClock } from "../../lib/format";
import { shelfCaps, type ShelfItem } from "../../places/shelf";
import { clampDiffText, tableChangeLine, tableLimit } from "../../suggest/model";
import { useTheme } from "../../theme/ThemeProvider";
import { hueFor, radius } from "../../theme/theme";
import { Dot } from "../ui/Dot";
import { PressableScale } from "../ui/PressableScale";
import { Txt } from "../ui/Txt";
import { Avatar } from "../ui/Avatar";

/** The items on the table: changed by someone else since the owner looked, newest first, at most two. Under an agent's filter only that agent's changes count. */
export function tableItems(items: readonly ShelfItem[], agent: ParticipantHandle | null): ShelfItem[] {
  const pool = items.filter((i) => i.lastChangeAt !== undefined && i.lastChangeAt !== null && !i.resultCard && !i.ledger);
  const mine = agent ? pool.filter((i) => tableChangeLine(i.sinceSeen, "x", agent) !== null) : pool;
  return onTheTable(
    mine.map((i) => ({ ...i, lastChangeAt: i.lastChangeAt ?? null, lastChangeBy: i.lastChangeBy ?? null, ownerSeenAt: i.ownerSeenAt ?? null })),
    tableLimit(),
  );
}

function sinceLabel(item: ShelfItem): string {
  return formatClock(item.ownerSeenAt ?? item.createdAt ?? item.updatedAt);
}

/** A map, board or list as a small drawing; an unseen node has a 1.5 px ring in its author's hue. */
function Drawing({ item }: { item: ShelfItem }) {
  const t = useTheme();
  const shape = item.liveShape;
  if (!shape) return null;
  const ring = (n: { unseen: boolean; author: ParticipantHandle }) => (n.unseen ? { borderWidth: 1.5, borderColor: hueFor(t, n.author) } : { borderWidth: 1, borderColor: t.c.hairline });
  const mark = (n: { unseen: boolean }) => (n.unseen ? "table-ring" : undefined);
  const nodes = shape.nodes.slice(0, 12);
  if (item.kind === "board") {
    const cols = nodes.map((n, i) => ({ n, i })).filter((x) => x.n.depth === 1).slice(0, 3);
    return (
      <View testID="table-drawing" style={{ flexDirection: "row", gap: 8, height: 78 }}>
        {cols.map(({ n, i }) => (
          <View key={i} style={{ flex: 1, gap: 4 }}>
            <View style={{ height: 3, borderRadius: 1.5, backgroundColor: t.c.ink3 }} />
            {nodes.filter((x) => x.parent === i).slice(0, 3).map((c, k) => (
              <View key={k} testID={mark(c)} style={[{ height: 16, borderRadius: 4 }, ring(c)]} />
            ))}
            <View accessibilityElementsHidden style={{ height: 0 }}>
              <Txt>{n.text}</Txt>
            </View>
          </View>
        ))}
      </View>
    );
  }
  if (item.kind === "list") {
    return (
      <View testID="table-drawing" style={{ gap: 7 }}>
        {nodes.filter((n) => n.depth >= 1).slice(0, 4).map((n, k) => (
          <View key={k} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <View testID={mark(n)} style={[{ width: 12, height: 12, borderRadius: 6 }, ring(n)]} />
            <View style={{ height: 4, width: 60 + ((n.text.length * 7) % 90), borderRadius: 2, backgroundColor: n.unseen ? t.c.ink2 : t.c.thumb.line }} />
          </View>
        ))}
      </View>
    );
  }
  return (
    <View testID="table-drawing" style={{ gap: 5 }}>
      {nodes.slice(0, 7).map((n, k) => (
        <View key={k} testID={mark(n)} style={[{ marginLeft: Math.max(0, n.depth - 1) * 14, height: 14, width: Math.max(40, Math.min(150, 20 + n.text.length * 4)), borderRadius: 4 }, ring(n)]} />
      ))}
    </View>
  );
}

function Sheet({ item, agent, onOpen }: { item: ShelfItem; agent: ParticipantHandle | null; onOpen: (i: ShelfItem) => void }) {
  const t = useTheme();
  const line = tableChangeLine(item.sinceSeen, sinceLabel(item), agent);
  const doc = !item.liveShape;
  const lede = clampDiffText(item.lede ?? "");
  const kind = (shelfCaps(item).split(",")[0] ?? "").toUpperCase();
  const by = item.lastChangeBy && item.lastChangeBy !== "owner" ? item.lastChangeBy : null;
  const marks = (item.contributors.length ? item.contributors : [item.author]).filter((h) => h !== "owner");
  return (
    <PressableScale
      testID={`table-${item.key}`}
      accessibilityRole="button"
      accessibilityLabel={`${item.title}, ${shelfCaps(item)}, in ${item.roomName}. ${line ?? ""}`}
      onPress={() => onOpen(item)}
      minHit={44}
      pressedStyle={{ backgroundColor: t.c.pressed }}
      style={{ borderRadius: radius.card, borderWidth: 1, borderColor: t.c.line2, padding: 14, gap: 10 }}
    >
      {line ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {by ? <Avatar handle={by} px={18} /> : null}
          <Txt testID={`table-${item.key}-line`} variant="label" tone="ink2" style={{ flex: 1 }} numberOfLines={2}>
            {line}
          </Txt>
        </View>
      ) : null}
      <Txt variant="headline" numberOfLines={2}>
        {item.title}
      </Txt>
      {doc ? (
        lede ? (
          <Txt variant="callout" tone="ink2" numberOfLines={3}>
            {lede}
          </Txt>
        ) : null
      ) : (
        <Drawing item={item} />
      )}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Txt variant="micro" tone="ink3" numberOfLines={1} style={{ flex: 1, letterSpacing: 0.6 }}>
          {`${kind} IN ${item.roomName.toUpperCase()}`}
        </Txt>
        {marks.slice(0, 4).map((h) => (
          <Dot key={h} color={hueFor(t, h)} px={6} />
        ))}
      </View>
    </PressableScale>
  );
}

export function OnTheTable({ items, agent, onOpen }: { items: readonly ShelfItem[]; agent: ParticipantHandle | null; onOpen: (i: ShelfItem) => void }) {
  const sheets = tableItems(items, agent);
  if (sheets.length === 0) return null;
  return (
    <View testID="on-the-table" accessibilityRole="list" accessibilityLabel={agent ? `On the table, ${liveName(agent)}'s changes` : "On the table"} style={{ gap: 10, marginTop: 4, marginBottom: 6 }}>
      <Txt variant="label" weight={600} tone="ink2">
        On the table
      </Txt>
      {sheets.map((i) => (
        <Sheet key={i.key} item={i} agent={agent} onOpen={onOpen} />
      ))}
    </View>
  );
}
