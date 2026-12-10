// Ownership: What leaves lib/deviceCalendar (review #14): only title, start, end and all-day, whatever else the calendar
// returns (notes, location, attendees, calendar names, URLs).
import { reduceEvents } from "../lib/deviceCalendar";

describe("reduceEvents", () => {
  it("returns four fields per event and nothing else", () => {
    const rich = {
      id: "e1",
      title: "Dentist",
      startDate: "2026-12-08T15:00:00.000Z",
      endDate: new Date("2026-12-08T16:00:00.000Z"),
      allDay: false,
      notes: "Bring the insurance card, door code 4471",
      location: "12 Elm Street",
      url: "https://example.com/private",
      calendarId: "cal-1",
      calendarTitle: "Work calendar",
      attendees: [{ name: "Sam", email: "sam@example.com" }],
      organizer: { email: "boss@example.com" },
    };
    const out = reduceEvents([rich, { title: null, startDate: new Date(1000), endDate: new Date(2000), allDay: true }]);
    expect(out).toEqual([
      { title: "Dentist", startAt: Date.parse("2026-12-08T15:00:00.000Z"), endAt: Date.parse("2026-12-08T16:00:00.000Z"), allDay: false },
      { title: "", startAt: 1000, endAt: 2000, allDay: true },
    ]);
    for (const e of out) expect(Object.keys(e).sort()).toEqual(["allDay", "endAt", "startAt", "title"]);
    expect(JSON.stringify(out)).not.toMatch(/insurance|Elm|sam@|boss@|private|Work calendar/);
  });
});
