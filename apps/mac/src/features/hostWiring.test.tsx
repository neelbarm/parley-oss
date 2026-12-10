// Ownership: UI-side tests for the Host wiring — budget sentence, /make parsing, thread rows (roll-call anchor, Host floor,
// cards), pending card approve/dismiss, Paste a reply confirmation, roll-call filling, upload refusal in the share sheet.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RoomAsk, RoomMessage } from "@parley/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { uiActions } from "../app/uiStore";
import type { DemoBackend } from "../data/demo/demoBackend";
import { RoomProvider } from "../data/RoomContext";
import { emptyRoomState, INITIAL_SETTINGS, type HostStatusView, type PendingActionView } from "../data/types";
import { renderInRoom } from "../test/renderRoom";
import { formatHostBudget } from "./settings/hostBudget";
import { makeSourceIds, parseMakeCommand } from "./composer/makeCommand";
import { buildThreadRows } from "./room/threadRows";
import { PendingActionCard } from "./room/HostRows";
import { PingChip } from "./room/PingChip";
import { RollCall } from "./room/RollCall";
import { PasteReplySheet } from "./share/PasteReplySheet";
import { ShareInSheet } from "./share/ShareInSheet";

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
});

// The budget tests run on a fixed clock, so a cutoff in the fixtures cannot turn them red once the real date passes it.
const NOW = Date.parse("2026-12-10T15:00:00Z");
/** A deployment that sets HOST_ENDS_AT=2026-12-18 (by default there is no end date). */
const ENDS_AT = Date.parse("2026-12-19T04:59:59Z");
const status = (over: Partial<HostStatusView> = {}): HostStatusView => ({
  status: "active",
  reason: "ok",
  statusMessage: "Host is active",
  maker: "host",
  spentTodayCents: 142,
  reservedTodayCents: 30,
  dailyCapCents: 200,
  hostEndsAt: ENDS_AT,
  asOf: NOW,
  ...over,
});

describe("Host budget sentence (Settings)", () => {
  it("with no end date (the default) shows only the daily reset, never a cutoff date", () => {
    expect(formatHostBudget(status({ hostEndsAt: null }), INITIAL_SETTINGS, NOW)).toEqual({ sentence: "$1.42 of $2.00 today (+$0.30 running)", detail: "Resets at midnight New York time.", fraction: 0.71 });
    expect(INITIAL_SETTINGS.hostEndsAt).toBeNull();
  });
  it("reads '$1.42 of $2.00 today' with a plain meter and the cutoff date", () => {
    expect(formatHostBudget(status(), INITIAL_SETTINGS, NOW)).toEqual({ sentence: "$1.42 of $2.00 today (+$0.30 running)", detail: "Resets at midnight New York time. Host is off after Dec 18.", fraction: 0.71 });
  });
  it("after its end date says Host is off and who makes instead (from host:status, not the local clock)", () => {
    expect(formatHostBudget(status({ status: "resting", reason: "ended", maker: "duet" }), INITIAL_SETTINGS, NOW)).toEqual({
      sentence: "Host is off.",
      detail: "Duet makes documents when asked.",
      fraction: null,
    });
    expect(formatHostBudget(null, { ...INITIAL_SETTINGS, maker: "muse", hostEndsAt: ENDS_AT }, ENDS_AT + 1).detail).toBe("Muse makes documents when asked.");
  });
  it("cap reached and missing key are one calm sentence each", () => {
    const capped = formatHostBudget(status({ status: "resting", reason: "cap_reached", spentTodayCents: 205, reservedTodayCents: 0 }), INITIAL_SETTINGS, NOW);
    expect(capped).toMatchObject({ sentence: "$2.05 of $2.00 today", fraction: 1 });
    expect(capped.detail).toBe("Host has spent today's $2.00. Duet makes documents until tomorrow.");
    expect(formatHostBudget(status({ status: "resting", reason: "missing_key", spentTodayCents: 0 }), INITIAL_SETTINGS, NOW).detail).toMatch(/Anthropic key/);
  });
});

describe("/make parsing", () => {
  it("maps kinds and keeps the rest as instructions", () => {
    expect(parseMakeCommand("/make a to-do list for Friday")).toEqual({ kind: "todo", instructions: "for Friday" });
    expect(parseMakeCommand("/make compare answers")).toEqual({ kind: "compare" });
    expect(parseMakeCommand("/make plan")).toEqual({ kind: "plan" });
    expect(parseMakeCommand("/make today's brief ")).toEqual({ kind: "today" });
    expect(parseMakeCommand("/make the gist of this")).toEqual({ kind: "memo", instructions: "the gist of this" });
    expect(parseMakeCommand("make a list")).toBeNull();
  });
  it("uses the picked message when it is in this room, else the recent ones (never Host's empty floor row)", () => {
    const msgs = [1, 2, 3].map((n) => ({ id: `m${n}`, seq: n, text: n === 3 ? "" : "x", status: n === 3 ? "thinking" : "sent" })) as RoomMessage[];
    expect(makeSourceIds(msgs, "m2")).toEqual(["m2"]);
    expect(makeSourceIds(msgs, "elsewhere")).toEqual(["m1", "m2"]);
  });
});

const m = (seq: number, over: Partial<RoomMessage> = {}): RoomMessage => ({
  id: `m${seq}`, seq, author: "duet", authorType: "agent", text: `t${seq}`, mentions: [], via: "mcp", hop: 0, createdAt: 1_000 + seq, status: "sent", ...over,
});
const action = (over: Partial<PendingActionView> = {}): PendingActionView => ({
  id: "act1", type: "ping_agent", payload: JSON.stringify({ target: "dots", reason: "Dots hasn't weighed in." }), payloadHash: "h",
  expiresAt: Date.now() + 60_000, proposedBy: "host", messageId: null, createdAt: 1, ...over,
});

describe("thread rows for Host wiring", () => {
  it("puts the roll-call under the question only, not under answers that carry the same askId", () => {
    const ask: RoomAsk = { id: "ask1", messageId: "m1", question: "q", targets: ["duet", "muse"], answers: { duet: "m2" }, compareArtifactId: null, createdAt: 1, updatedAt: 2 };
    const s = { ...emptyRoomState(), messages: [m(1, { author: "owner", authorType: "human", askId: "ask1" }), m(2, { askId: "ask1" }), m(3, { author: "host", askId: "ask1" })], asks: { ask1: ask } };
    const rows = buildThreadRows(s, 0, 0);
    expect(rows.filter((r) => r.kind === "rollcall")).toHaveLength(1);
    expect(rows.findIndex((r) => r.kind === "rollcall")).toBe(rows.findIndex((r) => r.key === "m1") + 1);
  });

  it("shows Host's empty thinking row as the floor line, puts Host cards under their message, keeps Ask pings off the thread", () => {
    const askPing = action({ id: "act-ask", proposedBy: "owner", payload: JSON.stringify({ askId: "ask1", target: "dots", question: "q", messageId: "m1", seq: 1 }) });
    const s = {
      ...emptyRoomState(),
      messages: [m(1), m(2, { author: "host", via: "host", text: "" , status: "thinking" }), m(3, { author: "host", via: "host" })],
      thinking: [{ id: "m2", handle: "host" as const, startedAt: 1 }],
      pendingActions: [action({ messageId: "m3" }), action({ id: "act-loose" }), askPing],
      uploads: [{ id: "u1", name: "plan.pdf", size: 10, loaded: 4, phase: "uploading" as const, error: null, startedAt: 1 }],
    };
    const rows = buildThreadRows(s, 0, 0);
    expect(rows.some((r) => r.key === "m2")).toBe(false);
    expect(rows.map((r) => r.key).slice(-5)).toEqual(["m3", "pending:act1", "pending:act-loose", "upload:u1", "think:m2"]);
    expect(rows.some((r) => r.key === "pending:act-ask")).toBe(false);
  });
});

describe("pending action cards", () => {
  it("approve opens the prepared ping link only after the server says approved; dismiss does nothing else", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<PendingActionCard action={action()} />);
    const resolve = vi.spyOn(backend, "resolvePendingAction").mockResolvedValue("approved");
    expect(screen.getByText("Host suggests pinging Dots.")).toBeTruthy();
    expect(screen.getByText("Dots hasn't weighed in.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Open ChatGPT" }));
    await waitFor(() => expect(opened).toHaveBeenCalledWith("https://chatgpt.com/"));
    expect(resolve).toHaveBeenCalledWith(expect.objectContaining({ id: "act1" }), "approve");

    opened.mockReset();
    resolve.mockResolvedValue("expired");
    await user.click(screen.getByRole("button", { name: "Open ChatGPT" }));
    await act(async () => undefined);
    expect(opened).not.toHaveBeenCalled();

    resolve.mockResolvedValue("dismissed");
    await user.click(screen.getByRole("button", { name: /^Dismiss/ }));
    expect(resolve).toHaveBeenLastCalledWith(expect.objectContaining({ id: "act1" }), "dismiss");
    expect(opened).not.toHaveBeenCalled();
  });

  it("puts exactly the text the card shows into the composer, with hidden bidi characters made visible", async () => {
    const user = userEvent.setup();
    const seed = vi.spyOn(uiActions, "seedComposer");
    const raw = "Pay \u202Eexe.txt";
    const { backend } = renderInRoom(<PendingActionCard action={action({ id: "b", type: "post_as_owner", payload: JSON.stringify({ text: raw }) })} />);
    vi.spyOn(backend, "resolvePendingAction").mockResolvedValue("approved");
    const shown = document.querySelector(".pending-quote")?.textContent ?? "";
    await user.click(screen.getByRole("button", { name: "Put in the composer" }));
    await waitFor(() => expect(seed).toHaveBeenCalledWith(shown.trim()));
    expect(seed.mock.calls[0]?.[0]).not.toContain("\u202E");
    seed.mockRestore();
  });

  it("a Host-drafted message only goes into the composer; unknown types are dismiss-only", async () => {
    const user = userEvent.setup();
    const seed = vi.spyOn(uiActions, "seedComposer");
    const { backend } = renderInRoom(
      <>
        <PendingActionCard action={action({ id: "p", type: "post_as_owner", payload: JSON.stringify({ text: "Ship it tonight." }) })} />
        <PendingActionCard action={action({ id: "x", type: "mcp_tool_call", payload: "{}" })} />
      </>,
    );
    vi.spyOn(backend, "resolvePendingAction").mockResolvedValue("approved");
    const send = vi.spyOn(backend, "send");
    await user.click(screen.getByRole("button", { name: "Put in the composer" }));
    await waitFor(() => expect(seed).toHaveBeenCalledWith("Ship it tonight."));
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByText("Host proposed something Parley can't do from here.")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Dismiss/ })).toHaveLength(2);
    seed.mockRestore();
  });
});

describe("Paste a reply", () => {
  it("reads the clipboard only after the tap, shows the text, and posts as the agent only on confirm", async () => {
    const user = userEvent.setup();
    const readText = vi.fn(async () => "Restic only, nightly at 03:00.");
    Object.defineProperty(navigator, "clipboard", { value: { readText, writeText: async () => undefined }, configurable: true, writable: true });
    const { backend } = renderInRoom(
      <>
        <PingChip handle="dots" askId="ask-tm" />
        <PasteReplySheet />
      </>,
    );
    const post = vi.spyOn(backend, "postAsAgent");
    expect(readText).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Paste a reply" }));
    expect(readText).toHaveBeenCalledTimes(1);
    const box = (await screen.findByRole("textbox", { name: "Reply from Dots" })) as HTMLTextAreaElement;
    expect(box.value).toBe("Restic only, nightly at 03:00.");
    expect(screen.getByText(/pasted by you/)).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Post as Dots" }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("dots", "Restic only, nightly at 03:00.", { askId: "ask-tm", clientId: expect.stringMatching(/^cli_/), roomKey: expect.any(String) }));
    await waitFor(() => expect(backend.getState().messages.at(-1)).toMatchObject({ author: "dots", via: "paste", text: "Restic only, nightly at 03:00." }));
  });

  it("Cancel posts nothing", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<PasteReplySheet />);
    const post = vi.spyOn(backend, "postAsAgent");
    act(() => uiActions.openPasteReply("dots", null, "something"));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(post).not.toHaveBeenCalled();
  });
});

describe("Ask everyone roll-call", () => {
  it("lights fill as answers land and Compare appears at 2", async () => {
    const { backend } = renderInRoom(<div />);
    const ask: RoomAsk = { id: "ask1", messageId: "m1", question: "q", targets: ["duet", "muse", "instinct", "dots"], answers: {}, compareArtifactId: null, createdAt: 1, updatedAt: 1 };
    const view = (a: RoomAsk) => render(<RollCallHarness backend={backend} ask={a} />);
    const first = view(ask);
    expect(first.container.querySelector(".rollcall-tally")?.textContent).toMatch(/0.*4/);
    expect(screen.queryByRole("button", { name: "Compare answers" })).toBeNull();
    first.unmount();
    view({ ...ask, answers: { duet: "m2", muse: "m3" } });
    expect(screen.getByRole("button", { name: "Compare answers" })).toBeTruthy();
    const compare = vi.spyOn(backend, "compareAsk").mockResolvedValue({ mode: "host" });
    fireEvent.click(screen.getByRole("button", { name: "Compare answers" }));
    expect(compare).toHaveBeenCalledWith("ask1");
  });
});

function RollCallHarness({ backend, ask }: { backend: DemoBackend; ask: RoomAsk }) {
  return (
    <RoomProvider backend={backend}>
      <RollCall ask={ask} />
    </RoomProvider>
  );
}

describe("share sheet refusals", () => {
  it("says a non-media file over 10 MB is too big before anything is read, and allows 12 MB video up to 50 MB", () => {
    renderInRoom(<ShareInSheet />);
    act(() => uiActions.share({ name: "huge.pdf", size: 12 * 1024 * 1024, mime: "application/pdf", isLink: false }));
    expect(screen.getByRole("alert").textContent).toBe("That file is 12.0 MB. Parley takes files of that kind up to 10 MB.");
    expect((screen.getByRole("button", { name: "File into room" }) as HTMLButtonElement).disabled).toBe(true);

    act(() => uiActions.share({ name: "clip.mov", size: 12 * 1024 * 1024, mime: "video/quicktime", isLink: false }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect((screen.getByRole("button", { name: "File into room" }) as HTMLButtonElement).disabled).toBe(false);

    act(() => uiActions.share({ name: "huge.mov", size: 52 * 1024 * 1024, mime: "video/quicktime", isLink: false }));
    expect(screen.getByRole("alert").textContent).toBe("That file is 52.0 MB. Parley takes files of that kind up to 50 MB.");
    expect((screen.getByRole("button", { name: "File into room" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
