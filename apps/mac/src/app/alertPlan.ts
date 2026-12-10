// Ownership: the Mac's alert plan (MAC11) — a pure function from what just happened to the banners to show. Core's planner
// (`planNotification`) decides whether an event alerts, is held by quiet hours, or never alerts; `alertWords` says it;
// the Dock badge is core's `badgeCount`. No clock reads, no storage, no native calls.
import {
  alertClock,
  alertName,
  badgeCount,
  heldAlertsSentence,
  inspectUntrustedText,
  planNotification,
  stripMarkdownForPreview,
  type AlertEvent,
  type AlertNeedsSource,
  type QuietHours,
} from "@parley/core";
import { alertWords, joinNames, type SpokenReason } from "./alertWords";

export type MacAlertItem =
  | {
      kind: "message";
      author: string;
      roomName: string | null;
      /** Agent text: untrusted. Shown only with previews on, as one plain line. */
      text: string;
      mentionsOwner: boolean;
      repliesToOwner: boolean;
      isQuestion: boolean;
      fromJobs?: boolean;
      aside?: boolean;
    }
  | {
      kind: "needs";
      source: AlertNeedsSource;
      agent: string;
      roomName: string | null;
      /** The approval, so a held alert can be dropped once it is answered. */
      actionId?: string;
      /** The room a click on the banner opens (MAC13). */
      roomId?: string;
      /** Parley's sentence for the request (`today.get` `needs.approvals`), shown only with previews on. Untrusted: cleaned first. */
      title?: string;
    }
  | { kind: "due"; filedBy: string; dueAt: number; text: string }
  | { kind: "rundown"; author: string; text: string }
  | { kind: "live_batch"; artifactKind: "map" | "board" | "list" }
  | { kind: "proposal" }
  | { kind: "desk_post"; desk: "growth" | "news" | "jobs" }
  | { kind: "jobs" };

export type MacAlert = {
  title: string;
  body: string;
  /** The rundown arrives with no sound. */
  silent: boolean;
  /** The room a click on the banner opens (an approval's, MAC13). */
  roomId?: string;
};
export type MacPlan = {
  alerts: MacAlert[];
  /** How many events quiet hours held. They are shown once, as one banner, when quiet hours end (`planHeldRelease`). */
  held: number;
  /** The held events themselves, for that release. */
  heldItems: MacAlertItem[];
};
export type MacAlertSettings = { now: number; quietHours: QuietHours | null | undefined; previews: boolean };

/** At most this many characters of a message in a banner (two lines at banner width); more is cut with an ellipsis. */
const PREVIEW_CHARS = 140;

const nameOf = alertName;

/** Plain, one line, no markdown, no hidden or bidi characters, cut on a word where it can be. */
export function previewLine(text: string): string {
  const plain = stripMarkdownForPreview(inspectUntrustedText(text).displayPlainText).replace(/\s+/g, " ").trim();
  if (plain.length <= PREVIEW_CHARS) return plain;
  const cut = plain.slice(0, PREVIEW_CHARS);
  const at = cut.lastIndexOf(" ");
  return `${(at > PREVIEW_CHARS * 0.6 ? cut.slice(0, at) : cut).trimEnd()}…`;
}

function coreEvent(item: MacAlertItem): AlertEvent {
  switch (item.kind) {
    case "message":
      return {
        kind: "message",
        author: item.author,
        mentionsOwner: item.mentionsOwner,
        repliesToOwner: item.repliesToOwner,
        isQuestion: item.isQuestion,
        ...(item.fromJobs ? { fromJobs: true } : {}),
        ...(item.aside ? { aside: true } : {}),
      };
    case "needs":
      return { kind: "needs", source: item.source };
    case "due":
      return { kind: "due", filedBy: item.filedBy };
    case "rundown":
      return { kind: "rundown", author: item.author };
    case "live_batch":
      return { kind: "live_batch", artifactKind: item.artifactKind };
    case "proposal":
      return { kind: "proposal" };
    case "desk_post":
      return { kind: "desk_post", desk: item.desk };
    case "jobs":
      return { kind: "jobs" };
  }
}

export function planMacAlerts(items: readonly MacAlertItem[], settings: MacAlertSettings): MacPlan {
  const heldItems: MacAlertItem[] = [];
  const messages: Array<{ item: Extract<MacAlertItem, { kind: "message" }>; mac: "alert" | "grouped"; reason: SpokenReason }> = [];
  const others: MacAlert[] = [];

  for (const item of items) {
    const d = planNotification(coreEvent(item), { now: settings.now, quietHours: settings.quietHours });
    if (d.held) {
      heldItems.push(item);
      continue;
    }
    if (d.mac === "none") continue;
    switch (item.kind) {
      case "message":
        messages.push({ item, mac: d.mac === "grouped" ? "grouped" : "alert", reason: d.reason as SpokenReason });
        break;
      case "needs": {
        const preview = settings.previews && item.title ? previewLine(item.title) : "";
        const w = alertWords({ reason: "needs", who: nameOf(item.agent), room: item.roomName, previews: settings.previews, preview });
        others.push({ ...w, silent: false, ...(item.roomId !== undefined ? { roomId: item.roomId } : {}) });
        break;
      }
      case "due": {
        const w = alertWords({
          reason: "due",
          who: "",
          room: null,
          previews: settings.previews,
          preview: previewLine(item.text),
          // New York, as the push and quiet hours read it.
          clock: alertClock(item.dueAt),
          timedByHim: item.filedBy === "owner",
        });
        others.push({ ...w, silent: false });
        break;
      }
      case "rundown": {
        const w = alertWords({ reason: "rundown", who: nameOf(item.author), room: null, previews: settings.previews, preview: previewLine(item.text) });
        others.push({ ...w, silent: d.mac === "silent" });
        break;
      }
      default:
        break;
    }
  }

  const alerts: MacAlert[] = [];
  const authors = (list: typeof messages) => joinNames([...new Set(list.map((m) => nameOf(m.item.author)))]);
  if (messages.length > 2) {
    // A burst (reconnect, wake from sleep): one summary, never message text.
    const rooms = new Set(messages.map((m) => m.item.roomName));
    const room = rooms.size === 1 ? ([...rooms][0] ?? null) : null;
    const w = alertWords({ reason: "agent_message", who: authors(messages), room, previews: false, preview: "", count: messages.length });
    alerts.push({ ...w, silent: false });
  } else {
    const groups = new Map<string | null, typeof messages>();
    const order: Array<{ single: (typeof messages)[number] } | { group: string | null }> = [];
    for (const m of messages) {
      if (m.mac === "alert") {
        order.push({ single: m });
      } else {
        const key = m.item.roomName;
        if (!groups.has(key)) {
          groups.set(key, []);
          order.push({ group: key });
        }
        groups.get(key)!.push(m);
      }
    }
    for (const o of order) {
      if ("single" in o) {
        const { item, reason } = o.single;
        const w = alertWords({ reason, who: nameOf(item.author), room: item.roomName, previews: settings.previews, preview: settings.previews ? previewLine(item.text) : "" });
        alerts.push({ ...w, silent: false });
      } else {
        const list = groups.get(o.group)!;
        const w = alertWords({ reason: "agent_message", who: authors(list), room: o.group, previews: false, preview: "", count: list.length });
        alerts.push({ ...w, silent: false });
      }
    }
  }
  return { alerts: [...alerts, ...others], held: heldItems.length, heldItems };
}

/** The Dock badge: `needs.count` + open items due today, through core. Unread messages never count. */
export function dockBadgeOf(counts: { needs: number; dueToday: number } | null): number {
  return counts ? badgeCount(counts) : 0;
}

/** Held alerts are kept at most this many (the server holds 50 too). */
export const HELD_MAX = 50;

const NOT_QUIET = { startMin: 0, endMin: 0 };

/**
 * What quiet hours held, shown once when they end (as the phone does): one held alert goes out as itself, more as one count.
 * A to-do whose time passed overnight is dropped, never shown late. `null` when nothing is left.
 */
export function planHeldRelease(held: readonly MacAlertItem[], settings: { now: number; previews: boolean }): MacAlert | null {
  const live = held.filter((h) => h.kind !== "due" || h.dueAt > settings.now);
  if (live.length === 0) return null;
  if (live.length === 1) {
    return planMacAlerts(live, { now: settings.now, quietHours: NOT_QUIET, previews: settings.previews }).alerts[0] ?? null;
  }
  return { title: "Parley", body: heldAlertsSentence(live.length), silent: false };
}
