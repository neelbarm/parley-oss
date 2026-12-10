// Ownership: V6 review fix B1/S6/S9 — Run it needs every argument line shown whole (room card and Today's Needs you), and a
// tool's name can't make a destructive call read like a look-up. A cut line (a long value, a long list, a big object) keeps Run
// it off whatever the owner scrolls; a whole request still runs the frozen payload.
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Tooltip } from "@base-ui/react/tooltip";
import { afterEach, describe, expect, it, vi } from "vitest";
import { describeArguments } from "@parley/core";
import { RoomProvider } from "../../data/RoomContext";
import { sha256Hex } from "../../data/uploadCheck";
import { emptyRoomState, type PendingActionView, type QuestionView, type RoomBackend, type RoomState } from "../../data/types";
import { renderInRoom } from "../../test/renderRoom";
import { NeedsYou } from "../today/TodayPlace";
import { CUT_SHORT_SENTENCE, PendingActionCard } from "./HostRows";
import { humanToolAction } from "./pendingActions";

vi.mock("sonner", () => {
  const toast = Object.assign(() => undefined, { error: () => undefined });
  return { toast, Toaster: () => null };
});

afterEach(() => {
  delete (HTMLElement.prototype as unknown as Record<string, unknown>)["scrollHeight"];
  delete (HTMLElement.prototype as unknown as Record<string, unknown>)["clientHeight"];
});

async function action(args: unknown, tool = "append_note", over: Partial<PendingActionView> = {}): Promise<PendingActionView> {
  const payload = JSON.stringify({ args, connectorId: "c", connectorName: "Notes", tool });
  return {
    id: "act-cut",
    type: "mcp_tool_call",
    payload,
    payloadHash: await sha256Hex(payload),
    expiresAt: Date.now() + 3_600_000,
    proposedBy: "duet",
    messageId: null,
    createdAt: 1,
    argsDisplay: JSON.stringify(JSON.parse(payload), null, 2),
    ...over,
  };
}

/** Requests the core describer cuts, each in a different way. */
const CUT_ARGS: Array<[string, unknown]> = [
  ["a 300-character value", { body: "x".repeat(300) }],
  ["an 11-item list", { to: Array.from({ length: 11 }, (_, i) => `a${i}@example.com`) }],
  ["an object with more than 64 leaves", { rows: Object.fromEntries(Array.from({ length: 70 }, (_, i) => [`k${i}`, `v${i}`])) }],
];

function scrolledToEnd() {
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get: () => 600 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 260 });
}

describe("a cut request on the room card", () => {
  it.each(CUT_ARGS)("%s keeps Run it off, even after the owner scrolls to the end", async (_name, args) => {
    // The describer really does cut these (so this stays true if the limits move).
    expect(describeArguments(args).some((l) => l.truncated || l.hidden)).toBe(true);
    scrolledToEnd();
    const { backend } = renderInRoom(<PendingActionCard action={await action(args)} />);
    const resolve = vi.spyOn(backend, "resolvePendingAction");
    const run = screen.getByRole("button", { name: "Run it" }) as HTMLButtonElement;
    expect(run.disabled).toBe(true);
    expect(screen.getByText(CUT_SHORT_SENTENCE)).toBeTruthy();
    expect(screen.queryByText("This is exactly what it will send.")).toBeNull();
    const sheet = document.querySelector(".args-sheet") as HTMLElement;
    Object.defineProperty(sheet, "scrollTop", { configurable: true, value: 400 });
    fireEvent.scroll(sheet);
    expect(run.disabled).toBe(true);
    // Return on the card doesn't run it either, and Not now still works.
    fireEvent.keyDown(document.querySelector(".approval-card")!, { key: "Enter" });
    fireEvent.click(run);
    expect(resolve).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /^Not now/ })).toBeTruthy();
  });

  it("a value at the limit is shown whole and runs the frozen payload", async () => {
    const user = userEvent.setup();
    const act = await action({ body: "x".repeat(200) });
    const { backend } = renderInRoom(<PendingActionCard action={act} />);
    const resolve = vi.spyOn(backend, "resolvePendingAction").mockResolvedValue("approved");
    expect(screen.getByText("This is exactly what it will send.")).toBeTruthy();
    expect(screen.queryByText(CUT_SHORT_SENTENCE)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Run it" }));
    expect((resolve.mock.calls[0]?.[0] as PendingActionView).payload).toBe(act.payload);
  });
});

describe("the approval sentence for a name that says more than a look-up or a change", () => {
  it.each([
    ["read_and_delete_messages", "Gmail"],
    ["set_up_forwarding", "Gmail"],
  ])("%s reads neutrally and opens Details", async (tool, connector) => {
    expect(humanToolAction(tool, connector)).toBe("use a Gmail action");
    const act = await action({ q: "x" }, tool, {});
    renderInRoom(<PendingActionCard action={act} />);
    const status = screen.getAllByRole("status")[0]!;
    expect(status.textContent).toBe("Duet wants to use a Notes action");
    // Details is open by default for a connection call: the real name is on screen.
    expect(screen.getByText(tool)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/look up|change an/);
  });

  it("a known verb and one noun still reads as before", () => {
    expect(humanToolAction("append_note", "Notes")).toBe("add a note to Notes");
    expect(humanToolAction("list_events", "Calendar")).toBe("look up an event in Calendar");
    expect(humanToolAction("frobnicate", "Notes")).toBe("use Notes");
  });
});

describe("Today's Needs you", () => {
  function mount(state: Partial<RoomState>, backend: Partial<RoomBackend> = {}) {
    const full = { ...emptyRoomState(), phase: "ready" as const, roomName: "Main", ...state };
    const fake = { mode: "live", getState: () => full, subscribe: () => () => undefined, ...backend } as unknown as RoomBackend;
    return render(
      <Tooltip.Provider>
        <RoomProvider backend={fake}>
          <NeedsYou />
        </RoomProvider>
      </Tooltip.Provider>,
    );
  }
  const review = () => screen.getByRole("button", { name: "Review" });
  const runIt = () => screen.getByRole("button", { name: "Run it" }) as HTMLButtonElement;

  it.each(CUT_ARGS)("%s keeps Run it off and says why", async (_name, args) => {
    const resolve = vi.fn(async () => "approved" as const);
    mount({ pendingActions: [await action(args)] }, { resolvePendingAction: resolve });
    await userEvent.click(review());
    expect(runIt().disabled).toBe(true);
    expect(screen.getByText(new RegExp(CUT_SHORT_SENTENCE.replace(/[.']/g, "."))).textContent).toContain("cut short");
    fireEvent.click(runIt());
    expect(resolve).not.toHaveBeenCalled();
  });

  it("Review is one toggle that keeps focus and says whether it is open; a whole request runs the frozen payload", async () => {
    const user = userEvent.setup();
    const act = await action({ note: "plan" });
    const resolve = vi.fn(async () => "approved" as const);
    mount({ pendingActions: [act] }, { resolvePendingAction: resolve });
    const toggle = review();
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await user.click(toggle);
    expect(review()).toBe(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(toggle);
    expect(document.getElementById(toggle.getAttribute("aria-controls")!)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Run it" })).toBeTruthy();
    await user.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(toggle);
    await user.click(toggle);
    await user.click(runIt());
    expect(resolve).toHaveBeenCalledTimes(1);
    expect((resolve.mock.calls[0] as unknown as [PendingActionView, string])[0].payload).toBe(act.payload);
    expect((resolve.mock.calls[0] as unknown as [PendingActionView, string])[1]).toBe("approve");
  });

  it("Not now dismisses it", async () => {
    const resolve = vi.fn(async () => "dismissed" as const);
    mount({ pendingActions: [await action({ note: "plan" })] }, { resolvePendingAction: resolve });
    await userEvent.click(review());
    await userEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(resolve).toHaveBeenCalledWith(expect.objectContaining({ id: "act-cut" }), "dismiss");
  });

  it("offline keeps Run it off with the offline sentence", async () => {
    mount({ conn: "offline", pendingActions: [await action({ note: "plan" })] });
    await userEvent.click(review());
    expect(runIt().disabled).toBe(true);
    expect(screen.getByText("You're offline. Try again when you're back.")).toBeTruthy();
  });

  it("an expired request is not listed", async () => {
    mount({ pendingActions: [await action({ note: "plan" }, "append_note", { expiresAt: Date.now() - 120_000 })] });
    expect(screen.queryByRole("button", { name: "Review" })).toBeNull();
  });

  it("a hidden-character request keeps Run it off", async () => {
    mount({ pendingActions: [await action({ note: "a\u{E0041}" })] });
    await userEvent.click(review());
    expect(runIt().disabled).toBe(true);
  });

  it("an option answers the question; offline it can't", async () => {
    const q: QuestionView = {
      id: "q1", agent: "muse", text: "Which day?", options: ["Tuesday", "Friday"], allowText: false, status: "open",
      answerIndex: null, answerText: null, answeredAt: null, answerMessageId: null, expiresAt: Date.now() + 3_600_000, createdAt: 1,
    };
    const answer = vi.fn(async () => undefined);
    const { unmount } = mount({ questions: { q1: q } }, { answerQuestion: answer as unknown as RoomBackend["answerQuestion"] });
    await userEvent.click(screen.getByRole("button", { name: "Friday" }));
    expect(answer).toHaveBeenCalledWith("q1", { option: 1 });
    unmount();
    mount({ conn: "offline", questions: { q1: q } });
    expect((within(document.body).getByRole("button", { name: "Tuesday" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
