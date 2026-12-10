// Ownership: tests for the timed to-do schedule — 15 minutes before, once each, nothing for what is already past.
import { describe, expect, it } from "vitest";
import { DUE_LEAD_MS, dueKey, dueSchedule } from "./dueSchedule";

const MIN = 60_000;
const item = (id: string, dueAt: number, filedBy = "owner") => ({ id, dueAt, filedBy, text: id });

describe("dueSchedule", () => {
  const now = 10_000 * MIN;
  it("waits until 15 minutes before", () => {
    const r = dueSchedule([item("a", now + 60 * MIN)], new Set(), now);
    expect(r.fire).toEqual([]);
    expect(r.next).toBe(now + 60 * MIN - DUE_LEAD_MS);
  });
  it("fires once the lead time has come and the item is still ahead", () => {
    const r = dueSchedule([item("a", now + 10 * MIN)], new Set(), now);
    expect(r.fire.map((i) => i.id)).toEqual(["a"]);
    expect(r.next).toBeNull();
  });
  it("never fires an item twice", () => {
    expect(dueSchedule([item("a", now + 10 * MIN)], new Set([dueKey(item("a", now + 10 * MIN))]), now).fire).toEqual([]);
  });
  it("never fires for an item whose time has passed, and says so, so it is not looked at again", () => {
    const r = dueSchedule([item("a", now - MIN)], new Set(), now);
    expect(r.fire).toEqual([]);
    expect(r.settled).toEqual([dueKey(item("a", now - MIN))]);
  });
  it("reports what it fired as settled", () => {
    expect(dueSchedule([item("a", now + 10 * MIN)], new Set(), now).settled).toEqual([dueKey(item("a", now + 10 * MIN))]);
  });
  it("a to-do re-timed after it alerted alerts again at its new time (MAC11 review)", () => {
    const first = dueSchedule([item("a", now + 10 * MIN)], new Set(), now);
    const done = new Set(first.settled);
    const later = now + 3 * 60 * MIN;
    const moved = dueSchedule([item("a", later)], done, now);
    expect(moved.next).toBe(later - DUE_LEAD_MS);
    expect(dueSchedule([item("a", later)], done, later - 10 * MIN).fire.map((i) => i.id)).toEqual(["a"]);
  });
  it("next is the earliest of several", () => {
    const r = dueSchedule([item("a", now + 90 * MIN), item("b", now + 40 * MIN)], new Set(), now);
    expect(r.next).toBe(now + 40 * MIN - DUE_LEAD_MS);
  });
});
