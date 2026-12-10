// Ownership: Live Connections calls (session only, never a room; key sent once; refusals keep the server's sentence and
// code but no cause; argument key names dropped; trust sends the hashes) and the device calendar (what is sent, how
// often, and nothing once the switch is off).
import { DEVICE_CALENDAR_MAX_EVENTS, DEVICE_CALENDAR_MAX_TITLE_CHARS, getNewYorkTimeParts, validateDeviceCalendarEvents } from "@parley/core";
import { calendarAccess, readDeviceEvents } from "../lib/deviceCalendar";
import { createLiveConnections } from "../data/connections/live";
import {
  CALENDAR_SEND_EVERY_MS,
  CLOCK_SLACK_MS,
  clearSharedCalendar,
  msUntilNextBriefLead,
  resetCalendarPrefForTests,
  setCalendarPref,
  syncDeviceCalendar,
  toCalendarContext,
} from "../data/connections/deviceCalendar";
import type { ConnectionsBackend } from "../data/connections/types";

jest.mock("../data/convexApi", () => {
  const names = (o: Record<string, string[]>) => Object.fromEntries(Object.entries(o).map(([m, fns]) => [m, Object.fromEntries(fns.map((f) => [f, `${m}.${f}`]))]));
  return {
    api: names({
      connections: ["list", "listToolCalls", "add", "startOAuth", "refreshTools", "setMode", "setToolMode", "trustReadTools", "remove", "setAgentAccess"],
      today: ["setDeviceCalendarContext"],
    }),
  };
});
jest.mock("../lib/storage", () => ({ readItem: jest.fn(async () => null), writeItem: jest.fn(async () => undefined), deleteItem: jest.fn(async () => undefined) }));
jest.mock("../lib/deviceCalendar", () => ({
  calendarAccess: jest.fn(async () => "granted"),
  requestCalendarAccess: jest.fn(async () => "granted"),
  readDeviceEvents: jest.fn(async () => []),
}));

const KEY = "sk_live_SENTINEL_77";
type Call = { kind: string; ref: string; args: Record<string, unknown> };

function fakeClient(answers: Record<string, unknown> = {}, fail: Record<string, unknown> = {}) {
  const calls: Call[] = [];
  const run = (kind: string) => async (ref: unknown, args: Record<string, unknown>) => {
    calls.push({ kind, ref: ref as string, args });
    if (fail[ref as string]) throw fail[ref as string];
    return answers[ref as string] ?? null;
  };
  return { client: { query: run("query"), mutation: run("mutation"), action: run("action") } as never, calls };
}

describe("live connections", () => {
  it("every call carries the session and never a room id", async () => {
    const { client, calls } = fakeClient({
      "connections.list": { keyConfigured: true, statusNote: null, agentsCanUseConnections: false, maxConnectors: 3, presets: [], connectors: [] },
      "connections.listToolCalls": [],
      "connections.add": { connectorId: "c1", status: "active", toolCount: 0, lastError: null },
      "connections.startOAuth": { authorizeUrl: null, expiresAt: null, signInHost: "a.example", crossOrigin: true, needsConfirmation: true },
      "connections.refreshTools": { status: "active", toolCount: 0, lastError: null },
      "connections.trustReadTools": { trusted: [] },
    });
    const b = createLiveConnections(client, "tok_session");
    await b.list();
    await b.listToolCalls();
    await b.add({ name: "N", url: "https://n.example.com/mcp", authKind: "none" });
    await b.startSignIn("c1", {});
    await b.refreshTools("c1");
    await b.setMode("c1", "ask");
    await b.setToolMode("c1", "t", "auto");
    await b.trustTools("c1", [{ name: "t", contentHash: "h1" }]);
    await b.remove("c1");
    await b.setAgentAccess(true);
    await b.setDeviceCalendar([]);
    expect(calls).toHaveLength(11);
    for (const c of calls) {
      expect(c.args.sessionToken).toBe("tok_session");
      expect(c.args).not.toHaveProperty("roomId");
    }
  });

  it("the key is sent exactly once, and a refusal that quotes it keeps neither the key nor a cause", async () => {
    const quoting = Object.assign(new Error(`fetch failed for ${KEY}`), { data: { code: "VALIDATION_ERROR", message: "That token doesn't look valid" } });
    const { client, calls } = fakeClient({}, { "connections.add": quoting });
    const b = createLiveConnections(client, "tok");
    const err = (await b.add({ name: "N", url: "https://n.example.com/mcp", authKind: "bearer", bearerToken: KEY }).catch((e: unknown) => e)) as Error & { code?: string };
    expect(calls.filter((c) => JSON.stringify(c.args).includes(KEY))).toHaveLength(1);
    expect(err.message).toBe("That token doesn't look valid");
    expect(err.code).toBe("VALIDATION_ERROR");
    expect(err.cause).toBeUndefined();
    expect(JSON.stringify({ m: err.message, s: err.stack?.split("\n")[0] })).not.toContain(KEY);
  });

  it("an unstructured error becomes a fixed sentence", async () => {
    const { client } = fakeClient({}, { "connections.startOAuth": new Error(`boom ${KEY}`) });
    const err = (await createLiveConnections(client, "tok")
      .startSignIn("c1", { clientSecret: KEY })
      .catch((e: unknown) => e)) as Error;
    expect(err.message).toBe("Couldn't start the sign-in.");
    expect(err.cause).toBeUndefined();
  });

  it("OAUTH_CLIENT_REQUIRED keeps its code", async () => {
    const { client } = fakeClient({}, { "connections.startOAuth": { data: { code: "OAUTH_CLIENT_REQUIRED", message: "Add its client ID." } } });
    const err = (await createLiveConnections(client, "tok")
      .startSignIn("c1", {})
      .catch((e: unknown) => e)) as { code: string };
    expect(err.code).toBe("OAUTH_CLIENT_REQUIRED");
  });

  it("cross-site confirm is only sent when asked for, with the same client details", async () => {
    const { client, calls } = fakeClient({ "connections.startOAuth": { authorizeUrl: null, expiresAt: null, signInHost: "a", crossOrigin: true, needsConfirmation: true } });
    const b = createLiveConnections(client, "tok");
    await b.startSignIn("c1", { clientId: "cid" });
    await b.startSignIn("c1", { clientId: "cid", confirmCrossOrigin: true });
    expect(calls[0]!.args).not.toHaveProperty("confirmCrossOrigin");
    expect(calls[1]!.args).toMatchObject({ clientId: "cid", confirmCrossOrigin: true });
  });

  it("activity rows lose their argument key names; trust sends expectedHashes and reports refusals", async () => {
    const { client, calls } = fakeClient({
      "connections.listToolCalls": [{ id: "r1", ts: 1, connectorId: "c1", connectorName: "N", actor: "host", tool: "t", mode: "read", status: "approved", durationMs: 3, argKeys: ["secret_field"], roomId: null, runId: null, actionId: "a1" }],
      "connections.trustReadTools": { trusted: ["a"], refused: [{ tool: "b", code: "TOOL_CHANGED", message: "b changed since you looked at it, so it was not trusted. Review it again." }] },
    });
    const b = createLiveConnections(client, "tok");
    const rows = await b.listToolCalls();
    expect(JSON.stringify(rows)).not.toContain("secret_field");
    expect(rows[0]!.status).toBe("approved");
    const r = await b.trustTools("c1", [
      { name: "a", contentHash: "ha" },
      { name: "b", contentHash: "hb" },
    ]);
    expect(calls.at(-1)!.args).toMatchObject({ tools: ["a", "b"], expectedHashes: [{ tool: "a", contentHash: "ha" }, { tool: "b", contentHash: "hb" }] });
    expect(r).toEqual({ trusted: ["a"], refused: [{ tool: "b", message: "b changed since you looked at it, so it was not trusted. Review it again." }] });
  });
});

describe("device calendar", () => {
  const now = Date.parse("2026-12-08T15:00:00Z");
  const h = 3_600_000;

  it("sends only the four fields, inside now..+48 h, sorted, at most 30, and the server accepts it", () => {
    const raw = [
      { title: "  Dentist  ", startAt: now + 3 * h, endAt: now + 4 * h, allDay: false, notes: "secret", location: "x" } as never,
      { title: "", startAt: now + h, endAt: now + 2 * h, allDay: false },
      { title: "x".repeat(300), startAt: now + 5 * h, endAt: now + 6 * h, allDay: false },
      { title: "Past", startAt: now - 5 * h, endAt: now - 4 * h, allDay: false },
      { title: "Far", startAt: now + 49 * h, endAt: now + 50 * h, allDay: false },
      { title: "Backwards", startAt: now + 7 * h, endAt: now + 6 * h, allDay: true },
      ...Array.from({ length: 40 }, (_, i) => ({ title: `E${i}`, startAt: now + 10 * h + i * 60_000, endAt: now + 11 * h, allDay: false })),
    ];
    const out = toCalendarContext(raw, now);
    expect(out).toHaveLength(DEVICE_CALENDAR_MAX_EVENTS);
    for (const e of out) expect(Object.keys(e).sort()).toEqual(["allDay", "endAt", "startAt", "title"]);
    expect(out[0]!.title).toBe("(untitled)");
    expect(out[1]!.title).toBe("Dentist");
    expect(out[2]!.title).toHaveLength(120);
    expect(out.some((e) => e.title === "Past" || e.title === "Far")).toBe(false);
    expect(out.find((e) => e.title === "Backwards")!.endAt).toBe(now + 7 * h);
    expect(validateDeviceCalendarEvents(out, now).ok).toBe(true);
  });

  it("an event near the +48 h edge is left out, so a phone clock a little ahead can't sink the batch", () => {
    const edge = now + 48 * h;
    const out = toCalendarContext(
      [
        { title: "Safe", startAt: edge - CLOCK_SLACK_MS - 60_000, endAt: edge, allDay: false },
        { title: "Edge", startAt: edge - 60_000, endAt: edge + h, allDay: false },
      ],
      now,
    );
    expect(out.map((e) => e.title)).toEqual(["Safe"]);
    // Even if the server's clock is five minutes behind the phone's, what is sent is accepted.
    expect(validateDeviceCalendarEvents(out, now - CLOCK_SLACK_MS).ok).toBe(true);
  });

  it("cutting a long title never leaves half an emoji", () => {
    const title = `${"a".repeat(DEVICE_CALENDAR_MAX_TITLE_CHARS - 1)}\u{1F600}tail`;
    const [e] = toCalendarContext([{ title, startAt: now + h, endAt: now + 2 * h, allDay: false }], now);
    expect(e!.title).toBe("a".repeat(DEVICE_CALENDAR_MAX_TITLE_CHARS - 1));
    expect(/[\uD800-\uDFFF]/.test(e!.title)).toBe(false);
  });

  it("the next pre-brief send lands at 05:50 or 21:50 New York time", () => {
    for (const t of [now, Date.parse("2026-12-09T03:10:00Z"), Date.parse("2026-07-01T09:49:30Z")]) {
      const p = getNewYorkTimeParts(t + msUntilNextBriefLead(t));
      expect([`${p.hour}:${p.minute}`]).toContainEqual(expect.stringMatching(/^(5:50|21:50)$/));
    }
  });

  describe("sync", () => {
    const backend = () => ({ mode: "live", setDeviceCalendar: jest.fn(async () => undefined) }) as unknown as ConnectionsBackend & { setDeviceCalendar: jest.Mock };
    beforeEach(() => {
      resetCalendarPrefForTests();
      (calendarAccess as jest.Mock).mockResolvedValue("granted");
      (readDeviceEvents as jest.Mock).mockResolvedValue([{ title: "Standup", startAt: now + h, endAt: now + 2 * h, allDay: false }]);
    });

    it("sends nothing while the switch is off", async () => {
      const b = backend();
      expect(await syncDeviceCalendar(b, now)).toBe(false);
      expect(readDeviceEvents).not.toHaveBeenCalledWith(now, expect.anything());
      expect(b.setDeviceCalendar).not.toHaveBeenCalled();
    });

    it("sends on, at most every 30 minutes unless forced, and stops when turned off", async () => {
      const b = backend();
      setCalendarPref(true);
      expect(await syncDeviceCalendar(b, now)).toBe(true);
      expect(b.setDeviceCalendar).toHaveBeenCalledWith([{ title: "Standup", startAt: now + h, endAt: now + 2 * h, allDay: false }]);
      expect(await syncDeviceCalendar(b, now + CALENDAR_SEND_EVERY_MS - 1)).toBe(false);
      expect(await syncDeviceCalendar(b, now + 60_000, true)).toBe(true);
      expect(await syncDeviceCalendar(b, now + 2 * CALENDAR_SEND_EVERY_MS)).toBe(true);
      setCalendarPref(false);
      expect(await syncDeviceCalendar(b, now + 5 * CALENDAR_SEND_EVERY_MS, true)).toBe(false);
      expect(b.setDeviceCalendar).toHaveBeenCalledTimes(3);
    });

    it("without calendar access nothing is read or sent", async () => {
      const b = backend();
      setCalendarPref(true);
      (calendarAccess as jest.Mock).mockResolvedValue("denied");
      expect(await syncDeviceCalendar(b, now)).toBe(false);
      expect(b.setDeviceCalendar).not.toHaveBeenCalled();
    });

    it("a send asked for twice at once is one send (turning it on, then the sender)", async () => {
      const b = backend();
      setCalendarPref(true);
      const [a, c] = await Promise.all([syncDeviceCalendar(b, now, true), syncDeviceCalendar(b, now, true)]);
      expect([a, c]).toEqual([true, true]);
      expect(b.setDeviceCalendar).toHaveBeenCalledTimes(1);
      // Once it has settled, the next forced send is its own.
      expect(await syncDeviceCalendar(b, now + 60_000, true)).toBe(true);
      expect(b.setDeviceCalendar).toHaveBeenCalledTimes(2);
    });

    it("clearing replaces the server's copy with an empty one, only for the live backend, and never throws", async () => {
      const b = backend();
      expect(await clearSharedCalendar(b)).toBe(true);
      expect(b.setDeviceCalendar).toHaveBeenCalledWith([]);
      expect(await clearSharedCalendar({ ...b, mode: "demo" } as ConnectionsBackend)).toBe(false);
      expect(await clearSharedCalendar(null)).toBe(false);
      b.setDeviceCalendar.mockRejectedValueOnce(new Error("revoked"));
      expect(await clearSharedCalendar(b)).toBe(false);
      b.setDeviceCalendar.mockImplementationOnce(() => new Promise(() => undefined));
      expect(await clearSharedCalendar(b, 20)).toBe(false);
    });

    it("the demo never sends", async () => {
      setCalendarPref(true);
      const b = { ...backend(), mode: "demo" } as ConnectionsBackend & { setDeviceCalendar: jest.Mock };
      expect(await syncDeviceCalendar(b, now)).toBe(false);
    });
  });
});
