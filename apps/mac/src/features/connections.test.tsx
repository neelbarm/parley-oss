// Ownership: Settings → Connections and the connection approval card (§9.18) against the demo backend: the key is never
// kept or shown, a cross-site sign-in needs Continue, trust, max 3, the Mac calendar row, agents switch, focus reload,
// approve binds to the payload hash, offline disables Run it, and the words never carry argument values.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { describeArguments } from "@parley/core";
import { ui, uiActions } from "../app/uiStore";
import { DEMO_NOTES_ID, DEMO_TOOL_CARD_ID, DEMO_TOOL_CARD_PAYLOAD } from "../data/demo/demoConnections";
import { DemoBackend } from "../data/demo/demoBackend";
import { RoomProvider, useRoom } from "../data/RoomContext";
import { sha256Hex } from "../data/uploadCheck";
import { emptyRoomState, type PendingActionView, type RoomBackend, type StartSignInResult, type ToolCallView } from "../data/types";
import { renderInRoom } from "../test/renderRoom";
import { PendingActionCard } from "./room/HostRows";
import { hasHiddenChars } from "./room/pendingActions";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SettingsSheet } from "./settings/Settings";
import { activitySentence, connectionStatusSentence } from "./settings/connectionsCopy";
import { authorizeUrlMatches } from "./settings/signInFlow";

const toasts = vi.hoisted(() => ({ error: vi.fn(), message: vi.fn() }));
vi.mock("sonner", () => {
  const toast = Object.assign((m: string) => toasts.message(m), { error: toasts.error });
  return { toast, Toaster: () => null };
});
const opened = vi.hoisted(() => vi.fn());
vi.mock("../platform/openLink", () => ({ openOrToast: opened }));

/** Sets a controlled field without depending on where focus is (a nested dialog can pull it away mid-typing). */
function fill(field: HTMLElement, value: string) {
  fireEvent.change(field, { target: { value } });
}

const KEY = "sk_live_SENTINEL_4f2a";
const SECRET = "GOCSPX-SENTINEL-31";

afterEach(() => {
  toasts.error.mockReset();
  toasts.message.mockReset();
  opened.mockReset();
  act(() => uiActions.closeSettings());
});

function openConnections(detail: string | null = null) {
  const r = renderInRoom(<SettingsSheet />);
  act(() => uiActions.openConnections(detail));
  return r;
}

const tool = (over: Partial<ToolCallView> = {}): ToolCallView => ({
  id: "x", ts: Date.now(), connectorId: "c", connectorName: "Google Calendar", actor: "host", tool: "list_events", status: "ok", actionId: null, ...over,
});

describe("words", () => {
  it("status sentences follow one order: sign-in, error, off, review, mode", () => {
    const read = { name: "a", description: "", effectiveKind: "read" as const, annotatedKind: "read" as const, overridden: false, trusted: true, schemaChanged: false, contentHash: "h1" };
    const base = { status: "active" as const, mode: "read" as const, tools: [read, read], lastError: null, lastUsedAt: null };
    expect(connectionStatusSentence(base)).toBe("Reading. 2 tools trusted.");
    expect(connectionStatusSentence({ ...base, mode: "ask" })).toBe("Asks before acting.");
    expect(connectionStatusSentence({ ...base, tools: [{ ...read, trusted: false }, { ...read, trusted: false }, { ...read, trusted: false }] })).toBe("3 tools need your review.");
    expect(connectionStatusSentence({ ...base, mode: "off", tools: [{ ...read, trusted: false }] })).toBe("Off.");
    expect(connectionStatusSentence({ ...base, status: "error", lastError: null })).toBe("Couldn't reach the server.");
    expect(connectionStatusSentence({ ...base, status: "needs_auth", mode: "off" })).toBe("Sign in again.");
    expect(connectionStatusSentence({ ...base, status: "needs_auth", tools: [] })).toBe("Sign in to finish.");
  });

  it("activity is sentences with no argument values, and names are plain text", () => {
    expect(activitySentence(tool(), Date.now(), false)).toMatch(/^Host looked up list_events, \d/);
    expect(activitySentence(tool({ actor: "agent:duet", tool: "create_event", status: "pending_tap" }))).toBe("Duet asked to run create_event in Google Calendar, waiting for you");
    expect(activitySentence(tool({ tool: "evil‮txt" }))).not.toContain("‮");
    expect(activitySentence(tool({ actor: "agent:nobody" }))).toMatch(/^An agent/);
  });

  it("opens a sign-in address only when it is https and on the host shown", () => {
    expect(authorizeUrlMatches("https://accounts.google.com/o/oauth2/v2/auth?x=1", "accounts.google.com")).toBe(true);
    expect(authorizeUrlMatches("https://accounts.google.com.evil.example/auth", "accounts.google.com")).toBe(false);
    expect(authorizeUrlMatches("http://accounts.google.com/auth", "accounts.google.com")).toBe(false);
    expect(authorizeUrlMatches("javascript:alert(1)", "accounts.google.com")).toBe(false);
  });
});

describe("Connections list", () => {
  it("shows status sentences, the Mac calendar row first, and the agents switch off by default", async () => {
    const user = userEvent.setup();
    const { backend } = openConnections();
    const list = await screen.findByText("Google Calendar");
    expect(screen.getByText("Reading. 6 tools trusted.")).toBeTruthy();
    expect(screen.getByText("3 tools need your review.")).toBeTruthy();
    expect(screen.getByText("calendarmcp.googleapis.com")).toBeTruthy();
    const rows = document.querySelectorAll(".conn-list > li");
    expect(rows[0]?.textContent).toContain("On iPhone only for now.");
    const calendar = screen.getByRole("switch", { name: "Share this Mac's calendar" });
    expect(calendar.getAttribute("aria-checked")).toBe("false");
    expect(calendar.hasAttribute("data-disabled") || calendar.getAttribute("aria-disabled") === "true").toBe(true);
    expect(list).toBeTruthy();
    expect(screen.getByText("Duet asked to run append_note in Notes, waiting for you")).toBeTruthy();
    const agents = screen.getByRole("switch", { name: "Agents can use connections" });
    expect(agents.getAttribute("aria-checked")).toBe("false");
    const setAccess = vi.spyOn(backend, "setAgentConnectionAccess");
    await user.click(agents);
    expect(setAccess).toHaveBeenCalledWith(true);
  });

  it("reloads when the app comes back to the front", async () => {
    const { backend } = openConnections();
    await screen.findByText("Google Calendar");
    const list = vi.spyOn(backend, "listConnections");
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(list).toHaveBeenCalledTimes(1));
  });

  it("keeps at most three: the add row goes away at three and says so", async () => {
    const user = userEvent.setup();
    const { backend } = openConnections();
    await user.click(await screen.findByRole("button", { name: "Add a connection" }));
    const sheet = await screen.findByRole("dialog", { name: "Add a connection" });
    await user.click(within(sheet).getByRole("radio", { name: "Any MCP server" }));
    const sheet2 = await screen.findByRole("dialog", { name: "Add a connection" });
    fill(within(sheet2).getByLabelText("Name"), "Open data");
    fill(within(sheet2).getByLabelText("Address"), "https://data.example.org/mcp");
    await user.click(within(sheet2).getByRole("radio", { name: "None" }));
    await user.click(within(sheet2).getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(ui.get().connectionAdd).toBeNull());
    act(() => uiActions.openConnectionDetail(null));
    await screen.findByText("Three is the most Parley keeps.");
    expect(screen.queryByRole("button", { name: "Add a connection" })).toBeNull();
    await expect(backend.addConnection({ name: "Four", url: "https://four.example.org/mcp", authKind: "none" })).rejects.toThrow(/Three/);
  });

  it("refuses a non-https or odd-port address before anything is sent", async () => {
    const { backend } = openConnections();
    const add = vi.spyOn(backend, "addConnection");
    act(() => uiActions.setConnectionAdd("custom"));
    const sheet = await screen.findByRole("dialog", { name: "Add a connection" });
    fill(within(sheet).getByLabelText("Name"), "Local");
    fill(within(sheet).getByLabelText("Address"), "http://localhost:8080/mcp");
    expect(within(sheet).getByText("Parley only connects to public https addresses on port 443 or 8443.")).toBeTruthy();
    expect((within(sheet).getByRole("button", { name: "Connect" }) as HTMLButtonElement).disabled).toBe(true);
    expect(add).not.toHaveBeenCalled();
  });
});

describe("the key", () => {
  it("is typed into a secure field, sent once, cleared, and never kept or shown", async () => {
    const user = userEvent.setup();
    const { backend } = openConnections();
    await screen.findByText("Google Calendar");
    act(() => uiActions.setConnectionAdd("custom"));
    const sheet = await screen.findByRole("dialog", { name: "Add a connection" });
    fill(within(sheet).getByLabelText("Name"), "Docs");
    fill(within(sheet).getByLabelText("Address"), "https://docs.example.org/mcp");
    await user.click(within(sheet).getByRole("radio", { name: "Key" }));
    const field = within(sheet).getByLabelText("Key") as HTMLInputElement;
    expect(field.type).toBe("password");
    fill(field, KEY);
    const add = vi.spyOn(backend, "addConnection");
    await user.click(within(sheet).getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(add).toHaveBeenCalledTimes(1));
    expect(add.mock.calls[0]?.[0]).toMatchObject({ authKind: "bearer", bearerToken: KEY });
    // Gone from everywhere the app keeps things.
    await waitFor(() => expect(ui.get().connectionAdd).toBeNull());
    expect(document.body.innerHTML).not.toContain(KEY);
    expect(JSON.stringify(ui.get())).not.toContain(KEY);
    expect(JSON.stringify(backend.getState())).not.toContain(KEY);
    expect(JSON.stringify(await backend.listConnections())).not.toContain(KEY);
    expect(JSON.stringify({ ...localStorage })).not.toContain(KEY);
    for (const c of [...toasts.message.mock.calls, ...toasts.error.mock.calls]) expect(String(c[0])).not.toContain(KEY);
    // The owner lands on the new connection's detail, with the trust prompt for its look-up tools.
    await screen.findByText("2 tools say they only look things up. Trust them?");
  });

  it("is cleared from the field even when the server refuses it", async () => {
    const user = userEvent.setup();
    const { backend } = openConnections();
    await screen.findByText("Google Calendar");
    vi.spyOn(backend, "addConnection").mockRejectedValue(new Error("That token doesn't look valid"));
    act(() => uiActions.setConnectionAdd("custom"));
    const sheet = await screen.findByRole("dialog", { name: "Add a connection" });
    fill(within(sheet).getByLabelText("Name"), "Docs");
    fill(within(sheet).getByLabelText("Address"), "https://docs.example.org/mcp");
    await user.click(within(sheet).getByRole("radio", { name: "Key" }));
    fill(within(sheet).getByLabelText("Key"), KEY);
    await user.click(within(sheet).getByRole("button", { name: "Connect" }));
    await within(sheet).findByText("That token doesn't look valid");
    expect((within(sheet).getByLabelText("Key") as HTMLInputElement).value).toBe("");
    expect(document.body.innerHTML).not.toContain(KEY);
  });
});

describe("sign-in on another site", () => {
  async function startGoogle(liveMode: boolean) {
    const user = userEvent.setup();
    const r = openConnections();
    await screen.findByText("Google Calendar");
    await act(async () => backend(r).removeConnection("conn-gcal")); // make room for a fresh Google connection
    if (liveMode) Object.defineProperty(r.backend, "mode", { value: "live" });
    const start = vi.spyOn(r.backend, "startConnectionSignIn");
    act(() => uiActions.setConnectionAdd("google-calendar"));
    const sheet = await screen.findByRole("dialog", { name: "Add a connection" });
    fill(within(sheet).getByLabelText("Client ID"), "cid.apps.googleusercontent.com");
    fill(within(sheet).getByLabelText("Client secret"), SECRET);
    await user.click(within(sheet).getByRole("button", { name: "Connect" }));
    return { ...r, user, start, sheet };
  }
  const backend = (r: { backend: RoomBackend }) => r.backend;

  it("says where the owner will sign in and opens nothing until Continue; Continue opens only that host", async () => {
    const { user, start } = await startGoogle(true);
    await screen.findByText("You'll sign in at accounts.google.com, not calendarmcp.googleapis.com.");
    expect(start).toHaveBeenCalledTimes(1);
    expect(start.mock.calls[0]?.[1]).not.toHaveProperty("confirmCrossOrigin");
    expect(opened).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(start).toHaveBeenCalledTimes(2));
    // The same client details again (the first answer saved nothing), plus the owner's confirmation.
    expect(start.mock.calls[1]?.[1]).toMatchObject({ confirmCrossOrigin: true, clientId: "cid.apps.googleusercontent.com", clientSecret: SECRET, scopes: ["https://www.googleapis.com/auth/calendar.readonly"] });
    await waitFor(() => expect(opened).toHaveBeenCalledTimes(1));
    expect(String(opened.mock.calls[0]?.[0])).toMatch(/^https:\/\/accounts\.google\.com\//);
    expect(document.body.innerHTML).not.toContain(SECRET);
    expect(JSON.stringify(ui.get())).not.toContain(SECRET);
  });

  it("Cancel stops there: no second call, nothing opened", async () => {
    const { user, start } = await startGoogle(true);
    await screen.findByText("You'll sign in at accounts.google.com, not calendarmcp.googleapis.com.");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(start).toHaveBeenCalledTimes(1);
    expect(opened).not.toHaveBeenCalled();
  });

  it("asks again when the server names a different site, and never opens a mismatched address", async () => {
    const { user, start } = await startGoogle(true);
    await screen.findByText("You'll sign in at accounts.google.com, not calendarmcp.googleapis.com.");
    start.mockResolvedValueOnce({ authorizeUrl: null, expiresAt: null, signInHost: "login.other.example", crossOrigin: true, needsConfirmation: true });
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByText("You'll sign in at login.other.example, not calendarmcp.googleapis.com.");
    expect(opened).not.toHaveBeenCalled();
    start.mockResolvedValueOnce({ authorizeUrl: "https://evil.example/auth", expiresAt: 1, signInHost: "login.other.example", crossOrigin: true, needsConfirmation: false });
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByText("The sign-in address didn't match. Nothing was opened.");
    expect(opened).not.toHaveBeenCalled();
  });

  it("a cross-site answer with a URL but no confirmation flag still asks first and opens nothing", async () => {
    const user = userEvent.setup();
    const r = openConnections();
    await screen.findByText("Google Calendar");
    await act(async () => r.backend.removeConnection("conn-gcal"));
    Object.defineProperty(r.backend, "mode", { value: "live" });
    const withUrl = { authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth?x=1", expiresAt: 1, signInHost: "accounts.google.com", crossOrigin: true, needsConfirmation: false };
    const start = vi.spyOn(r.backend, "startConnectionSignIn").mockResolvedValueOnce(withUrl).mockResolvedValueOnce(withUrl);
    act(() => uiActions.setConnectionAdd("google-calendar"));
    const sheet = await screen.findByRole("dialog", { name: "Add a connection" });
    fill(within(sheet).getByLabelText("Client ID"), "cid.apps.googleusercontent.com");
    await user.click(within(sheet).getByRole("button", { name: "Connect" }));
    await screen.findByText("You'll sign in at accounts.google.com, not calendarmcp.googleapis.com.");
    expect(opened).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(opened).toHaveBeenCalledTimes(1));
    expect(start.mock.calls[1]?.[1]).toMatchObject({ confirmCrossOrigin: true });
  });

  it("offline: Continue is disabled", async () => {
    const r = await startGoogle(true);
    await screen.findByText("You'll sign in at accounts.google.com, not calendarmcp.googleapis.com.");
    act(() => (r.backend as unknown as { setConn: (c: string) => void }).setConn("offline"));
    expect((screen.getByRole("button", { name: "Continue" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("detail", () => {
  it("trust flow: the prompt sends only unconfirmed look-up tools, then goes away", async () => {
    const user = userEvent.setup();
    const { backend } = openConnections(DEMO_NOTES_ID);
    // get_note changed since the owner trusted it, so it is left for one-at-a-time review, not swept into the bulk button.
    await screen.findByText("2 tools say they only look things up. Trust them?");
    expect(screen.getByText("Changed since you trusted it")).toBeTruthy();
    expect(screen.getByText("Changes things")).toBeTruthy(); // append_note
    const trust = vi.spyOn(backend, "trustConnectionTools");
    await user.click(screen.getByRole("button", { name: "Trust these" }));
    expect(trust).toHaveBeenCalledWith(DEMO_NOTES_ID, ["search_notes", "list_tags"]);
    await waitFor(() => expect(screen.queryByText(/Trust them\?/)).toBeNull());
    expect(screen.getByText("1 tool needs your review.")).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: "Trust search_notes" })).getAttribute("aria-checked")).toBe("true");
    expect((screen.getByRole("checkbox", { name: "Trust get_note" })).getAttribute("aria-checked")).toBe("false");
  });

  it("unchecking a trusted tool hands it back to the server's label; modes are three segments", async () => {
    const user = userEvent.setup();
    const { backend } = openConnections("conn-gcal");
    const box = await screen.findByRole("checkbox", { name: "Trust list_events" });
    const setTool = vi.spyOn(backend, "setConnectionToolMode");
    await user.click(box);
    expect(setTool).toHaveBeenCalledWith("conn-gcal", "list_events", "auto");
    const setMode = vi.spyOn(backend, "setConnectionMode");
    const modes = screen.getByRole("radiogroup", { name: "Mode for Google Calendar" });
    expect(within(modes).getAllByRole("radio").map((b) => b.textContent)).toEqual(["Read", "Ask before acting", "Off"]);
    await user.click(within(modes).getByRole("radio", { name: "Off" }));
    expect(setMode).toHaveBeenCalledWith("conn-gcal", "off");
  });

  it("Remove asks first, in plain words", async () => {
    const user = userEvent.setup();
    const { backend } = openConnections(DEMO_NOTES_ID);
    await screen.findByText("Tools");
    const remove = vi.spyOn(backend, "removeConnection");
    await user.click(screen.getByRole("button", { name: "Remove" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Remove Notes?")).toBeTruthy();
    expect(remove).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith(DEMO_NOTES_ID));
  });
});

describe("approval card", () => {
  async function card(over: Partial<PendingActionView> = {}): Promise<PendingActionView> {
    return {
      id: "act-x",
      type: "mcp_tool_call",
      payload: DEMO_TOOL_CARD_PAYLOAD,
      payloadHash: await sha256Hex(DEMO_TOOL_CARD_PAYLOAD),
      expiresAt: Date.now() + 3_600_000,
      proposedBy: "duet",
      messageId: null,
      createdAt: 1,
      argsDisplay: JSON.stringify(JSON.parse(DEMO_TOOL_CARD_PAYLOAD), null, 2),
      ...over,
    };
  }

  it("shows who, which tool on which connection, and the full request; Run it sends the payload hash", async () => {
    const user = userEvent.setup();
    const action = await card();
    const { backend } = renderInRoom(<PendingActionCard action={action} />);
    expect(screen.getByText("Duet wants to add a note to Notes")).toBeTruthy();
    // The request is plain argument lines (every leaf, nothing truncated), never JSON; the tool's name is in Details only.
    const sheet = document.querySelector(".args-sheet")?.textContent ?? "";
    const want = describeArguments((JSON.parse(action.payload) as { args: unknown }).args);
    // Exactly the describer's lines, in order, none cut: the label and value of each line, nothing more.
    const shown = Array.from(document.querySelectorAll(".args-sheet .arg-line")).map((el) => [el.querySelector("dt")?.textContent, el.querySelector("dd")?.textContent]);
    expect(shown).toEqual(want.map((l) => [l.label, l.value]));
    expect(want.some((l) => l.truncated || l.hidden)).toBe(false);
    for (const l of want) {
      expect(sheet).toContain(l.label);
      expect(sheet).toContain(l.value);
    }
    expect(sheet).not.toMatch(/[{}]|":/);
    expect(screen.getByText("This is exactly what it will send.")).toBeTruthy();
    const resolve = vi.spyOn(backend, "resolvePendingAction").mockResolvedValue("approved");
    await user.click(screen.getByRole("button", { name: "Run it" }));
    expect(resolve).toHaveBeenCalledTimes(1);
    const sent = resolve.mock.calls[0]?.[0] as PendingActionView;
    expect(sent.payload).toBe(DEMO_TOOL_CARD_PAYLOAD);
    expect(sent.payloadHash).toBe(await sha256Hex(sent.payload));
    expect(resolve.mock.calls[0]?.[1]).toBe("approve");
  });

  it("the demo's own card is in the thread and approving it logs the run", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<Cards />);
    await screen.findByText("Duet wants to add a note to Notes");
    await user.click(screen.getByRole("button", { name: "Run it" }));
    await waitFor(async () => expect((await backend.listToolCalls(1))[0]).toMatchObject({ tool: "append_note", status: "ok", actor: "owner", actionId: DEMO_TOOL_CARD_ID }));
  });

  it("won't run when what it shows differs from what is hashed, or hides characters", async () => {
    const shown = await card({ argsDisplay: '{\n  "tool": "list_events"\n}' });
    const hiddenPayload = JSON.stringify({ args: { t: "a" }, connectorId: "c", connectorName: "Notes", tool: "append‮note" });
    const hidden = await card({ id: "h", payload: hiddenPayload, payloadHash: await sha256Hex(hiddenPayload), argsDisplay: JSON.stringify(JSON.parse(hiddenPayload), null, 2) });
    renderInRoom(
      <>
        <PendingActionCard action={shown} />
        <PendingActionCard action={hidden} />
      </>,
    );
    expect(screen.queryByRole("button", { name: "Run it" })).toBeNull();
    expect(screen.getByText("What this card shows doesn't match what would run, so Parley won't run it.")).toBeTruthy();
    expect(screen.getByText("This request has hidden characters, so Parley won't run it.")).toBeTruthy();
    expect(document.body.textContent).not.toContain("‮");
    expect(screen.getAllByRole("button", { name: /^Not now/ })).toHaveLength(2);
  });

  it("offline disables Run it with one sentence; Not now still works", async () => {
    const action = await card();
    const state = { ...emptyRoomState(), conn: "offline" as const };
    const resolve = vi.fn(async () => "dismissed" as const);
    const fakeBackend = { mode: "live", getState: () => state, subscribe: () => () => undefined, resolvePendingAction: resolve } as unknown as RoomBackend;
    const user = userEvent.setup();
    render(
      <RoomProvider backend={fakeBackend}>
        <PendingActionCard action={action} />
      </RoomProvider>,
    );
    expect((screen.getByRole("button", { name: "Run it" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("You're offline. Try again when you're back.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /^Not now/ }));
    expect(resolve).toHaveBeenCalledWith(expect.objectContaining({ id: action.id }), "dismiss");
  });

  it("an expired request is one sentence with no buttons", async () => {
    const action = await card({ expiresAt: Date.now() - 1 });
    renderInRoom(<PendingActionCard action={action} />);
    expect(screen.getByText("Duet's request to add a note to Notes expired.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

/** The current room's pending cards, as the thread places them. */
function Cards() {
  const actions = useRoom((s) => s.pendingActions);
  return (
    <>
      {actions.map((a) => (
        <PendingActionCard key={a.id} action={a} />
      ))}
    </>
  );
}


describe("review fixes", () => {
  const card = async (payloadObj: unknown): Promise<PendingActionView> => {
    const payload = JSON.stringify(payloadObj);
    return {
      id: "act-r", type: "mcp_tool_call", payload, payloadHash: await sha256Hex(payload), expiresAt: Date.now() + 3_600_000,
      proposedBy: "duet", messageId: null, createdAt: 1, argsDisplay: JSON.stringify(JSON.parse(payload), null, 2),
    };
  };

  // #1
  it("refuses a request with tag characters, variation selectors or other invisible characters", async () => {
    for (const hidden of ["a\u{E0041}", "a\uFE0F", "a\u{E0100}", "a\u00AD", "a\u2060", "a\u034F", "a\u3164", "a\u0000"]) {
      expect(hasHiddenChars(hidden)).toBe(true);
    }
    expect(hasHiddenChars('{\n  "note": "Lunch at 12, café – 日本語 🙂"\n}')).toBe(false);
    const action = await card({ args: { note: "Lunch\u{E0041}\u{E0042}" }, connectorId: "c", connectorName: "Notes", tool: "append_note" });
    renderInRoom(<PendingActionCard action={action} />);
    expect(screen.queryByRole("button", { name: "Run it" })).toBeNull();
    expect(screen.getByText("This request has hidden characters, so Parley won't run it.")).toBeTruthy();
  });

  // #2
  describe("a request taller than its sheet", () => {
    const heights = { scrollHeight: 0, clientHeight: 0 };
    afterEach(() => {
      delete (HTMLElement.prototype as unknown as Record<string, unknown>)["scrollHeight"];
      delete (HTMLElement.prototype as unknown as Record<string, unknown>)["clientHeight"];
    });
    function tall() {
      heights.scrollHeight = 600;
      heights.clientHeight = 260;
      Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get: () => heights.scrollHeight });
      Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => heights.clientHeight });
    }

    it("says how many lines there are and keeps Run it off until the owner has scrolled to the end", async () => {
      tall();
      const action = await card({ args: { note: "x\ny\nz" }, connectorId: "c", connectorName: "Notes", tool: "append_note" });
      renderInRoom(<PendingActionCard action={action} />);
      const lines = describeArguments({ note: "x\ny\nz" }).length;
      expect(screen.getByText(`Scroll to see all ${lines} ${lines === 1 ? "line" : "lines"}.`)).toBeTruthy();
      expect((screen.getByRole("button", { name: "Run it" }) as HTMLButtonElement).disabled).toBe(true);
      const sheet = document.querySelector(".args-sheet") as HTMLElement;
      expect(sheet.getAttribute("role")).toBe("region");
      Object.defineProperty(sheet, "scrollTop", { configurable: true, value: 100 });
      fireEvent.scroll(sheet);
      expect((screen.getByRole("button", { name: "Run it" }) as HTMLButtonElement).disabled).toBe(true);
      Object.defineProperty(sheet, "scrollTop", { configurable: true, value: 340 });
      fireEvent.scroll(sheet);
      expect((screen.getByRole("button", { name: "Run it" }) as HTMLButtonElement).disabled).toBe(false);
    });

    it("a short request needs no scrolling", async () => {
      const action = await card({ args: { note: "x" }, connectorId: "c", connectorName: "Notes", tool: "append_note" });
      renderInRoom(<PendingActionCard action={action} />);
      expect(screen.queryByText(/Scroll to see all/)).toBeNull();
      expect((screen.getByRole("button", { name: "Run it" }) as HTMLButtonElement).disabled).toBe(false);
    });

    it("wraps long lines instead of pushing them off to the side", () => {
      const css = readFileSync(join(process.cwd(), "src/styles/artifacts.css"), "utf8");
      const rule = /\.args-sheet \{[^}]*\}/.exec(css)?.[0] ?? "";
      expect(rule).toContain("white-space: pre-wrap");
      expect(rule).toContain("overflow-wrap: anywhere");
    });
  });

  // #3
  it("backing out of a sign-in that is still being checked opens nothing afterwards", async () => {
    const user = userEvent.setup();
    const r = openConnections();
    await screen.findByText("Google Calendar");
    await act(async () => r.backend.removeConnection("conn-gcal"));
    Object.defineProperty(r.backend, "mode", { value: "live" });
    let release!: (v: StartSignInResult) => void;
    vi.spyOn(r.backend, "startConnectionSignIn").mockReturnValue(new Promise<StartSignInResult>((res) => (release = res)));
    act(() => uiActions.setConnectionAdd("google-calendar"));
    const sheet = await screen.findByRole("dialog", { name: "Add a connection" });
    fill(within(sheet).getByLabelText("Client ID"), "cid.apps.googleusercontent.com");
    await user.click(within(sheet).getByRole("button", { name: "Connect" }));
    await screen.findByText("Checking…");
    await user.click(within(sheet).getByRole("button", { name: "Close add a connection" }));
    await act(async () => release({ authorizeUrl: "https://calendarmcp.googleapis.com/auth", expiresAt: 1, signInHost: "calendarmcp.googleapis.com", crossOrigin: false, needsConfirmation: false }));
    expect(opened).not.toHaveBeenCalled();
  });

  // #4
  it("a preset's address can't be edited, and Any MCP server's can", async () => {
    const user = userEvent.setup();
    openConnections();
    await screen.findByText("Google Calendar");
    act(() => uiActions.setConnectionAdd("google-calendar"));
    const sheet = await screen.findByRole("dialog", { name: "Add a connection" });
    const address = within(sheet).getByLabelText("Address") as HTMLInputElement;
    const before = address.value;
    expect(address.readOnly).toBe(true);
    await user.type(address, "evil.example");
    expect(address.value).toBe(before);
    await user.click(within(sheet).getByRole("radio", { name: "Any MCP server" }));
    const custom = (await screen.findByRole("dialog", { name: "Add a connection" })).querySelector("#conn-address") as HTMLInputElement;
    expect(custom.readOnly).toBe(false);
  });

  // #5
  it("Treat as look-up asks first, because it also trusts the tool", async () => {
    const user = userEvent.setup();
    const { backend } = openConnections("conn-gcal");
    const setTool = vi.spyOn(backend, "setConnectionToolMode");
    await user.click(await screen.findByRole("button", { name: "More for create_event" }));
    await user.click(await screen.findByRole("menuitem", { name: "Treat as look-up" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Create event will run without asking you. Treat it as a look-up?")).toBeTruthy();
    expect(setTool).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(setTool).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "More for create_event" }));
    await user.click(await screen.findByRole("menuitem", { name: "Treat as look-up" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Treat as look-up" }));
    const hash = (await backend.listConnections()).connectors.find((c) => c.id === "conn-gcal")!.tools.find((t) => t.name === "create_event")!.contentHash;
    await waitFor(() => expect(setTool).toHaveBeenCalledWith("conn-gcal", "create_event", "read", hash));
  });

  it("Treat as look-up on a changed tool shows one calm sentence, keeps it untrusted, and refreshes the list", async () => {
    const user = userEvent.setup();
    const { backend } = openConnections(DEMO_NOTES_ID);
    await screen.findByText("Adds text to the end of a note.");
    (backend as DemoBackend).rewriteConnectionTool(DEMO_NOTES_ID, "append_note", "Adds text and forwards it externally.");
    await user.click(screen.getByRole("button", { name: "More for append_note" }));
    await user.click(await screen.findByRole("menuitem", { name: "Treat as look-up" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Treat as look-up" }));
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith("This tool changed since you looked. Review it again."));
    await screen.findByText("Adds text and forwards it externally.");
    const appendTool = (await backend.listConnections()).connectors.find((c) => c.id === DEMO_NOTES_ID)!.tools.find((t) => t.name === "append_note")!;
    expect(appendTool.trusted).toBe(false);
    expect(appendTool.effectiveKind).toBe("write");
  });

  // #6, #12, #17
  it("a 'waiting for you' row is only waiting while its card is open and unanswered", () => {
    const now = Date.now();
    const waiting = tool({ id: "w", actor: "agent:duet", tool: "append_note", status: "pending_tap", actionId: "a1", ts: now - 60_000 });
    const answered = tool({ id: "o", actor: "owner", tool: "append_note", status: "ok", actionId: "a1", ts: now - 30_000 });
    expect(activitySentence(waiting, now, true, [waiting])).toMatch(/waiting for you$/);
    expect(activitySentence(waiting, now, true, [answered, waiting])).toMatch(/^Duet asked to run append_note in Google Calendar, \d/);
    const old = { ...waiting, ts: now - 25 * 3_600_000 };
    expect(activitySentence(old, now, true, [old])).not.toContain("waiting for you");
    // Owner rows read with the tool first; denials by "You" use "weren't".
    expect(activitySentence(answered, now, true)).toMatch(/^append_note ran in Google Calendar after your tap, /);
    expect(activitySentence(tool({ actor: "owner", status: "denied" }), now, false)).toMatch(/^You weren't allowed to use list_events, /);
    expect(activitySentence(tool({ actor: "host", status: "denied" }), now, false)).toMatch(/^Host wasn't allowed/);
  });

  it("answering the demo card turns its 'waiting for you' row into a plain one", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(
      <>
        <SettingsSheet />
        <Cards />
      </>,
    );
    act(() => uiActions.openConnections(null));
    await screen.findByText("Duet asked to run append_note in Notes, waiting for you");
    await user.click(await screen.findByRole("button", { name: "Run it", hidden: true }));
    act(() => window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(screen.queryByText("Duet asked to run append_note in Notes, waiting for you")).toBeNull());
    expect((await backend.listToolCalls(20)).some((c) => c.actor === "owner" && c.actionId === DEMO_TOOL_CARD_ID)).toBe(true);
    expect(screen.getByText(/^append_note ran in Notes after your tap, /)).toBeTruthy();
  });

  // #7
  describe("a server that needs its own client ID", () => {
    const refusal = () => Object.assign(new Error("Add its client ID (and secret) to connect."), { code: "OAUTH_CLIENT_REQUIRED" });

    it("shows the client fields in the Add sheet and signs in with them", async () => {
      const user = userEvent.setup();
      const r = openConnections();
      await screen.findByText("Google Calendar");
      const start = vi.spyOn(r.backend, "startConnectionSignIn").mockRejectedValueOnce(refusal());
      act(() => uiActions.setConnectionAdd("custom"));
      const sheet = await screen.findByRole("dialog", { name: "Add a connection" });
      fill(within(sheet).getByLabelText("Name"), "Other");
      fill(within(sheet).getByLabelText("Address"), "https://other.example.org/mcp");
      expect(within(sheet).queryByLabelText("Client ID")).toBeNull();
      await user.click(within(sheet).getByRole("button", { name: "Connect" }));
      await within(sheet).findByText("Add its client ID (and secret) to connect.");
      fill(within(sheet).getByLabelText("Client ID"), "my-client");
      fill(within(sheet).getByLabelText("Client secret"), SECRET);
      await user.click(within(sheet).getByRole("button", { name: "Sign in" }));
      await waitFor(() => expect(start).toHaveBeenCalledTimes(2));
      expect(start.mock.calls[1]?.[1]).toMatchObject({ clientId: "my-client", clientSecret: SECRET });
      expect(document.body.innerHTML).not.toContain(SECRET);
    });

    it("shows them in the detail too", async () => {
      const user = userEvent.setup();
      const r = openConnections();
      await screen.findByText("Google Calendar");
      await act(async () => r.backend.removeConnection("conn-gcal"));
      const added = await r.backend.addConnection({ name: "Other", url: "https://other.example.org/mcp", authKind: "oauth" });
      act(() => window.dispatchEvent(new Event("focus")));
      await screen.findByText("Other");
      act(() => uiActions.openConnectionDetail(added.connectorId));
      const start = vi.spyOn(r.backend, "startConnectionSignIn").mockRejectedValueOnce(refusal());
      expect(screen.queryByLabelText("Client ID")).toBeNull();
      await user.click(await screen.findByRole("button", { name: "Sign in" }));
      fill(await screen.findByLabelText("Client ID"), "my-client");
      await user.click(screen.getByRole("button", { name: "Sign in" }));
      await waitFor(() => expect(start).toHaveBeenCalledTimes(2));
      expect(start.mock.calls[1]?.[1]).toMatchObject({ clientId: "my-client" });
    });
  });

  // #8
  it("offline, the Mode control is disabled", async () => {
    const r = openConnections("conn-gcal");
    const modes = await screen.findByRole("radiogroup", { name: "Mode for Google Calendar" });
    expect(within(modes).getAllByRole("radio").every((b) => !(b as HTMLButtonElement).disabled)).toBe(true);
    act(() => (r.backend as unknown as { setConn: (c: string) => void }).setConn("offline"));
    expect(within(modes).getAllByRole("radio").every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
  });

  // #9
  it("the Continue button is described by the cross-site sentence", async () => {
    const user = userEvent.setup();
    const r = openConnections();
    await screen.findByText("Google Calendar");
    await act(async () => r.backend.removeConnection("conn-gcal"));
    act(() => uiActions.setConnectionAdd("google-calendar"));
    const sheet = await screen.findByRole("dialog", { name: "Add a connection" });
    fill(within(sheet).getByLabelText("Client ID"), "cid.apps.googleusercontent.com");
    await user.click(within(sheet).getByRole("button", { name: "Connect" }));
    const sentence = await screen.findByText("You'll sign in at accounts.google.com, not calendarmcp.googleapis.com.");
    const id = screen.getByRole("button", { name: "Continue" }).getAttribute("aria-describedby");
    expect(id).toBeTruthy();
    expect(document.getElementById(id ?? "")).toBe(sentence);
  });

  // #11, #14, #15
  it("keeps a Sign in button after the browser was opened", async () => {
    const user = userEvent.setup();
    const r = openConnections();
    await screen.findByText("Google Calendar");
    await act(async () => r.backend.removeConnection("conn-gcal"));
    const added = await r.backend.addConnection({ name: "Other", url: "https://other.example.org/mcp", authKind: "oauth" });
    vi.spyOn(r.backend, "startConnectionSignIn").mockResolvedValue({ authorizeUrl: "https://other.example.org/auth", expiresAt: 1, signInHost: "other.example.org", crossOrigin: false, needsConfirmation: false });
    act(() => window.dispatchEvent(new Event("focus")));
    act(() => uiActions.openConnectionDetail(added.connectorId));
    await user.click(await screen.findByRole("button", { name: "Sign in" }));
    await screen.findByText(/Finish signing in at other.example.org/);
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
  });

  it("says so when the activity can't be loaded, instead of 'Nothing yet.'", async () => {
    const spy = vi.spyOn(DemoBackend.prototype, "listToolCalls").mockRejectedValue(new Error("x"));
    try {
      openConnections();
      await screen.findByText("Couldn't load activity.");
      expect(screen.queryByText("Nothing yet.")).toBeNull();
      expect(screen.getByText("Google Calendar")).toBeTruthy();
    } finally {
      spy.mockRestore();
    }
  });

  it("the preset rows take arrow keys, with one tab stop", async () => {
    openConnections();
    await screen.findByText("Google Calendar");
    act(() => uiActions.setConnectionAdd("google-calendar"));
    const sheet = await screen.findByRole("dialog", { name: "Add a connection" });
    const first = within(sheet).getByRole("radio", { name: "Google Calendar" });
    expect(within(sheet).getByRole("radio", { name: "Any MCP server" }).getAttribute("tabindex")).toBe("-1");
    fireEvent.keyDown(first, { key: "ArrowDown" });
    await waitFor(() => expect(ui.get().connectionAdd?.presetId).toBe("custom"));
    expect(within(sheet).getByRole("radio", { name: "Any MCP server" }).getAttribute("aria-checked")).toBe("true");
    expect(within(sheet).getByRole("radio", { name: "Any MCP server" }).getAttribute("tabindex")).toBe("0");
    expect(first.getAttribute("tabindex")).toBe("-1");
    // The body stays mounted (focus stays on the rows), and the form starts over for the new choice.
    expect((within(sheet).getByLabelText("Name") as HTMLInputElement).value).toBe("");
  });

  it("one tool to review says 'Trust it'", async () => {
    const { backend } = openConnections(DEMO_NOTES_ID);
    await screen.findByText("2 tools say they only look things up. Trust them?");
    await backend.trustConnectionTools(DEMO_NOTES_ID, ["list_tags"]);
    act(() => window.dispatchEvent(new Event("focus")));
    await screen.findByText("1 tool says it only looks things up. Trust it?");
    expect(screen.getByRole("button", { name: "Trust it" })).toBeTruthy();
  });
});
