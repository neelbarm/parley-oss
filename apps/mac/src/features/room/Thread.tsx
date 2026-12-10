// Ownership: the virtualised room thread (Legend List DOM) — a 720 px column centred in the main pane, the
// loading / empty / error states (6.15), and the scroll-to-bottom control (6.13). The offline strip lives in the composer slot.
import { PickBar, togglePick } from "../live/PickBar";
import { useKindsEnabled } from "../live/useLiveObject";
import { LegendList, type LegendListRef } from "@legendapp/list/react";
import { COPY, type RoomMessage } from "@parley/core";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useBackend, useRoom } from "../../data/RoomContext";
import { uiActions } from "../../app/uiStore";
import { FAST_SEC } from "../../app/motion";
import { onAttentionChange } from "../../platform/native";
import { useConfirm } from "../../ui/ConfirmDialog";
import { ContextMenu } from "../../ui/ContextMenu";
import { Icon } from "../../ui/icons";
import {
  DayDivider,
  MessageGroupRow,
  NoticeRow,
  OutboxMessage,
  ThinkingRowView,
  UnreadDivider,
  type MessageMenuTrigger,
} from "./MessageRows";
import { PendingActionCard, UploadRowView } from "./HostRows";
import { useTasksEnabled, useTasksReadable } from "../tasks/useTasks";
import { ReadLine } from "../presence/ReadLine";
import { PingChip } from "./PingChip";
import { OpenedDivider } from "./AsideAndAnswers";
import { RollCall } from "./RollCall";
import { RowOverlayContext, ThreadNavContext, type ThreadNav } from "./threadNav";
import { buildThreadRows, groupThreadRows, isTaskCardMessage, type GroupRowCache, type ThreadDisplayRow } from "./threadRows";

export function RowView({
  row,
  onOpenMenu,
}: {
  row: ThreadDisplayRow;
  onOpenMenu?: ((trigger: MessageMenuTrigger) => void) | undefined;
}) {
  switch (row.kind) {
    case "day":
      return <DayDivider label={row.label} />;
    case "unread":
      return <UnreadDivider />;
    case "message_group":
      return <MessageGroupRow group={row} onOpenMenu={onOpenMenu} />;
    case "rollcall":
      return <RollCall ask={row.ask} />;
    case "ping":
      return <PingChip handle={row.handle} askId={row.askId} />;
    case "pending":
      return <PendingActionCard action={row.action} />;
    case "upload":
      return <UploadRowView upload={row.upload} />;
    case "notice":
      return <NoticeRow notice={row.notice} />;
    case "outbox":
      return <OutboxMessage item={row.item} stackedTop={row.stackedTop} corners={row.corners} />;
    case "thinking":
      return <ThinkingRowView row={row.row} />;
    case "readline":
      return <ReadLine messageId={row.messageId} seq={row.seq} createdAt={row.createdAt} />;
    case "opened":
      return <OpenedDivider at={row.at} />;
  }
}

function RowHost({
  item,
  onOpenMenu,
}: {
  item: ThreadDisplayRow;
  onOpenMenu?: ((trigger: MessageMenuTrigger) => void) | undefined;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const overlaysRef = useRef(new Set<string>());
  const syncClass = useCallback(() => {
    const active = overlaysRef.current.size > 0;
    hostRef.current?.classList.toggle("has-overlay", active);
    hostRef.current?.parentElement?.classList.toggle("has-overlay", active);
  }, []);
  const setOverlay = useCallback(
    (key: string, open: boolean) => {
      const set = overlaysRef.current;
      const had = set.has(key);
      if (open && !had) set.add(key);
      else if (!open && had) set.delete(key);
      else return;
      syncClass();
    },
    [syncClass],
  );
  useLayoutEffect(syncClass);
  return (
    <RowOverlayContext.Provider value={setOverlay}>
      <div
        ref={hostRef}
        className="row-host"
        data-row-key={item.key}
        data-kind={item.kind}
        data-tight={
          (item.kind === "outbox" && item.stackedTop) || (item.kind === "message_group" && !item.isOwner && !item.showNameLine) ? "true" : undefined
        }
      >
        <RowView row={item} onOpenMenu={onOpenMenu} />
      </div>
    </RowOverlayContext.Provider>
  );
}

function useThreadRows(mountedAt: number): ThreadDisplayRow[] {
  const backend = useBackend();
  const messages = useRoom((s) => s.messages);
  const outbox = useRoom((s) => s.outbox);
  const thinking = useRoom((s) => s.thinking);
  // Which messages stream, not their text: the text arrives through `messages`, so a token does not rebuild twice.
  const streamingIds = useRoom((s) => Object.keys(s.streaming).join("|"));
  const asks = useRoom((s) => s.asks);
  const marks = useRoom((s) => s.messageMarks);
  const questions = useRoom((s) => s.questions);
  const notices = useRoom((s) => s.notices);
  const participants = useRoom((s) => s.participants);
  const roomMembers = useRoom((s) => s.currentRoomMembers);
  const anchor = useRoom((s) => s.unreadAnchorSeq);
  const pendingActions = useRoom((s) => s.pendingActions);
  const uploads = useRoom((s) => s.uploads);
  const taskCards = useTasksReadable();
  // Unchanged groups come back as the same objects (memo skips them; their labels are not rebuilt).
  const groupCache = useRef<GroupRowCache>(new Map());
  return useMemo(
    () => groupThreadRows(buildThreadRows(backend.getState(), mountedAt, Date.now(), { taskCards }), groupCache.current),
    [messages, outbox, thinking, streamingIds, asks, marks, questions, notices, participants, roomMembers, anchor, pendingActions, uploads, taskCards, mountedAt, backend],
  );
}

export function Thread() {
  const kindsOn = useKindsEnabled();
  const backend = useBackend();
  const roomId = useRoom((s) => s.currentRoomId);
  const phase = useRoom((s) => s.phase);
  const error = useRoom((s) => s.error);
  const hasOlder = useRoom((s) => s.hasOlder);
  const loadingOlder = useRoom((s) => s.loadingOlder);
  const lastSeq = useRoom((s) => s.messages[s.messages.length - 1]?.seq ?? 0);
  const lastReadSeq = useRoom((s) => s.lastReadSeq);
  const [mountedAt] = useState(() => Date.now());
  const rows = useThreadRows(mountedAt);
  const listRef = useRef<LegendListRef>(null);
  const footerRef = useRef<HTMLDivElement>(null);
  const [atEnd, setAtEnd] = useState(true);
  /** More than one screen of scroll-back: the scroll-to-bottom control shows even with nothing new. */
  const [farBack, setFarBack] = useState(false);
  const atEndRef = useRef(atEnd);
  atEndRef.current = atEnd;
  const [attentive, setAttentive] = useState(true);
  const seenAtLeave = useRef(lastSeq);
  const [contextMenu, setContextMenu] = useState<MessageMenuTrigger | null>(null);
  const tasksOn = useTasksEnabled();
  const { ask, node: confirmNode } = useConfirm();

  const requestHide = useCallback(
    (m: RoomMessage, opts?: { beforeHide?: () => void | Promise<void> }) => {
      ask({
        title: "Hide from this room?",
        description: "This message leaves the room for everyone. You can restore it later in Settings.",
        confirmLabel: "Hide",
        success: "Message hidden",
        failure: "Couldn't hide that message.",
        run: async () => {
          await opts?.beforeHide?.();
          await backend.hideMessage(m.id, roomId ?? undefined);
        },
      });
    },
    [ask, backend, roomId],
  );

  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  /** ↑/↓ from the first/last rendered group: scroll the list to the next group by index, then focus it. */
  const nav = useMemo<ThreadNav>(
    () => ({
      requestHide,
      scrollToMessage(messageId: string, opts?: { focus?: boolean }) {
        const at = rowsRef.current.findIndex((r) => r.kind === "message_group" && r.items.some((it) => it.message.id === messageId));
        if (at < 0) return false;
        const present = () => document.querySelector(`[data-message-id="${CSS.escape(messageId)}"]`) !== null;
        if (!present()) listRef.current?.scrollToIndex({ index: at, viewPosition: 0.4, animated: false });
        else listRef.current?.scrollToIndex({ index: at, viewPosition: 0.4, animated: true });
        // The original may not be rendered until the list has moved: flash once it is there (the focusBeyond pattern).
        let tries = 0;
        const flashWhenRendered = () => {
          if (present() || (tries += 1) >= 12) {
            uiActions.flashMessage(messageId);
            if (opts?.focus) {
              const esc = CSS.escape(messageId);
              const target =
                document.querySelector<HTMLElement>(`.question-card[data-message-id="${esc}"]`) ??
                document.querySelector<HTMLElement>(`[data-message-id="${esc}"]`)?.closest<HTMLElement>('[data-thread-group="true"]') ??
                null;
              target?.focus();
            }
          } else {
            requestAnimationFrame(flashWhenRendered);
          }
        };
        requestAnimationFrame(flashWhenRendered);
        return true;
      },
      focusBeyond(fromKey: string, delta: 1 | -1) {
        const list = rowsRef.current;
        const at = list.findIndex((r) => r.key === fromKey);
        if (at < 0) return;
        let i = at + delta;
        while (i >= 0 && i < list.length && list[i]!.kind !== "message_group") i += delta;
        const target = list[i];
        if (!target) return;
        listRef.current?.scrollToIndex({ index: i, viewPosition: 0.5, animated: false });
        let tries = 0;
        const focusWhenRendered = () => {
          const el = document.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(target.key)}"] [data-thread-group="true"]`);
          if (el) el.focus();
          else if ((tries += 1) < 10) requestAnimationFrame(focusWhenRendered);
        };
        requestAnimationFrame(focusWhenRendered);
      },
    }),
    [requestHide],
  );

  // Right-click, long-press, Shift+F10 or the ContextMenu key on a group all open the same menu.
  const onOpenMenu = useCallback((trigger: MessageMenuTrigger) => setContextMenu(trigger), []);

  useEffect(() => onAttentionChange(setAttentive), []);
  useEffect(() => {
    if (atEnd && attentive && lastSeq > lastReadSeq) backend.markRead(lastSeq, roomId);
  }, [atEnd, attentive, lastSeq, lastReadSeq, roomId, backend]);
  useEffect(() => {
    if (atEnd) seenAtLeave.current = lastSeq;
  }, [atEnd, lastSeq]);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const hasScrollFocus = backend.mode === "demo" && p.get("demo") === "1" && Boolean(p.get("scroll"));
    if (hasScrollFocus) return;
    const syncToEnd = () => {
      if (atEndRef.current) listRef.current?.scrollToEnd({ animated: false });
    };
    const footer = footerRef.current;
    const ro = typeof ResizeObserver !== "undefined" && footer ? new ResizeObserver(syncToEnd) : null;
    if (footer) ro?.observe(footer);
    // The composer sits in flow under the thread: when the field grows, the thread shrinks, and the end stays in view.
    if (wrapRef.current) ro?.observe(wrapRef.current);
    window.addEventListener("resize", syncToEnd);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", syncToEnd);
    };
    // `phase`: a live room mounts loading (no footer, no composer wrap yet), so the observer attaches once it is ready.
  }, [backend, phase]);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (backend.mode !== "demo" || p.get("demo") !== "1") return;
    const focus = p.get("scroll");
    if (!focus) return;
    const idx = rows.findIndex((r) => {
      const hasMessage = (id: string) =>
        r.key === id || (r.kind === "message_group" && r.items.some((it) => it.key === id));
      if (focus === "ask") return r.kind === "rollcall";
      // MAC4: the read line under the owner's latest message.
      if (focus === "readline") return r.kind === "readline";
      if (focus === "code") return hasMessage("m212");
      if (focus === "previews") return hasMessage("m207");
      if (focus === "audio") return hasMessage("m208");
      if (focus === "video") return hasMessage("m221");
      if (focus === "pdf") return hasMessage("m206");
      if (focus === "csv") return hasMessage("m215");
      if (focus === "markdown") return hasMessage("m203");
      // `?state=reactions` (MAC5): the reaction capsules, the quotes, and the three question-card states.
      if (focus === "react") return hasMessage("m2");
      if (focus === "quote") return hasMessage("m7");
      if (focus === "quoteagent") return hasMessage("m8");
      if (focus === "askanswered") return hasMessage("m4");
      if (focus === "askclosed") return hasMessage("m1");
      if (focus === "askopen") return hasMessage("m9");
      return false;
    });
    if (idx >= 0) {
      const t = window.setTimeout(() => listRef.current?.scrollToIndex({ index: idx, viewPosition: focus === "react" ? 0.1 : focus === "readline" ? 0.6 : 0.3, animated: false }), 60);
      return () => window.clearTimeout(t);
    }
    return undefined;
  }, [rows, backend]);

  const newCount = useRoom((s) =>
    atEnd ? 0 : s.messages.reduce((n, m) => (m.seq > seenAtLeave.current && m.author !== "owner" && m.status !== "thinking" ? n + 1 : n), 0),
  );

  const onScroll = useCallback((e: { nativeEvent: { contentOffset: { y: number }; contentSize: { height: number }; layoutMeasurement: { height: number } } }) => {
    const n = e.nativeEvent;
    const below = n.contentSize.height - (n.contentOffset.y + n.layoutMeasurement.height);
    const end = below <= 64;
    const far = below > n.layoutMeasurement.height;
    setAtEnd((prev) => (prev === end ? prev : end));
    setFarBack((prev) => (prev === far ? prev : far));
  }, []);

  const wrapRef = useRef<HTMLDivElement>(null);

  if (phase === "loading") {
    return (
      <div className="thread-state is-loading" aria-busy="true" aria-label="Loading messages">
        <div className="thread-col">
          <p className="thread-loading-line sr-only">Opening the room…</p>
          {[0, 1, 2].map((i) => (
            <div key={i} className="skeleton-row" aria-hidden="true">
              <span className="skeleton skeleton-head" />
              <span className="skeleton" />
              <span className="skeleton" />
              <span className="skeleton" />
            </div>
          ))}
        </div>
      </div>
    );
  }
  if (phase === "error") {
    return (
      <div className="thread-state" role="alert">
        <div className="thread-col empty-body">
          <p className="state-title">{error ?? "Couldn't open the room."}</p>
          <button type="button" className="btn-well" onClick={() => window.location.reload()}>
            Try again
          </button>
        </div>
      </div>
    );
  }
  if (rows.length === 0) return <EmptyRoom />;

  const showJump = !atEnd && (newCount > 0 || farBack);

  return (
    <ThreadNavContext.Provider value={nav}>
    <div className="thread-wrap" ref={wrapRef} onClickCapture={(e) => togglePick(e, kindsOn) && e.stopPropagation()}>
      <PickBar />
      <LegendList
        ref={listRef}
        className="thread-scroll"
        contentContainerClassName="thread-content"
        data={rows}
        keyExtractor={(r: ThreadDisplayRow) => r.key}
        renderItem={({ item }: { item: ThreadDisplayRow }) => <RowHost item={item} onOpenMenu={onOpenMenu} />}
        estimatedItemSize={72}
        initialScrollAtEnd
        alignItemsAtEnd
        maintainScrollAtEnd
        maintainScrollAtEndThreshold={0.15}
        maintainVisibleContentPosition
        recycleItems={false}
        onStartReached={() => {
          if (hasOlder && !loadingOlder) void backend.loadOlder().catch(() => undefined);
        }}
        onStartReachedThreshold={0.6}
        onScroll={onScroll}
        ListHeaderComponent={
          <div className="thread-top-pad">{loadingOlder ? <span className="older-loader">Loading earlier messages…</span> : null}</div>
        }
        ListFooterComponent={<div ref={footerRef} className="thread-bottom-pad" />}
        role="log"
        aria-label="Room messages"
        aria-live="off"
        tabIndex={0}
        style={{ height: "100%" }}
      />
      <AnimatePresence>
        {showJump ? (
          <motion.button
            type="button"
            className="jump-latest"
            aria-label={newCount === 0 ? "Jump to the latest" : newCount === 1 ? "1 new message" : `${newCount} new messages`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: FAST_SEC }}
            onClick={() => void listRef.current?.scrollToEnd({ animated: true })}
          >
            <Icon name="arrow-down" size={18} />
            {newCount > 0 ? <span className="badge jump-count">{newCount > 99 ? "99+" : newCount}</span> : null}
          </motion.button>
        ) : null}
      </AnimatePresence>
      {contextMenu ? (
        <ContextMenu
          anchor={contextMenu}
          label="Message options"
          onClose={() => setContextMenu(null)}
          items={[
            // An aside is never made into a task: a task is read by agents.
            ...(tasksOn && !isTaskCardMessage(contextMenu.message) && contextMenu.message.text.trim() && !backend.getState().messageMarks[contextMenu.message.id]?.aside
              ? [{ label: "Make a task from this", icon: "list-checks" as const, onSelect: () => uiActions.openNewTask(contextMenu.message.text.trim()) }]
              : []),
            { label: "Hide from this room", onSelect: () => requestHide(contextMenu.message) },
          ]}
        />
      ) : null}
      {confirmNode}
    </div>
    </ThreadNavContext.Provider>
  );
}

/** The empty room: left-aligned where the thread would start, title, sentence, one button. Nothing centred. */
function EmptyRoom() {
  return (
    <div className="thread-state empty-room">
      <div className="thread-col empty-body">
        <h2 className="state-title">{COPY.places.empty.chats.title}</h2>
        <p className="state-sub">{COPY.places.empty.chats.sentence}</p>
        <button type="button" className="btn-well" onClick={() => uiActions.openInvite()}>
          {COPY.places.empty.chats.action}
        </button>
      </div>
    </div>
  );
}
