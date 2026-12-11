// Ownership: thread review fixes (ported from the v5 slip review) — unchanged groups never re-render on a streamed token (18),
// a 1,000-message fixture of real multi-message groups (19), clamps that end on a block boundary (21), ↑/↓ past the rendered
// rows (22), the hover bar (23), and the clock and clamp cap (24).
import fs from "node:fs";
import path from "node:path";
import { COPY, type RoomMessage } from "@parley/core";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import postcss, { type Declaration, type Rule } from "postcss";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DemoBackend } from "../../data/demo/demoBackend";
import { RoomProvider } from "../../data/RoomContext";
import { emptyRoomState, type RoomState } from "../../data/types";
import { renderInRoom } from "../../test/renderRoom";
import { AgentMessage } from "./MessageRows";
import { Thread } from "./Thread";
import { buildThreadRows, groupThreadRows } from "./threadRows";

const md = vi.hoisted(() => ({ renders: [] as string[] }));
vi.mock("./Markdown", () => ({
  Markdown: ({ text, className }: { text: string; className?: string }) => {
    md.renders.push(text);
    return <div className={className} data-md="true">{text}</div>;
  },
}));

/** The list renders a window of `size` rows; `scrollToIndex` moves the window like a virtual list would. */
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

vi.mock("sonner", () => {
  const toast = Object.assign(() => undefined, { error: () => undefined });
  return { toast, Toaster: () => null };
});

const t0 = new Date(2026, 11, 8, 16, 27).getTime();

function makeMsg(seq: number, author: RoomMessage["author"], text: string, at: number, extra: Partial<RoomMessage> = {}): RoomMessage {
  return {
    id: `m${seq}`,
    seq,
    author,
    authorType: author === "owner" ? "human" : "agent",
    text,
    mentions: [],
    via: author === "owner" ? "app" : author === "host" ? "host" : "mcp",
    hop: author === "owner" ? 0 : 1,
    createdAt: at,
    status: "sent",
    ...extra,
  } as RoomMessage;
}

function cssRoot(file: string) {
  return postcss.parse(fs.readFileSync(path.resolve(__dirname, file), "utf8"));
}

/** Declarations of every rule whose selector list contains `selector`, with the at-rule chain each sits in. */
function declsFor(root: postcss.Root, selector: string): Array<{ prop: string; value: string; media: string[] }> {
  const out: Array<{ prop: string; value: string; media: string[] }> = [];
  root.walkRules((rule: Rule) => {
    if (!rule.selectors.some((s) => s.trim() === selector)) return;
    const media: string[] = [];
    for (let p = rule.parent; p && p.type !== "root"; p = p.parent) {
      if (p.type === "atrule") media.push(`${(p as postcss.AtRule).name} ${(p as postcss.AtRule).params}`);
      if (p.type === "rule") media.push((p as Rule).selector);
    }
    rule.walkDecls((d: Declaration) => {
      out.push({ prop: d.prop, value: d.value, media });
    });
  });
  return out;
}

beforeEach(() => {
  md.renders = [];
  win.size = Infinity;
  win.scrolled = [];
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("18: a streamed token re-renders only the streaming group", () => {
  it("no other group's markdown renders again while one message streams", async () => {
    const { backend } = renderInRoom(<Thread />, "full");
    await screen.findByRole("log", { name: "Room messages" });
    // Drive the demo room the way its own streaming does: mutate the room, then publish.
    const demo = backend as unknown as { currentRoomId: string; roomsMap: Map<string, { messages: RoomMessage[]; streaming: Record<string, string> }>; publish: () => void };
    const room = demo.roomsMap.get(demo.currentRoomId)!;
    const last = room.messages.at(-1)!;
    const sid = "m-stream";
    act(() => {
      room.messages = [...room.messages, makeMsg(last.seq + 1, "muse", "Thinking about", Date.now(), { id: sid })];
      room.streaming = { ...room.streaming, [sid]: "Thinking about" };
      demo.publish();
    });
    md.renders = [];
    for (let i = 1; i <= 5; i += 1) {
      const text = `Thinking about it ${"more ".repeat(i)}`;
      act(() => {
        room.messages = room.messages.map((m) => (m.id === sid ? { ...m, text } : m));
        room.streaming = { ...room.streaming, [sid]: text };
        demo.publish();
      });
    }
    const others = md.renders.filter((t) => !t.startsWith("Thinking about"));
    expect(others).toEqual([]);
    expect(md.renders.length).toBeGreaterThanOrEqual(5);
  });
});

describe("19: 1,000 messages in real multi-message groups", () => {
  it("groups 4 messages per speaker and keeps every unchanged group object across a streamed token (fresh objects too)", () => {
    const authors = ["muse", "instinct", "duet", "dots", "owner"] as const;
    const messages: RoomMessage[] = [];
    for (let i = 0; i < 1000; i += 1) {
      const g = Math.floor(i / 4);
      messages.push(makeMsg(i + 1, authors[g % authors.length]!, `group ${g} slip ${i % 4}`, t0 - (1000 - i) * 20_000));
    }
    const state: RoomState = { ...emptyRoomState(), phase: "ready", messages };
    const cache = new Map();
    const first = groupThreadRows(buildThreadRows(state, t0, t0), cache);
    const groups = first.filter((r) => r.kind === "message_group");
    expect(groups).toHaveLength(250);
    expect(groups.every((g) => g.kind === "message_group" && g.items.length === 4)).toBe(true);

    // Every message is a fresh object, as the live feed delivers them; only the last one's text changed.
    const streamed: RoomState = {
      ...state,
      messages: messages.map((m, i) => (i === messages.length - 1 ? { ...m, text: `${m.text} and more` } : { ...m })),
    };
    const second = groupThreadRows(buildThreadRows(streamed, t0, t0), cache);
    const g2 = second.filter((r) => r.kind === "message_group");
    let same = 0;
    for (let i = 0; i < g2.length; i += 1) if (g2[i] === groups[i]) same += 1;
    expect(same).toBe(249);
    expect(g2.at(-1)).not.toBe(groups.at(-1));
  });
});

describe("21: a clamp never cuts through markdown", () => {
  it("ends on a block boundary: a code fence that crosses line 18 is not split open", () => {
    const para = (n: number) => `Paragraph ${n} says one short thing about the restore drill.`;
    const fence = ["```bash", ...Array.from({ length: 12 }, (_, i) => `restic snapshots --tag nightly-${i}`), "```"].join("\n");
    const text = [para(1), para(2), para(3), para(4), para(5), para(6), para(7), fence, para(8), para(9)].join("\n\n");
    renderInRoom(<AgentMessage m={makeMsg(1, "muse", text, t0)} fresh={false} streaming={false} />);
    const shown = md.renders.at(-1)!;
    expect(screen.getByRole("button", { name: COPY.slips.showAll })).toBeTruthy();
    expect((shown.match(/```/g) ?? []).length % 2).toBe(0);
    expect(shown.trimEnd().endsWith("…")).toBe(false);
  });
});

describe("22: ↑/↓ move past the rows the list has rendered", () => {
  it("ArrowDown on the last rendered group scrolls the list to the next group and focuses it", async () => {
    win.size = 3;
    const backend = new DemoBackend("full");
    backend.start();
    render(
      <RoomProvider backend={backend}>
        <Thread />
      </RoomProvider>,
    );
    const log = await screen.findByRole("log", { name: "Room messages" });
    const groups = () => Array.from(log.querySelectorAll<HTMLElement>('[data-thread-group="true"]'));
    const lastShown = groups().at(-1)!;
    act(() => lastShown.focus());
    const before = lastShown.getAttribute("aria-label");
    fireEvent.keyDown(lastShown, { key: "ArrowDown" });
    await waitFor(() => expect(win.scrolled.length).toBeGreaterThan(0));
    await waitFor(() => {
      const focused = document.activeElement as HTMLElement | null;
      expect(focused?.getAttribute("data-thread-group")).toBe("true");
      expect(focused?.getAttribute("aria-label")).not.toBe(before);
    });
  });
});

describe("23: the hover bar", () => {
  it("agent messages: Copy, Reply, React, Make, Hide, each with a tooltip; no hover time under a header", () => {
    const { container } = renderInRoom(<AgentMessage m={makeMsg(1, "muse", "Hello there.", t0)} showNameLine groupTime={t0} fresh={false} streaming={false} />);
    const bar = within(container.querySelector<HTMLElement>(".row-actions")!);
    // Icon buttons, each named by its label and its tooltip, no visible words.
    expect(bar.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Copy", "Reply", "React", "Make", "Hide"]);
    expect(bar.getAllByRole("button").map((b) => b.getAttribute("data-tip"))).toEqual(["Copy", "Reply", "React", "Make", "Hide"]);
    expect(bar.getAllByRole("button").map((b) => b.textContent)).toEqual(["", "", "", "", ""]);
    expect(container.querySelector(".hover-time")).toBeNull();
  });
});

describe("24: the clock and the clamp cap", () => {
  it("the header time comes from the one clock format", () => {
    const { container } = renderInRoom(<AgentMessage m={makeMsg(1, "muse", "Hello.", t0)} showNameLine groupTime={t0} fresh={false} streaming={false} />);
    const time = container.querySelector(".msg-time")?.textContent ?? "";
    expect(time).toMatch(/^\d{1,2}:\d{2}$/);
  });

  it("a streaming message has no time and its header dot pulses", () => {
    const { container } = renderInRoom(<AgentMessage m={makeMsg(1, "muse", "Thinking about", t0)} showNameLine groupTime={t0} fresh={false} streaming />);
    expect(container.querySelector(".msg-time")).toBeNull();
    expect(container.querySelector(".msg-head .dot")?.getAttribute("data-shape")).toBe("pulse");
    expect(container.querySelector(".msg-text.is-streaming")).toBeTruthy();
  });

  it("a clamped message is capped at 18 lines by layout too (no 19th line)", () => {
    const decls = declsFor(cssRoot("../../styles/thread.css"), ".msg-text.is-clamped .msg-body");
    expect(decls).toContainEqual(expect.objectContaining({ prop: "max-height", value: "calc(18 * 20px)" }));
    expect(decls).toContainEqual(expect.objectContaining({ prop: "overflow", value: "hidden" }));
  });
});
