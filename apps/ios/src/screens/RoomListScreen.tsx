// Ownership: Chats (DESIGN-V4 §9.17) — always the root of the Chats tab, even with one room. Large title
// "Chats", the italic dateline, a pull-down "Find a room" field, then plain rows on solid ground: name, one preview line with the speaker's bare mark,
// member keys on the right and an unread count readout only when something is unread. Edit reorders (Main stays first);
// "Archived" is the last text row; one glass "New room" capsule sits bottom-right 12 above the tab bar.
// Ownership: Chats (DESIGN-V4 §9.17) — always the root of the Chats tab, even with one room. The title "Chats" with a
// New room button, a 36 px search field, then rows: the name in `bodyStrong`, the members' dots (6 px, 3 apart), the time at the
// right in `caption` (ink 1 when unread), then up to two lines of the last message in `callout` ink 2 with the speaker's name in
// 500 `ink.body`, and a count badge when unread. 12 px above and below on a hairline. The last row is "Archived" with a chevron in
// ink 3. Edit reorders (Main stays first).
import { COPY, PARTICIPANT_DEFAULTS } from "@parley/core";
import { useRouter } from "expo-router";
import { useState } from "react";
import { AccessibilityInfo, TextInput, View } from "react-native";
import { Icon } from "../components/icons/Icon";
import { EmptyState } from "../components/places/EmptyState";
import { PlacePage, RoundButton } from "../components/places/PlacePage";
import { Badge } from "../components/ui/Badge";
import { Dot } from "../components/ui/Dot";
import { IconButton } from "../components/ui/Buttons";
import { PressableScale } from "../components/ui/PressableScale";
import { Txt } from "../components/ui/Txt";
import { useUi } from "../components/ui/UiProvider";
import { useRoom } from "../data/RoomContext";
import { useRooms } from "../data/RoomsContext";
import { hasSaidHello } from "../room/agentStatus";
import { INVITE_ORDER } from "../room/inviteCopy";
import { chatsAreEmpty, filterRooms } from "../places/chats";
import { isMain, moveRoom, roomPreview, unreadA11y, unreadText, type RoomSummary } from "../data/rooms";
import { formatStamp } from "../lib/format";
import { haptics } from "../lib/haptics";
import { fontFamily } from "../theme/fonts";
import { useTheme } from "../theme/ThemeProvider";
import { hueFor, radius, type } from "../theme/theme";

function MemberDots({ room }: { room: RoomSummary }) {
  const t = useTheme();
  const keys = room.members;
  const more = 0;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {keys.map((k) => (
        <Dot key={k} color={hueFor(t, k)} px={6} />
      ))}
      {more ? (
        <Txt variant="caption" tone="ink3" tabularNums>
          {`+${more}`}
        </Txt>
      ) : null}
    </View>
  );
}

function RoomRow({ room, editing, first, last, onOpen, onMove }: { room: RoomSummary; editing: boolean; first: boolean; last: boolean; onOpen: () => void; onMove: (d: -1 | 1) => void }) {
  const t = useTheme();
  const p = roomPreview(room);
  const unread = unreadText(room);
  const who = p.author ? (p.author === "owner" ? "You" : PARTICIPANT_DEFAULTS[p.author].displayName) : null;
  const members = room.members.map((m) => PARTICIPANT_DEFAULTS[m].displayName).join(", ");
  const label = [room.name, unreadA11y(room), p.aside ? `Aside: ${p.text}` : who ? `${who}: ${p.text}` : p.text, `With ${members}`].filter(Boolean).join(". ");
  const body = (
    <View style={{ flex: 1, minWidth: 0 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Txt variant="bodyStrong" numberOfLines={1} style={{ flexShrink: 1 }}>
          {room.name}
        </Txt>
        <MemberDots room={room} />
        {room.lastMessage ? (
          <Txt variant="caption" tone={unread ? "ink1" : "ink3"} tabularNums style={{ marginLeft: "auto" }}>
            {formatStamp(room.lastMessage.createdAt)}
          </Txt>
        ) : null}
      </View>
      <View style={{ flexDirection: "row", gap: 12, marginTop: 2, alignItems: "flex-start" }}>
        {p.aside ? (
          // An aside marks itself in the preview (14.1): the lock, the word and then the text on one line. It never raises the unread count.
          <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 6 }} testID="preview-aside">
            <Icon name="lock" size={14} color={t.c.ink2} />
            <Txt variant="callout" weight={600} tone="ink2">
              Aside
            </Txt>
            <Txt variant="callout" tone="ink2" numberOfLines={1} style={{ flex: 1 }}>
              {p.text}
            </Txt>
          </View>
        ) : (
        <Txt variant="callout" tone={p.paused ? "ink3" : "ink2"} numberOfLines={2} style={{ flex: 1 }}>
          {who && !p.paused ? (
            <Txt variant="callout" weight={500} tone="body">
              {`${who} `}
            </Txt>
          ) : null}
          <Txt variant="callout" tone={p.paused ? "ink3" : "ink2"}>{p.text}</Txt>
        </Txt>
        )}
        {unread ? (
          <View style={{ marginTop: 1 }}>
            <Badge count={room.unreadCount} label={`${unread} unread`} testID="unread-count" />
          </View>
        ) : null}
      </View>
    </View>
  );
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, borderBottomWidth: last ? 0 : 1, borderBottomColor: t.c.hairline }}>
      {editing ? (
        <View accessible accessibilityLabel={label} style={{ flex: 1, paddingVertical: 12 }}>
          {body}
        </View>
      ) : (
        <PressableScale accessibilityRole="button" accessibilityLabel={label} accessibilityHint="Opens the room" onPress={onOpen} minHit={44} pressedStyle={{ backgroundColor: t.c.pressed }} style={{ flex: 1, paddingVertical: 12 }}>
          {body}
        </PressableScale>
      )}
      {editing && !isMain(room) ? (
        <View style={{ flexDirection: "row" }}>
          <IconButton icon="arrow-up" label={`Move ${room.name} up`} disabled={first} iconSize={18} onPress={() => onMove(-1)} />
          <IconButton icon="arrow-down" label={`Move ${room.name} down`} disabled={last} iconSize={18} onPress={() => onMove(1)} />
        </View>
      ) : null}
    </View>
  );
}

export function RoomListScreen() {
  const t = useTheme();
  const ui = useUi();
  const router = useRouter();
  const { rooms, actions } = useRooms();
  const [editing, setEditing] = useState(false);
  const [q, setQ] = useState("");
  const all = rooms.rooms;
  const list = filterRooms(all, q);
  const ids = all.map((r) => r.id);
  const { state } = useRoom();
  const anyHello = INVITE_ORDER.some((h) => {
    const row = state.agents.find((a) => a.handle === h);
    return row ? hasSaidHello(row) : false;
  });
  const empty = rooms.status === "ready" && chatsAreEmpty(all, anyHello);

  const open = (r: RoomSummary) => {
    haptics.selection();
    actions.open(r.id);
    router.push({ pathname: "/room/[id]", params: { id: r.id } });
  };
  const move = (r: RoomSummary, d: -1 | 1) => {
    const next = moveRoom(ids, rooms.mainId, r.id, d);
    if (next.join() === ids.join()) return;
    haptics.selection();
    // Moving a row changes nothing VoiceOver can hear on its own: say where it went.
    AccessibilityInfo.announceForAccessibility(`${r.name}, now ${next.indexOf(r.id) + 1} of ${next.length}`);
    void actions.reorder(next).then((ok) => {
      if (!ok) ui.toast("Couldn't save the order. Try again.");
    });
  };

  return (
    <View testID="place-chats" style={{ flex: 1, backgroundColor: t.c.ground }}>
      <PlacePage
        title="Chats"
        right={
          empty ? null : (
            <>
              <IconButton icon="sliders" label={editing ? "Done reordering" : "Edit the order of rooms"} raised active={editing} onPress={() => setEditing((e) => !e)} />
              <RoundButton icon="plus" label={COPY.places.newRoom} onPress={() => router.push("/new-room")} />
            </>
          )
        }
        above={
          empty ? null : (
            <View style={{ marginTop: 12, flexDirection: "row", alignItems: "center", gap: 8, height: 36, paddingHorizontal: 10, borderRadius: radius.button, backgroundColor: t.c.s1, borderWidth: 1, borderColor: t.c.hairline }}>
              <Icon name="search" size={18} color={t.c.ink3} />
              <TextInput
                testID="rooms-find"
                value={q}
                onChangeText={setQ}
                placeholder="Find a room"
                placeholderTextColor={t.c.ink3}
                accessibilityLabel="Search rooms"
                returnKeyType="search"
                selectionColor={t.c.selection}
                style={{ flex: 1, color: t.c.ink1, fontFamily: fontFamily("sans", 400), fontSize: type.body.fontSize, letterSpacing: type.body.letterSpacing, outlineStyle: "none" } as object}
              />
            </View>
          )
        }
      >
        {empty ? (
          <EmptyState testID="empty-chats" title={COPY.places.empty.chats.title} sentence={COPY.places.empty.chats.sentence} action={COPY.places.empty.chats.action} onAction={() => router.push("/invite")} />
        ) : (
          <View style={{ marginTop: 10 }}>
            <View accessibilityRole="list">
              {list.map((r) => (
                <RoomRow
                  key={r.id}
                  room={r}
                  editing={editing}
                  // Main is first and fixed: the room under it cannot move up past it.
                  first={all.indexOf(r) <= 1}
                  last={false}
                  onOpen={() => open(r)}
                  onMove={(d) => move(r, d)}
                />
              ))}
            </View>
            {list.length === 0 ? (
              <Txt variant="callout" tone="ink3" style={{ paddingTop: 12 }}>
                No room matches that.
              </Txt>
            ) : null}
            {rooms.archived.length ? (
              <PressableScale
                accessibilityLabel={`Archived, ${rooms.archived.length} ${rooms.archived.length === 1 ? "room" : "rooms"}`}
                onPress={() => router.push("/archived")}
                minHit={44}
                style={{ height: 48, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
              >
                <Txt variant="body" tone="ink3">
                  Archived
                </Txt>
                <Icon name="chevron-right" size={16} color={t.c.ink3} />
              </PressableScale>
            ) : null}
          </View>
        )}
      </PlacePage>
    </View>
  );
}
