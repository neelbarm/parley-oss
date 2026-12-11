// Ownership: WEB5 acceptance tests — reactions as drawn glyphs (no emoji anywhere), the five-glyph owner picker and the
// press layer, Pass drawn nowhere but the read line, one quote per slip that scrolls to and flashes its original, and the
// question card (label, equal rows, no Run verb, one slip on answering, answered / closed / offline states).
import { canReact, OWNER_REACTION_GLYPHS, REACTION_LABELS } from "@parley/core";
import { act, fireEvent, render, screen, within } from "@testing-library/react-native";
import fs from "node:fs";
import path from "node:path";
import { useRef } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { formatShortTime } from "../lib/format";
import { QuestionCard } from "../components/room/QuestionCard";
import { SlipGroupView } from "../components/room/Messages";
import { useUi } from "../components/ui/UiProvider";
import { DemoRoomsProvider } from "../data/DemoRoomsProvider";
import { reactionsDemoMessages } from "../data/demoReactions";
import { useRoom } from "../data/RoomContext";
import type { FeedMessage, QuestionView } from "../data/types";
import { buildMessageMenu, pressLine } from "../room/messageMenu";
import { capsulesOf, glyphIcon, nobodyHasReacted, ownGlyphs, passersOf, PICKER_GLYPHS } from "../room/reactions";
import { cardAccessibilityLabel, questionState } from "../room/questions";
import { QUESTION_COPY } from "../room/questionCopy";
import { clearFlash, FLASH_MS, flashMessage, ThreadNavContext } from "../room/threadNav";
import { buildRoomTimeline, indexOfMessage, type SlipGroupItem } from "../room/timeline";
import { canWithdraw } from "../room/withdraw";
import { THEMES } from "../theme/theme";
import { makeActions, makeState, Providers } from "./harness";

jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn() }), Link: ({ children }: { children: unknown }) => children }));
let mockDemoState: string | null = null;
jest.mock("../lib/launchParams", () => ({ readLaunchParams: () => ({ demo: true, theme: "light", demoState: mockDemoState, room: null, fontScale: null }) }));

const NOW = Date.parse("2026-12-08T09:14:00");
const EMOJI = /\p{Extended_Pictographic}/u;

function msg(d: Partial<FeedMessage> & Pick<FeedMessage, "id" | "author" | "text">): FeedMessage {
  return { seq: 1, roomId: "demo-main", authorType: d.author === "owner" ? "human" : "agent", mentions: [], via: "mcp", hop: 0, createdAt: NOW, glyphs: [], question: null, answerToQuestionId: null, ...d } as FeedMessage;
}

function groupsOf(messages: FeedMessage[], cursors: never[] = []): SlipGroupItem[] {
  return buildRoomTimeline({ messages, outbox: [], live: [], notices: [], asks: [], cursors, unreadAnchorSeq: null, hostChipsDismissedFor: null, nowTs: NOW }).filter((i): i is SlipGroupItem => i.kind === "group");
}

async function renderGroups(messages: FeedMessage[], state = makeState({ messages }), actions = makeActions(), nav = { scrollToMessage: (_id: string) => false }) {
  const groups = groupsOf(messages);
  const utils = await render(
    <Providers state={state} actions={actions}>
      <ThreadNavContext.Provider value={nav}>
        {groups.map((g) => (
          <SlipGroupView key={g.key} group={g} animateIn={false} handlers={{ onReply: jest.fn() }} />
        ))}
      </ThreadNavContext.Provider>
    </Providers>,
  );
  return { utils, actions, state };
}

const question = (patch: Partial<QuestionView> = {}): QuestionView => ({
  id: "q1",
  agent: "muse",
  text: "Which night for the long dinner in Alfama?",
  options: ["Thursday, the quieter room upstairs", "Friday, by the window", "Saturday, only if we move the fado night", "Neither"],
  allowText: true,
  status: "open",
  answerIndex: null,
  answerText: null,
  answeredAt: null,
  answerMessageId: null,
  expiresAt: Date.parse("2026-12-11T09:00:00"),
  createdAt: NOW - 3_600_000,
  ...patch,
});

const cardMessage = (q: QuestionView, extra: Partial<FeedMessage> = {}): FeedMessage =>
  msg({ id: "card", seq: 2, author: q.agent, text: `${q.text}\n\nOptions: ${q.options.join(" / ")} (or reply in your own words)`, question: q, ...extra });

type Node = { props: Record<string, unknown>; children?: unknown[] | null };
function descendants(root: Node): Node[] {
  const out: Node[] = [root];
  for (const c of root.children ?? []) if (c && typeof c === "object" && "props" in (c as object)) out.push(...descendants(c as Node));
  return out;
}
/** Every string the user can read or hear under `root`: text, accessibility labels, hints and action labels. */
function wordsUnder(root: Node): string[] {
  const out: string[] = [];
  const take = (v: unknown) => {
    if (typeof v === "string") out.push(v);
  };
  for (const n of descendants(root)) {
    take(n.props.accessibilityLabel);
    take(n.props.accessibilityHint);
    take(n.props.placeholder);
    for (const a of (n.props.accessibilityActions as { label?: string }[] | undefined) ?? []) take(a.label);
    for (const c of n.children ?? []) take(c);
  }
  return out;
}

afterEach(() => clearFlash());

/** measureInWindow is a native call the jest mock never answers: answer it with a fixed box for the test's length. */
async function answerMeasure(box = { x: 14, y: 400, width: 300, height: 70 }): Promise<() => void> {
  let ref: { current: unknown } = { current: null };
  function Probe() {
    ref = useRef<View>(null);
    return <View ref={ref as never} />;
  }
  const probe = await render(<Probe />);
  const proto = Object.getPrototypeOf(ref.current) as { measureInWindow?: unknown };
  const saved = proto.measureInWindow;
  proto.measureInWindow = (cb: (x: number, y: number, w: number, h: number) => void) => cb(box.x, box.y, box.width, box.height);
  await probe.unmount();
  return () => {
    proto.measureInWindow = saved;
  };
}

// ---------------------------------------------------------------- no emoji

describe("no emoji anywhere", () => {
  it("not one emoji in the app's source (components, screens, data, copy, routes)", () => {
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, f.name);
        if (f.isDirectory()) {
          if (f.name !== "__tests__" && f.name !== "node_modules") walk(p);
        } else if (/\.(tsx?|json)$/.test(f.name)) {
          fs.readFileSync(p, "utf8").split("\n").forEach((line, i) => EMOJI.test(line) && hits.push(`${path.relative(process.cwd(), p)}:${i + 1}`));
        }
      }
    };
    walk(path.join(__dirname, ".."));
    walk(path.join(__dirname, "..", "..", "app"));
    expect(hits).toEqual([]);
  });

  it("every glyph is drawn from the icon set (Pass has none) and the picker words are core's", () => {
    for (const g of OWNER_REACTION_GLYPHS) expect(glyphIcon(g)).not.toBeNull();
    expect(glyphIcon("pass")).toBeNull();
    for (const g of PICKER_GLYPHS) expect(EMOJI.test(REACTION_LABELS[g])).toBe(false);
  });

  it("nothing rendered in the reaction and question demo states, or in the press menu, reads as an emoji", async () => {
    for (const kind of ["react", "ask"] as const) {
      const messages = reactionsDemoMessages(kind, NOW - 40 * 60_000, "demo-main");
      const { utils } = await renderGroups(messages);
      const words = wordsUnder(utils.toJSON() as unknown as Node).join("\n");
      expect(EMOJI.test(words)).toBe(false);
      await utils.unmount();
    }
    const menu = buildMessageMenu(msg({ id: "m", author: "duet", text: "hi" }), null);
    expect(JSON.stringify(menu)).not.toMatch(EMOJI);
    expect(menu.items.some((i) => i.id === "react" || i.children)).toBe(false);
  });
});

// ---------------------------------------------------------------- capsules

describe("reaction capsules", () => {
  const glyphs: FeedMessage["glyphs"] = [
    { glyph: "later", participants: ["muse"], notes: [{ participant: "muse", note: "After the budget is final." }] },
    { glyph: "yes", participants: ["owner", "duet"], notes: [] },
    { glyph: "keep", participants: ["owner"], notes: [] },
  ];

  it("draw in glyph order, each a drawn glyph then bare marks (you are the owner dot), with no numbers", async () => {
    await renderGroups([msg({ id: "a", author: "instinct", text: "Fly Tuesday.", glyphs })]);
    expect(capsulesOf({ glyphs }).map((g) => g.glyph)).toEqual(["yes", "keep", "later"]);
    const caps = screen.getAllByTestId(/^capsule-/);
    expect(caps.map((c) => c.props.testID)).toEqual(["capsule-yes", "capsule-keep", "capsule-later"]);
    expect(screen.getAllByTestId("owner-dot")).toHaveLength(2);
    // No Text node anywhere in a capsule: nothing counts, nothing spells.
    for (const c of caps) expect(descendants(c as unknown as Node).some((n) => String((n as { type?: unknown }).type) === "Text")).toBe(false);
    expect(wordsUnder(screen.getByTestId("reaction-capsules") as unknown as Node).filter((w) => /\d/.test(w))).toEqual([]);
  });

  it("hang 8 below the message, indented 32 for an agent (v7 text column), a 26 high chip inside a 44 hit area", async () => {
    await renderGroups([msg({ id: "a", author: "instinct", text: "Fly Tuesday.", glyphs: [glyphs[1]!] }), msg({ id: "o", seq: 2, author: "owner", text: "Good.", glyphs: [glyphs[2]!], createdAt: NOW + 600_000 })]);
    const rows = screen.getAllByTestId("reaction-capsules").map((r) => StyleSheet.flatten(r.props.style));
    expect(rows[0]).toMatchObject({ marginTop: 8, marginLeft: 32, alignSelf: "flex-start" });
    expect(rows[1]).toMatchObject({ marginTop: 8, alignSelf: "flex-end" });
    const cap = screen.getByTestId("capsule-yes");
    expect(StyleSheet.flatten(cap.props.style).height).toBe(26);
    expect(cap.props.hitSlop.top + 26 + cap.props.hitSlop.bottom).toBeGreaterThanOrEqual(44);
  });

  it("are named by glyph and who, with the note announced", async () => {
    await renderGroups([msg({ id: "a", author: "instinct", text: "Fly Tuesday.", glyphs })]);
    expect(screen.getByTestId("capsule-later").props.accessibilityLabel).toBe("Later, from Muse. Has a note.");
    expect(screen.getByTestId("capsule-yes").props.accessibilityLabel).toBe("Yes, from you and Duet.");
  });

  it("tapping one opens a popover with each reactor's name, the glyph word and the note as plain text", async () => {
    const restore = await answerMeasure({ x: 40, y: 300, width: 60, height: 28 });
    try {
      await renderGroups([msg({ id: "a", author: "instinct", text: "Fly Tuesday.", glyphs })]);
      await fireEvent.press(screen.getByTestId("capsule-later"));
      const pop = within(screen.getByTestId("reaction-popover"));
      expect(pop.getByText("Muse")).toBeTruthy();
      expect(pop.getByText("Later")).toBeTruthy();
      expect(pop.getByText("After the budget is final.")).toBeTruthy();
      expect(screen.getByTestId("capsule-later").props.accessibilityState.expanded).toBe(true);
      // The popover is surface overlay, radius 12.
      expect(StyleSheet.flatten(screen.getByTestId("popover").props.style).borderRadius).toBe(12);
    } finally {
      restore();
    }
  });
});

describe("Pass", () => {
  it("draws no capsule: only a Pass on a slip renders no capsule row at all, and mixed with Yes only the Yes is drawn", async () => {
    const onlyPass: FeedMessage["glyphs"] = [{ glyph: "pass", participants: ["duet"], notes: [{ participant: "duet", note: "Not mine to weigh." }] }];
    await renderGroups([msg({ id: "o", author: "owner", text: "Book the flight.", glyphs: onlyPass })]);
    expect(screen.queryByTestId("reaction-capsules")).toBeNull();
    expect(screen.queryByTestId("capsule-pass")).toBeNull();
    await screen.unmount();
    await renderGroups([msg({ id: "o", author: "owner", text: "Book the flight.", glyphs: [...onlyPass, { glyph: "yes", participants: ["muse"], notes: [] }] })]);
    expect(screen.getAllByTestId(/^capsule-/).map((c) => c.props.testID)).toEqual(["capsule-yes"]);
  });

  it("is left for the read line: the hook reads who passed and their note, and the slip counts as unread by nobody else", () => {
    const m = msg({ id: "o", author: "owner", text: "Book it.", glyphs: [{ glyph: "pass", participants: ["duet"], notes: [{ participant: "duet", note: "Not mine." }] }] });
    expect(passersOf(m)).toEqual([{ agent: "duet", note: "Not mine." }]);
    expect(capsulesOf(m)).toEqual([]);
    // A Pass is a reaction, and a reaction counts as a read: it is no longer withdrawable.
    expect(nobodyHasReacted(m)).toBe(false);
    expect(canWithdraw(m, [])).toBe(false);
  });
});

// ---------------------------------------------------------------- picker and press layer

describe("the owner picker", () => {
  it("has five glyphs (Keep is the owner's, Pass is not offered) and agents cannot set Keep", () => {
    expect(PICKER_GLYPHS).toEqual(["yes", "no", "keep", "unclear", "later"]);
    expect(canReact("agent", "keep")).toBe(false);
    expect(canReact("owner", "pass")).toBe(false);
  });

  it("opens from a slip's long-press as the first row of a glass menu, and a pick reacts once", async () => {
    const restore = await answerMeasure();
    try {
      const messages = [msg({ id: "a", author: "instinct", text: "Fly Tuesday.", glyphs: [{ glyph: "yes", participants: ["owner"], notes: [] }] })];
      const actions = makeActions();
      await renderGroups(messages, makeState({ messages }), actions);
      await fireEvent(screen.getByHintText("Long-press for actions"), "longPress");
      expect(screen.getByTestId("press-menu")).toBeTruthy();
      expect(screen.getAllByTestId(/^picker-/)).toHaveLength(5);
      await fireEvent.press(screen.getByTestId("picker-keep"));
      expect(actions.react).toHaveBeenCalledWith("a", "keep");
      expect(actions.react).toHaveBeenCalledTimes(1);
    } finally {
      restore();
    }
  });
});

describe("the press layer", () => {
  function Open({ message, onSelect }: { message: FeedMessage; onSelect: (id: string) => void }) {
    const ui = useUi();
    const { actions } = useRoom();
    const { items } = buildMessageMenu(message, null, false);
    return (
      <Text
        testID="open"
        onPress={() =>
          ui.openPress({ anchor: { x: 14, y: 400, width: 300, height: 70 }, side: "left", line: pressLine(message), lifted: <Text>lifted</Text>, active: ownGlyphs(message), onPick: (g) => actions.react(message.id, g), items, onSelect })
        }
      >
        open
      </Text>
    );
  }

  it("lists the five glyphs (the one the owner set is selected), a line saying who and when, and Copy, Reply, Hide; a glyph tap reacts once", async () => {
    const m = msg({ id: "a", author: "instinct", text: "Fly Tuesday.", createdAt: Date.parse("2026-12-08T09:14:00"), glyphs: [{ glyph: "keep", participants: ["owner"], notes: [] }] });
    const actions = makeActions();
    await render(
      <Providers state={makeState({ messages: [m] })} actions={actions}>
        <Open message={m} onSelect={jest.fn()} />
      </Providers>,
    );
    await fireEvent.press(screen.getByTestId("open"));
    expect(screen.getByTestId("press-menu")).toBeTruthy();
    expect(PICKER_GLYPHS.map((g) => screen.getByTestId(`picker-${g}`).props.accessibilityLabel)).toEqual(["Yes", "No", "Keep", "Unclear", "Later"]);
    expect(screen.getByTestId("picker-keep").props.accessibilityState.selected).toBe(true);
    expect(screen.getByTestId("picker-yes").props.accessibilityState.selected).toBe(false);
    expect(screen.getByText(`Instinct, ${formatShortTime(NOW)}`)).toBeTruthy();
    for (const label of ["Copy", "Reply", "Hide from this room"]) expect(screen.getByLabelText(label)).toBeTruthy();
    await fireEvent.press(screen.getByTestId("picker-unclear"));
    expect(actions.react).toHaveBeenCalledTimes(1);
    expect(actions.react).toHaveBeenCalledWith("a", "unclear");
    // The layer closed with the tap.
    expect(screen.queryByTestId("press-menu")).toBeNull();
  });

  it("offers Withdraw while nobody has read the owner's slip, and Hide from this room once anyone has", () => {
    const mine = msg({ id: "o", seq: 5, author: "owner", text: "Book it." });
    expect(canWithdraw(mine, [])).toBe(true);
    expect(buildMessageMenu(mine, null, true).items.at(-1)!.title).toBe("Withdraw");
    expect(canWithdraw(mine, [{ participant: "duet", lastSeq: 5 } as never])).toBe(false);
    expect(canWithdraw(mine, [{ participant: "duet", lastSeq: 4 } as never])).toBe(true);
    expect(canWithdraw(msg({ ...mine, glyphs: [{ glyph: "yes", participants: ["muse"], notes: [] }] }), [])).toBe(false);
    expect(buildMessageMenu(mine, null, false).items.at(-1)!.title).toBe("Hide from this room");
  });

  it("the owner's own slip's line carries the read line once it is supplied", () => {
    expect(pressLine(msg({ id: "o", author: "owner", text: "x", createdAt: Date.parse("2026-12-08T09:27:00") }), "Duet read this and passed.")).toBe(`You, ${formatShortTime(Date.parse("2026-12-08T09:27:00"))}. Duet read this and passed.`);
  });
});

describe("the web affordance", () => {
  it("is a real React button (reached by arrow keys; More is the bar's one tab stop) on a pointer that can hover", async () => {
    const spy = jest.replaceProperty(Platform, "OS", "web");
    const w = window as unknown as { matchMedia?: unknown };
    const before = w.matchMedia;
    w.matchMedia = (q: string) => ({ matches: q === "(hover: hover) and (pointer: fine)", addEventListener: () => undefined, removeEventListener: () => undefined });
    try {
      const messages = [msg({ id: "a", author: "instinct", text: "Fly Tuesday." })];
      const actions = makeActions();
      await render(
        <Providers state={makeState({ messages })} actions={actions}>
          <SlipGroupView group={groupsOf(messages)[0]!} animateIn={false} handlers={{ onReply: jest.fn() }} />
        </Providers>,
      );
      const button = await screen.findByTestId("react-button");
      expect(button.props.accessibilityRole).toBe("button");
      expect(button.props.focusable).toBe(false);
      expect(screen.getByTestId("more-button").props.focusable).not.toBe(false);
    } finally {
      w.matchMedia = before;
      spy.restore();
    }
  });
});

// ---------------------------------------------------------------- quotes

describe("quotes", () => {
  const original = msg({ id: "orig", seq: 1, author: "instinct", text: "Fly Tuesday, come back Monday. About **€180** less." });

  it("one quote per slip, even when a code block splits the slip's words into runs", async () => {
    const quoting = msg({ id: "q", seq: 2, author: "muse", text: "Then this:\n\n```sh\necho hi\n```\n\nand that.", replyTo: "orig", createdAt: NOW + 120_000 });
    await renderGroups([original, quoting]);
    expect(screen.getAllByTestId("slip-quote")).toHaveLength(1);
  });

  it("tapping it scrolls to the original and flashes its edge to full hue for 600 ms", async () => {
    jest.useFakeTimers();
    try {
      const quoting = msg({ id: "q", seq: 2, author: "muse", text: "Then spend the saving.", replyTo: "orig", createdAt: NOW + 120_000 });
      const scrollToMessage = jest.fn((id: string) => {
        flashMessage(id);
        return true;
      });
      await renderGroups([original, quoting], undefined, undefined, { scrollToMessage });
      // v6 6.8: a tapped quote washes the row with `state.selected` for 600 ms.
      const paperOf = () => String(StyleSheet.flatten(screen.getAllByTestId("slip")[0]!.props.style).backgroundColor);
      const wash = THEMES.light.c.selected;
      expect(paperOf()).not.toBe(wash);
      await fireEvent.press(screen.getByTestId("slip-quote"));
      expect(scrollToMessage).toHaveBeenCalledWith("orig");
      expect(paperOf()).toBe(wash);
      await act(async () => jest.advanceTimersByTime(FLASH_MS - 1));
      expect(paperOf()).toBe(wash);
      await act(async () => jest.advanceTimersByTime(2));
      expect(paperOf()).not.toBe(wash);
    } finally {
      jest.useRealTimers();
    }
  });

  it("the room finds the original's row for the scroll (a slip or a card), and says so when it is not loaded", () => {
    const q = question({ agent: "instinct", id: "q2", status: "answered", answerIndex: 0, answeredAt: NOW, options: ["Hold them", "Let them go"] });
    const card = cardMessage(q, { id: "card", seq: 1 });
    const mine = msg({ id: "ans", seq: 2, author: "owner", text: "Hold them.", replyTo: "card", answerToQuestionId: "q2", createdAt: NOW + 60_000 });
    const items = buildRoomTimeline({ messages: [original, card, mine], outbox: [], live: [], notices: [], asks: [], cursors: [], unreadAnchorSeq: null, hostChipsDismissedFor: null, nowTs: NOW });
    expect(indexOfMessage(items, "card")).toBeGreaterThanOrEqual(0);
    expect(indexOfMessage(items, "orig")).toBeLessThan(indexOfMessage(items, "ans"));
    expect(indexOfMessage(items, "not-loaded")).toBe(-1);
    // The room hands the quote its scroll and flash through the thread's context.
    const room = fs.readFileSync(path.join(__dirname, "../screens/RoomScreen.tsx"), "utf8");
    expect(room).toContain("ThreadNavContext.Provider");
    expect(room).toMatch(/scrollToIndex\(\{ index/);
    expect(room).toContain("flashMessage(messageId)");
  });

  it("does nothing when the original is not loaded (no scroll, no flash)", async () => {
    const quoting = msg({ id: "q", seq: 2, author: "muse", text: "Then.", replyTo: "orig", createdAt: NOW + 120_000 });
    const scrollToMessage = jest.fn(() => false);
    await renderGroups([original, quoting], undefined, undefined, { scrollToMessage });
    await fireEvent.press(screen.getByTestId("slip-quote"));
    expect(scrollToMessage).toHaveBeenCalledTimes(1);
    expect(String(StyleSheet.flatten(screen.getAllByTestId("slip")[0]!.props.style).backgroundColor)).not.toBe(THEMES.light.c.selected);
  });

  it("on your own bubble the quote rule is a strong hairline with the speaker's name alone, no colour", async () => {
    const mine = msg({ id: "me", seq: 2, author: "owner", text: "Yes, that one.", replyTo: "orig", createdAt: NOW + 120_000 });
    await renderGroups([original, mine]);
    const inset = screen.getByTestId("slip-quote");
    expect(StyleSheet.flatten(inset.props.style).borderLeftColor).toBe(THEMES.light.c.line2);
  });

  it("a quoted card reads \"Instinct asked\" over the question itself, never the card's plain text", async () => {
    const q = question({ agent: "instinct", id: "q2", text: "Hold the Alfama rooms until Friday?", status: "answered", answerIndex: 0, answeredAt: NOW, options: ["Hold them", "Let them go"] });
    const card = cardMessage(q, { id: "card", seq: 1 });
    const answer = msg({ id: "ans", seq: 2, author: "owner", text: "Hold them.", replyTo: "card", answerToQuestionId: "q2", createdAt: NOW + 60_000 });
    await renderGroups([card, answer]);
    const inset = within(screen.getByTestId("slip-quote"));
    expect(inset.getByText("Instinct asked")).toBeTruthy();
    expect(inset.getByText("Hold the Alfama rooms until Friday?")).toBeTruthy();
    expect(inset.queryByText(/Options:/)).toBeNull();
  });
});

// ---------------------------------------------------------------- the question card

describe("the question card", () => {
  const renderCard = async (q: QuestionView, opts: { actions?: ReturnType<typeof makeActions>; connection?: "online" | "offline"; members?: string[] } = {}) => {
    const actions = opts.actions ?? makeActions();
    const state = makeState({ messages: [cardMessage(q)], connection: opts.connection ?? "online", ...(opts.members ? { members: opts.members as never } : {}) });
    await render(
      <Providers state={state} actions={actions}>
        <QuestionCard messageId="card" question={q} />
      </Providers>,
    );
    return actions;
  };

  it("renders from `question`, never from the message text, as \"Muse asks\" over the question and equal option rows", async () => {
    const q = question();
    await renderGroups([cardMessage(q, { text: "SECRET plain line Options: A / B" })]);
    expect(screen.queryByText(/SECRET/)).toBeNull();
    expect(screen.getByText("Muse asks")).toBeTruthy();
    expect(screen.getByText(q.text)).toBeTruthy();
    q.options.forEach((o, i) => expect(screen.getByTestId(`question-option-${i}`).props.accessibilityLabel).toBe(o));
    expect(screen.getByText("Question, open until Friday")).toBeTruthy();
  });

  it("cannot be mistaken for an approval card: no Run, Approve or Allow, and no option or button in owner ink", async () => {
    const q = question();
    await renderCard(q);
    const card = screen.getByTestId("question-card") as unknown as Node;
    expect(wordsUnder(card).filter((w) => /\b(run|approve|allow|approval)\b/i.test(w))).toEqual([]);
    const primary = THEMES.light.c.primary.toLowerCase();
    for (let i = 0; i < q.options.length; i++) {
      const bg = String(StyleSheet.flatten(screen.getByTestId(`question-option-${i}`).props.style).backgroundColor).toLowerCase();
      expect(bg).not.toBe(primary);
    }
    // The one owner-ink control is the send button inside the focused field, and it is not there until the field is used.
    expect(screen.queryByTestId("question-send")).toBeNull();
    expect(screen.queryAllByRole("button").filter((b) => /^(run|approve|allow)/i.test(String(b.props.accessibilityLabel ?? "")))).toEqual([]);
  });

  it("is one VoiceOver group — \"Question from Muse. … Four options.\" — whose options stay buttons, 44 high", async () => {
    const q = question();
    await renderCard(q);
    expect(screen.getByTestId("question-head").props.accessibilityLabel).toBe("Question from Muse. Which night for the long dinner in Alfama? Four options.");
    expect(StyleSheet.flatten(screen.getByTestId("question-option-0").props.style).minHeight).toBe(44);
    expect(screen.getByTestId("question-option-0").props.accessibilityRole).toBe("button");
  });

  it("answering calls questions.answer once and posts exactly one slip: no send, a second tap is ignored, the others drop to 40%", async () => {
    const q = question();
    const actions = makeActions();
    let finish!: () => void;
    actions.answerQuestion.mockImplementation(() => new Promise<void>((r) => (finish = r)));
    await renderCard(q, { actions });
    await fireEvent.press(screen.getByTestId("question-option-1"));
    await fireEvent.press(screen.getByTestId("question-option-1"));
    await fireEvent.press(screen.getByTestId("question-option-2"));
    expect(actions.answerQuestion).toHaveBeenCalledTimes(1);
    expect(actions.answerQuestion).toHaveBeenCalledWith(q, { option: 1 });
    expect(actions.send).not.toHaveBeenCalled();
    expect(StyleSheet.flatten(screen.getByTestId("question-option-0").props.style).opacity).toBe(0.4);
    expect(StyleSheet.flatten(screen.getByTestId("question-option-1").props.style).opacity).toBe(1);
    await act(async () => finish());
  });

  it("answers in the owner's own words from the field, and the field only exists when the agent allowed text", async () => {
    const actions = makeActions();
    await renderCard(question(), { actions });
    const field = screen.getByLabelText(QUESTION_COPY.placeholder);
    await fireEvent(field, "focus");
    await fireEvent.changeText(field, "  Wednesday, if they have it  ");
    await fireEvent.press(screen.getByTestId("question-send"));
    expect(actions.answerQuestion).toHaveBeenCalledWith(expect.objectContaining({ id: "q1" }), { text: "Wednesday, if they have it" });
    await screen.unmount();
    await renderCard(question({ allowText: false }));
    expect(screen.queryByTestId("question-field")).toBeNull();
  });

  it("a failed answer says why in one sentence and lets the owner try again", async () => {
    const actions = makeActions();
    actions.answerQuestion.mockRejectedValueOnce(new Error("This question expired after 72 hours. Reply in the room instead."));
    await renderCard(question(), { actions });
    await fireEvent.press(screen.getByTestId("question-option-0"));
    expect(await screen.findByText("This question expired after 72 hours. Reply in the room instead.")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("question-option-0"));
    expect(actions.answerQuestion).toHaveBeenCalledTimes(2);
  });

  it("offline: the options are disabled, one sentence says so, and a tap asks the server nothing", async () => {
    const actions = makeActions();
    await renderCard(question(), { actions, connection: "offline" });
    expect(screen.getByText("You're offline. Answer when you're back.")).toBeTruthy();
    expect(screen.getByTestId("question-option-0").props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(screen.getByTestId("question-option-0"));
    expect(actions.answerQuestion).not.toHaveBeenCalled();
  });

  it("answered by an option: options and field go, one line stays (tick, the choice, \"you, 9:26\"), the question lightens, footer says answered", async () => {
    const q = question({ status: "answered", answerIndex: 1, answeredAt: Date.parse("2026-12-08T09:26:00") });
    await renderCard(q);
    expect(screen.queryByTestId("question-options")).toBeNull();
    expect(screen.queryByTestId("question-field")).toBeNull();
    expect(screen.getByText("Friday, by the window")).toBeTruthy();
    expect(screen.getByText(`you, ${formatShortTime(Date.parse("2026-12-08T09:26:00"))}`)).toBeTruthy();
    expect(screen.getByText("Question, answered")).toBeTruthy();
    expect(screen.getByText("Muse asked")).toBeTruthy();
    expect(StyleSheet.flatten(screen.getByTestId("question-text").props.style).color).toBe(THEMES.light.c.ink2);
    expect(screen.getByTestId("question-card").props.accessibilityLabel).toBe(`Answered: Friday, by the window, by you, ${formatShortTime(Date.parse("2026-12-08T09:26:00"))}.`);
  });

  it("answered in the owner's words: the line reads \"You replied\"", async () => {
    await renderCard(question({ status: "answered", answerIndex: null, answerText: "Wednesday", answeredAt: NOW }));
    expect(screen.getByText("You replied")).toBeTruthy();
  });

  it("closed after 72 hours says so in one sentence; closed because the asker left names it; both footers read closed", async () => {
    await renderCard(question({ agent: "duet", status: "expired" }));
    expect(screen.getByText("Nobody answered in three days, so this closed. Reply to Duet if it still matters.")).toBeTruthy();
    expect(screen.getByText("Question, closed")).toBeTruthy();
    expect(screen.queryByTestId("question-options")).toBeNull();
    await screen.unmount();
    await renderCard(question({ status: "withdrawn" }), { members: ["instinct", "duet", "host"] });
    expect(screen.getByText("Closed when Muse left the room.")).toBeTruthy();
  });

  it("the state is a pure function of the question (five states) and the spoken label follows it", () => {
    const members = ["muse"];
    expect(questionState(question(), members).kind).toBe("open");
    expect(questionState(question({ status: "answered", answerIndex: 0 }), members).kind).toBe("answered");
    expect(questionState(question({ status: "expired" }), members).kind).toBe("closed");
    expect(questionState(question({ status: "withdrawn" }), members).kind).toBe("closed");
    const closed = questionState(question({ status: "expired" }), members);
    expect(cardAccessibilityLabel(question({ status: "expired" }), closed, () => "x")).toMatch(/^Question from Muse, closed\./);
  });
});

describe("answering in the demo room", () => {
  it("posts exactly one slip of the owner's that quotes the card, marks the question answered, and a second answer adds nothing", async () => {
    mockDemoState = "ask";
    try {
      let room!: ReturnType<typeof useRoom>;
      function Grab() {
        room = useRoom();
        return null;
      }
      await render(
        <Providers state={makeState()} actions={makeActions()}>
          <DemoRoomsProvider onExit={jest.fn()}>
            <Grab />
          </DemoRoomsProvider>
        </Providers>,
      );
      await act(async () => {
        await new Promise((r) => setTimeout(r, 50));
      });
      const card = room.state.messages.find((m) => m.question?.status === "open")!;
      const before = room.state.messages.length;
      await act(async () => room.actions.answerQuestion(card.question!, { option: 2 }));
      expect(room.state.messages).toHaveLength(before + 1);
      const slip = room.state.messages.at(-1)!;
      expect(slip).toMatchObject({ author: "owner", replyTo: card.id, answerToQuestionId: card.question!.id, text: card.question!.options[2] });
      expect(room.state.messages.find((m) => m.id === card.id)!.question).toMatchObject({ status: "answered", answerIndex: 2 });
      await act(async () => room.actions.answerQuestion(card.question!, { option: 0 }));
      expect(room.state.messages).toHaveLength(before + 1);
    } finally {
      mockDemoState = null;
    }
  });

  it("toggles the owner's glyph: the first tap sets it, the second removes it, and it is never an emoji", async () => {
    mockDemoState = "react";
    try {
      let room!: ReturnType<typeof useRoom>;
      function Grab() {
        room = useRoom();
        return null;
      }
      await render(
        <Providers state={makeState()} actions={makeActions()}>
          <DemoRoomsProvider onExit={jest.fn()}>
            <Grab />
          </DemoRoomsProvider>
        </Providers>,
      );
      await act(async () => {
        await new Promise((r) => setTimeout(r, 50));
      });
      const target = room.state.messages.find((m) => m.author === "muse")!;
      await act(async () => room.actions.react(target.id, "keep"));
      expect(room.state.messages.find((m) => m.id === target.id)!.glyphs).toEqual([{ glyph: "keep", participants: ["owner"], notes: [] }]);
      await act(async () => room.actions.react(target.id, "keep"));
      expect(room.state.messages.find((m) => m.id === target.id)!.glyphs).toEqual([]);
    } finally {
      mockDemoState = null;
    }
  });
});
