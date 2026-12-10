// Ownership: The create sheet for a map, board or list: which kind, a title, which room (Main by default, since agents
// need a room to work in), and one capsule. With `from` (one or more message ids) it is "Start a map from these": each message becomes a
// thought on its speaker's name, placed by the owner (`via: owner`), in one owner batch. One clientId per press until it settles, so a retry
// makes the same object, never a second. Labs off shows one calm sentence instead of a form.
import { useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { Platform, TextInput, View } from "react-native";
import { stripControlAndBidiChars, type LiveOwnerOp } from "@parley/core";
import { Button } from "../components/ui/Buttons";
import { PressableScale } from "../components/ui/PressableScale";
import { Segments } from "../components/ui/Segment";
import { Sheet } from "../components/ui/Sheet";
import { Txt } from "../components/ui/Txt";
import { useLiveEnabled } from "../data/live/LiveContext";
import { invalidateShelf } from "../data/placesData";
import type { LiveKind } from "../data/live/types";
import { useRoom } from "../data/RoomContext";
import { useRoomsMaybe } from "../data/RoomsContext";
import { isMain } from "../data/rooms";
import { stripMarkdownForPreview } from "../lib/stripMarkdown";
import { useLiveActs } from "../live/useLiveActs";
import { useUi } from "../components/ui/UiProvider";
import { useTheme } from "../theme/ThemeProvider";
import { radius, type } from "../theme/theme";

const web = Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {};
const KIND_WORD: Record<LiveKind, string> = { map: "map", board: "board", list: "list" };

/**
 * Plain words cut to at most `max` characters (the server counts UTF-16 units, ellipsis included), at a word when one is near, and never
 * through a surrogate pair. `snippet` cuts at max and then adds the ellipsis, which is one over.
 */
export function seedText(text: string, max = 80): string {
  const flat = stripControlAndBidiChars(text).replace(/\s+/gu, " ").trim();
  if (flat.length <= max) return flat;
  let end = 0;
  for (const ch of flat) {
    if (end + ch.length > max - 1) break;
    end += ch.length;
  }
  const cut = flat.slice(0, end);
  const lastSpace = cut.lastIndexOf(" ");
  return `${cut.slice(0, lastSpace > max * 0.6 ? lastSpace : end).trimEnd()}…`;
}

/** The thoughts a message makes: its plain words (no markdown), cut to 80 at a word, on its speaker's name. */
export function thoughtsFromMessages(messages: { id: string; author: string; text: string }[]): LiveOwnerOp[] {
  return messages
    .map((m, i) => ({ m, i, text: seedText(stripMarkdownForPreview(m.text), 80) }))
    .filter((x) => x.text.length > 0)
    .map(({ m, i, text }) => ({ op: "add" as const, temp_id: `m${i + 1}`, parent_id: null, text, author: m.author as never }));
}

export function NewLiveSheet({ kind: kindParam, from }: { kind: LiveKind | null; from: string | null }) {
  const t = useTheme();
  const router = useRouter();
  const enabled = useLiveEnabled();
  const { state } = useRoom();
  const rooms = useRoomsMaybe();
  const { run, busy } = useLiveActs("new");
  const ui = useUi();
  const messages = useMemo(() => {
    const ids = (from ?? "").split(",").filter(Boolean);
    return ids.map((id) => state.messages.find((m) => m.id === id)).filter((m): m is NonNullable<typeof m> => Boolean(m));
  }, [from, state.messages]);
  const fromMessages = messages.length > 0;
  const [kind, setKind] = useState<LiveKind>(fromMessages ? "map" : kindParam ?? "map");
  const list = rooms?.rooms.rooms ?? [];
  const main = list.find((r) => isMain(r)) ?? list[0];
  const defaultTitle = fromMessages ? seedText(stripMarkdownForPreview(messages[0]!.text), 60) : "";
  const [title, setTitle] = useState(defaultTitle);
  const [roomId, setRoomId] = useState<string | null>(fromMessages ? messages[0]!.roomId ?? state.roomId : null);
  // From messages the room is theirs: the origin message must be in the room the map is made in, so it cannot be changed here.
  const room = fromMessages ? messages[0]!.roomId ?? state.roomId : roomId ?? main?.id ?? state.roomId;
  const roomName = list.find((r) => r.id === room)?.name ?? state.roomName;
  const clean = stripControlAndBidiChars(title).replace(/\s+/g, " ").trim();
  const target = `${kind}|${clean}|${room ?? ""}|${from ?? ""}`;
  const working = busy("create", target);

  const create = async () => {
    if (!clean || working) return;
    const ops = fromMessages ? thoughtsFromMessages(messages) : undefined;
    const r = await run("create", (b, clientId) => b.create({ kind, title: clean, ...(room ? { roomId: room } : {}), ...(ops && ops.length ? { ops } : {}), ...(fromMessages ? { originMessageId: messages[0]!.id } : {}), clientId }), { target, quiet: true });
    if (r.ok) {
      const refused = ops ? r.value.results.filter((x) => x.route === "refused").length : 0;
      if (refused > 0) ui.toast(`${refused} of ${ops!.length} messages could not be added.`);
      invalidateShelf();
      router.replace({ pathname: "/live/[id]", params: { id: r.value.artifactId } } as never);
    }
  };

  return (
    <Sheet title={fromMessages ? "Start a map from this" : `New ${KIND_WORD[kind]}`} subtitle={fromMessages ? "Each message becomes a thought on the speaker's name." : undefined}>
      {!enabled ? (
        <View testID="live-off" style={{ gap: 6 }}>
          <Txt variant="bodyStrong">Maps, boards and lists are off.</Txt>
          <Txt variant="callout" tone="ink3" style={{ maxWidth: 320 }}>
            Turn them on in Settings, under Labs. The ones that already exist still open.
          </Txt>
        </View>
      ) : (
        <>
          {fromMessages ? null : (
            <Segments
              testID="kind-picker"
              items={[
                { key: "map", label: "Map" },
                { key: "board", label: "Board" },
                { key: "list", label: "List" },
              ]}
              value={kind}
              onChange={setKind}
            />
          )}
          <View style={{ gap: 6 }}>
            <Txt variant="caption" tone="ink2">
              Title
            </Txt>
            <TextInput
              testID="live-title-field"
              value={title}
              onChangeText={setTitle}
              placeholder={kind === "map" ? "March trip" : kind === "board" ? "Flat move" : "Packing"}
              placeholderTextColor={t.c.ink3}
              accessibilityLabel="Title"
              maxLength={120}
              returnKeyType="done"
              onSubmitEditing={() => void create()}
              selectionColor={t.c.selection}
              keyboardAppearance={t.isDark ? "dark" : "light"}
              style={{ ...type.body, color: t.c.ink1, minHeight: 44, paddingHorizontal: 12, paddingVertical: 10, borderRadius: radius.card, borderWidth: 1, borderColor: t.c.line2, backgroundColor: t.c.s1, ...web }}
            />
          </View>
          <View style={{ gap: 6 }}>
            <Txt variant="caption" tone="ink2">
              Room
            </Txt>
            <Txt variant="callout" tone="ink3">
              {fromMessages ? "The map is made in the room those messages are in." : "Agents need a room to work in."}
            </Txt>
            {fromMessages ? (
              <Txt testID="room-locked" variant="body">
                {roomName}
              </Txt>
            ) : null}
            <View accessibilityRole="radiogroup" accessibilityLabel="Room">
              {(fromMessages ? [] : list).map((r) => {
                const on = r.id === room;
                return (
                  <PressableScale key={r.id} testID={`room-${r.name}`} accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={r.name} onPress={() => setRoomId(r.id)} visualSize={{ height: 44 }} style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 12, borderBottomWidth: 1, borderBottomColor: t.c.hairline }}>
                    <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, borderColor: on ? t.c.ink1 : t.c.line2, alignItems: "center", justifyContent: "center" }}>{on ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: t.c.ink1 }} /> : null}</View>
                    <Txt variant="body">{r.name}</Txt>
                  </PressableScale>
                );
              })}
            </View>
          </View>
          <Button testID="live-create" kind="primary" align="stretch" label={fromMessages ? "Start the map" : `Make the ${KIND_WORD[kind]}`} busy={working} disabled={!clean} onPress={() => void create()} />
        </>
      )}
    </Sheet>
  );
}

