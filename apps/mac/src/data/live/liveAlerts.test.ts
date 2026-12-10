// Ownership: tests for the live Alerts port — what it keeps from `today.get`, what it sends to `push.*`, and that a bad answer is ignored.
import { describe, expect, it, vi } from "vitest";
import { LiveAlerts } from "./liveAlerts";

type Call = { name: string; args: Record<string, unknown> };

/** `answer` maps a function's name ("push:quietHours") to what the server says. */
function harness(answer: (name: string, args: Record<string, unknown>) => unknown = () => undefined) {
  const updates: Array<{ name: string; args: Record<string, unknown>; cb: (raw: unknown) => void }> = [];
  const calls: Call[] = [];
  const nameOf = (ref: unknown) => (ref as { [k: symbol]: string })[Object.getOwnPropertySymbols(ref as object)[0]!] as string;
  const client = {
    onUpdate: (ref: unknown, args: Record<string, unknown>, cb: (raw: unknown) => void) => {
      updates.push({ name: nameOf(ref), args, cb });
      return () => undefined;
    },
    query: async (ref: unknown, args: Record<string, unknown>) => {
      calls.push({ name: nameOf(ref), args });
      return answer(nameOf(ref), args);
    },
    mutation: async (ref: unknown, args: Record<string, unknown>) => {
      calls.push({ name: nameOf(ref), args });
      return answer(nameOf(ref), args);
    },
  };
  const alerts = new LiveAlerts({ client: () => client as never, args: (e) => ({ sessionToken: "t", ...e }), onSessionInvalid: vi.fn() });
  return { alerts, updates, calls };
}

describe("LiveAlerts", () => {
  it("watchFeed subscribes to today:get and keeps needs, open due today, the Jobs room and the open timed items", () => {
    const { alerts, updates } = harness();
    const seen: unknown[] = [];
    alerts.watchFeed("2026-12-09", (f) => seen.push(f));
    expect(updates.map((u) => u.name)).toEqual(["today:get"]);
    // The day is asked for by name, so a new day is a new subscription (MAC11 review: the badge must not go stale at midnight).
    expect(updates[0]!.args).toEqual({ sessionToken: "t", dayKey: "2026-12-09" });
    updates[0]!.cb({
      needs: { count: 2 },
      dueOpenCount: 1,
      desks: [
        { key: "growth", roomId: null },
        { key: "jobs", roomId: "room-jobs" },
      ],
      due: [
        { id: "d1", status: "open", dueAt: 1000, allDay: false, filedBy: "owner", text: "Call the landlord" },
        { id: "d2", status: "done", dueAt: 2000, allDay: false, filedBy: "owner", text: "Done one" },
        { id: "d3", status: "open", dueAt: null, allDay: false, filedBy: "muse", text: "No time" },
        { id: "d4", status: "open", dueAt: 3000, allDay: true, filedBy: "muse", text: "All day" },
      ],
    });
    expect(seen).toEqual([{ needs: 2, dueToday: 1, jobsRoomId: "room-jobs", due: [{ id: "d1", dueAt: 1000, filedBy: "owner", text: "Call the landlord" }] }]);
  });
  it("keeps the approval rows today:get returns (MAC13), dropping a row it cannot read; an older server sends none", () => {
    const { alerts, updates } = harness();
    const seen: Array<{ approvals?: unknown }> = [];
    alerts.watchFeed("2026-12-09", (f) => seen.push(f));
    const page = { needs: { count: 3 }, dueOpenCount: 0, desks: [], due: [] };
    updates[0]!.cb({
      ...page,
      needs: {
        count: 3,
        approvals: [
          { id: "a1", roomId: "room-health", agent: "muse", title: "Muse wants to post as you.", createdAt: 5 },
          { id: "a2", roomId: 7, agent: "duet", title: "Bad room" },
          { id: "a3", roomId: "room-wealth", agent: "host", title: "Host wants to ping Dots.", createdAt: 6, later: true },
        ],
      },
    });
    expect(seen[0]!.approvals).toEqual([
      { id: "a1", roomId: "room-health", agent: "muse", title: "Muse wants to post as you." },
      { id: "a3", roomId: "room-wealth", agent: "host", title: "Host wants to ping Dots." },
    ]);
    updates[0]!.cb(page);
    expect(seen[1]).not.toHaveProperty("approvals");
    updates[0]!.cb({ ...page, needs: { count: 1, approvals: "nonsense" } });
    expect(seen[2]).toMatchObject({ needs: 1 });
    expect(seen[2]).not.toHaveProperty("approvals");
  });
  it("ignores an answer it cannot read", () => {
    const { alerts, updates } = harness();
    const seen: unknown[] = [];
    alerts.watchFeed("2026-12-09", (f) => seen.push(f));
    updates[0]!.cb({ nonsense: true });
    updates[0]!.cb(null);
    expect(seen).toEqual([]);
  });
  it("getSettings reads push:quietHours and push:status", async () => {
    const { alerts, calls } = harness((name) =>
      name === "push:quietHours" ? { startMin: 1320, endMin: 420, isDefault: true } : { subscribed: false, previews: true },
    );
    expect(await alerts.getSettings()).toEqual({ quietHours: { startMin: 1320, endMin: 420, isDefault: true }, previews: true });
    expect(calls.map((c) => c.name).sort()).toEqual(["push:quietHours", "push:status"]);
  });
  it("setQuietHours sends the minutes, or null to restore the default", async () => {
    const { alerts, calls } = harness((_n, a) => (a.quietHours === null ? { startMin: 1320, endMin: 420, isDefault: true } : { startMin: 60, endMin: 120, isDefault: false }));
    expect(await alerts.setQuietHours({ startMin: 60, endMin: 120 })).toEqual({ startMin: 60, endMin: 120, isDefault: false });
    expect(await alerts.setQuietHours(null)).toEqual({ startMin: 1320, endMin: 420, isDefault: true });
    expect(calls).toEqual([
      { name: "push:setQuietHours", args: { sessionToken: "t", quietHours: { startMin: 60, endMin: 120 } } },
      { name: "push:setQuietHours", args: { sessionToken: "t", quietHours: null } },
    ]);
  });
  it("setPreviews sends the boolean and returns the server's value", async () => {
    const { alerts, calls } = harness((_n, a) => ({ subscribed: false, previews: a.previews }));
    expect(await alerts.setPreviews(true)).toBe(true);
    expect(calls).toEqual([{ name: "push:setPreviews", args: { sessionToken: "t", previews: true } }]);
  });
  it("a refused write reads as the server's sentence", async () => {
    const { alerts } = harness(() => {
      throw Object.assign(new Error("x"), { data: { code: "VALIDATION_ERROR", message: "Quiet hours are whole minutes from 0 to 1439." } });
    });
    await expect(alerts.setQuietHours({ startMin: -1, endMin: 5 })).rejects.toThrow("Quiet hours are whole minutes from 0 to 1439.");
  });
});
