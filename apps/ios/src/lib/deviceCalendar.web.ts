// Ownership: Web-preview stand-in for the device calendar: there is none, so nothing is read or sent.
export type CalendarAccess = "granted" | "denied" | "undetermined";
export type RawDeviceEvent = { title: string; startAt: number; endAt: number; allDay: boolean };

export async function calendarAccess(): Promise<CalendarAccess> {
  return "denied";
}

export async function requestCalendarAccess(): Promise<CalendarAccess> {
  return "denied";
}

export async function readDeviceEvents(): Promise<RawDeviceEvent[]> {
  return [];
}
