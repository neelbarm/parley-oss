// Ownership: "On this iPhone" calendar for the Today brief (DESIGN-V4 §9.18). When the owner's switch is on, today's and
// tomorrow's events (title, start, end, all-day; at most 30) go to `today.setDeviceCalendarContext` when the app becomes
// active (at most every 30 minutes) and, while the app is open, shortly before the 06:00 and 22:00 New York briefs.
// Switch off: nothing more is sent, and the copy on the server is replaced by an empty one. The switch is a preference on this device; no event is ever stored here.
import { DEVICE_CALENDAR_MAX_EVENTS, DEVICE_CALENDAR_MAX_TITLE_CHARS, DEVICE_CALENDAR_SPAN_MS, getNewYorkTimeParts } from "@parley/core";
import { useConvexConnectionState } from "convex/react";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { calendarAccess, readDeviceEvents, type RawDeviceEvent } from "../../lib/deviceCalendar";
import { deleteItem, readItem, writeItem } from "../../lib/storage";
import { useAppActive } from "../../lib/useAppActive";
import type { ConnectionsBackend } from "./types";

export const CALENDAR_SEND_EVERY_MS = 30 * 60_000;
/** Minutes after midnight (New York) at which a fresh copy is sent if the app is open: 05:50 and 21:50. */
export const BRIEF_LEADS_NY = [5 * 60 + 50, 21 * 60 + 50];
/** The server refuses events past its own now+48 h; a phone clock a little ahead must not sink the batch. */
export const CLOCK_SLACK_MS = 5 * 60_000;

export type CalendarEvent = { title: string; startAt: number; endAt: number; allDay: boolean };

/**
 * What the server accepts, built so one odd event can't sink the batch: exactly four keys, titles trimmed and cut to 120
 * (an empty one reads "(untitled)"), only events overlapping now..+48 h with a sane end, sorted by start, at most 30.
 */
export function toCalendarContext(raw: readonly RawDeviceEvent[], now: number): CalendarEvent[] {
  const until = now + DEVICE_CALENDAR_SPAN_MS - CLOCK_SLACK_MS;
  const out: CalendarEvent[] = [];
  for (const e of raw) {
    if (!Number.isFinite(e.startAt) || !Number.isFinite(e.endAt)) continue;
    const endAt = Math.max(e.endAt, e.startAt);
    if (e.startAt >= until || endAt <= now) continue;
    // eslint-disable-next-line no-control-regex -- titles are plain text; controls become spaces
    const clean = (e.title ?? "").replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").trim();
    // A cut can land inside an emoji's surrogate pair: drop the lone half.
    const title = (clean || "(untitled)").slice(0, DEVICE_CALENDAR_MAX_TITLE_CHARS).replace(/[\uD800-\uDBFF]$/, "").trim() || "(untitled)";
    out.push({ title, startAt: Math.round(e.startAt), endAt: Math.round(endAt), allDay: e.allDay === true });
  }
  out.sort((a, b) => a.startAt - b.startAt);
  return out.slice(0, DEVICE_CALENDAR_MAX_EVENTS);
}

/** Milliseconds until the next 05:50 or 21:50 in New York (wall-clock minutes; DST edges may shift it by an hour once). */
export function msUntilNextBriefLead(now: number): number {
  const p = getNewYorkTimeParts(now);
  const minute = p.hour * 60 + p.minute;
  const next = BRIEF_LEADS_NY.map((m) => (m > minute ? m - minute : m + 24 * 60 - minute)).reduce((a, b) => Math.min(a, b));
  const intoMinute = now % 60_000;
  return Math.max(1_000, next * 60_000 - intoMinute);
}

// ---------------------------------------------------------------- the switch (a preference on this device)

const PREF_KEY = "parley.deviceCalendar.v1";
let enabled = false;
let loaded = false;
const listeners = new Set<() => void>();
let lastSentAt: number | null = null;
/** The switch was set in this run, so a slower read of the stored value must not undo it. */
let touched = false;
/** The send in progress, shared by everyone who asks while it runs (the switch and the sender both want one on turn-on). */
let inflight: Promise<boolean> | null = null;

function emit() {
  for (const l of listeners) l();
}

export function loadCalendarPref(): void {
  if (loaded) return;
  loaded = true;
  void readItem(PREF_KEY)
    .then((v) => {
      if (v === "1" && !enabled && !touched) {
        enabled = true;
        emit();
      }
    })
    .catch(() => undefined);
}

export function setCalendarPref(on: boolean): void {
  enabled = on;
  loaded = true;
  touched = true;
  if (!on) lastSentAt = null;
  void (on ? writeItem(PREF_KEY, "1") : deleteItem(PREF_KEY)).catch(() => undefined);
  emit();
}

/** Whether the switch is on right now (read outside React, e.g. at sign-out). */
export function calendarPrefOn(): boolean {
  return enabled;
}

export function useCalendarPref(): boolean {
  useEffect(loadCalendarPref, []);
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => enabled,
  );
}

/** For tests. */
export function resetCalendarPrefForTests(): void {
  enabled = false;
  loaded = false;
  touched = false;
  inflight = null;
  lastSentAt = null;
  listeners.clear();
}

/**
 * Reads and sends once, if the switch is on and the calendar is allowed. `force` skips the 30-minute spacing (the
 * pre-brief send). A call made while a send is running returns that send. Returns whether anything was sent.
 */
export function syncDeviceCalendar(backend: ConnectionsBackend, now = Date.now(), force = false): Promise<boolean> {
  if (!enabled || backend.mode !== "live") return Promise.resolve(false);
  if (inflight) return inflight;
  if (!force && lastSentAt !== null && now - lastSentAt < CALENDAR_SEND_EVERY_MS) return Promise.resolve(false);
  const run = (async () => {
    if ((await calendarAccess()) !== "granted") return false;
    const events = toCalendarContext(await readDeviceEvents(now, now + DEVICE_CALENDAR_SPAN_MS), now);
    // The owner may have turned it off while the calendar was being read.
    if (!enabled) return false;
    await backend.setDeviceCalendar(events);
    lastSentAt = now;
    return true;
  })();
  const tracked = run.finally(() => {
    if (inflight === tracked) inflight = null;
  });
  inflight = tracked;
  return tracked;
}

/**
 * Takes what was shared off the server: an empty list becomes the newest copy, so Host reads none. Best effort and bounded
 * (it waits for a send in progress first, then gives up after `timeoutMs`). Call it right after the switch goes off, and
 * before the device is signed out while the session still works.
 */
export async function clearSharedCalendar(backend: ConnectionsBackend | null, timeoutMs = 4000): Promise<boolean> {
  if (!backend || backend.mode !== "live") return false;
  try {
    await inflight?.catch(() => undefined);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("timeout")), timeoutMs);
    });
    try {
      await Promise.race([backend.setDeviceCalendar([]), limit]);
    } finally {
      clearTimeout(timer);
    }
    return true;
  } catch {
    return false;
  }
}

/** Mounted once for the live app: sends on becoming active and before each brief while open. */
export function DeviceCalendarSync({ backend }: { backend: ConnectionsBackend | null }) {
  const on = useCalendarPref();
  const active = useAppActive();
  // Offline, the client would queue the send and deliver it later, even after the owner turned the switch off.
  const online = useConvexConnectionState().isWebSocketConnected;
  const busy = useRef(false);
  useEffect(() => {
    if (!backend || !on || !active || !online) return;
    const run = (force: boolean) => {
      if (busy.current) return;
      busy.current = true;
      void syncDeviceCalendar(backend, Date.now(), force)
        .catch(() => undefined)
        .finally(() => {
          busy.current = false;
        });
    };
    run(false);
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      timer = setTimeout(() => {
        run(true);
        schedule();
      }, msUntilNextBriefLead(Date.now()));
    };
    schedule();
    return () => clearTimeout(timer);
  }, [backend, on, active, online]);
  return null;
}
