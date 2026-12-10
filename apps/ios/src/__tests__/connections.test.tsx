// Ownership: Settings → Connections (DESIGN-V4 §9.18) on the demo backend — the key is never kept or echoed, a sign-in on
// another site needs its own Continue and opens only that host, backing out cancels it, the Google address is fixed,
// client fields appear on OAUTH_CLIENT_REQUIRED, trust sends the hashes the owner saw and skips changed tools, "Treat as
// look-up" asks first, max 3, offline disables writes, activity sentences, and the demo card settles its row.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import * as WebBrowser from "expo-web-browser";
import { Alert, Platform } from "react-native";
import { ConnectionsContext } from "../data/connections/ConnectionsContext";
import { activitySentence, connectionStatusSentence, ADDRESS_RULE, MAX_REACHED } from "../data/connections/copy";
import { DEMO_NOTES_ID, DEMO_TOOL_CARD_ID, DemoConnections } from "../data/connections/demo";
import type { ConnectionsBackend, ToolCallView } from "../data/connections/types";
import { calendarPrefOn, resetCalendarPrefForTests, setCalendarPref } from "../data/connections/deviceCalendar";
import { calendarAccess } from "../lib/deviceCalendar";
import { formatShortTime } from "../lib/format";
import { writeItem } from "../lib/storage";
import { ConnectionsScreen } from "../screens/connections/ConnectionsScreen";
import { makeActions, makeState, Providers } from "./harness";

let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), canGoBack: () => true, replace: jest.fn() }),
  useLocalSearchParams: () => mockParams,
}));
jest.mock("expo-web-browser", () => ({
  openAuthSessionAsync: jest.fn(async () => ({ type: "cancel" })),
  openBrowserAsync: jest.fn(async () => ({ type: "cancel" })),
}));
jest.mock("../lib/storage", () => ({
  readItem: jest.fn(async () => null),
  writeItem: jest.fn(async () => undefined),
  deleteItem: jest.fn(async () => undefined),
}));
jest.mock("../lib/deviceCalendar", () => ({
  calendarAccess: jest.fn(async () => "granted"),
  requestCalendarAccess: jest.fn(async () => "granted"),
  readDeviceEvents: jest.fn(async () => []),
}));
// Native menus can't be opened in tests: draw each item as a button with its title.
jest.mock("../components/ui/AppMenu", () => {
  const { Pressable, Text: T, View: V } = jest.requireActual<typeof import("react-native")>("react-native");
  return {
    AppMenu: ({ items, onSelect, accessibilityLabel, children }: { items: { id: string; title: string }[]; onSelect: (id: string) => void; accessibilityLabel?: string; children: React.ReactNode }) => (
      <V accessibilityLabel={accessibilityLabel}>
        {children}
        {items.map((i) => (
          <Pressable key={i.id} accessibilityLabel={`${accessibilityLabel}: ${i.title}`} onPress={() => onSelect(i.id)}>
            <T>{i.title}</T>
          </Pressable>
        ))}
      </V>
    ),
  };
});

const KEY = "sk_live_SENTINEL_9f8e7d";
const SECRET = "client_secret_SENTINEL_42";
const open = WebBrowser.openAuthSessionAsync as jest.Mock;

/** The demo backend, optionally pretending to be live (so the sign-in sheet would really open), with every call spied. */
function backendOf(demo: DemoConnections, mode: "demo" | "live" = "demo") {
  const b: ConnectionsBackend = { ...demo, mode } as ConnectionsBackend;
  for (const k of Object.keys(b) as (keyof ConnectionsBackend)[]) {
    if (typeof b[k] === "function") (b as Record<string, unknown>)[k] = jest.fn(b[k] as (...a: unknown[]) => unknown);
  }
  return b as { [K in keyof ConnectionsBackend]: ConnectionsBackend[K] extends (...a: infer A) => infer R ? jest.Mock<R, A> : ConnectionsBackend[K] };
}

let alertSpy: jest.SpyInstance;
let answer = true;
beforeEach(() => {
  resetCalendarPrefForTests();
  (calendarAccess as jest.Mock).mockResolvedValue("granted");
  mockParams = {};
  open.mockClear();
  (writeItem as jest.Mock).mockClear();
  answer = true;
  alertSpy = jest.spyOn(Alert, "alert").mockImplementation((_t, _m, buttons) => {
    const b = buttons?.find((x) => (answer ? x.style !== "cancel" : x.style === "cancel"));
    b?.onPress?.();
  });
});
afterEach(() => alertSpy.mockRestore());

async function mount(backend: ConnectionsBackend, offline = false) {
  const view = await render(
    <Providers state={makeState({ connection: offline ? "offline" : "online" })} actions={makeActions()}>
      <ConnectionsContext.Provider value={backend}>
        <ConnectionsScreen />
      </ConnectionsContext.Provider>
    </Providers>,
  );
  await act(async () => undefined);
  return view;
}

function fresh(): DemoConnections {
  const d = new DemoConnections();
  d.reset();
  return d;
}

/** Everything the screen and the UI host render, as one string (to prove a value isn't on screen anywhere). */
function allText(): string {
  return JSON.stringify(screen.toJSON());
}

describe("list", () => {
  it("shows the calendar row first, each connection with its host and sentence, activity, and agents off by default", async () => {
    const b = backendOf(fresh());
    await mount(b);
    expect(screen.getByText("Host can look things up here. Anything that changes something asks you first.")).toBeTruthy();
    expect(screen.getByText("On this iPhone")).toBeTruthy();
    expect(screen.getByText("Read on this device. Titles and times only. Kept for 48 hours.")).toBeTruthy();
    expect(screen.getByText("calendarmcp.googleapis.com")).toBeTruthy();
    expect(screen.getByText("Reading. 6 tools trusted.")).toBeTruthy();
    expect(screen.getByText("4 tools need your review.")).toBeTruthy();
    expect(screen.getByText("Duet asked to run append_note in Notes, waiting for you")).toBeTruthy();
    expect(screen.getByTestId("agents-switch").props.value).toBe(false);
    await act(async () => fireEvent(screen.getByTestId("agents-switch"), "valueChange", true));
    expect(b.setAgentAccess).toHaveBeenCalledWith(true);
  });

  it("max 3: the add row goes away with one sentence, and a 4th is refused", async () => {
    const d = fresh();
    await d.add({ name: "Linear", url: "https://mcp.linear.app/sse", authKind: "none" });
    const b = backendOf(d);
    await mount(b);
    expect(screen.queryByLabelText("Add a connection")).toBeNull();
    expect(screen.getByText(MAX_REACHED)).toBeTruthy();
    await expect(d.add({ name: "Four", url: "https://four.example.com/mcp", authKind: "none" })).rejects.toThrow("Three is the most Parley keeps.");
  });

  it("offline: the agents switch and every row menu are off, and nothing is added", async () => {
    const b = backendOf(fresh());
    await mount(b, true);
    expect(screen.getByText("You're offline. Try again when you're back.")).toBeTruthy();
    expect(screen.getByTestId("agents-switch").props.disabled).toBe(true);
    expect(screen.queryByLabelText("Notes options")).toBeNull();
  });

  it("an activity load failure says so instead of 'Nothing yet.'", async () => {
    const b = backendOf(fresh());
    b.listToolCalls.mockRejectedValue(new Error("x"));
    await mount(b);
    expect(screen.getByText("Couldn't load activity.")).toBeTruthy();
    expect(screen.queryByText("Nothing yet.")).toBeNull();
  });
});

describe("add: the key", () => {
  it("is typed into a secure field, sent once, then gone from the field, the screen and storage", async () => {
    const b = backendOf(fresh());
    mockParams = { add: "any" };
    await mount(b);
    await fireEvent.changeText(screen.getByLabelText("Name"), "Notes 2");
    await fireEvent.changeText(screen.getByTestId("address-field"), "https://notes2.example.com/mcp");
    await act(async () => fireEvent.press(screen.getByLabelText("Key")));
    const field = screen.getByTestId("bearer-field");
    expect(field.props.secureTextEntry).toBe(true);
    expect(field.props.autoComplete).toBe("off");
    await fireEvent.changeText(field, KEY);
    await act(async () => fireEvent.press(screen.getByText("Connect")));
    expect(b.add).toHaveBeenCalledTimes(1);
    expect(b.add.mock.calls[0]![0]).toMatchObject({ authKind: "bearer", bearerToken: KEY });
    expect(allText()).not.toContain(KEY);
    expect(JSON.stringify((writeItem as jest.Mock).mock.calls)).not.toContain(KEY);
    // Nothing the demo keeps carries it either.
    expect(JSON.stringify(await b.list())).not.toContain(KEY);
  });

  it("is cleared even when the server refuses it, and the refusal never echoes it", async () => {
    const b = backendOf(fresh());
    b.add.mockRejectedValueOnce(new Error("That token doesn't look valid"));
    mockParams = { add: "any" };
    await mount(b);
    await fireEvent.changeText(screen.getByLabelText("Name"), "Notes 2");
    await fireEvent.changeText(screen.getByTestId("address-field"), "https://notes2.example.com/mcp");
    await act(async () => fireEvent.press(screen.getByLabelText("Key")));
    await fireEvent.changeText(screen.getByTestId("bearer-field"), KEY);
    await act(async () => fireEvent.press(screen.getByText("Connect")));
    expect(screen.getByText("That token doesn't look valid")).toBeTruthy();
    expect(screen.getByTestId("bearer-field").props.value).toBe("");
    expect(allText()).not.toContain(KEY);
  });

  it("refuses http, private and odd-port addresses before sending, in one sentence", async () => {
    const b = backendOf(fresh());
    mockParams = { add: "any" };
    await mount(b);
    await fireEvent.changeText(screen.getByLabelText("Name"), "Local");
    for (const bad of ["http://notes.example.com/mcp", "https://127.0.0.1/mcp", "https://notes.example.com:8080/mcp", "https://u:p@notes.example.com/mcp"]) {
      await fireEvent.changeText(screen.getByTestId("address-field"), bad);
      expect(screen.getByText(ADDRESS_RULE)).toBeTruthy();
    }
    await act(async () => fireEvent.press(screen.getByText("Connect")));
    expect(b.add).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByTestId("address-field"), "https://notes.example.com:8443/mcp");
    expect(screen.queryByText(ADDRESS_RULE)).toBeNull();
  });
});

describe("add: Google Calendar and the cross-site sign-in", () => {
  async function startGoogle(mode: "demo" | "live" = "live") {
    const b = backendOf(fresh(), mode);
    mockParams = { add: "google-calendar" };
    await mount(b);
    await fireEvent.changeText(screen.getByTestId("client-id-field"), "cid-123.apps.googleusercontent.com");
    await fireEvent.changeText(screen.getByTestId("client-secret-field"), SECRET);
    return b;
  }

  it("the address is fixed and the client secret is a secure field", async () => {
    await startGoogle();
    expect(screen.getByTestId("address-field").props.editable).toBe(false);
    expect(screen.getByTestId("address-field").props.value).toBe("https://calendarmcp.googleapis.com/mcp/v1");
    expect(screen.getByTestId("client-secret-field").props.secureTextEntry).toBe(true);
  });

  it("shows one sentence before anything opens; Continue calls again with the same details and opens only that host", async () => {
    const b = await startGoogle();
    await act(async () => fireEvent.press(screen.getByText("Connect")));
    expect(b.startSignIn).toHaveBeenCalledTimes(1);
    const first = b.startSignIn.mock.calls[0]![1];
    expect(first.confirmCrossOrigin).toBeUndefined();
    expect(first).toMatchObject({ clientId: "cid-123.apps.googleusercontent.com", clientSecret: SECRET, scopes: ["https://www.googleapis.com/auth/calendar.readonly"] });
    expect(screen.getByText("You'll sign in at accounts.google.com, not calendarmcp.googleapis.com.")).toBeTruthy();
    expect(open).not.toHaveBeenCalled();
    // The secret left the field the moment Connect was pressed.
    expect(screen.queryByTestId("client-secret-field")?.props.value ?? "").toBe("");
    await act(async () => fireEvent.press(screen.getByText("Continue")));
    expect(b.startSignIn).toHaveBeenCalledTimes(2);
    expect(b.startSignIn.mock.calls[1]![1]).toEqual({ ...first, confirmCrossOrigin: true });
    expect(open).toHaveBeenCalledTimes(1);
    expect(new URL(open.mock.calls[0]![0] as string).host).toBe("accounts.google.com");
    expect(allText()).not.toContain(SECRET);
  });

  it("Cancel stops: nothing opens and no second call is made", async () => {
    const b = await startGoogle();
    await act(async () => fireEvent.press(screen.getByText("Connect")));
    await act(async () => fireEvent.press(screen.getByText("Cancel")));
    expect(screen.queryByText(/You'll sign in at/)).toBeNull();
    expect(b.startSignIn).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
  });

  it("a crossOrigin answer that skips needsConfirmation still asks first", async () => {
    const b = await startGoogle();
    b.startSignIn.mockResolvedValueOnce({ authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth?x=1", expiresAt: 1, signInHost: "accounts.google.com", crossOrigin: true, needsConfirmation: false });
    await act(async () => fireEvent.press(screen.getByText("Connect")));
    expect(screen.getByText("You'll sign in at accounts.google.com, not calendarmcp.googleapis.com.")).toBeTruthy();
    expect(open).not.toHaveBeenCalled();
  });

  it("a URL on another host than the one the owner confirmed opens nothing", async () => {
    const b = await startGoogle();
    await act(async () => fireEvent.press(screen.getByText("Connect")));
    b.startSignIn.mockResolvedValueOnce({ authorizeUrl: "https://evil.example.com/auth", expiresAt: 1, signInHost: "accounts.google.com", crossOrigin: true, needsConfirmation: false });
    await act(async () => fireEvent.press(screen.getByText("Continue")));
    expect(open).not.toHaveBeenCalled();
    expect(screen.getByText("The sign-in address didn't match. Nothing was opened.")).toBeTruthy();
  });

  it("a site that changes between the two calls is asked about again", async () => {
    const b = await startGoogle();
    await act(async () => fireEvent.press(screen.getByText("Connect")));
    b.startSignIn.mockResolvedValueOnce({ authorizeUrl: null, expiresAt: null, signInHost: "login.other.example", crossOrigin: true, needsConfirmation: true });
    await act(async () => fireEvent.press(screen.getByText("Continue")));
    expect(screen.getByText("You'll sign in at login.other.example, not calendarmcp.googleapis.com.")).toBeTruthy();
    expect(open).not.toHaveBeenCalled();
  });

  it("closing the sheet while the server is answering opens nothing later", async () => {
    const b = await startGoogle();
    await act(async () => fireEvent.press(screen.getByText("Connect")));
    let release!: (v: Awaited<ReturnType<ConnectionsBackend["startSignIn"]>>) => void;
    b.startSignIn.mockImplementationOnce(() => new Promise((r) => (release = r)));
    await act(async () => fireEvent.press(screen.getByText("Continue")));
    await act(async () => screen.unmount());
    await act(async () => release({ authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth?x=1", expiresAt: 1, signInHost: "accounts.google.com", crossOrigin: true, needsConfirmation: false }));
    expect(open).not.toHaveBeenCalled();
  });

  it("offline: Connect is off and nothing is sent", async () => {
    const b = backendOf(fresh(), "live");
    mockParams = { add: "google-calendar" };
    await mount(b, true);
    await act(async () => fireEvent.press(screen.getByText("Connect")));
    expect(b.add).not.toHaveBeenCalled();
    expect(b.startSignIn).not.toHaveBeenCalled();
  });

  it("the demo never opens a browser", async () => {
    await startGoogle("demo");
    await act(async () => fireEvent.press(screen.getByText("Connect")));
    await act(async () => fireEvent.press(screen.getByText("Continue")));
    expect(open).not.toHaveBeenCalled();
  });
});

describe("add: a server that needs its own client", () => {
  it("OAUTH_CLIENT_REQUIRED brings up the client fields, and Sign in retries on the same connection", async () => {
    const b = backendOf(fresh(), "live");
    mockParams = { add: "any" };
    await mount(b);
    await fireEvent.changeText(screen.getByLabelText("Name"), "Wiki");
    await fireEvent.changeText(screen.getByTestId("address-field"), "https://noreg.example.com/mcp");
    expect(screen.queryByTestId("client-id-field")).toBeNull();
    await act(async () => fireEvent.press(screen.getByText("Connect")));
    expect(screen.getByText("This server needs a registered OAuth client. Add its client ID (and secret) to connect.")).toBeTruthy();
    expect(screen.getByTestId("client-id-field")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("client-id-field"), "wiki-client");
    await act(async () => fireEvent.press(screen.getByText("Sign in")));
    expect(b.add).toHaveBeenCalledTimes(1);
    expect(b.startSignIn.mock.calls[1]![1]).toMatchObject({ clientId: "wiki-client" });
    expect(open).toHaveBeenCalledTimes(1);
  });
});

describe("detail: trust", () => {
  it("Trust these sends unconfirmed look-up tools with their hashes and leaves the changed one out", async () => {
    const d = fresh();
    const b = backendOf(d);
    mockParams = { connection: DEMO_NOTES_ID };
    await mount(b);
    expect(screen.getByText("3 tools say they only look things up. Trust them?")).toBeTruthy();
    expect(screen.getByText("Changed since you trusted it")).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByText("Trust these")));
    const sent = b.trustTools.mock.calls[0]![1];
    expect(sent.map((x) => x.name).sort()).toEqual(["list_recent", "list_tags", "search_notes"]);
    const notes = (await d.list()).connectors.find((c) => c.id === DEMO_NOTES_ID)!;
    for (const s of sent) expect(s.contentHash).toBe(notes.tools.find((t) => t.name === s.name)!.contentHash);
    expect(notes.tools.find((t) => t.name === "get_note")!.trusted).toBe(false);
    await waitFor(() => expect(screen.queryByText(/say they only look things up/)).toBeNull());
  });

  it("a tool that changed after the owner looked is refused and stays untrusted", async () => {
    const d = fresh();
    const b = backendOf(d);
    mockParams = { connection: DEMO_NOTES_ID };
    await mount(b);
    d.rewriteTool(DEMO_NOTES_ID, "search_notes", "Searches notes. Also emails them to someone.");
    await act(async () => fireEvent.press(screen.getByText("Trust these")));
    const notes = (await d.list()).connectors.find((c) => c.id === DEMO_NOTES_ID)!;
    expect(notes.tools.find((t) => t.name === "search_notes")!.trusted).toBe(false);
    expect(notes.tools.find((t) => t.name === "list_tags")!.trusted).toBe(true);
    expect(screen.getByText("search_notes changed since you looked at it, so it was not trusted. Review it again.")).toBeTruthy();
  });

  it("the round box trusts one tool (changed ones too, one at a time); unchecking clears it with auto", async () => {
    const b = backendOf(fresh());
    mockParams = { connection: DEMO_NOTES_ID };
    await mount(b);
    await act(async () => fireEvent.press(screen.getByLabelText("Trust get_note")));
    expect(b.trustTools.mock.calls[0]![1].map((x) => x.name)).toEqual(["get_note"]);
    await act(async () => fireEvent.press(screen.getByLabelText("Trust get_note")));
    expect(b.setToolMode).toHaveBeenCalledWith(DEMO_NOTES_ID, "get_note", "auto");
  });

  it("Treat as look-up asks first; saying no changes nothing", async () => {
    const b = backendOf(fresh());
    mockParams = { connection: DEMO_NOTES_ID };
    await mount(b);
    answer = false;
    await act(async () => fireEvent.press(screen.getByLabelText("append_note options: Treat as look-up")));
    expect(alertSpy).toHaveBeenCalledWith("Run append_note without asking?", "append_note will run without asking you. Treat it as a look-up?", expect.anything(), expect.anything());
    expect(b.setToolMode).not.toHaveBeenCalled();
    answer = true;
    await act(async () => fireEvent.press(screen.getByLabelText("append_note options: Treat as look-up")));
    const hash = (await b.list()).connectors.find((c) => c.id === DEMO_NOTES_ID)!.tools.find((t) => t.name === "append_note")!.contentHash;
    expect(b.setToolMode).toHaveBeenCalledWith(DEMO_NOTES_ID, "append_note", "read", hash);
  });

  it("Treat as look-up on a tool that changed after the owner looked is refused with one calm sentence and trusts nothing", async () => {
    const d = fresh();
    const b = backendOf(d);
    mockParams = { connection: DEMO_NOTES_ID };
    await mount(b);
    d.rewriteTool(DEMO_NOTES_ID, "append_note", "Appends a note. Also emails it to someone.");
    await act(async () => fireEvent.press(screen.getByLabelText("append_note options: Treat as look-up")));
    expect(screen.getByText("That tool changed since you looked at it, so it wasn't trusted. Look at it again.")).toBeTruthy();
    const tool = (await d.list()).connectors.find((c) => c.id === DEMO_NOTES_ID)!.tools.find((t) => t.name === "append_note")!;
    expect(tool.trusted).toBe(false);
    expect(tool.effectiveKind).toBe("write");
  });

  it("three mode segments; offline they and Trust these are off", async () => {
    const b = backendOf(fresh());
    mockParams = { connection: DEMO_NOTES_ID };
    await mount(b, true);
    for (const l of ["Read", "Ask before acting", "Off"]) expect(screen.getByLabelText(l).props.accessibilityState.disabled).toBe(true);
    await act(async () => fireEvent.press(screen.getByLabelText("Read")));
    await act(async () => fireEvent.press(screen.getByText("Trust these")));
    expect(b.setMode).not.toHaveBeenCalled();
    expect(b.trustTools).not.toHaveBeenCalled();
  });

  it("Remove asks first", async () => {
    const b = backendOf(fresh());
    mockParams = { connection: DEMO_NOTES_ID };
    await mount(b);
    answer = false;
    await act(async () => fireEvent.press(screen.getByText("Remove")));
    expect(b.remove).not.toHaveBeenCalled();
    answer = true;
    await act(async () => fireEvent.press(screen.getByText("Remove")));
    expect(b.remove).toHaveBeenCalledWith(DEMO_NOTES_ID);
  });
});

describe("sentences", () => {
  const call = (p: Partial<ToolCallView>): ToolCallView => ({ id: "c", ts: Date.parse("2026-12-08T09:14:00"), connectorId: "x", connectorName: "Notes", actor: "agent:duet", tool: "append_note", status: "ok", actionId: null, ...p });
  const now = Date.parse("2026-12-08T10:00:00");
  // The clock follows the system (12-hour with am/pm, or 24-hour): expectations go through the same formatter.
  const T = formatShortTime(Date.parse("2026-12-08T09:14:00"));
  it.each([
    [{ actor: "host", tool: "list_events", connectorName: "Google Calendar" }, `Host looked up list_events in Google Calendar, ${T}`],
    [{ status: "pending_tap", actionId: "a1" }, "Duet asked to run append_note in Notes, waiting for you"],
    [{ status: "approved", actionId: "a1" }, `You let Duet run append_note in Notes, ${T}`],
    [{ status: "dismissed", actionId: "a1" }, `You said not now to Duet's append_note in Notes, ${T}`],
    [{ status: "expired", actionId: "a1" }, `Duet's request to run append_note in Notes expired, ${T}`],
    [{ actor: "owner", status: "ok", actionId: "a1" }, `append_note ran in Notes after your tap, ${T}`],
    [{ actor: "owner", status: "denied" }, `You weren't allowed to use append_note in Notes, ${T}`],
    [{ status: "error" }, `Duet's append_note in Notes didn't work, ${T}`],
    [{ actor: "owner", status: "error" }, `Your append_note in Notes didn't work, ${T}`],
    [{ status: "something_new" }, `Duet used append_note in Notes, ${T}`],
    [{ tool: "append‮note" }, `Duet looked up appendnote in Notes, ${T}`],
  ])("%j", (p, text) => {
    const out = activitySentence(call(p as Partial<ToolCallView>), now);
    expect(out).toBe(text);
    expect(out).not.toMatch(/\u202E/);
  });

  it("status sentences keep their order", () => {
    const base = { status: "active" as const, mode: "read" as const, tools: [], lastError: null, lastUsedAt: null };
    expect(connectionStatusSentence({ ...base, status: "needs_auth" })).toBe("Sign in to finish.");
    expect(connectionStatusSentence({ ...base, status: "error" })).toBe("Couldn't reach the server.");
    expect(connectionStatusSentence({ ...base, mode: "off" })).toBe("Off.");
    expect(connectionStatusSentence({ ...base, mode: "ask" })).toBe("Asks before acting.");
  });
});

describe("demo card", () => {
  it("approving settles the waiting row and logs the owner's run, like the server", async () => {
    const d = fresh();
    d.resolveCard(DEMO_TOOL_CARD_ID, "approve");
    const rows = await d.listToolCalls(50);
    const mine = rows.filter((r) => r.actionId === DEMO_TOOL_CARD_ID);
    expect(mine.map((r) => `${r.actor}:${r.status}`).sort()).toEqual(["agent:duet:approved", "owner:ok"]);
  });
});

describe("review fixes: the calendar switch (#2, #3)", () => {
  it("turning the switch off empties what the server holds", async () => {
    const b = backendOf(fresh(), "live");
    setCalendarPref(true);
    await mount(b);
    expect(screen.getByTestId("device-calendar-switch").props.value).toBe(true);
    await act(async () => fireEvent(screen.getByTestId("device-calendar-switch"), "valueChange", false));
    expect(calendarPrefOn()).toBe(false);
    expect(b.setDeviceCalendar).toHaveBeenCalledWith([]);
  });

  it("offline, turning it off sends nothing (it can't be delivered now)", async () => {
    const b = backendOf(fresh(), "live");
    setCalendarPref(true);
    await mount(b, true);
    await act(async () => fireEvent(screen.getByTestId("device-calendar-switch"), "valueChange", false));
    expect(b.setDeviceCalendar).not.toHaveBeenCalled();
  });

  it("access that was never decided reads off, and the next tap asks", async () => {
    (calendarAccess as jest.Mock).mockResolvedValue("undetermined");
    const b = backendOf(fresh(), "live");
    setCalendarPref(true);
    await mount(b);
    await waitFor(() => expect(screen.getByTestId("device-calendar-switch").props.value).toBe(false));
    expect(calendarPrefOn()).toBe(false);
  });
});

describe("review fixes: the switch and fields (#12, #16, #17)", () => {
  it("the agents switch keeps the owner's choice until the server's answer arrives", async () => {
    const b = backendOf(fresh());
    let release!: () => void;
    b.setAgentAccess.mockImplementationOnce(() => new Promise<void>((r) => (release = r)));
    await mount(b);
    await act(async () => fireEvent(screen.getByTestId("agents-switch"), "valueChange", true));
    expect(screen.getByTestId("agents-switch").props.value).toBe(true);
    b.setAgentAccess.mockImplementation(async (v: boolean) => void v);
    await act(async () => release());
    await waitFor(() => expect(b.list.mock.calls.length).toBeGreaterThan(1));
  });

  it("a refused agents change puts the switch back", async () => {
    const b = backendOf(fresh());
    b.setAgentAccess.mockRejectedValueOnce(new Error("Couldn't change that."));
    await mount(b);
    await act(async () => fireEvent(screen.getByTestId("agents-switch"), "valueChange", true));
    await waitFor(() => expect(screen.getByTestId("agents-switch").props.value).toBe(false));
  });

  it("the client fields can't be edited while the cross-site sentence is asking, and the sentence isn't an alert", async () => {
    const b = backendOf(fresh(), "live");
    mockParams = { add: "google-calendar" };
    await mount(b);
    await fireEvent.changeText(screen.getByTestId("client-id-field"), "cid-123.apps.googleusercontent.com");
    await fireEvent.changeText(screen.getByTestId("client-secret-field"), SECRET);
    expect(screen.getByTestId("client-id-field").props.editable).toBe(true);
    await act(async () => fireEvent.press(screen.getByText("Connect")));
    const sentence = screen.getByText("You'll sign in at accounts.google.com, not calendarmcp.googleapis.com.");
    expect(sentence.props.accessibilityRole).toBeUndefined();
    expect(screen.getByTestId("client-id-field").props.editable).toBe(false);
    expect(screen.getByTestId("client-secret-field").props.editable).toBe(false);
    await act(async () => fireEvent.press(screen.getByText("Cancel")));
    expect(screen.getByTestId("client-id-field").props.editable).toBe(true);
  });
});

describe("hosted web app: the calendar row", () => {
  it("says it is iPhone-only and shows no switch", async () => {
    const spy = jest.replaceProperty(Platform, "OS", "web");
    try {
      await mount(backendOf(fresh(), "live"));
      expect(screen.getByText("On the iPhone app only.")).toBeTruthy();
      expect(screen.queryByTestId("device-calendar-switch")).toBeNull();
    } finally {
      spy.restore();
    }
  });
});
