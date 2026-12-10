// Ownership: the Mac's alerts (MAC11) — what happened (a message in the open room, a room's newest message, a new approval in the
// open room or, from `today.get`, in any other room (MAC13), a timed to-do coming due, the rundown) becomes `MacAlertItem`s; core's planner decides, `planMacAlerts` words them.
// Also the Dock badge (`needs.count` + due today) and the server's quiet hours and previews, read at start. Messages and approvals alert
// only while the window is unfocused or hidden; a timed to-do alerts either way (it is not on screen in a room). Quiet hours HOLD what they cover: when they end it shows once (one alert as itself, more as one count),
// as the phone does. What was seen while focused is never shown later.
import { alertRoomLabel, nyDayKeyOf, quietHoursEndAfter } from "@parley/core";
import { useEffect, useRef, useState } from "react";
import type { AlertFeed } from "../data/alerts/types";
import { msUntilNyMidnight } from "../data/hostStatus";
import { useBackend, useRoom } from "../data/RoomContext";
import { notify, onAlertClick, onAttentionChange, setDockBadge } from "../platform/native";
import { isAskPing } from "../features/room/pendingActions";
import { HELD_MAX, dockBadgeOf, planHeldRelease, planMacAlerts, type MacAlert, type MacAlertItem } from "./alertPlan";
import { dueSchedule } from "./dueSchedule";
import { uiActions, useUi } from "./uiStore";

const MAX_TIMEOUT = 2 ** 31 - 1;

/** One banner. An approval's carries its room, which a click opens (MAC13). */
function send(alert: MacAlert): Promise<void> {
  return notify(alert.title, alert.body, alert.roomId !== undefined ? { silent: alert.silent, roomId: alert.roomId } : { silent: alert.silent }).catch(() => undefined);
}

/** The New York day whose rundown already alerted, kept across restarts so a restated rundown never alerts twice in a day. */
const RUNDOWN_DAY_KEY = "parley.alerts.rundownDay";
function readRundownDay(): string | null {
  try {
    return localStorage.getItem(RUNDOWN_DAY_KEY);
  } catch {
    return null;
  }
}
function writeRundownDay(day: string): void {
  try {
    localStorage.setItem(RUNDOWN_DAY_KEY, day);
  } catch {
    /* this Mac only; at worst a restated rundown alerts after a restart */
  }
}

/**
 * Every approval the Mac has alerted (or recorded as already seen), in any room, kept across restarts (MAC13): one approval alerts
 * once, whichever path saw it first, whether the owner moved between rooms, the feed reconnected or the app restarted. The newest 200.
 */
const APPROVAL_IDS_KEY = "parley.alerts.approvalIds";
const APPROVAL_IDS_MAX = 200;
function readApprovalIds(): Set<string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(APPROVAL_IDS_KEY) ?? "[]");
    return new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string").slice(-APPROVAL_IDS_MAX) : []);
  } catch {
    return new Set();
  }
}
function writeApprovalIds(ids: Set<string>): void {
  try {
    localStorage.setItem(APPROVAL_IDS_KEY, JSON.stringify([...ids].slice(-APPROVAL_IDS_MAX)));
  } catch {
    /* this Mac only; at worst an approval alerts again after a restart that the first look did not record */
  }
}

export function useAlerts(): void {
  const backend = useBackend();
  const rooms = useRoom((s) => s.rooms);
  const currentRoomId = useRoom((s) => s.currentRoomId);
  const roomName = useRoom((s) => s.roomName);
  const messages = useRoom((s) => s.messages);
  const lastReadSeq = useRoom((s) => s.lastReadSeq);
  const pendingActions = useRoom((s) => s.pendingActions);
  const prefs = useUi((u) => u.alertPrefs);
  const [attentive, setAttentive] = useState(true);
  const [feed, setFeed] = useState<AlertFeed | null>(null);
  const notifiedSeqByRoom = useRef(new Map<string, number>());
  const notifiedRoomTs = useRef(new Map<string, number>());
  const approvalsSeen = useRef<Set<string>>(readApprovalIds());
  const pendingSeeded = useRef(false);
  const feedSeeded = useRef(false);
  /** Records approvals as alerted (or seen); kept in `localStorage` when anything is new. */
  const markApprovalsSeen = (ids: readonly string[]) => {
    const seen = approvalsSeen.current;
    const fresh = ids.filter((id) => !seen.has(id));
    if (fresh.length === 0) return;
    for (const id of fresh) seen.add(id);
    while (seen.size > APPROVAL_IDS_MAX) seen.delete(seen.values().next().value as string);
    writeApprovalIds(seen);
  };
  const rundownDay = useRef<string | null>(readRundownDay());
  /** The first rundown of a New York day alerts; any later one that day does not. */
  const firstRundownToday = (createdAt: number) => {
    const day = nyDayKeyOf(createdAt);
    if (rundownDay.current === day) return false;
    rundownDay.current = day;
    writeRundownDay(day);
    return true;
  };
  const dueDone = useRef(new Set<string>());
  const dueSeeded = useRef(false);
  const alertsPort = backend.alerts ?? null;
  const held = useRef<MacAlertItem[]>([]);
  const [heldVersion, setHeldVersion] = useState(0);
  const attentiveRef = useRef(attentive);
  attentiveRef.current = attentive;
  const pendingRef = useRef(pendingActions);
  pendingRef.current = pendingActions;
  const feedRef = useRef(feed);
  feedRef.current = feed;

  const hold = (items: MacAlertItem[]) => {
    if (items.length === 0) return;
    held.current = [...held.current, ...items].slice(-HELD_MAX);
    setHeldVersion((v) => v + 1);
  };

  useEffect(() => onAttentionChange(setAttentive), []);

  // A click on an approval's alert opens its room, as the sidebar does (MAC13). A room the Mac does not list opens nothing. Only the
  // browser preview reports clicks; the Mac app's click just activates Parley (`onAlertClick`, MAC13 review).
  useEffect(
    () =>
      onAlertClick((roomId) => {
        const state = backend.getState();
        if (!state.rooms.some((r) => r.id === roomId)) return;
        uiActions.openArtifact(null);
        uiActions.openPlace("chats");
        if (roomId !== state.currentRoomId) backend.switchRoom(roomId);
      }),
    [backend],
  );

  // The owner's quiet hours and previews, from the server: at start, and again each time the owner comes back to the window.
  useEffect(() => {
    if (!alertsPort || !attentive) return;
    let alive = true;
    void alertsPort.getSettings().then(
      (s) => {
        if (alive) uiActions.setAlertPrefs({ previews: s.previews, quietHours: s.quietHours });
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [alertsPort, attentive]);

  // Today is a New York day asked for by name: at midnight (and on waking, when a sleeping Mac's timer did not run) the key changes
  // and the subscription moves to the new day, so due-today and the Dock count never stay on yesterday.
  const [dayKey, setDayKey] = useState(() => nyDayKeyOf(Date.now()));
  useEffect(() => {
    setDayKey(nyDayKeyOf(Date.now()));
    const t = setTimeout(() => setDayKey(nyDayKeyOf(Date.now())), Math.min(msUntilNyMidnight(Date.now()), MAX_TIMEOUT));
    return () => clearTimeout(t);
  }, [dayKey, attentive]);
  useEffect(() => (alertsPort ? alertsPort.watchFeed(dayKey, setFeed) : undefined), [alertsPort, dayKey]);

  // The Dock badge: needs you plus due today. Unread messages never count.
  useEffect(() => {
    const n = alertsPort && prefs.dockBadge ? dockBadgeOf(feed ? { needs: feed.needs, dueToday: feed.dueToday } : null) : 0;
    void setDockBadge(n).catch(() => undefined);
  }, [alertsPort, feed, prefs.dockBadge]);

  const jobsRoomId = feed?.jobsRoomId ?? null;

  // Messages and approvals.
  useEffect(() => {
    const now = Date.now();
    const roomKey = currentRoomId ?? "__main__";
    const latestSeq = messages[messages.length - 1]?.seq ?? 0;
    const quiet = attentive || backend.mode === "demo";

    // Approvals: the first look only records what is already waiting. One set for every room, so an approval alerted from another
    // room (the feed) does not alert again when the owner opens it.
    const waiting = pendingActions.filter((a) => a.proposedBy !== "owner" && !isAskPing(a) && a.expiresAt > now);
    const newNeeds = pendingSeeded.current ? waiting.filter((a) => !approvalsSeen.current.has(a.id)) : [];
    pendingSeeded.current = true;
    markApprovalsSeen(waiting.map((a) => a.id));
    // An approval's card message is the same event as the approval: it alerts once, as Needs you.
    const cardIds = new Set(pendingActions.map((a) => a.messageId).filter((id): id is string => id !== null));

    if (quiet) {
      notifiedSeqByRoom.current.set(roomKey, Math.max(notifiedSeqByRoom.current.get(roomKey) ?? 0, latestSeq));
      for (const r of rooms) {
        if (r.lastMessage) notifiedRoomTs.current.set(r.id, Math.max(notifiedRoomTs.current.get(r.id) ?? 0, r.lastMessage.createdAt));
      }
      return;
    }

    const items: MacAlertItem[] = [];
    const inJobs = currentRoomId !== null && currentRoomId === jobsRoomId;
    const currentRoom = rooms.find((r) => r.id === currentRoomId);
    const isMain = currentRoomId === null || currentRoom?.slug === "main";
    // Main is "Main" in a banner, as on the phone, though its row says "Parley" (core `alertRoomLabel`).
    const openRoomName = alertRoomLabel(currentRoom ?? { slug: isMain ? "main" : "", name: roomName }) ?? roomName;
    // Before the open room is known it is Main: the rooms-list path must not alert Main's newest message a second time.
    const isOpenRoom = (r: (typeof rooms)[number]) => r.id === currentRoomId || (currentRoomId === null && r.slug === "main");

    // Host's empty `thinking` row and a still-streaming reply are not news yet: alert when the words land.
    const unreadInCurrent = messages.filter(
      (m) => m.seq > lastReadSeq && m.author !== "owner" && m.status !== "thinking" && !(m.id in backend.getState().streaming),
    );
    const prevSeq = notifiedSeqByRoom.current.get(roomKey);
    if (prevSeq === undefined) {
      notifiedSeqByRoom.current.set(roomKey, latestSeq);
    } else {
      const fresh = unreadInCurrent.filter((m) => m.seq > prevSeq);
      if (fresh.length > 0) {
        notifiedSeqByRoom.current.set(roomKey, Math.max(...fresh.map((m) => m.seq)));
        for (const m of fresh) {
          if (m.via === "paste" || cardIds.has(m.id)) continue;
          if (m.topic === "rundown" && isMain) {
            if (!firstRundownToday(m.createdAt)) continue;
            items.push({ kind: "rundown", author: m.author, text: m.text });
            continue;
          }
          const repliesTo = m.replyTo ? messages.find((x) => x.id === m.replyTo)?.author : undefined;
          items.push({
            kind: "message",
            author: m.author,
            roomName: openRoomName,
            text: m.text,
            mentionsOwner: m.mentions.includes("owner"),
            repliesToOwner: repliesTo === "owner",
            isQuestion: typeof m.questionId === "string" && m.questionId.length > 0,
            fromJobs: inJobs,
          });
        }
      }
    }

    // Other rooms tell us their newest message: author, preview and why it would alert (a mention, a question card, the rundown, the owner's
    // own paste). A reply to the owner is not known there, so it alerts as a plain message.
    for (const r of rooms) {
      if (isOpenRoom(r) || !r.lastMessage || r.lastMessage.author === "owner" || r.unreadCount === 0) continue;
      // Host is still writing it: not news yet (MAC13). When the words land it is known whether it is an approval's card.
      if (r.lastMessage.inProgress === true) continue;
      const prevTs = notifiedRoomTs.current.get(r.id);
      if (prevTs === undefined) {
        notifiedRoomTs.current.set(r.id, r.lastMessage.createdAt);
        continue;
      }
      if (r.lastMessage.createdAt > prevTs) {
        notifiedRoomTs.current.set(r.id, r.lastMessage.createdAt);
        const last = r.lastMessage;
        // The owner's own paste never alerts; an approval's card alerts once, as Needs you, from the feed (MAC13).
        if (last.pasted === true || last.approvalCard === true) continue;
        if (last.isRundown === true && r.slug === "main") {
          if (firstRundownToday(last.createdAt)) items.push({ kind: "rundown", author: last.author, text: last.preview });
          continue;
        }
        items.push({
          kind: "message",
          author: last.author,
          roomName: alertRoomLabel(r) ?? r.name,
          text: last.preview,
          mentionsOwner: last.mentionsOwner === true,
          repliesToOwner: false,
          isQuestion: last.isQuestion === true,
          fromJobs: r.id === jobsRoomId,
        });
      }
    }

    if (!inJobs) {
      for (const a of newNeeds) {
        items.push({
          kind: "needs",
          source: a.type === "mcp_tool_call" ? "connection_call" : "action",
          agent: a.proposedBy,
          roomName: openRoomName,
          actionId: a.id,
          ...(currentRoomId !== null ? { roomId: currentRoomId } : {}),
        });
      }
    }

    if (items.length === 0) return;
    const plan = planMacAlerts(items, { now, quietHours: prefs.quietHours, previews: prefs.previews });
    for (const alert of plan.alerts) void send(alert);
    hold(plan.heldItems);
  }, [rooms, currentRoomId, roomName, messages, lastReadSeq, pendingActions, attentive, backend, prefs.previews, prefs.quietHours, jobsRoomId]);

  // Approvals waiting in rooms the owner is not in (MAC13), from `today.get`'s `needs.approvals`. The open room's approvals alert above,
  // from its own list, so they are left alone here (not even recorded, or that path would think it already alerted them). The
  // first look and a window the owner is looking at only record; Jobs and the owner's own never alert; a room the Mac does not list yet waits.
  useEffect(() => {
    // An older server sends no list: then only the open room alerts, as before. That is not a first look either, or the deploy
    // that adds the list would alert every approval already waiting (MAC13 review).
    if (!feed || feed.approvals === undefined) return;
    const approvals = feed.approvals;
    const isOpen = (roomId: string) => {
      if (roomId === currentRoomId) return true;
      return currentRoomId === null && rooms.some((r) => r.id === roomId && r.slug === "main");
    };
    if (!feedSeeded.current) {
      // The first look records everything already waiting, the open room's too: its own list may still be loading, and its first
      // look could then see an old approval as new (MAC13 review).
      feedSeeded.current = true;
      markApprovalsSeen(approvals.map((a) => a.id));
      return;
    }
    if (attentive || backend.mode === "demo") {
      markApprovalsSeen(approvals.filter((a) => !isOpen(a.roomId)).map((a) => a.id));
      return;
    }
    const items: MacAlertItem[] = [];
    const fresh: string[] = [];
    for (const a of approvals) {
      if (approvalsSeen.current.has(a.id) || isOpen(a.roomId) || a.agent === "owner" || a.roomId === jobsRoomId) continue;
      const room = rooms.find((r) => r.id === a.roomId);
      if (!room) continue;
      fresh.push(a.id);
      items.push({ kind: "needs", source: "action", agent: a.agent, roomName: alertRoomLabel(room) ?? room.name, actionId: a.id, roomId: a.roomId, title: a.title });
    }
    markApprovalsSeen(fresh);
    if (items.length === 0) return;
    const plan = planMacAlerts(items, { now: Date.now(), quietHours: prefs.quietHours, previews: prefs.previews });
    for (const alert of plan.alerts) void send(alert);
    hold(plan.heldItems);
  }, [feed, rooms, currentRoomId, attentive, backend, prefs.previews, prefs.quietHours, jobsRoomId]);

  // Timed to-dos: 15 minutes before, once each. A to-do already past its lead time when the app opens does not alert.
  useEffect(() => {
    if (!feed) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = () => {
      const now = Date.now();
      const s = dueSchedule(feed.due, dueDone.current, now);
      for (const id of s.settled) dueDone.current.add(id);
      const first = !dueSeeded.current;
      dueSeeded.current = true;
      // A to-do is not on screen in a room, so it alerts whether or not the owner is looking at the window.
      if (!first && backend.mode !== "demo" && s.fire.length > 0) {
        const plan = planMacAlerts(
          s.fire.map((d) => ({ kind: "due" as const, filedBy: d.filedBy, dueAt: d.dueAt, text: d.text })),
          { now, quietHours: prefs.quietHours, previews: prefs.previews },
        );
        for (const alert of plan.alerts) void send(alert);
        hold(plan.heldItems);
      }
      if (s.next !== null) timer = setTimeout(run, Math.min(Math.max(s.next - Date.now(), 0) + 50, MAX_TIMEOUT));
    };
    run();
    return () => clearTimeout(timer);
  }, [feed, backend, prefs.previews, prefs.quietHours]);

  // When quiet hours end, what they held shows once. If the owner is looking at the window, the owner sees it in the room: nothing pops up.
  useEffect(() => {
    if (held.current.length === 0) return;
    const release = () => {
      // Still waiting: in the open room's list, or in any room's (the feed, MAC13).
      const waiting = new Set([...pendingRef.current.map((a) => a.id), ...(feedRef.current?.approvals ?? []).map((a) => a.id)]);
      const items = held.current.filter((h) => h.kind !== "needs" || h.actionId === undefined || waiting.has(h.actionId));
      held.current = [];
      if (attentiveRef.current && backend.mode !== "demo") return;
      const alert = planHeldRelease(items, { now: Date.now(), previews: prefs.previews });
      if (alert) void send(alert);
    };
    const end = quietHoursEndAfter(Date.now(), prefs.quietHours);
    if (end === null) {
      release();
      return;
    }
    const t = setTimeout(release, Math.min(end - Date.now() + 50, MAX_TIMEOUT));
    return () => clearTimeout(t);
  }, [heldVersion, prefs.quietHours, prefs.previews, backend]);
}
