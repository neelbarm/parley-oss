// Ownership: asides, blind asks, the basis and the verdict in the thread. Written before the components.
import fs from "node:fs";
import path from "node:path";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Tooltip } from "@base-ui/react/tooltip";
import { describe, expect, it, vi } from "vitest";
import { AskActionError, type AskView } from "../../data/asks";
import { COUNCIL_ASK_ID } from "../../data/demo/councilFixtures";
import { DemoBackend, type DemoVariant } from "../../data/demo/demoBackend";
import { RoomProvider } from "../../data/RoomContext";
import { emptyRoomState, type RoomState } from "../../data/types";
import { makeSourceIds } from "../composer/makeCommand";
import { renderInRoom } from "../../test/renderRoom";
import { buildThreadRows } from "./threadRows";
import { Thread } from "./Thread";
import { RollCall } from "./RollCall";

vi.mock("@legendapp/list/react", async () => {
  const React = await import("react");
  type Props = { data: Array<{ key: string }>; renderItem: (a: { item: { key: string } }) => React.ReactNode; keyExtractor?: (i: { key: string }) => string };
  const LegendList = React.forwardRef(function LegendList({ data, renderItem, keyExtractor }: Props, ref) {
    React.useImperativeHandle(ref, () => ({ scrollToIndex: () => undefined, scrollToEnd: () => undefined }));
    return (
      <div role="log" aria-label="Room messages">
        {data.map((item) => (
          <div key={keyExtractor ? keyExtractor(item) : item.key}>{renderItem({ item })}</div>
        ))}
      </div>
    );
  });
  return { LegendList };
});

const css = (f: string) => fs.readFileSync(path.resolve(__dirname, "../../styles", f), "utf8");
const rule = (file: string, selector: string) => {
  const m = new RegExp(`(^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`).exec(css(file));
  return m?.[2] ?? "";
};

function updateDemoAsk(backend: DemoBackend, askId: string, patch: Partial<AskView>) {
  const store = (backend as unknown as { store: { update(fn: (state: RoomState) => RoomState): void } }).store;
  store.update((state) => {
    const ask = state.asks[askId];
    if (!ask) throw new Error(`Missing demo ask ${askId}`);
    return { ...state, asks: { ...state.asks, [askId]: { ...ask, ...patch } } };
  });
}

function renderThreadWithAsk(variant: DemoVariant, askId: string, patch: Partial<AskView>) {
  const backend = new DemoBackend(variant);
  const stop = backend.start();
  stop();
  updateDemoAsk(backend, askId, patch);
  const utils = render(
    <Tooltip.Provider>
      <RoomProvider backend={backend}>
        <Thread />
      </RoomProvider>
    </Tooltip.Provider>,
  );
  return { ...utils, backend, stop };
}

function renderRollCallWithAsk(variant: DemoVariant, askId: string, patch: Partial<AskView> = {}) {
  const backend = new DemoBackend(variant);
  const stop = backend.start();
  stop();
  updateDemoAsk(backend, askId, patch);
  const ask = backend.getState().asks[askId];
  if (!ask) throw new Error(`Missing demo ask ${askId}`);
  const utils = render(
    <Tooltip.Provider>
      <RoomProvider backend={backend}>
        <RollCall ask={ask} />
      </RoomProvider>
    </Tooltip.Provider>,
  );
  return { ...utils, backend, stop };
}

describe("an aside in the thread", () => {
  it("is a hollow note with a lock, the word Aside and the fixed line, and it names itself to VoiceOver", async () => {
    const { container } = renderInRoom(<Thread />, "aside");
    const note = await waitFor(() => {
      const n = container.querySelector(".aside-note");
      expect(n).toBeTruthy();
      return n as HTMLElement;
    });
    expect(note.querySelector(".aside-label")?.textContent).toBe("Aside");
    expect(note.textContent).toContain("That is more than I told Alex.");
    expect(note.classList.contains("bubble")).toBe(false);
    expect(screen.getByText("Not sent to any agent.")).toBeTruthy();
    const group = note.closest('[role="group"]') as HTMLElement;
    expect(group.getAttribute("aria-label")).toMatch(/^Your aside, .*: That is more than I told Alex\. .* Not sent to any agent\.$/);
  });

  it("is told apart by shape, a lock and a word: no status colour", () => {
    const body = rule("thread.css", ".aside-note") + rule("thread.css", ".aside-line");
    expect(body).not.toMatch(/--(danger|warning|success)/);
    expect(body).toMatch(/background:\s*transparent|background:\s*none|background:\s*var\(--ground\)/);
    expect(body).toMatch(/border-radius:\s*12px/);
  });

  it("is quoted for the owner only, and the inset says so", async () => {
    renderInRoom(<Thread />, "aside");
    expect(await screen.findByText("Your aside. Only you see this quote.")).toBeTruthy();
  });

  it("offers Copy and Hide, never React or Make", async () => {
    const { container } = renderInRoom(<Thread />, "aside");
    const note = await waitFor(() => container.querySelector(".aside-note")!.closest(".msg-wrap") as HTMLElement);
    const bar = within(note).getByRole("group", { name: "Message actions" });
    expect(within(bar).getByRole("button", { name: "Copy" })).toBeTruthy();
    expect(within(bar).getByRole("button", { name: "Hide" })).toBeTruthy();
    expect(within(bar).queryByRole("button", { name: "React" })).toBeNull();
    expect(within(bar).queryByRole("button", { name: "Make" })).toBeNull();
  });

  it("is never a source for Make", () => {
    const m = (id: string) => ({ id, seq: 1, author: "owner", authorType: "human", text: "x", mentions: [], via: "app", hop: 0, createdAt: 1 }) as never;
    expect(makeSourceIds([m("a"), m("b"), m("c")], null, { b: { aside: true, sealed: false } })).toEqual(["a", "c"]);
    expect(makeSourceIds([m("a"), m("b")], "b", { b: { aside: true, sealed: false } })).toEqual(["a"]);
  });

  it("puts the read line under the owner's last real message, not under an aside", () => {
    const base = emptyRoomState();
    const msg = (seq: number, author: "owner" | "muse", text: string) =>
      ({ id: `m${seq}`, seq, author, authorType: author === "owner" ? "human" : "agent", text, mentions: [], via: "app", hop: 0, createdAt: 1_000_000 + seq * 1000, status: "sent" }) as never;
    const rows = buildThreadRows(
      { ...base, currentRoomMembers: ["muse"], messages: [msg(1, "owner", "real"), msg(2, "muse", "hi"), msg(3, "owner", "note to self")], messageMarks: { m3: { aside: true, sealed: false } } },
      0,
    );
    const line = rows.find((r) => r.kind === "readline");
    expect(line && line.kind === "readline" ? line.messageId : null).toBe("m1");
  });

  it("shows a queued aside as an aside, not a bubble", async () => {
    const { backend, container } = renderInRoom(<Thread />, "offline");
    backend.send("keep this to myself", "cli_x", { aside: true });
    await waitFor(() => expect(container.querySelector(".row-outbox .aside-note")).toBeTruthy());
    expect(container.querySelector(".row-outbox .aside-note")!.closest(".row-outbox")!.querySelector(".bubble")).toBeNull();
  });
});

describe("a blind ask while sealed", () => {
  it("is a roll-call: who is in, who is out, who can be pinged, what sealed means", async () => {
    renderInRoom(<Thread />, "blind");
    const card = await screen.findByRole("region", { name: "Blind ask" });
    expect(card.textContent).toContain("2 of 4 in");
    expect(within(card).getByText("Muse")).toBeTruthy();
    expect(card.textContent).toMatch(/Muse\s*in at/);
    expect(card.textContent).toMatch(/Duet\s*still out/);
    expect(within(card).getByRole("button", { name: "Ping Dots" })).toBeTruthy();
    expect(within(card).queryByRole("button", { name: "Ping Duet" })).toBeNull();
    expect(card.textContent).toContain("Sealed: no agent can read another's answer. You see every answer with its name.");
    expect(card.textContent).toContain("Duet and Dots will be named absent, and both answers open to every agent in");
    expect(within(card).getByRole("button", { name: "Close the ask now" })).toBeTruthy();
  });

  it("marks each answer sealed, with a way to mark the basis", async () => {
    renderInRoom(<Thread />, "blind");
    await screen.findByRole("region", { name: "Blind ask" });
    expect(screen.getAllByText("sealed").length).toBe(2);
    expect(screen.getAllByRole("button", { name: /Mark .* answer as the basis/ }).length).toBe(2);
  });

  it("closes on the owner's word and then reads in order, numbered, with the absent named", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<Thread />, "blind");
    const close = vi.spyOn(backend, "closeAsk");
    await user.click(await screen.findByRole("button", { name: "Close the ask now" }));
    expect(close).toHaveBeenCalledWith(COUNCIL_ASK_ID);
    const card = await screen.findByRole("region", { name: "Blind ask" });
    await waitFor(() => expect(card.textContent).toMatch(/Closed at .*, 2 of 4 answered/));
    expect(card.textContent).toMatch(/Duet\s*absent/);
    expect(card.textContent).toContain("Duet and Dots were absent: the ask closed without their answers.");
    expect(screen.getByText("Answer 1 of 2")).toBeTruthy();
    expect(screen.getByText("Answer 2 of 2")).toBeTruthy();
    expect(screen.queryByText("sealed")).toBeNull();
    expect(screen.getByRole("separator", { name: /^Open to the room since / })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Close the ask now" })).toBeNull();
  });
});

describe("a closed blind ask and the basis", () => {
  it("marks and clears the basis without reordering", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<Thread />, "closed");
    const basis = vi.spyOn(backend, "setAskBasis");
    await screen.findByRole("region", { name: "Blind ask" });
    expect(screen.getByText("The basis")).toBeTruthy();
    expect(screen.getByText("You marked this as the basis. The room continues from it.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Clear the basis" }));
    expect(basis).toHaveBeenLastCalledWith(COUNCIL_ASK_ID, null);
    await waitFor(() => expect(screen.queryByText("The basis")).toBeNull());
    await user.click(screen.getByRole("button", { name: "Mark Muse's answer as the basis" }));
    expect(basis).toHaveBeenLastCalledWith(COUNCIL_ASK_ID, "m2");
    await waitFor(() => expect(screen.getByText("The basis")).toBeTruthy());
    const order = Array.from(document.querySelectorAll("[data-message-id]")).map((n) => n.getAttribute("data-message-id"));
    expect(order.indexOf("m2")).toBeLessThan(order.indexOf("m3"));
  });

  it("offers Compare and the verdict, naming the Maker agent, and lets the room continue", async () => {
    renderInRoom(<Thread />, "closed");
    const card = await screen.findByRole("region", { name: "Blind ask" });
    expect(within(card).getByRole("button", { name: "Compare answers" })).toBeTruthy();
    expect(within(card).getByRole("button", { name: /^Ask (Muse|Duet) for the verdict$/ })).toBeTruthy();
    expect(screen.getByRole("separator", { name: /^Open to the room since / })).toBeTruthy();
  });

  it("asks one agent for the verdict, says it is waiting, and does not ask twice", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<Thread />, "closed");
    const req = vi.spyOn(backend, "requestVerdict");
    const button = await screen.findByRole("button", { name: /^Ask (Muse|Duet) for the verdict$/ });
    await user.click(button);
    expect(req).toHaveBeenCalledTimes(1);
    expect(req.mock.calls[0]![0]).toBe(COUNCIL_ASK_ID);
    await waitFor(() => expect(screen.getByText(/was asked for the verdict at/)).toBeTruthy());
    expect(screen.queryByRole("button", { name: /for the verdict$/ })).toBeNull();
  });

  it.each([
    ["ASK_SEALED", /still blind/],
    ["NOT_ENOUGH_ANSWERS", /at least two answers/],
    ["NOT_A_MEMBER", /is not in this room/],
    ["NOT_CONNECTED", /reached by Ping/],
    ["CANNOT_POST", /could never answer/],
    ["NOT_FOUND", /ask is gone/],
  ])("says %s in plain words, never the server's text", async (code, words) => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<Thread />, "closed");
    vi.spyOn(backend, "requestVerdict").mockRejectedValue(new AskActionError(code, "RAW SERVER TEXT with handle muse"));
    await user.click(await screen.findByRole("button", { name: /for the verdict$/ }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(words);
    expect(alert.textContent).not.toContain("RAW SERVER TEXT");
    expect(screen.getByRole("button", { name: /for the verdict$/ })).toBeTruthy();
  });
});

describe("the verdict card", () => {
  it("names the disagreement, the positions in order, the basis and who was absent", async () => {
    renderInRoom(<Thread />, "verdict");
    const card = await screen.findByRole("region", { name: "Verdict" });
    await waitFor(() => expect(card.textContent).toContain("Muse puts the NAS vendor first"));
    expect(within(card).getByText("Where they still disagree")).toBeTruthy();
    expect(card.textContent).toContain("Absent: Duet and Dots.");
    const positions = within(card).getAllByRole("listitem").map((li) => li.textContent);
    expect(positions[0]).toMatch(/^1\s*Muse/);
    expect(positions[1]).toMatch(/^2\s*Instinct.*The basis/);
    expect(within(card).getByRole("button", { name: "Read the verdict" })).toBeTruthy();
  });

  it("says so in Parley's words when the verdict has no section on the disagreement", async () => {
    const { backend } = renderInRoom(<Thread />, "verdict");
    const store = (backend as unknown as { artifacts: Map<string, { versions: Array<{ content: string }> }> }).artifacts;
    store.get("a-verdict")!.versions[0]!.content = JSON.stringify({ blocks: [{ type: "heading", text: "The call" }, { type: "text", text: "Go." }] });
    const card = await screen.findByRole("region", { name: "Verdict" });
    await waitFor(() => expect(card.textContent).toContain("has no section called Where we still disagree"));
  });

  it("keeps agent text out of filled cards: the cards are flat on the ground", () => {
    for (const sel of [".blind-card", ".verdict-card", ".verdict-flat", ".blind-answer-mark"]) {
      const body = rule("thread.css", sel);
      expect(body, sel).not.toMatch(/background(-color)?:\s*var\(--s[123]\)/);
    }
  });

  it("is never offered while the ask is still sealed", async () => {
    renderInRoom(<Thread />, "blind");
    await screen.findByRole("region", { name: "Blind ask" });
    expect(screen.queryByRole("button", { name: /for the verdict$/ })).toBeNull();
    expect(screen.queryByRole("region", { name: "Verdict" })).toBeNull();
  });
});

describe("MAC12 review", () => {
  const msg = (seq: number, author: "owner" | "muse" | "instinct", text: string, extra: Record<string, unknown> = {}) =>
    ({ id: `m${seq}`, seq, author, authorType: author === "owner" ? "human" : "agent", text, mentions: [], via: "app", hop: 0, createdAt: 1_000_000 + seq * 1000, status: "sent", ...extra }) as never;
  const closedAsk = (extra: Record<string, unknown> = {}) => ({
    id: "ask1", messageId: "m1", question: "Which?", targets: ["muse", "instinct"], answers: { muse: "m2", instinct: "m3" }, compareArtifactId: null,
    createdAt: 1, updatedAt: 1, blind: true, closedAt: 1_005_000, absent: [], primaryAnswerId: null, verdictArtifactId: null, chair: null,
    arrivals: [{ handle: "muse", messageId: "m2", index: 1, answeredAt: 1 }, { handle: "instinct", messageId: "m3", index: 2, answeredAt: 2 }], ...extra,
  }) as never;
  const room = (ask: never, more: never[] = []) => ({
    ...emptyRoomState(),
    currentRoomMembers: ["muse", "instinct"] as never,
    messages: [msg(1, "owner", "@muse @instinct Which?", { askId: "ask1" }), msg(2, "muse", "A", { askId: "ask1" }), msg(3, "instinct", "B", { askId: "ask1" }), ...more],
    asks: { ask1: ask },
  });

  it("keeps a blind ask's card (absent, basis, verdict) after Compare answers", () => {
    const rows = buildThreadRows(room(closedAsk({ compareArtifactId: "a-cmp" })), 0);
    expect(rows.some((r) => r.kind === "rollcall")).toBe(true);
  });

  it("a plain ask still hands over to its comparison", () => {
    const rows = buildThreadRows(room(closedAsk({ blind: false, compareArtifactId: "a-cmp" })), 0);
    expect(rows.some((r) => r.kind === "rollcall")).toBe(false);
  });

  it("draws the verdict once: its announcement row is left out while the verdict card is drawn", () => {
    const announce = msg(4, "muse", 'Shared artifact "Verdict" (blocks, v1)', { artifactId: "a-verdict", artifactVersion: 1 });
    const withCard = buildThreadRows(room(closedAsk({ verdictArtifactId: "a-verdict" }), [announce]), 0);
    expect(withCard.some((r) => r.kind === "message" && r.message.id === "m4")).toBe(false);
    // Not while the ask is still open, and not when the question is outside the loaded window (then there is no card).
    const open = buildThreadRows(room(closedAsk({ closedAt: null, verdictArtifactId: "a-verdict" }), [announce]), 0);
    expect(open.some((r) => r.kind === "message" && r.message.id === "m4")).toBe(true);
    const s = room(closedAsk({ verdictArtifactId: "a-verdict" }), [announce]);
    const noQuestion = buildThreadRows({ ...s, messages: s.messages.filter((m: { id: string }) => m.id !== "m1") }, 0);
    expect(noQuestion.some((r) => r.kind === "message" && r.message.id === "m4")).toBe(true);
  });
});

describe("a plain ask", () => {
  it("offers the Maker verdict with two answers", () => {
    renderRollCallWithAsk("full", "ask-tm");
    const card = screen.getByRole("region", { name: "Ask everyone" });
    expect(within(card).getByRole("button", { name: /^Ask (Muse|Duet) for the verdict$/ })).toBeTruthy();
  });

  it("does not offer the Maker verdict with one answer", () => {
    renderRollCallWithAsk("full", "ask-tm", { answers: { duet: "m217" } });
    const card = screen.getByRole("region", { name: "Ask everyone" });
    expect(card.textContent).toContain("1 of 4");
    expect(within(card).queryByRole("button", { name: /for the verdict$/ })).toBeNull();
  });

  it("shows a filed verdict after Compare answers", async () => {
    renderThreadWithAsk("verdict", COUNCIL_ASK_ID, { blind: false, compareArtifactId: "a-compare" });
    const card = await screen.findByRole("region", { name: "Ask everyone" });
    expect(within(card).getByRole("region", { name: "Verdict" })).toBeTruthy();
  });

  it("keeps its dots and Compare, with no blind words", async () => {
    renderInRoom(<Thread />, "full");
    await waitFor(() => expect(screen.getAllByRole("region", { name: "Ask everyone" }).length).toBeGreaterThan(0));
    expect(screen.queryByText("sealed")).toBeNull();
    expect(screen.queryByRole("region", { name: "Blind ask" })).toBeNull();
    act(() => undefined);
    fireEvent.keyDown(window, { key: "x" });
  });
});
