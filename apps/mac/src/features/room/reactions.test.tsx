// Ownership: MAC5 acceptance — drawn glyph reactions (no emoji), the owner picker in the hover bar's place, agent reactions and
// their notes, Pass drawn nowhere but the read line, quotes that scroll and flash, and the question card (open, answered, closed).
import fs from "node:fs";
import path from "node:path";
import { type RoomMessage } from "@parley/core";
import postcss, { type Rule } from "postcss";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ui, uiActions } from "../../app/uiStore";
import { toQuestionView, toReactionGroups } from "../../data/annotations";
import { DemoBackend } from "../../data/demo/demoBackend";
import type { QuestionView } from "../../data/types";
import { renderInRoom } from "../../test/renderRoom";
import { passClause, passesOn, capsuleLabel } from "./Reactions";
import { effectiveStatus } from "./QuestionCard";
import { AgentMessage, MessageGroupRow } from "./MessageRows";
import { Thread } from "./Thread";
import { RoomProvider } from "../../data/RoomContext";
import { Profiler } from "react";

const win = vi.hoisted(() => ({ size: Infinity as number, scrolled: [] as number[] }));
vi.mock("@legendapp/list/react", async () => {
  const React = await import("react");
  type Props = { data: Array<{ key: string }>; renderItem: (a: { item: { key: string } }) => ReactNode; keyExtractor?: (i: { key: string }) => string };
  const LegendList = React.forwardRef(function LegendList({ data, renderItem, keyExtractor }: Props, ref) {
    const [start, setStart] = React.useState(0);
    React.useImperativeHandle(ref, () => ({
      scrollToIndex: ({ index }: { index: number }) => {
        win.scrolled.push(index);
        setStart(Math.max(0, index - 1));
      },
      scrollToEnd: () => undefined,
    }));
    const shown = Number.isFinite(win.size) ? data.slice(start, start + win.size) : data;
    return (
      <div role="log" aria-label="Room messages">
        {shown.map((item) => (
          <div key={keyExtractor ? keyExtractor(item) : item.key}>{renderItem({ item })}</div>
        ))}
      </div>
    );
  });
  return { LegendList };
});

const toast = vi.hoisted(() => ({ errors: [] as string[] }));
vi.mock("sonner", () => {
  const t = Object.assign(() => undefined, { error: (m: string) => void toast.errors.push(m) });
  return { toast: t, Toaster: () => null };
});

type Demo = { currentRoomId: string; roomsMap: Map<string, { messages: RoomMessage[]; questions: Record<string, QuestionView>; reactions: Record<string, unknown> }>; publish: () => void };
const room = (b: unknown) => {
  const d = b as Demo;
  return d.roomsMap.get(d.currentRoomId)!;
};
const EMOJI = /\p{Extended_Pictographic}/u;

beforeEach(() => {
  win.size = Infinity;
  win.scrolled = [];
  toast.errors = [];
  ui.update((s) => ({ ...s, pickerFor: null, flashId: null }));
});
afterEach(() => {
  vi.useRealTimers();
});

async function mount() {
  const utils = renderInRoom(<Thread />, "reactions");
  await screen.findByRole("log", { name: "Room messages" });
  const slipOf = (id: string) => utils.container.querySelector<HTMLElement>(`[data-message-id="${id}"]`)!;
  return { ...utils, slipOf };
}

describe("reactions: drawn glyphs, no emoji anywhere", () => {
  it("draws each glyph as an icon with its who (marks, the owner's dot), no numbers, no text glyph", async () => {
    const { container } = await mount();
    const cap = (id: string, glyph: string) => container.querySelector<HTMLElement>(`[data-reactions-for="${id}"] [data-glyph="${glyph}"]`)!;
    for (const [id, glyph] of [["m2", "yes"], ["m2", "keep"], ["m2", "later"], ["m3", "no"], ["m6", "unclear"]] as const) {
      const c = cap(id, glyph);
      expect(c, `${id} ${glyph}`).toBeTruthy();
      expect(c.querySelector("svg.icon")).toBeTruthy();
      expect(c.textContent).toBe(""); // a drawn glyph and marks: no number, no letter, no emoji
    }
    // Yes on m2: the owner's dot (a 7 px owner-ink dot) then Duet's mark.
    expect(cap("m2", "yes").querySelector(".reaction-you")).toBeTruthy();
    expect(cap("m2", "yes").querySelector('.dot.hue-duet')).toBeTruthy();
    expect(cap("m2", "later").querySelector('.dot.hue-muse')).toBeTruthy();
    expect(cap("m3", "no").querySelector('.dot.hue-instinct')).toBeTruthy();
  });

  it("capsules sit in glyph order and name who reacted, and that a note exists", async () => {
    const { container } = await mount();
    const row = container.querySelector('[data-reactions-for="m2"]')!;
    expect(Array.from(row.querySelectorAll("[data-glyph]")).map((e) => e.getAttribute("data-glyph"))).toEqual(["yes", "keep", "later"]);
    expect(row.querySelector('[data-glyph="later"]')!.getAttribute("aria-label")).toBe("Later, from Muse. Has a note.");
    expect(row.querySelector('[data-glyph="yes"]')!.getAttribute("aria-label")).toBe("Yes, from you, Duet.");
  });

  it("there is no emoji in the rendered room, the picker or an open note, nor in the source or fixtures", async () => {
    const { container, slipOf } = await mount();
    fireEvent.click(container.querySelector('[data-glyph="later"]')!);
    expect(document.querySelector(".reaction-pop")).toBeTruthy();
    act(() => uiActions.openPicker("m3"));
    expect(document.querySelector(".reaction-picker")).toBeTruthy();
    expect(slipOf("m3")).toBeTruthy();
    expect(document.body.innerHTML.match(EMOJI)).toBeNull();
    // Source: every non-test file of the app, so no component or copy can bring one in.
    const bad: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(tsx?|css)$/.test(e.name) && !/\.test\./.test(e.name) && EMOJI.test(fs.readFileSync(p, "utf8"))) bad.push(p);
      }
    };
    walk(path.resolve(__dirname, "../.."));
    expect(bad).toEqual([]);
  });

  it("an emoji or an unknown glyph from the server never becomes a capsule", () => {
    const groups = toReactionGroups([
      { glyph: "\u{1F44D}", participants: ["owner"], notes: [] },
      { glyph: "sparkle", participants: ["muse"], notes: [] },
      { glyph: "yes", participants: ["owner"], notes: [] },
    ]);
    expect(groups.map((g) => g.glyph)).toEqual(["yes"]);
  });
});

describe("Pass is drawn nowhere but the read line", () => {
  it("m6 carries Unclear and a Pass from Duet: one capsule, and nothing of the Pass on the slip", async () => {
    const { container, slipOf } = await mount();
    const caps = container.querySelectorAll('[data-reactions-for="m6"] [data-glyph]');
    expect(Array.from(caps).map((c) => c.getAttribute("data-glyph"))).toEqual(["unclear"]);
    expect(container.querySelector('[data-glyph="pass"]')).toBeNull();
    expect(slipOf("m6").textContent ?? "").not.toMatch(/pass/i);
    expect(container.textContent ?? "").not.toContain("Not my area.");
  });

  it("the hook the read line uses: who passed, with the note, and the two sentences", async () => {
    const backend = new DemoBackend("reactions");
    backend.start();
    const groups = backend.getState().reactions["m6"];
    expect(passesOn(groups)).toEqual([{ participant: "duet", note: "Not my area." }]);
    expect(passesOn(backend.getState().reactions["m2"])).toEqual([]);
    expect(passClause("duet", true)).toBe("Duet read this and passed.");
    expect(passClause("duet", false)).toBe("Duet passed.");
    expect(capsuleLabel({ glyph: "pass", participants: ["duet"], notes: [] })).toContain("Pass"); // a label exists; nothing draws it
  });
});

describe("agent reactions open their notes (they never toggle)", () => {
  it("clicking a capsule opens the popover with the mark, name, glyph word and the note; the ring darkens; no backend call", async () => {
    const { container, backend } = await mount();
    const spy = vi.spyOn(backend, "toggleReaction");
    const cap = container.querySelector<HTMLElement>('[data-reactions-for="m2"] [data-glyph="later"]')!;
    fireEvent.click(cap);
    const pop = await screen.findByRole("dialog", { name: "Later reactions" });
    expect(within(pop).getByText("Muse")).toBeTruthy();
    expect(within(pop).getByText("Later")).toBeTruthy();
    expect(within(pop).getByText("After the budget is final.")).toBeTruthy();
    expect(cap.classList.contains("is-open")).toBe(true);
    expect(spy).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Later reactions" })).toBeNull());
  });

  it("a capsule with no note opens its who as well (any capsule opens)", async () => {
    const { container } = await mount();
    fireEvent.click(container.querySelector('[data-reactions-for="m5"] [data-glyph="yes"]')!);
    const pop = await screen.findByRole("dialog");
    expect(within(pop).getByText("You")).toBeTruthy();
  });

  it("note popover has id, aria-controls, tabIndex=-1 focus on open, and Escape stops propagation and refocuses the capsule", async () => {
    const parentKey = vi.fn();
    const { container } = renderInRoom(
      <div onKeyDown={parentKey}>
        <Thread />
      </div>,
      "reactions",
    );
    await screen.findByRole("log", { name: "Room messages" });
    const cap = container.querySelector<HTMLElement>('[data-reactions-for="m2"] [data-glyph="later"]')!;
    fireEvent.click(cap);
    const pop = await screen.findByRole("dialog", { name: "Later reactions" });
    expect(pop.id).toBeTruthy();
    expect(cap.getAttribute("aria-controls")).toBe(pop.id);
    expect(pop.getAttribute("tabindex")).toBe("-1");
    expect(document.activeElement).toBe(pop);
    fireEvent.keyDown(pop, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Later reactions" })).toBeNull());
    expect(parentKey).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(cap);
  });

  it("a note is inert text: markup in it is shown, not run", async () => {
    const { container, backend } = await mount();
    const r = room(backend);
    act(() => {
      r.reactions = { ...r.reactions, m3: [{ glyph: "later", participants: ["muse"], notes: [{ participant: "muse", note: "<img src=x onerror=alert(1)> **bold** https://example.com" }] }] };
      (backend as unknown as Demo).publish();
    });
    fireEvent.click(container.querySelector('[data-reactions-for="m3"] [data-glyph="later"]')!);
    const pop = await screen.findByRole("dialog");
    expect(pop.querySelector("img, a, strong, b")).toBeNull();
    expect(pop.textContent).toContain("<img src=x onerror=alert(1)> **bold** https://example.com");
  });
});

describe("the picker takes the hover bar's place", () => {
  it("the bar reads Copy, Reply, React, Make, Hide on an agent's slip and Copy, React, Hide on yours", async () => {
    const { slipOf } = await mount();
    const names = (el: HTMLElement) => within(el.querySelector<HTMLElement>(".row-actions")!).getAllByRole("button").map((b) => b.getAttribute("aria-label"));
    expect(names(slipOf("m3"))).toEqual(["Copy", "Reply", "React", "Make", "Hide"]);
    expect(names(slipOf("m6"))).toEqual(["Copy", "React", "Hide"]);
  });

  it("React swaps the bar for the picker at the same anchor: never both, never a second picker", async () => {
    const { slipOf } = await mount();
    fireEvent.click(within(slipOf("m3").querySelector<HTMLElement>(".row-actions")!).getByRole("button", { name: "React" }));
    const wrap = slipOf("m3").querySelector(".msg-wrap")!;
    expect(wrap.querySelector(".row-actions")).toBeNull();
    expect(wrap.querySelectorAll(".reaction-picker")).toHaveLength(1);
    // Opening another message's picker closes this one (one at a time).
    act(() => uiActions.openPicker("m5"));
    expect(slipOf("m3").querySelector(".reaction-picker")).toBeNull();
    expect(slipOf("m3").querySelector(".row-actions")).toBeTruthy();
    expect(slipOf("m5").querySelector(".reaction-picker")).toBeTruthy();
  });

  it("five cells, icon and word together, Keep among them (owner only), the owner's own glyph marked pressed", async () => {
    const { slipOf } = await mount();
    act(() => uiActions.openPicker("m2")); // the owner has set Yes and Keep here
    const picker = slipOf("m2").querySelector<HTMLElement>(".reaction-picker")!;
    const cells = within(picker).getAllByRole("button");
    expect(cells.map((c) => c.textContent)).toEqual(["Yes", "No", "Keep", "Unclear", "Later"]);
    for (const c of cells) expect(c.querySelector("svg.icon")).toBeTruthy();
    expect(cells.map((c) => c.getAttribute("aria-pressed"))).toEqual(["true", "false", "true", "false", "false"]);
    expect(within(picker).queryByRole("button", { name: /pass/i })).toBeNull();
  });

  it("picking toggles through the backend and closes the picker; the owner's dot shows at once, and again removes it", async () => {
    const { slipOf, backend } = await mount();
    act(() => uiActions.openPicker("m3"));
    fireEvent.click(within(slipOf("m3").querySelector<HTMLElement>(".reaction-picker")!).getByRole("button", { name: "Keep" }));
    await waitFor(() => expect(slipOf("m3").querySelector('[data-glyph="keep"] .reaction-you')).toBeTruthy());
    expect(ui.get().pickerFor).toBeNull();
    expect(backend.getState().reactions["m3"]?.some((g) => g.glyph === "keep" && g.participants.includes("owner"))).toBe(true);
    act(() => uiActions.openPicker("m3"));
    fireEvent.click(within(slipOf("m3").querySelector<HTMLElement>(".reaction-picker")!).getByRole("button", { name: "Keep" }));
    await waitFor(() => expect(slipOf("m3").querySelector('[data-glyph="keep"]')).toBeNull());
  });

  it("Escape and leaving the slip close it; keys 1 to 5 pick while it is open", async () => {
    const { slipOf, backend } = await mount();
    const spy = vi.spyOn(backend, "toggleReaction");
    act(() => uiActions.openPicker("m3"));
    fireEvent.keyDown(slipOf("m3").querySelector(".reaction-picker")!, { key: "Escape" });
    expect(ui.get().pickerFor).toBeNull();
    act(() => uiActions.openPicker("m3"));
    fireEvent.mouseLeave(slipOf("m3").querySelector(".msg-wrap")!);
    expect(ui.get().pickerFor).toBeNull();
    act(() => uiActions.openPicker("m3"));
    fireEvent.keyDown(slipOf("m3").querySelector(".reaction-picker")!, { key: "4" });
    expect(spy).toHaveBeenCalledWith("m3", "unclear");
    spy.mockClear();
    // Closed: the digits do nothing here.
    fireEvent.keyDown(slipOf("m3").querySelector(".msg-wrap")!, { key: "4" });
    expect(spy).not.toHaveBeenCalled();
  });

  it("focus goes back to the slip's group when the picker closes (Escape, or a pick), not to the page", async () => {
    const { slipOf } = await mount();
    const group = slipOf("m3").closest<HTMLElement>('[data-thread-group="true"]')!;
    act(() => group.focus());
    fireEvent.keyDown(group, { key: "e" });
    const picker = () => slipOf("m3").querySelector<HTMLElement>(".reaction-picker")!;
    expect(document.activeElement?.closest(".reaction-picker")).toBeTruthy();
    fireEvent.keyDown(picker(), { key: "Escape" });
    await waitFor(() => expect(slipOf("m3").querySelector(".reaction-picker")).toBeNull());
    expect(document.activeElement).toBe(group);
    fireEvent.keyDown(group, { key: "e" });
    fireEvent.keyDown(picker(), { key: "2" });
    await waitFor(() => expect(slipOf("m3").querySelector(".reaction-picker")).toBeNull());
    expect(document.activeElement).toBe(group);
  });

  it("E on a focused slip group opens its picker", async () => {
    const { slipOf } = await mount();
    const group = slipOf("m3").closest<HTMLElement>('[data-thread-group="true"]')!;
    act(() => group.focus());
    fireEvent.keyDown(group, { key: "e" });
    expect(ui.get().pickerFor).toBe("m3");
  });

  it("offline: the cells are disabled and titled with the offline sentence, Escape closes the focused picker and returns focus", async () => {
    const { slipOf, backend } = await mount();
    const spy = vi.spyOn(backend, "toggleReaction");
    const group = slipOf("m3").closest<HTMLElement>('[data-thread-group="true"]')!;
    act(() => group.focus());
    act(() => (backend as unknown as DemoBackend).setConn("offline"));
    fireEvent.keyDown(group, { key: "e" });
    const picker = slipOf("m3").querySelector<HTMLElement>(".reaction-picker")!;
    expect(picker.getAttribute("tabindex")).toBe("-1");
    expect(document.activeElement).toBe(picker);
    const cell = within(picker).getByRole("button", { name: "Yes" }) as HTMLButtonElement;
    expect(cell.disabled).toBe(true);
    expect(cell.title).toBe("You're offline. Try again when you're back.");
    fireEvent.click(cell);
    expect(spy).not.toHaveBeenCalled();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(ui.get().pickerFor).toBeNull();
    expect(document.activeElement).toBe(group);
  });

  it("closing the picker on mouse-leave returns focus to the slip's group when focus was inside the picker", async () => {
    const { slipOf } = await mount();
    const group = slipOf("m3").closest<HTMLElement>('[data-thread-group="true"]')!;
    act(() => group.focus());
    fireEvent.keyDown(group, { key: "e" });
    expect(document.activeElement?.closest(".reaction-picker")).toBeTruthy();
    fireEvent.mouseLeave(slipOf("m3").querySelector(".msg-wrap")!);
    expect(ui.get().pickerFor).toBeNull();
    expect(document.activeElement).toBe(group);
  });

  it("a refused toggle leaves no owner reaction and says so once", async () => {
    const { slipOf, backend } = await mount();
    vi.spyOn(backend, "toggleReaction").mockRejectedValueOnce(new Error("Couldn't react."));
    act(() => uiActions.openPicker("m3"));
    fireEvent.click(within(slipOf("m3").querySelector<HTMLElement>(".reaction-picker")!).getByRole("button", { name: "Yes" }));
    await waitFor(() => expect(toast.errors).toEqual(["Couldn't react."]));
    expect(slipOf("m3").querySelector('[data-glyph="yes"]')).toBeNull();
  });
});

describe("Hide is back in the hover bar (and stays in the context menu)", () => {
  it("Hide in the bar asks once, then hides the message", async () => {
    const { slipOf, backend } = await mount();
    const spy = vi.spyOn(backend, "hideMessage");
    fireEvent.click(within(slipOf("m3").querySelector<HTMLElement>(".row-actions")!).getByRole("button", { name: "Hide" }));
    const confirm = await screen.findByRole("button", { name: "Hide" , hidden: false });
    expect(confirm).toBeTruthy();
    expect(screen.getByText("Hide from this room?")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Hide" }).at(-1)!);
    await waitFor(() => expect(spy).toHaveBeenCalledWith("m3", expect.anything()));
  });

  it("the context menu still offers Hide from this room", async () => {
    const { slipOf } = await mount();
    fireEvent.contextMenu(slipOf("m3"), { clientX: 40, clientY: 40 });
    expect(await screen.findByRole("menuitem", { name: "Hide from this room" })).toBeTruthy();
  });
});

describe("quotes: one per slip, tapping scrolls to the original and flashes it", () => {
  it("a slip with a reply_to draws exactly one inset; a slip without draws none", async () => {
    const { slipOf, container } = await mount();
    expect(slipOf("m7").querySelectorAll(".msg-quote")).toHaveLength(1);
    expect(slipOf("m8").querySelectorAll(".msg-quote")).toHaveLength(1);
    expect(slipOf("m3").querySelectorAll(".msg-quote")).toHaveLength(0);
    expect(container.querySelectorAll(".msg-quote")).toHaveLength(3); // m7, m8 and the agent quote on m10
  });

  it("the quote names the quoted speaker and one line; inside the owner's bubble the rule carries no colour", async () => {
    const { slipOf } = await mount();
    const agentSide = slipOf("m8").querySelector<HTMLElement>(".msg-quote")!;
    expect(agentSide.querySelector(".msg-quote-name")!.textContent).toBe("You");
    expect(agentSide.querySelector(".msg-quote-line")!.textContent).toBe("Good. Book the Tuesday flight and hold two rooms until Friday.");
    const mine = slipOf("m7").querySelector<HTMLElement>(".msg-quote")!;
    expect(mine.classList.contains("is-on-owner")).toBe(true);
    expect(mine.classList.contains("is-coloured")).toBe(false); // the strong hairline rule, never an agent colour inside the owner's bubble
    // On the ground, a quote of an agent's message carries that agent's colour as its 2 px rule.
    // The fixture has one: Duet's m10 quotes Dots' m5.
    const agentQuote = slipOf("m10").querySelector<HTMLElement>(".msg-quote");
    expect(agentQuote).not.toBeNull();
    expect(agentQuote!.querySelector(".msg-quote-name")!.textContent).toBe("Dots");
    expect(agentQuote!.classList.contains("is-coloured")).toBe(true);
  });

  it("a quote of a question card reads 'Instinct asked' and the question, not the card's fallback text", async () => {
    const { slipOf } = await mount();
    const q = slipOf("m7").querySelector<HTMLElement>(".msg-quote")!;
    expect(q.querySelector(".msg-quote-name")!.textContent).toBe("Instinct asked");
    expect(q.querySelector(".msg-quote-line")!.textContent).toBe("Hold the Alfama rooms until Friday, or let them go?");
    expect(q.textContent).not.toContain("Options:");
  });

  it("tapping it scrolls the (windowed) list to the original and flashes its edge for 600 ms", async () => {
    win.size = 3;
    const utils = renderInRoom(<Thread />, "reactions");
    await screen.findByRole("log", { name: "Room messages" });
    const quoteOfCard = () => utils.container.querySelector<HTMLElement>('.msg-quote[data-quote-of="m4"]');
    // The mock window shows three rows from the top; walk down with the keyboard until the owner's answer (m7) is on screen.
    for (let i = 0; i < 12 && !quoteOfCard(); i += 1) {
      const last = Array.from(utils.container.querySelectorAll<HTMLElement>('[data-thread-group="true"]')).at(-1)!;
      act(() => last.focus());
      fireEvent.keyDown(last, { key: "ArrowDown" });
      await waitFor(() => expect(win.scrolled.length).toBeGreaterThan(i));
    }
    const quote = quoteOfCard()!;
    expect(quote).toBeTruthy();
    const card = () => utils.container.querySelector<HTMLElement>('.question-card[data-message-id="m4"]');
    // Move the window away from the card so the tap has to scroll back to it.
    win.scrolled = [];
    fireEvent.click(quote);
    await waitFor(() => expect(win.scrolled.length).toBeGreaterThan(0));
    await waitFor(() => expect(card()?.classList.contains("is-flash")).toBe(true));
    expect(ui.get().flashId).toBe("m4");
    await waitFor(() => expect(card()?.classList.contains("is-flash")).toBe(false), { timeout: 1500 });
  });

  it("tapping a quote of a slip flashes that slip's edge and clears after 600 ms", async () => {
    const { slipOf } = await mount();
    const quote = slipOf("m8").querySelector<HTMLElement>(".msg-quote")!;
    fireEvent.click(quote);
    await waitFor(() => expect(slipOf("m6").querySelector(".msg-text")!.classList.contains("is-flash")).toBe(true));
    await waitFor(() => expect(slipOf("m6").querySelector(".msg-text")!.classList.contains("is-flash")).toBe(false), { timeout: 1500 });
  });

  it("quoting an artifact-only message names the document, and keyboard activation moves focus to the original", async () => {
    const { container, backend } = await mount();
    const r = room(backend) as unknown as {
      messages: RoomMessage[];
      artifacts: Record<string, { id: string; author: "muse"; title: string; kind: "markdown"; currentVersion: number; filedBy: null; ticks: Record<string, boolean>; slug: null; hasControlChars: boolean; createdAt: number; updatedAt: number }>;
    };
    act(() => {
      r.artifacts = {
        ...r.artifacts,
        "a-doc": { id: "a-doc", author: "muse", title: "Alfama Dinner Notes", kind: "markdown", currentVersion: 1, filedBy: null, ticks: {}, slug: null, hasControlChars: false, createdAt: 1, updatedAt: 1 },
      };
      r.messages = [
        ...r.messages,
        { id: "m-art", seq: 90, author: "muse", authorType: "agent", text: "", mentions: [], via: "mcp", hop: 1, createdAt: Date.now(), status: "sent", artifactId: "a-doc", artifactVersion: 1 },
        { id: "m-reply-art", seq: 91, author: "owner", authorType: "human", text: "Thanks for the doc.", mentions: [], replyTo: "m-art", via: "app", hop: 0, createdAt: Date.now(), status: "sent" },
      ];
      (backend as unknown as Demo).publish();
    });
    const quote = container.querySelector<HTMLElement>('[data-message-id="m-reply-art"] .msg-quote')!;
    expect(quote.querySelector(".msg-quote-line")!.textContent).toBe("Alfama Dinner Notes");
    // Keyboard activation (detail: 0) focuses the original message group.
    fireEvent.click(quote, { detail: 0 });
    const origGroup = container.querySelector('[data-message-id="m-art"]')?.closest<HTMLElement>('[data-thread-group="true"]') ?? null;
    expect(origGroup).not.toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(origGroup));
  });

  it("an original that is not loaded (older than the window) or hidden draws no inset", async () => {
    const { container, backend } = await mount();
    const r = room(backend);
    act(() => {
      r.messages = r.messages.filter((m) => m.id !== "m6"); // hidden (or older than the loaded window)
      (backend as unknown as Demo).publish();
    });
    expect(container.querySelector('[data-message-id="m8"]')).toBeTruthy();
    expect(container.querySelector('[data-message-id="m8"] .msg-quote')).toBeNull();
  });
});

describe("the question card", () => {
  it("is labelled by who asks, in a card the colour of a sheet: no owner-ink option, no primary button, no Run, Approve or Allow", async () => {
    const { container } = await mount();
    const card = container.querySelector<HTMLElement>('.question-card[data-message-id="m9"]')!;
    expect(card.querySelector(".qc-label")!.textContent).toBe("Muse asks");
    const options = Array.from(card.querySelectorAll<HTMLElement>(".qc-option"));
    expect(options.map((o) => o.textContent)).toEqual([
      "Thursday, the quieter room upstairs",
      "Friday, by the window but a late table",
      "Saturday, only if we move the fado night",
      "Neither. Keep it loose and walk in.",
    ]);
    // Chrome = the card without the agent's own words (question and options): none of the approval-card verbs.
    let chrome = (card.textContent ?? "").replace(card.querySelector(".qc-question")!.textContent ?? "", "");
    for (const o of options) chrome = chrome.replace(o.textContent ?? "", "");
    expect(chrome).not.toMatch(/\b(run|approve|allow|deny|dismiss)\b/i);
    expect(card.querySelector(".btn-primary, .btn-compact, .owner-ink")).toBeNull();
    // At rest there is no owner-ink control at all: Send only appears once the field has focus or words (12.2).
    expect(card.querySelector(".qc-send")).toBeNull();
    for (const o of options) expect(o.tagName).toBe("BUTTON");
    // A pending approval card in the same room (the demo's) does say Run; the question card never does.
  });

  it("is a group named by its asker, the question and the option count", async () => {
    const { container } = await mount();
    expect(container.querySelector('.question-card[data-message-id="m9"]')!.getAttribute("aria-label")).toBe(
      "Question from Muse. Which night for the long dinner in Alfama? Both have a table at 8. 4 options.",
    );
  });

  it("is drawn from the question, not the message text: the 'Options:' fallback text is not shown", async () => {
    const { container } = await mount();
    expect(container.textContent).not.toContain("Options:");
    expect(container.textContent).not.toContain("(or reply in your own words)");
  });

  it("sits after the text that introduces it, and is not marked after-text when alone", async () => {
    const { container } = await mount();
    expect(container.querySelector('.question-card[data-message-id="m9"]')!.closest(".card-wrap")!.classList.contains("is-after-text")).toBe(true);
    const alone = container.querySelector('.question-card[data-message-id="m4"]')!.closest(".card-wrap")!;
    expect(alone.classList.contains("is-wordless")).toBe(true);
    expect(alone.classList.contains("is-after-text")).toBe(false);
  });

  it("a fresh card is announced from its question, not as an empty message", () => {
    const backend = new DemoBackend("reactions");
    backend.start();
    const card = backend.getState().messages.find((m) => m.id === "m9")!;
    const { container } = renderInRoom(<AgentMessage m={card} fresh streaming={false} />, "reactions");
    expect(container.querySelector('[aria-live="polite"]')!.textContent).toBe("Muse asks: Which night for the long dinner in Alfama? Both have a table at 8.");
  });

  it("its footer reads 'Question, open until <weekday>'", async () => {
    const { container } = await mount();
    const foot = container.querySelector('.question-card[data-message-id="m9"] .qc-foot')!.textContent;
    expect(foot).toMatch(/^Question, open until \w+$/);
  });

  it("answering calls questions.answer once with the option's index and posts exactly one slip that quotes the card", async () => {
    const { container, backend, slipOf } = await mount();
    const spy = vi.spyOn(backend, "answerQuestion");
    const before = (backend as unknown as DemoBackend).getState().messages.length;
    const card = container.querySelector<HTMLElement>('.question-card[data-message-id="m9"]')!;
    const second = within(card).getByRole("button", { name: "Friday, by the window but a late table" });
    fireEvent.click(second);
    fireEvent.click(second); // a double tap
    await waitFor(() => expect(container.querySelector('.question-card[data-message-id="m9"]')!.getAttribute("data-question-status")).toBe("answered"));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith("q9", { option: 1 });
    const msgs = backend.getState().messages;
    expect(msgs.length).toBe(before + 1);
    const slip = msgs.at(-1)!;
    expect(slip.author).toBe("owner");
    expect(slip.replyTo).toBe("m9");
    expect(slip.text).toBe("Friday, by the window but a late table");
    // Options gone; one answered line.
    const done = container.querySelector<HTMLElement>('.question-card[data-message-id="m9"]')!;
    expect(done.querySelectorAll(".qc-option")).toHaveLength(0);
    expect(done.querySelector(".qc-answer-text")!.textContent).toBe("Friday, by the window but a late table");
    expect(done.querySelector(".qc-foot")!.textContent).toBe("Question, answered");
    await waitFor(() => expect(container.querySelector(`[data-message-id="${slip.id}"] .msg-quote .msg-quote-name`)!.textContent).toBe("Muse asked"));
    void slipOf;
  });

  it("the second answer the server would see is refused in the demo as it is live: still one slip", async () => {
    const backend = new DemoBackend("reactions");
    backend.start();
    await backend.answerQuestion("q9", { option: 0 });
    await backend.answerQuestion("q9", { option: 1 });
    expect(backend.getState().messages.filter((m) => m.replyTo === "m9")).toHaveLength(1);
  });

  it("the round trip: the tapped row presses, the others drop to 40%, and the field locks", async () => {
    const { container, backend } = await mount();
    let release: () => void = () => undefined;
    vi.spyOn(backend, "answerQuestion").mockImplementation(() => new Promise<void>((r) => (release = r)));
    const card = container.querySelector<HTMLElement>('.question-card[data-message-id="m9"]')!;
    fireEvent.click(within(card).getByRole("button", { name: "Thursday, the quieter room upstairs" }));
    await waitFor(() => expect(card.querySelector(".qc-option.is-pressed")).toBeTruthy());
    expect(card.querySelectorAll(".qc-option.is-dimmed")).toHaveLength(3);
    expect(card.querySelector<HTMLInputElement>(".qc-say-input")!.disabled).toBe(true);
    act(() => release());
    await waitFor(() => expect(card.querySelector(".qc-option.is-pressed")).toBeNull());
  });

  it("a refused answer says so and leaves the card open to try again", async () => {
    const { container, backend } = await mount();
    vi.spyOn(backend, "answerQuestion").mockRejectedValueOnce(new Error("This question is closed."));
    const card = container.querySelector<HTMLElement>('.question-card[data-message-id="m9"]')!;
    fireEvent.click(within(card).getByRole("button", { name: "Thursday, the quieter room upstairs" }));
    await waitFor(() => expect(toast.errors).toEqual(["This question is closed."]));
    expect(card.querySelectorAll(".qc-option:not(:disabled)")).toHaveLength(4);
  });

  it("the owner's own words: the field takes focus, shows Send, and the card says 'You replied' while the owner's slip holds the words", async () => {
    const { container, backend } = await mount();
    const card = container.querySelector<HTMLElement>('.question-card[data-message-id="m9"]')!;
    const field = card.querySelector<HTMLInputElement>(".qc-say-input")!;
    expect(field.placeholder).toBe("Or say it in your own words");
    act(() => field.focus());
    fireEvent.change(field, { target: { value: "Neither, we'll walk in." } });
    fireEvent.submit(field.closest("form")!);
    await waitFor(() => expect(card.getAttribute("data-question-status")).toBe("answered"));
    expect(card.querySelector(".qc-answer-text")!.textContent).toBe("You replied");
    expect(backend.getState().messages.at(-1)!.text).toBe("Neither, we'll walk in.");
  });

  it("the keyboard: 1 to 4 pick with the card focused, T focuses the field; the digits do nothing while the picker's closed elsewhere", async () => {
    const { container, backend } = await mount();
    const spy = vi.spyOn(backend, "answerQuestion");
    const card = container.querySelector<HTMLElement>('.question-card[data-message-id="m9"]')!;
    act(() => card.focus());
    fireEvent.keyDown(card, { key: "t" });
    expect(document.activeElement).toBe(card.querySelector(".qc-say-input"));
    act(() => card.focus());
    fireEvent.keyDown(card, { key: "3" });
    await waitFor(() => expect(spy).toHaveBeenCalledWith("q9", { option: 2 }));
  });

  it("answered by an option reads: tick, the chosen text, 'you, <time>', footer 'Question, answered', the question softened", async () => {
    const { container } = await mount();
    const card = container.querySelector<HTMLElement>('.question-card[data-message-id="m4"]')!;
    expect(card.getAttribute("data-question-status")).toBe("answered");
    expect(card.querySelector(".qc-answer svg.icon")).toBeTruthy();
    expect(card.querySelector(".qc-answer-text")!.textContent).toBe("Hold them until Friday");
    expect(card.querySelector(".qc-answer .meta")!.textContent).toMatch(/^you, \d{1,2}:\d{2}$/);
    expect(card.querySelector(".qc-foot")!.textContent).toBe("Question, answered");
    expect(card.querySelector(".qc-label")!.textContent).toBe("Instinct asked"); // the mock: only an open card says "asks"
    expect(card.getAttribute("aria-label")).toMatch(/^Answered: Hold them until Friday, by you, \d{1,2}:\d{2}\.$/);
    expect(card.querySelectorAll("button, input")).toHaveLength(0);
  });

  it("closed after 72 hours: the sentence, 'asked' in the past tense, footer 'Question, closed'", async () => {
    const { container } = await mount();
    const card = container.querySelector<HTMLElement>('.question-card[data-message-id="m1"]')!;
    expect(card.getAttribute("data-question-status")).toBe("expired");
    expect(card.querySelector(".qc-label")!.textContent).toBe("Duet asked");
    expect(card.querySelector(".qc-note")!.textContent).toBe("Nobody answered in three days, so this closed. Reply to Duet if it still matters.");
    expect(card.querySelector(".qc-foot")!.textContent).toBe("Question, closed");
    expect(card.querySelectorAll("button, input")).toHaveLength(0);
  });

  it("non-open cards have tabIndex=-1; answering while focus is inside moves focus to the answered card", async () => {
    const { container } = await mount();
    const answered = container.querySelector<HTMLElement>('.question-card[data-message-id="m4"]')!;
    const expired = container.querySelector<HTMLElement>('.question-card[data-message-id="m1"]')!;
    expect(answered.getAttribute("tabindex")).toBe("-1");
    expect(expired.getAttribute("tabindex")).toBe("-1");
    const card = container.querySelector<HTMLElement>('.question-card[data-message-id="m9"]')!;
    const field = card.querySelector<HTMLInputElement>(".qc-say-input")!;
    act(() => field.focus());
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: "Walk in." } });
    fireEvent.submit(field.closest("form")!);
    await waitFor(() => expect(card.getAttribute("data-question-status")).toBe("answered"));
    expect(card.getAttribute("tabindex")).toBe("-1");
    expect(document.activeElement).toBe(card);
    expect(card.getAttribute("aria-label")).toMatch(/^Answered: You replied, by you/);
  });

  it("closed for another reason: archived room says archived, left room only when not a member, else generic closed", async () => {
    const { container, backend } = await mount();
    const r = room(backend) as unknown as {
      questions: Record<string, QuestionView>;
      members: string[];
      archivedAt: number | null;
    };
    act(() => {
      r.questions = { ...r.questions, m9: { ...r.questions["m9"]!, status: "withdrawn" } };
      (backend as unknown as Demo).publish();
    });
    const card = () => container.querySelector<HTMLElement>('.question-card[data-message-id="m9"]')!;
    // Muse is still a member and room is not archived -> generic closed sentence
    expect(card().querySelector(".qc-note")!.textContent).toBe("This question was closed.");
    expect(card().querySelector(".qc-foot")!.textContent).toBe("Question, closed");
    // Muse leaves the room -> askerLeft sentence
    act(() => {
      r.members = r.members.filter((m) => m !== "muse");
      (backend as unknown as Demo).publish();
    });
    expect(card().querySelector(".qc-note")!.textContent).toBe("Closed when Muse left the room.");
    // Room is archived -> roomArchived sentence
    act(() => {
      r.archivedAt = Date.now();
      (backend as unknown as Demo).publish();
    });
    expect(card().querySelector(".qc-note")!.textContent).toBe("Closed when this room was archived.");
  });

  it("the client's clock closes a card the server's hourly cron has not yet: open at expiresAt reads closed", () => {
    const q = toQuestionView({ id: "q", agent: "muse", text: "t", options: ["a", "b"], allowText: false, status: "open", answerIndex: null, answerText: null, answeredAt: null, answerMessageId: null, expiresAt: 1000, createdAt: 1 })!;
    expect(effectiveStatus(q, 999)).toBe("open");
    expect(effectiveStatus(q, 1000)).toBe("expired");
  });

  it("an open card that reaches its time closes on screen with no new data", async () => {
    const { container, backend } = await mount();
    const r = room(backend);
    act(() => {
      r.questions = { ...r.questions, m9: { ...r.questions["m9"]!, expiresAt: Date.now() + 120 } };
      (backend as unknown as Demo).publish();
    });
    const card = () => container.querySelector<HTMLElement>('.question-card[data-message-id="m9"]')!;
    expect(card().getAttribute("data-question-status")).toBe("open");
    await waitFor(() => expect(card().getAttribute("data-question-status")).toBe("expired"), { timeout: 1500 });
  });

  it("offline: answering is disabled with the one offline sentence, shown once, and nothing is called", async () => {
    const { container, backend } = await mount();
    const spy = vi.spyOn(backend, "answerQuestion");
    act(() => (backend as unknown as DemoBackend).setConn("offline"));
    const card = container.querySelector<HTMLElement>('.question-card[data-message-id="m9"]')!;
    for (const o of Array.from(card.querySelectorAll<HTMLButtonElement>(".qc-option"))) expect(o.disabled).toBe(true);
    expect(card.querySelector<HTMLInputElement>(".qc-say-input")!.disabled).toBe(true);
    const sentences = Array.from(card.querySelectorAll(".qc-note")).filter((e) => e.textContent === "You're offline. Try again when you're back.");
    expect(sentences).toHaveLength(1);
    fireEvent.click(card.querySelector(".qc-option")!);
    expect(spy).not.toHaveBeenCalled();
  });

  it("options and the question are inert text: markup, links and mentions are shown as they are", async () => {
    const { container, backend } = await mount();
    const r = room(backend);
    act(() => {
      r.questions = {
        ...r.questions,
        m9: { ...r.questions["m9"]!, text: "Pick <b>one</b> @owner [x](https://example.com)", options: ["<i>A</i>", "**B**"], allowText: false },
      };
      (backend as unknown as Demo).publish();
    });
    const card = container.querySelector<HTMLElement>('.question-card[data-message-id="m9"]')!;
    expect(card.querySelector("b, i, strong, a, em")).toBeNull();
    expect(card.querySelector(".qc-question")!.textContent).toBe("Pick <b>one</b> @owner [x](https://example.com)");
    expect(Array.from(card.querySelectorAll(".qc-option")).map((e) => e.textContent)).toEqual(["<i>A</i>", "**B**"]);
    expect(card.querySelector(".qc-say")).toBeNull(); // allow_text false: no field
  });

  it("an option that says Run still cannot be mistaken for an approval: it is a well row, never the card's verb", async () => {
    const { container, backend } = await mount();
    const r = room(backend);
    act(() => {
      r.questions = { ...r.questions, m9: { ...r.questions["m9"]!, options: ["Run it now", "Allow once"] } };
      (backend as unknown as Demo).publish();
    });
    const card = container.querySelector<HTMLElement>('.question-card[data-message-id="m9"]')!;
    expect(card.querySelector(".qc-label")!.textContent).toBe("Muse asks");
    for (const o of Array.from(card.querySelectorAll<HTMLElement>(".qc-option"))) expect(Array.from(o.classList)).toEqual(["qc-option"]);
    expect(card.querySelector(".btn-primary")).toBeNull();
  });
});

describe("the card makes no slip, and the room's other slips do not redraw for a reaction", () => {
  it("the card message draws a card, not a slip (its fallback text is never shown)", async () => {
    const { container } = await mount();
    expect(container.querySelector('.msg-item[data-message-id="m9"] .msg-text')).toBeNull(); // no text block for the card message
    expect(container.querySelector('.msg-item[data-message-id="m9"] .msg-body')).toBeNull();
    expect(document.querySelector('.question-card[data-message-id="m9"]')).toBeTruthy();
  });

  it("a reaction on one slip does not change the rows (groups stay the same objects)", async () => {
    const backend = new DemoBackend("reactions");
    backend.start();
    const before = backend.getState();
    await backend.toggleReaction("m3", "yes");
    const after = backend.getState();
    expect(after.messages).toBe(before.messages);
    expect(after.questions).toBe(before.questions);
    expect(after.reactions).not.toBe(before.reactions);
    expect(after.reactions["m2"]).toBe(before.reactions["m2"]);
  });
});

describe("containment scoping and question subscription isolation", () => {
  it("containment override and z-index are scoped to .has-overlay rows (no blanket contain or :has() on all rows)", async () => {
    const css = fs.readFileSync(path.resolve(__dirname, "../../styles/thread.css"), "utf8");
    expect(css).not.toMatch(/\.thread-content\s*>\s*\*\s*,\s*\.thread-content\s*>\s*\*\s*>\s*\*\s*\{\s*contain:/);
    expect(css).not.toContain(":has(.reaction-pop, .reaction-picker)");
    expect(css).toContain(".has-overlay");
    // No rule on a row container uses :has() except the screenshot-only one, which only applies under html[data-shots].
    const rowRules = postcss.parse(css).nodes.filter((n): n is Rule => n.type === "rule" && /\.thread-content\s*>\s*\*\s*>\s*\*/.test(n.selector));
    for (const r of rowRules) for (const sel of r.selectors) if (sel.includes(":has(")) expect(sel.startsWith("html[data-shots]")).toBe(true);

    const { slipOf, container } = await mount();
    const rowOf = (id: string) => slipOf(id).closest<HTMLElement>("[data-row-key]")!;
    expect(container.querySelectorAll(".has-overlay")).toHaveLength(0);
    act(() => uiActions.openPicker("m3"));
    expect(rowOf("m3").classList.contains("has-overlay")).toBe(true);
    expect(rowOf("m3").parentElement?.classList.contains("has-overlay")).toBe(true);
    expect(rowOf("m2").classList.contains("has-overlay")).toBe(false);
    act(() => uiActions.closePicker("m3"));
    expect(rowOf("m3").classList.contains("has-overlay")).toBe(false);

    fireEvent.click(container.querySelector('[data-reactions-for="m2"] [data-glyph="later"]')!);
    expect(rowOf("m2").classList.contains("has-overlay")).toBe(true);
    fireEvent.keyDown(await screen.findByRole("dialog", { name: "Later reactions" }), { key: "Escape" });
    expect(rowOf("m2").classList.contains("has-overlay")).toBe(false);
  });

  it("answering a question does not re-render unrelated multi-slip message groups", async () => {
    const backend = new DemoBackend("reactions");
    backend.start();
    const mA: RoomMessage = { id: "g-a", seq: 100, author: "muse", authorType: "agent", text: "First", mentions: [], via: "mcp", hop: 1, createdAt: 1000, status: "sent" };
    const mB: RoomMessage = { id: "g-b", seq: 101, author: "muse", authorType: "agent", text: "Second", mentions: [], via: "mcp", hop: 1, createdAt: 1001, status: "sent" };
    const group = {
      kind: "message_group" as const,
      key: "g-multi",
      groupKey: "g-multi",
      author: "muse" as const,
      isOwner: false,
      showNameLine: true,
      groupTime: 1000,
      ariaLabel: "Muse. First Second",
      items: [
        { kind: "message" as const, key: "g-a", message: mA, slip: { key: "g-a", message: mA, role: "first" as const, corners: { topLeft: 4, topRight: 18, bottomRight: 18, bottomLeft: 4 }, hasSlip: true, tightGap: false }, groupKey: "g-multi", author: "muse" as const, isOwner: false, showNameLine: true, groupTime: 1000, isGroupStart: true, isGroupEnd: false, fresh: false, streaming: false, aside: false, shownText: null },
        { kind: "message" as const, key: "g-b", message: mB, slip: { key: "g-b", message: mB, role: "last" as const, corners: { topLeft: 4, topRight: 18, bottomRight: 18, bottomLeft: 18 }, hasSlip: true, tightGap: true }, groupKey: "g-multi", author: "muse" as const, isOwner: false, showNameLine: false, groupTime: 1000, isGroupStart: false, isGroupEnd: true, fresh: false, streaming: false, aside: false, shownText: null },
      ],
    };
    const onRender = vi.fn();
    const { render } = await import("@testing-library/react");
    render(
      <RoomProvider backend={backend}>
        <Profiler id="group" onRender={onRender}>
          <MessageGroupRow group={group} />
        </Profiler>
      </RoomProvider>,
    );
    expect(onRender).toHaveBeenCalledTimes(1);
    await act(async () => {
      await backend.answerQuestion("q9", { option: 0 });
    });
    expect(onRender).toHaveBeenCalledTimes(1);
  });
});

describe("annotations from the live shape", () => {
  it("no-slip messages render capsules under Attachment and E opens their picker", async () => {
    const { container, backend } = await mount();
    const r = room(backend);
    act(() => {
      r.reactions = { ...r.reactions, m4: [{ glyph: "keep", participants: ["owner"], notes: [] }] };
      (backend as unknown as Demo).publish();
    });
    expect(container.querySelector('.card-wrap [data-reactions-for="m4"] [data-glyph="keep"]')).toBeTruthy();
    const group = container.querySelector('[data-message-id="m4"]')?.closest(".row")?.querySelector<HTMLElement>('[data-thread-group="true"]') ?? null;
    if (!group) throw new Error("group not found");
    act(() => group.focus());
    fireEvent.keyDown(group, { key: "e" });
    expect(ui.get().pickerFor).toBe("m4");
    const picker = container.querySelector<HTMLElement>('.card-wrap .reaction-picker')!;
    expect(picker).toBeTruthy();
    fireEvent.keyDown(picker, { key: "Escape" });
    expect(ui.get().pickerFor).toBeNull();
    expect(document.activeElement).toBe(group);
  });

  it("question card fallback text stays on row.message (blanked only for buildSlipTimeline)", async () => {
    const { buildThreadRows } = await import("./threadRows");
    const backend = new DemoBackend("reactions");
    backend.start();
    const rows = buildThreadRows(backend.getState(), Date.now());
    const cardRow = rows.find((r) => r.kind === "message" && r.key === "m9");
    expect(cardRow?.kind).toBe("message");
    if (cardRow?.kind === "message") {
      expect(cardRow.slip.hasSlip).toBe(false);
      expect(cardRow.message.text).toContain("Options:");
    }
  });

  it("toQuestionView drops an unknown agent and maps an unknown status to a closed non-answerable view", () => {
    const base = { id: "q", text: "t", options: ["a", "b"], allowText: false, answerIndex: null, answerText: null, answeredAt: null, answerMessageId: null, expiresAt: 9, createdAt: 1 };
    expect(toQuestionView({ ...base, agent: "ghost", status: "open" })).toBeNull();
    const unknown = toQuestionView({ ...base, agent: "muse", status: "weird" })!;
    expect(unknown.status).not.toBe("open");
    expect(unknown.status).toBe("unknown");
  });
});

