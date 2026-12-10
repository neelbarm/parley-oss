// Ownership: Reads the iPhone's calendar for the Today brief through expo-calendar's current API (after the system
// prompt). Only title, start, end and all-day leave this file: no notes, attendees, locations or calendar names.
// The module is loaded on first use, not at app start: expo-calendar looks up its native module when imported, and a
// binary built before it was added must still launch (the switch then reads as not allowed).
type CalendarModule = typeof import("expo-calendar");

let loaded: Promise<CalendarModule | null> | null = null;
function calendar(): Promise<CalendarModule | null> {
  loaded ??= import("expo-calendar").catch(() => null);
  return loaded;
}

export type CalendarAccess = "granted" | "denied" | "undetermined";

export type RawDeviceEvent = { title: string; startAt: number; endAt: number; allDay: boolean };

function accessOf(r: { status: string; canAskAgain?: boolean }): CalendarAccess {
  if (r.status === "granted") return "granted";
  return r.status === "undetermined" ? "undetermined" : "denied";
}

export async function calendarAccess(): Promise<CalendarAccess> {
  const Calendar = await calendar();
  return Calendar ? accessOf(await Calendar.getCalendarPermissions()) : "denied";
}

/** Shows the system prompt once; after a "Don't Allow" it only reports. */
export async function requestCalendarAccess(): Promise<CalendarAccess> {
  const Calendar = await calendar();
  return Calendar ? accessOf(await Calendar.requestCalendarPermissions()) : "denied";
}

function ms(d: Date | string): number {
  return typeof d === "string" ? Date.parse(d) : d.getTime();
}

/** Events across every event calendar between the two times, reduced to the four fields Parley sends. */
export async function readDeviceEvents(from: number, to: number): Promise<RawDeviceEvent[]> {
  const Calendar = await calendar();
  if (!Calendar) return [];
  const calendars = await Calendar.getCalendars(Calendar.EntityTypes.EVENT);
  if (calendars.length === 0) return [];
  const events = await Calendar.listEvents(calendars, new Date(from), new Date(to));
  return reduceEvents(events);
}

/** The only place an event is narrowed: notes, location, URL, attendees and calendar names are dropped here. */
export function reduceEvents(events: readonly { title?: string | null; startDate: Date | string; endDate: Date | string; allDay?: boolean | null }[]): RawDeviceEvent[] {
  return events.map((e) => ({ title: e.title ?? "", startAt: ms(e.startDate), endAt: ms(e.endDate), allDay: Boolean(e.allDay) }));
}
