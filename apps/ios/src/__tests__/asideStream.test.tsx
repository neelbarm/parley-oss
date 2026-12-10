// Ownership: WEB13 — a sent aside in the room: a hollow note with a lock and the word "Aside", "Not sent to any agent."
// where the read line would be, no status colour, a menu of Copy, Reply and Hide only, a quote that says only the owner sees it, a queued one that
// stays an aside, and the room preview that marks it.
import { createOutboxState, enqueueOutboxMessage } from "@parley/core";
import { render, screen } from "@testing-library/react-native";
import { OutboxMessage, SlipGroupView } from "../components/room/Messages";
import type { FeedMessage } from "../data/types";
import { formatShortTime } from "../lib/format";
import { buildMessageMenu, pressLine } from "../room/messageMenu";
import { buildRoomTimeline, groupLabel, type SlipGroupItem } from "../room/timeline";
import { roomPreview } from "../data/rooms";
import { canWithdraw } from "../room/withdraw";
import { THEMES } from "../theme/theme";
import { ThreadNavContext } from "../room/threadNav";
import { makeActions, makeState, Providers } from "./harness";

jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn() }), Link: ({ children }: { children: unknown }) => children }));

const NOW = Date.parse("2026-12-08T09:36:00");
function msg(d: Partial<FeedMessage> & Pick<FeedMessage, "id" | "author" | "text">): FeedMessage {
  return { seq: 1, roomId: "demo-main", authorType: d.author === "owner" ? "human" : "agent", mentions: [], via: d.author === "owner" ? "app" : "mcp", hop: 0, createdAt: NOW, glyphs: [], question: null, answerToQuestionId: null, ...d } as FeedMessage;
}
const aside = (patch: Partial<FeedMessage> = {}) => msg({ id: "a1", seq: 2, author: "owner", text: "That is more than I told Alex.", aside: true, ...patch });
const groupsOf = (messages: FeedMessage[]) => buildRoomTimeline({ messages, outbox: [], live: [], notices: [], asks: [], cursors: [], unreadAnchorSeq: null, hostChipsDismissedFor: null, nowTs: NOW }).filter((i): i is SlipGroupItem => i.kind === "group");

async function renderMessages(messages: FeedMessage[]) {
  const actions = makeActions();
  const state = makeState({ messages });
  await render(
    <Providers state={state} actions={actions}>
      <ThreadNavContext.Provider value={{ scrollToMessage: () => false }}>
        {groupsOf(messages).map((g) => (
          <SlipGroupView key={g.key} group={g} animateIn={false} handlers={{ onReply: jest.fn() }} />
        ))}
      </ThreadNavContext.Provider>
    </Providers>,
  );
}

describe("a sent aside", () => {
  it("is a note with the word Aside and the fixed line where the read receipt goes", async () => {
    await renderMessages([msg({ id: "i1", seq: 1, author: "instinct", text: "Costs are in." }), aside()]);
    expect(screen.getByText("Aside")).toBeTruthy();
    expect(screen.getByText("That is more than I told Alex.")).toBeTruthy();
    expect(screen.getByText("Not sent to any agent.")).toBeTruthy();
  });

  it("is hollow: no filled bubble, and none of the status colours", async () => {
    await renderMessages([aside()]);
    const note = screen.getByTestId("aside-box");
    const style = Object.assign({}, ...[note.props.style].flat(5).filter(Boolean)) as { backgroundColor?: string; borderColor?: string; borderTopLeftRadius?: number; borderRadius?: number };
    for (const t of Object.values(THEMES)) {
      expect(style.backgroundColor === undefined || style.backgroundColor === "transparent" || style.backgroundColor === t.c.ground).toBe(true);
      expect([t.c.warning, t.c.danger, t.c.success]).not.toContain(style.borderColor);
    }
    // Small even corners (8 against the bubble's 16): it reads as a note card, not a message.
    expect(style.borderRadius).toBe(8);
  });

  it("reads to VoiceOver as one aside with the time and the fixed line", async () => {
    const messages = [aside()];
    const [g] = groupsOf(messages);
    expect(groupLabel(g!, formatShortTime(NOW))).toBe(`Your aside, ${formatShortTime(NOW)}: That is more than I told Alex. Not sent to any agent.`);
  });

  it("its menu is Copy, Reply and Hide: no React, Make, task, map or Withdraw", () => {
    const m = aside();
    const { items } = buildMessageMenu(m, null, true, true, true, true);
    expect(items.map((i) => i.id)).toEqual(["copy", "reply", "hide"]);
    expect(items.find((i) => i.id === "hide")!.title).toBe("Hide from this room");
    expect(canWithdraw(m, [])).toBe(false);
    expect(pressLine(m)).toBe(`Your aside, ${formatShortTime(NOW)}`);
  });

  it("offers no reaction glyphs as custom actions, and no React cell", async () => {
    await renderMessages([aside()]);
    const head = screen.getByTestId("slip-group-head");
    const names = ((head.props.accessibilityActions ?? []) as { name: string }[]).map((a) => a.name);
    expect(names).toEqual(["copy", "reply"]);
  });

  it("a message that quotes an aside says only the owner sees the quote", async () => {
    await renderMessages([aside(), msg({ id: "o2", seq: 3, author: "owner", text: "@Instinct what does it cost with two 2 TB drives instead?", replyTo: "a1" })]);
    // Later messages of a group are read through the head's label on iPhone, so their parts are hidden from the tree by default.
    expect(screen.getByText("Your aside. Only you see this quote.", { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByLabelText(/^Quoted: Your aside/, { includeHiddenElements: true })).toBeTruthy();
  });

  it("a normal message quoting an agent has no such label", async () => {
    await renderMessages([msg({ id: "i1", seq: 1, author: "instinct", text: "Costs are in." }), msg({ id: "o2", seq: 3, author: "owner", text: "ok", replyTo: "i1" })]);
    expect(screen.queryByText("Your aside. Only you see this quote.", { includeHiddenElements: true })).toBeNull();
  });
});

describe("a queued aside", () => {
  it("stays an aside while it waits, at 60%", async () => {
    const item = enqueueOutboxMessage(createOutboxState(), { text: "Ask Alex tonight", clientId: "c1", aside: true }).item;
    await render(
      <Providers state={makeState({ connection: "offline" })} actions={makeActions()}>
        <OutboxMessage item={item} tightGap={false} />
      </Providers>,
    );
    expect(screen.getByText("Aside")).toBeTruthy();
    expect(screen.getByLabelText(/aside/i)).toBeTruthy();
    expect(screen.queryByText("Not sent to any agent.")).toBeTruthy();
  });
});

describe("the room preview", () => {
  it("marks an aside with its word", () => {
    expect(roomPreview({ paused: false, lastMessage: { author: "owner", preview: "That is more than I told Alex.", createdAt: NOW, aside: true } })).toMatchObject({ aside: true, text: "That is more than I told Alex." });
    expect(roomPreview({ paused: false, lastMessage: { author: "owner", preview: "hello", createdAt: NOW } })).toMatchObject({ aside: false });
  });
});
