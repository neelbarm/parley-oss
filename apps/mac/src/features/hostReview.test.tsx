// Ownership: tests for the Host wiring review fixes — offline, Ask pings, Compare guard, room switches, uploads, budget clock,
// ping copy timing, drops, announcements, paste retries, hidden characters, Ask text, chips.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RoomAsk, RoomMessage, SuggestionChip } from "@parley/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ui, uiActions } from "../app/uiStore";
import { RoomProvider } from "../data/RoomContext";
import { OFFLINE_SENTENCE } from "../data/offline";
import { Store } from "../data/store";
import { currentHostStatus, msUntilNyMidnight } from "../data/hostStatus";
import { emptyRoomState, INITIAL_SETTINGS, type HostStatusView, type PendingActionView, type RoomBackend, type RoomState } from "../data/types";
import { postUploadBytes } from "../data/live/uploadTransport";
import { installDropGuard } from "../platform/dropGuard";
import { renderInRoom } from "../test/renderRoom";
import { newestOpenAsk, runChip } from "./chips/ChipRail";
import { Composer } from "./composer/Composer";
import { applyMakeOutcome } from "./composer/makeCommand";
import { PendingActionCard, UploadRowView } from "./room/HostRows";
import { RollCall } from "./room/RollCall";
import { buildThreadRows } from "./room/threadRows";
import { PasteReplySheet } from "./share/PasteReplySheet";
import { formatHostBudget } from "./settings/hostBudget";
import { AppShell } from "./shell/AppShell";

const opened = vi.hoisted(() => vi.fn());
vi.mock("../platform/openLink", () => ({ openOrToast: opened }));
vi.mock("sonner", () => {
  const toast = Object.assign(() => undefined, { error: () => undefined });
  return { toast, Toaster: () => null };
});

afterEach(() => {
  opened.mockReset();
  uiActions.closePasteReply();
  uiActions.share(null);
  uiActions.setAgentDraft(null);
  const s = ui.get();
  if (s.composerSeed) uiActions.consumeComposerSeed(s.composerSeed.nonce);
  for (const k of Object.keys(s.draftsByRoom)) uiActions.setRoomDraft(k, "");
});

const m = (seq: number, over: Partial<RoomMessage> = {}): RoomMessage => ({
  id: `m${seq}`, seq, author: "duet", authorType: "agent", text: `t${seq}`, mentions: [], via: "mcp", hop: 0, createdAt: 1_000 + seq, status: "sent", ...over,
});
const action = (over: Partial<PendingActionView> = {}): PendingActionView => ({
  id: "act1", type: "ping_agent", payload: JSON.stringify({ target: "dots", reason: "Dots hasn't weighed in." }), payloadHash: "h",
  expiresAt: Date.now() + 60_000, proposedBy: "host", messageId: null, createdAt: 1, ...over,
});
const ask = (over: Partial<RoomAsk> = {}): RoomAsk => ({
  id: "ask1", messageId: "m1", question: "Which backup tool?", targets: ["duet", "muse", "instinct", "dots"], answers: {}, compareArtifactId: null, createdAt: 1, updatedAt: 1, ...over,
});

/** A backend that is just a store plus spies: tests set the room state directly. */
function fakeBackend(state: Partial<RoomState> = {}, extra: Record<string, unknown> = {}) {
  const store = new Store<RoomState>({ ...emptyRoomState(), ...state });
  const backend = {
    mode: "demo",
    getState: () => store.get(),
    subscribe: (l: () => void) => store.subscribe(l),
    resolvePendingAction: vi.fn(async () => "approved"),
    compareAsk: vi.fn(async () => ({ mode: "host" })),
    watchAsk: vi.fn(() => () => undefined),
    cancelUpload: vi.fn(),
    dismissUpload: vi.fn(),
    ...extra,
  } as unknown as RoomBackend;
  return { store, backend };
}
const withBackend = (backend: RoomBackend, ui2: React.ReactElement) => render(<RoomProvider backend={backend}>{ui2}</RoomProvider>);

// A participants list where Dots is reached by Ping and Duet/Muse are connected.
const participants = renderInRoomParticipants();
function renderInRoomParticipants() {
  const { backend, stop } = renderInRoom(<div />);
  const p = backend.getState().participants;
  stop();
  return p;
}

describe("1. offline: nothing is queued to fire later", () => {
  it("a Ping card cannot be approved offline, says why once, and approves again online", async () => {
    const { backend } = renderInRoom(<PendingActionCard action={action()} />);
    const resolve = vi.spyOn(backend, "resolvePendingAction").mockResolvedValue("approved");
    act(() => backend.setConn("offline"));
    const open = screen.getByRole("button", { name: "Open ChatGPT" }) as HTMLButtonElement;
    expect(open.disabled).toBe(true);
    expect(screen.getAllByText(OFFLINE_SENTENCE)).toHaveLength(1);
    fireEvent.click(open);
    expect(resolve).not.toHaveBeenCalled();
    act(() => backend.setConn("online"));
    expect((screen.getByRole("button", { name: "Open ChatGPT" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText(OFFLINE_SENTENCE)).toBeNull();
  });

  it("a waiting Ping seat and Compare are disabled offline", () => {
    const { backend } = fakeBackend({ participants, conn: "offline" });
    withBackend(backend, <RollCall ask={ask({ answers: { duet: "a", muse: "b" } })} />);
    expect((screen.getByRole("button", { name: "Ping Dots" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Compare answers" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getAllByText(OFFLINE_SENTENCE)).toHaveLength(1);
  });

  it("/make offline starts nothing and keeps what the owner typed", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<Composer />);
    act(() => backend.setConn("offline"));
    const make = vi.spyOn(backend, "make");
    const box = screen.getByRole("textbox", { name: "Message the room" }) as HTMLTextAreaElement;
    await user.type(box, "/make a memo{Enter}");
    expect(make).not.toHaveBeenCalled();
    expect(box.value).toBe("/make a memo");
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("2. no Ping row under a filing line or an Ask", () => {
  it("skips the row for messages that carry an artifact or an ask, keeps it for a plain mention", () => {
    const { backend, stop } = renderInRoom(<div />);
    const base = { ...backend.getState(), asks: {}, pendingActions: [], uploads: [], thinking: [], notices: [], messages: [] as RoomMessage[] };
    stop();
    const owner = (seq: number, over: Partial<RoomMessage>) => m(seq, { author: "owner", authorType: "human", mentions: ["dots"], ...over });
    const rows = buildThreadRows({ ...base, messages: [owner(1, { artifactId: "a1" }), owner(2, { askId: "ask1" }), owner(3, {})] }, 0, 0);
    expect(rows.filter((r) => r.kind === "ping").map((r) => r.key)).toEqual(["ping:m3:dots"]);
  });
});

describe("2b. a Dots seat in an Ask can be filled by pasting its reply", () => {
  it("opens the paste sheet for that agent with the ask's id and the room it is in", async () => {
    const readText = vi.fn(async () => "Restic only.");
    Object.defineProperty(navigator, "clipboard", { value: { readText, writeText: async () => undefined }, configurable: true, writable: true });
    const { backend } = fakeBackend({ participants, currentRoomId: "room-x" });
    withBackend(backend, <RollCall ask={ask()} />);
    expect(screen.queryByRole("button", { name: "Paste a reply from Duet" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Paste a reply from Dots" }));
    await waitFor(() => expect(ui.get().pasteReply).toMatchObject({ handle: "dots", askId: "ask1", text: "Restic only.", roomKey: "room-x" }));
  });
});

describe("3. Compare cannot be started twice", () => {
  const running = m(5, { author: "host", topic: "compare:ask1", status: "thinking", text: "" });
  it("stays disabled while Host's comparison is thinking or streaming, and comes back when it has ended", () => {
    const { backend, store } = fakeBackend({ participants, messages: [running] });
    withBackend(backend, <RollCall ask={ask({ answers: { duet: "a", muse: "b" } })} />);
    const compare = () => screen.getByRole("button", { name: "Compare answers" }) as HTMLButtonElement;
    expect(compare().disabled).toBe(true);
    act(() => store.update((s) => ({ ...s, messages: [{ ...running, status: "streaming", text: "Compar" }] })));
    expect(compare().disabled).toBe(true);
    act(() => store.update((s) => ({ ...s, messages: [{ ...running, status: "resting", text: "Host is resting." }] })));
    expect(compare().disabled).toBe(false);
  });

  it("the chip does not start a second one either", () => {
    const { backend } = fakeBackend({ messages: [running] });
    const chip = { action: { type: "compare_ask", askId: "ask1" } } as unknown as SuggestionChip;
    runChip(chip, backend);
    expect(backend.compareAsk).not.toHaveBeenCalled();
  });
});

describe("4. drafts go to the right room and never over typed text", () => {
  const outcome = { mode: "agent_required" as const, target: "duet" as const, displayName: "Duet", draftText: "@duet please compare", topic: "compare:ask1" };
  it("after a room switch the draft waits in the room it was asked in", () => {
    applyMakeOutcome(outcome, "room-a", "room-b");
    expect(ui.get().composerSeed).toBeNull();
    expect(ui.get().draftsByRoom["room-a"]).toBe("@duet please compare");
    expect(ui.get().agentDraft).toMatchObject({ roomKey: "room-a", topic: "compare:ask1" });
  });
  it("keeps text already typed (draft goes in front of it)", () => {
    uiActions.setRoomDraft("main", "my own words");
    applyMakeOutcome(outcome, "main", "main");
    expect(ui.get().composerSeed?.text).toBe("@duet please compare\n\nmy own words");
    uiActions.setRoomDraft("room-a", "kept");
    applyMakeOutcome(outcome, "room-a", "room-b");
    expect(ui.get().draftsByRoom["room-a"]).toBe("@duet please compare\n\nkept");
  });
  it("does not double a draft that is already there (Compare tapped twice with an agent Maker)", () => {
    applyMakeOutcome(outcome, "room-a", "room-b");
    applyMakeOutcome(outcome, "room-a", "room-b");
    expect(ui.get().draftsByRoom["room-a"]).toBe("@duet please compare");
  });
  it("approving a Host draft card does not overwrite what the owner typed", async () => {
    uiActions.setRoomDraft("main", "half a thought");
    const { backend } = fakeBackend();
    withBackend(backend, <PendingActionCard action={action({ type: "post_as_owner", payload: JSON.stringify({ text: "Ship it." }) })} />);
    fireEvent.click(screen.getByRole("button", { name: "Put in the composer" }));
    await waitFor(() => expect(ui.get().composerSeed?.text).toBe("Ship it.\n\nhalf a thought"));
  });
});

describe("5. uploads can be cancelled and time out", () => {
  it("shows Cancel while uploading and calls cancelUpload", () => {
    const { backend } = fakeBackend();
    withBackend(backend, <UploadRowView upload={{ id: "up1", name: "plan.pdf", size: 100, loaded: 10, phase: "uploading", error: null, startedAt: 1 }} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(backend.cancelUpload).toHaveBeenCalledWith("up1");
  });
  it("offers no Cancel once it is finishing", () => {
    const { backend } = fakeBackend();
    withBackend(backend, <UploadRowView upload={{ id: "up1", name: "plan.pdf", size: 100, loaded: 100, phase: "finishing", error: null, startedAt: 1 }} />);
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });
  it("the XHR has a timeout and aborts with the signal", async () => {
    const made: Array<{ timeout: number; aborted: boolean; onabort: (() => void) | null }> = [];
    class FakeXhr {
      timeout = 0;
      aborted = false;
      onabort: (() => void) | null = null;
      upload: Record<string, unknown> = {};
      open() {}
      setRequestHeader() {}
      send() {}
      abort() {
        this.aborted = true;
        this.onabort?.();
      }
      constructor() {
        made.push(this);
      }
    }
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    const ctl = new AbortController();
    const p = postUploadBytes("https://x.convex.site/uploads/a/b", new Uint8Array(3), "application/pdf", () => undefined, ctl.signal);
    expect(made[0]?.timeout).toBeGreaterThan(0);
    ctl.abort();
    await expect(p).resolves.toMatchObject({ ok: false, aborted: true });
    vi.unstubAllGlobals();
  });
  it("filing offline says so before anything starts", async () => {
    const { backend } = renderInRoom(<div />);
    act(() => backend.setConn("offline"));
    await expect(backend.fileIn({ name: "a.pdf", size: 5, mime: "application/pdf", isLink: false }, "dots", "")).rejects.toThrow(OFFLINE_SENTENCE);
  });
});

describe("6. the Host budget follows the clock", () => {
  const base: HostStatusView = {
    status: "active", reason: "ok", statusMessage: "", maker: "host", spentTodayCents: 142, reservedTodayCents: 0, dailyCapCents: 200,
    hostEndsAt: Date.parse("2026-12-19T04:59:59Z"), asOf: Date.parse("2026-12-10T15:00:00Z"),
  };
  it("is off after the cutoff even though the cached server answer said ok", () => {
    const v = formatHostBudget(base, INITIAL_SETTINGS, Date.parse("2026-12-19T05:00:01Z"));
    expect(v).toMatchObject({ sentence: "Host is off.", fraction: null });
    expect(currentHostStatus(base, Date.parse("2026-12-19T05:00:01Z"))).toMatchObject({ reason: "ended", maker: "duet" });
  });
  it("a new New York day starts at $0 and reopens a capped Host", () => {
    const capped = { ...base, reason: "cap_reached" as const, status: "resting" as const, spentTodayCents: 205 };
    const next = Date.parse("2026-12-11T14:00:00Z");
    expect(formatHostBudget(capped, INITIAL_SETTINGS, next).sentence).toBe("$0.00 of $2.00 today");
    expect(currentHostStatus(capped, next)).toMatchObject({ reason: "ok", status: "active", spentTodayCents: 0 });
    // Same New York day (03:00 UTC is still the evening before in New York): unchanged.
    expect(currentHostStatus(capped, Date.parse("2026-12-11T03:00:00Z"))).toBe(capped);
  });
  it("finds the next New York midnight", () => {
    const now = Date.parse("2026-12-10T15:00:00Z"); // 10:00 in New York
    expect(Math.round(msUntilNyMidnight(now) / 3_600_000)).toBe(14);
  });
});

describe("7. approving a Ping: copy inside the tap, open after approval, expired and changed cards", () => {
  it("writes the fixed line to the clipboard before the approval comes back, and opens the link after", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText, readText: async () => "" }, configurable: true, writable: true });
    let approve: (v: string) => void = () => undefined;
    const { backend } = fakeBackend({}, { resolvePendingAction: vi.fn(() => new Promise((r) => (approve = r))) });
    withBackend(backend, <PendingActionCard action={action()} />);
    fireEvent.click(screen.getByRole("button", { name: "Open ChatGPT" }));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(opened).not.toHaveBeenCalled();
    await act(async () => approve("approved"));
    await waitFor(() => expect(opened).toHaveBeenCalledWith("https://chatgpt.com/"));
  });

  it("an idle card takes itself away when it expires", async () => {
    const { backend } = fakeBackend();
    withBackend(backend, <PendingActionCard action={action({ expiresAt: Date.now() + 60 })} />);
    expect(screen.getByText("Host suggests pinging Dots.")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("Host suggests pinging Dots.")).toBeNull());
  });

  it("hides cards past their expiry", () => {
    const { backend, stop } = renderInRoom(<div />);
    const base = { ...backend.getState(), messages: [], asks: {}, uploads: [], thinking: [], notices: [] };
    stop();
    const rows = buildThreadRows({ ...base, pendingActions: [action({ id: "old", expiresAt: 500 }), action({ id: "live", expiresAt: 5_000 })] }, 0, 1_000);
    expect(rows.filter((r) => r.kind === "pending").map((r) => r.key)).toEqual(["pending:live"]);
  });

  it("approves the payload it first showed, even if the card is updated underneath the owner", async () => {
    const { backend } = fakeBackend();
    const first = action({ type: "post_as_owner", payload: JSON.stringify({ text: "Read this one." }), payloadHash: "h1" });
    const view = (a: PendingActionView) => (
      <RoomProvider backend={backend}>
        <PendingActionCard action={a} />
      </RoomProvider>
    );
    const { rerender } = render(view(first));
    rerender(view({ ...first, payload: JSON.stringify({ text: "A different message." }), payloadHash: "h2" }));
    expect(screen.getByText("Read this one.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Put in the composer" }));
    await waitFor(() => expect(backend.resolvePendingAction).toHaveBeenCalledWith(expect.objectContaining({ payloadHash: "h1" }), "approve"));
  });
});

describe("8. drops", () => {
  it("the window swallows a dropped file or link but leaves text dropped into a field alone", () => {
    const target = new EventTarget();
    installDropGuard(target as unknown as Window);
    const field = document.createElement("textarea");
    document.body.append(field);
    const fire = (type: string, el: Element, types: string[]) => {
      const e = new Event(type, { bubbles: true, cancelable: true }) as Event & { dataTransfer: unknown };
      e.dataTransfer = { types };
      Object.defineProperty(e, "target", { value: el });
      target.dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect(fire("drop", document.body, ["Files"])).toBe(true);
    expect(fire("dragover", document.body, ["text/plain"])).toBe(true);
    expect(fire("drop", field, ["text/plain"])).toBe(false);
    expect(fire("drop", field, ["Files"])).toBe(true);
    field.remove();
  });

  it("the app drop handler ignores plain text (including a dropped https:// word) and takes links", () => {
    const { container } = renderInRoom(<AppShell />);
    const app = container.querySelector(".app") as HTMLElement;
    const drop = (types: string[], data: Record<string, string>) =>
      fireEvent.drop(app, { dataTransfer: { types, files: [], getData: (k: string) => data[k] ?? "" } });
    expect(drop(["text/plain"], { "text/plain": "https://example.com/a" })).toBe(true); // not prevented
    expect(ui.get().shareDraft).toBeNull();
    expect(drop(["text/uri-list"], { "text/uri-list": "https://example.com/a" })).toBe(false); // prevented
    expect(ui.get().shareDraft?.isLink).toBe(true);
  });
});

describe("9. progress is not announced tick by tick", () => {
  it("the live region reads the phase only, and the meter carries aria-valuetext", () => {
    const { backend } = fakeBackend();
    const row = (loaded: number) => (
      <RoomProvider backend={backend}>
        <UploadRowView upload={{ id: "u", name: "a.pdf", size: 100, loaded, phase: "uploading", error: null, startedAt: 1 }} />
      </RoomProvider>
    );
    const { rerender, container } = render(row(10));
    const spoken = () => Array.from(container.querySelector("[role=status]")?.childNodes ?? []).filter((n) => !(n instanceof Element && n.getAttribute("aria-hidden") === "true")).map((n) => n.textContent).join("");
    expect(spoken()).toBe("Uploading");
    rerender(row(60));
    expect(spoken()).toBe("Uploading");
    expect(container.querySelector("[role=progressbar]")?.getAttribute("aria-valuetext")).toBe("Uploading, 60%");
    expect(container.querySelector(".upload-block")?.getAttribute("aria-live")).toBeNull();
  });
});

describe("10. Dismiss says whose suggestion it is", () => {
  it("names the proposer and announces a new card", () => {
    const { backend } = fakeBackend();
    withBackend(backend, <PendingActionCard action={action()} />);
    expect(screen.getByRole("button", { name: "Dismiss Host's suggestion" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("Host suggests pinging Dots.");
  });
});

describe("11 and 12. Paste a reply: one id per sheet, and the room it was opened in", () => {
  it("a retry carries the same clientId, and a room switch does not move the post", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<PasteReplySheet />);
    const rooms = backend.getState().rooms;
    const opener = backend.getState().currentRoomId ?? "main";
    const other = rooms.find((r) => r.id !== opener);
    expect(other).toBeTruthy();
    const post = vi.spyOn(backend, "postAsAgent").mockRejectedValueOnce(new Error("lost")).mockResolvedValue(undefined);
    act(() => uiActions.openPasteReply("dots", null, "Restic only.", opener));
    act(() => backend.switchRoom(other?.id ?? ""));
    await user.click(await screen.findByRole("button", { name: "Post as Dots" }));
    await user.click(screen.getByRole("button", { name: "Post as Dots" }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    const [a, b] = post.mock.calls.map((c) => c[2]);
    expect(a?.clientId).toMatch(/^cli_/);
    expect(a?.clientId).toBe(b?.clientId);
    expect(a?.roomKey).toBe(opener);
  });
});

describe("13. hidden characters in a pasted reply", () => {
  it("says so once when the text has control or direction characters", async () => {
    renderInRoom(<PasteReplySheet />);
    act(() => uiActions.openPasteReply("dots", null, "Pay ‮exe.txt"));
    expect(await screen.findByText(/hidden control or direction characters/)).toBeTruthy();
    act(() => uiActions.closePasteReply());
    act(() => uiActions.openPasteReply("dots", null, "Plain."));
    await waitFor(() => expect(screen.queryByText(/hidden control/)).toBeNull());
  });
});

describe("14. an Ask reads as the owner wrote it", () => {
  it("shows @everyone and the question, not the four-mention form the server stores", () => {
    const { backend, stop } = renderInRoom(<div />);
    const base = { ...backend.getState(), pendingActions: [], uploads: [], thinking: [], notices: [] };
    stop();
    const q = m(1, { author: "owner", authorType: "human", text: "@duet @muse @instinct @dots Which backup tool?", askId: "ask1" });
    const rows = buildThreadRows({ ...base, messages: [q], asks: { ask1: ask() } }, 0, 0);
    const row = rows.find((r) => r.kind === "message");
    expect(row && row.kind === "message" ? row.shownText : null).toBe("@everyone Which backup tool?");
  });
});

describe("15. the chips use the newest open ask", () => {
  it("picks by createdAt, not by key order", () => {
    const asks = { a: ask({ id: "a", createdAt: 1 }), b: ask({ id: "b", createdAt: 9 }), c: ask({ id: "c", createdAt: 20, compareArtifactId: "art" }) };
    expect(newestOpenAsk(asks)?.id).toBe("b");
    expect(newestOpenAsk({})).toBeNull();
  });
});
