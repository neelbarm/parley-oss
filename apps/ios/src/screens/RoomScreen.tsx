// Ownership: The room — the one surface (v3 structure, v6 look). Content scrolls under the glass room bar and the glass composer
// dock; one strip above the field (offline beats now playing beats the suggestion) with the round scroll-to-bottom control at
// the right gutter. Composes the timeline, list, dock and states on the flat ground.
import type { LegendListRef } from "@legendapp/list/react-native";
import {
  getFirstUnreadSeq,
  MAKE_RECIPE_LABELS,
  rankPostAnswerChips,
  rankSuggestionChips,
  type SuggestionChip,
} from "@parley/core";
import { useIsFocused, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChatList } from "../components/room/ChatList";
import { LiveSlip, OutboxMessage, SlipGroupView, type MessageHandlers } from "../components/room/Messages";
import { CapsuleSlot, LatestArrow } from "../components/room/CapsuleSlot";
import { PendingCard } from "../components/room/PendingCard";
import { RollCallCard } from "../components/room/RollCall";
import { DayDivider, NoticeRow, ReadLine, UnreadDivider } from "../components/room/Rows";
import { EmptyRoom, OpeningRoom } from "../components/room/States";
import { Suggestion } from "../components/room/Suggestion";
import { TopBar, useStatusSentence } from "../components/room/TopBar";
import { Composer, type ComposerHandle } from "../components/composer/Composer";
import { useRoom } from "../data/RoomContext";
import type { FeedMessage } from "../data/types";
import { haptics } from "../lib/haptics";
import { openPing } from "../lib/ping";
import { useAppActive } from "../lib/useAppActive";
import { stopPlayback } from "../media/player";
import { madeChecklist } from "../room/make";
import { useHostRequests } from "../room/useHostRequests";
import { buildRoomTimeline, indexOfMessage, reuseGroups, type RoomItem, type SlipGroupItem } from "../room/timeline";
import { flashMessage, ThreadNavContext } from "../room/threadNav";
import { TaskNavContext, type TaskNav } from "../room/taskNav";
import { newTaskHref, taskHref } from "../room/taskHref";
import { Bar } from "../components/ui/Bar";
import { useTheme } from "../theme/ThemeProvider";
import { dockBottomPad } from "../theme/safeArea";
import { useRoomsMaybe } from "../data/RoomsContext";
import { draftKeyOf } from "../data/rooms";

/** Focus from the navigator; true where there is none (tests, the demo harness). */
function useFocusedOrTrue(): boolean {
  try {
    return typeof useIsFocused === "function" ? useIsFocused() : true;
  } catch {
    return true;
  }
}

export function RoomScreen({ onBack }: { onBack?: () => void } = {}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { state, actions } = useRoom();
  const [barHeight, setBarHeight] = useState(insets.top + 72);
  const [menuOpen, setMenuOpen] = useState(false);
  const listRef = useRef<LegendListRef | null>(null);
  const status = useStatusSentence();
  // A sheet over the room (People, Invite, settings) takes the capsule slot down, as a menu does (Mac glass review S6).
  const sheetOver = !useFocusedOrTrue();
  const composer = useRef<ComposerHandle>(null);
  const requests = useHostRequests(composer);
  const rooms = useRoomsMaybe();
  const draftKey = draftKeyOf(state);
  const [replyTo, setReplyTo] = useState<FeedMessage | null>(null);
  const [typing, setTyping] = useState(false);
  const [nearEnd, setNearEnd] = useState(true);
  const [railDismissedAt, setRailDismissedAt] = useState<number | null>(null);
  const [hostChipsDismissedFor, setHostChipsDismissedFor] = useState<string | null>(null);
  const [unreadAnchor, setUnreadAnchor] = useState<number | null | undefined>(undefined);
  const initialKeys = useRef<Set<string> | null>(null);
  const seenSeq = useRef(0);

  const ready = state.status === "ready";

  // Leaving the room stops what it was playing (a pushed document keeps this screen mounted, so the viewer is not "leaving").
  useEffect(() => () => stopPlayback(), []);
  const lastSeq = state.messages[state.messages.length - 1]?.seq ?? 0;

  // Anchor the "New" divider once per visit so it does not chase the reader.
  useEffect(() => {
    if (!ready || unreadAnchor !== undefined) return;
    const first = getFirstUnreadSeq(state.messages, state.ownerLastReadSeq);
    setUnreadAnchor(first === null ? null : state.ownerLastReadSeq);
  }, [ready, unreadAnchor, state.messages, state.ownerLastReadSeq]);

  // The thread without its live rows: a streamed chunk changes only `state.live`, so nothing here is rebuilt for it, and
  // a rebuild (a new message; the live feed hands fresh objects for every row) keeps each unchanged group's object.
  const liveActive = state.live.length > 0;
  const groupCache = useRef(new Map<string, SlipGroupItem>());
  const settledItems = useMemo(
    () =>
      reuseGroups(
        buildRoomTimeline({
          messages: state.messages,
          outbox: state.outbox.items,
          live: [],
          liveActive,
          notices: state.notices,
          asks: state.asks,
          cursors: state.cursors,
          unreadAnchorSeq: unreadAnchor ?? null,
          hostChipsDismissedFor,
          nowTs: Date.now(),
          pending: state.pendingActions,
        }),
        groupCache.current,
      ),
    [state.messages, state.outbox.items, liveActive, state.notices, state.asks, state.cursors, unreadAnchor, hostChipsDismissedFor, state.pendingActions],
  );
  const items = useMemo<RoomItem[]>(
    () => (state.live.length ? [...settledItems, ...state.live.map((row) => ({ kind: "live" as const, key: row.id, row }))] : settledItems),
    [settledItems, state.live],
  );

  if (ready && initialKeys.current === null && state.messages.length) {
    initialKeys.current = new Set(items.map((i) => i.key));
  }

  const appActive = useAppActive();
  useEffect(() => {
    if (appActive && nearEnd && lastSeq > 0) {
      seenSeq.current = lastSeq;
      actions.markRead(lastSeq, state.roomKey);
    }
  }, [appActive, nearEnd, lastSeq, actions, state.roomKey]);

  const newCount = nearEnd ? 0 : state.messages.filter((m) => m.seq > seenSeq.current && m.author !== "owner").length;

  const scrollToEnd = useCallback(() => {
    void listRef.current?.scrollToEnd({ animated: true });
  }, []);

  // Settle at the end once real row heights replace estimates (first open of the room).
  const settled = useRef(false);
  useEffect(() => {
    if (!ready || settled.current || !state.messages.length) return;
    settled.current = true;
    for (const ms of [60, 350]) {
      setTimeout(() => {
        void listRef.current?.scrollToEnd({ animated: false });
        // Estimated heights can leave "away from the end" behind with no scroll event after the jump.
        setNearEnd(true);
      }, ms);
    }
  }, [ready, state.messages.length]);

  const runChip = useCallback(
    (chip: SuggestionChip) => {
      haptics.selection();
      const a = chip.action;
      if (a.type === "seed_prompt") return composer.current?.seed(a.prompt);
      if (a.type === "ping_agent") return void openPing(a.handle);
      if (a.type === "ask_everyone") return composer.current?.seed("@everyone ");
      if (state.supports.make) {
        // Host makes it (the floor line shows), or the agent Maker's draft goes into the composer for the owner to send.
        if (a.type === "make_recipe") return requests.make({ kind: "recipe", recipe: a.recipe, argument: "" });
        if (a.type === "compare_ask") return requests.compare(a.askId);
        if (a.type === "refresh_today") return requests.make({ kind: "today" });
      }
      if (!state.supports.make) {
        // Live room without a Make backend yet: put the request in the composer; the owner decides to send.
        const seed =
          a.type === "make_recipe"
            ? `/make ${MAKE_RECIPE_LABELS[a.recipe].toLowerCase()}`
            : a.type === "compare_ask"
              ? "/make comparison table"
              : "/make today's brief";
        return composer.current?.seed(seed);
      }
      actions.runChip(chip);
    },
    [actions, state.supports.make, requests],
  );

  const taskNav = useMemo<TaskNav>(
    () => ({ openTask: (id, q) => router.push(taskHref(id, q)), newTask: (from) => router.push(newTaskHref(from ? { from } : {})), openArtifact: (id) => router.push({ pathname: "/artifact/[id]", params: { id } }), newMap: (from) => router.push({ pathname: "/new-live", params: { kind: "map", from } } as never) }),
    [router],
  );

  const handlers: MessageHandlers = useMemo(
    () => ({
      onReply: (m) => {
        setReplyTo(m);
        composer.current?.focus();
      },
      // "Make something from this": reply to it with /make started, for the owner to name what to make.
      onMake: (m) => {
        setReplyTo(m);
        composer.current?.seed("/make ");
      },
    }),
    [],
  );

  // A reply that streamed in, or a slip the owner sent, is already on screen: when it lands as a message it must not rise again.
  const shownBefore = useRef(new Set<string>());
  for (const l of state.live) shownBefore.current.add(l.id);
  for (const o of state.outbox.items) shownBefore.current.add(o.clientId);

  const renderItem = useCallback(
    (item: RoomItem) => {
      const arrived =
        item.kind === "group" &&
        item.rows.some((r) => shownBefore.current.has(r.message.id) || (r.message.clientId != null && shownBefore.current.has(r.message.clientId)));
      const animateIn = initialKeys.current !== null && !initialKeys.current.has(item.key) && !arrived;
      switch (item.kind) {
        case "day":
          return <DayDivider label={item.label} />;
        case "unread":
          return <UnreadDivider />;
        case "readline":
          return <ReadLine label={item.label} />;
        case "notice":
          return (
            <View style={{ marginTop: 20 }}>
              <NoticeRow notice={item.notice} onAction={actions.runNotice} />
            </View>
          );
        case "rollcall":
          return state.supports.asks ? (
            <RollCallCard
              ask={item.ask}
              comparing={requests.comparing.has(item.ask.id)}
              onCompare={(askId) => runChip({ id: `ask:compare:${askId}`, label: "Compare answers", chipType: "action", icon: "git-compare", score: 100, action: { type: "compare_ask", askId } })}
            />
          ) : null;
        case "pending":
          return <PendingCard
              action={item.action}
              onSeed={(text) =>
                composer.current && (!rooms || rooms.actions.currentKey() === draftKey) ? composer.current.seed(text) : rooms?.actions.appendDraft(draftKey, text)
              }
            />;
        case "outbox":
          return <OutboxMessage item={item.item} tightGap={item.tightGap} role={item.role} corners={item.corners} />;
        case "live":
          return <LiveSlip row={item.row} />;
        case "hostChips":
          return null;
        case "group":
          return <SlipGroupView group={item} animateIn={animateIn} handlers={handlers} />;
      }
    },
    [actions.runNotice, handlers, state.supports.asks, runChip, requests.comparing, rooms, draftKey],
  );

  // Host's follow-up renders nowhere in the thread (it becomes the composer's suggestion), so the list never gets its row.
  const listItems = useMemo(() => items.filter((i) => i.kind !== "hostChips"), [items]);
  // A quote's tap: scroll to the original (if it is in the loaded window) and flash its edge for 600 ms.
  const threadNav = useMemo(
    () => ({
      scrollToMessage: (messageId: string) => {
        const index = indexOfMessage(listItems, messageId);
        if (index < 0) return false;
        void listRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0.35 });
        setTimeout(() => flashMessage(messageId), 260);
        return true;
      },
    }),
    [listItems],
  );
  const hostChipsItem = items.find((i) => i.kind === "hostChips");
  const hostChipsVisible = hostChipsItem !== undefined;
  const hostChip = useMemo(
    () =>
      hostChipsVisible
        ? (rankPostAnswerChips({
            isLatestTurn: true,
            roomPaused: state.roomPaused,
            offline: state.connection === "offline",
            // Host has just made the to-do list: no "Turn into checklist" under it.
            hasChecklistArtifact: madeChecklist(state.messages.find((m) => m.id === hostChipsItem?.afterMessageId)),
            maxChips: 3,
          }).filter((c) => state.isMain || c.action.type !== "refresh_today")[0] ?? null)
        : null,
    [hostChipsVisible, hostChipsItem, state.messages, state.roomPaused, state.connection, state.isMain],
  );
  const railChips = useMemo(() => {
    if (hostChipsVisible || (railDismissedAt !== null && railDismissedAt >= lastSeq)) return [];
    return rankSuggestionChips({
      messages: state.messages,
      participants: state.agents
        .filter((a) => a.handle !== "host" && state.members.includes(a.handle))
        .map((a) => ({ handle: a.handle, kind: "agent" as const, displayName: a.displayName, accent: "#000", mode: a.mode, paused: a.paused })),
      artifacts: Object.values(state.artifacts),
      pins: Object.values(state.artifacts)
        .filter((a) => a.pinOrder !== null)
        .map((a) => ({ artifactId: a.id, order: a.pinOrder ?? 0 })),
      activeAsk: state.asks[0] ?? null,
      roomPaused: state.roomPaused,
      offline: state.connection === "offline",
      nowTs: Date.now(),
      maxChips: 4,
    })
      // Compare lives inline under the roll-call line only, never as a floating capsule; the card also carries Ping.
      .filter((c) => c.action.type !== "compare_ask" && !(state.supports.asks && state.asks.length && c.action.type === "ping_agent"))
      // Today lives in Main; a ping suggestion only for an agent in this room.
      .filter((c) => (state.isMain || c.action.type !== "refresh_today") && (c.action.type !== "ping_agent" || state.members.includes(c.action.handle)))
      .slice(0, 2);
  }, [hostChipsVisible, railDismissedAt, lastSeq, state.messages, state.agents, state.artifacts, state.asks, state.roomPaused, state.connection, state.supports.asks, state.isMain, state.members]);

  const empty = ready && state.messages.length === 0 && state.outbox.items.length === 0;
  // One suggestion at most, on the composer; hidden when paused, offline or a menu is open (§9.9).
  // While Host is making something, it is not also suggesting the next thing.
  const hostBusy = state.live.some((l) => l.author === "host");
  const suggestion = menuOpen || hostBusy || state.roomPaused || state.connection === "offline" ? null : (hostChip ?? railChips[0] ?? null);
  const dismissSuggestion = () => {
    if (hostChip && hostChipsItem?.kind === "hostChips") setHostChipsDismissedFor(hostChipsItem.afterMessageId);
    // Dismissed means gone for this turn: a rail suggestion must not step in at once.
    setRailDismissedAt(lastSeq);
  };

  const dock = (
    <View style={{ paddingBottom: dockBottomPad(insets.bottom) - 8 }}>
      {/* One strip above the field, in the dock's own flow: the list's end inset grows with it, so nothing sits on text. */}
      <CapsuleSlot
        // The reply accessory sits in the composer's own strip: the slot steps aside so one row sits there.
        menuOpen={menuOpen || sheetOver || replyTo !== null}
        status={status}
        suggestion={suggestion ? <Suggestion chip={suggestion} onPress={runChip} onDismiss={dismissSuggestion} dimmed={typing} /> : null}
        latest={!nearEnd && !empty ? <LatestArrow count={newCount} onPress={scrollToEnd} /> : null}
      />
      <Composer
        key={`composer-${draftKey}`}
        ref={composer}
        replyTo={replyTo}
        onClearReply={() => setReplyTo(null)}
        onTypingChange={setTyping}
        onMenuChange={setMenuOpen}
        onInvite={() => router.push("/invite")}
        onSent={() => setTimeout(scrollToEnd, 60)}
      />
    </View>
  );

  return (
    <TaskNavContext.Provider value={taskNav}>
    <ThreadNavContext.Provider value={threadNav}>
    <View style={{ flex: 1, backgroundColor: t.c.ground }}>
      {state.status === "loading" ? (
        <View style={{ flex: 1, paddingTop: barHeight }}>
          <OpeningRoom />
          <Bar edge="bottom">{dock}</Bar>
        </View>
      ) : empty ? (
        <View style={{ flex: 1, paddingTop: barHeight + 12 }}>
          <View style={{ flex: 1 }}>
            <EmptyRoom />
          </View>
          <Bar edge="bottom">{dock}</Bar>
        </View>
      ) : (
        <ChatList
          items={listItems}
          renderItem={renderItem}
          listRef={listRef}
          topInset={barHeight}
          onNearEndChange={setNearEnd}
          onStartReached={actions.loadOlder}
          header={
            state.loadingOlder ? (
              <View style={{ paddingVertical: 16 }}>
                <ActivityIndicator color={t.c.ink3} accessibilityLabel="Loading earlier messages" />
              </View>
            ) : null
          }
          dock={dock}
        />
      )}
      <TopBar onHeight={setBarHeight} {...(onBack ? { onBack } : {})} />
    </View>
    </ThreadNavContext.Provider>
    </TaskNavContext.Provider>
  );
}
