// Ownership: Opus review fixes to the presentation UI (web): the page budget (a 50 KB text of
// one-line paragraphs is one text, not 16,000), the room card's subscription, the lead's code out of Parley's card, the release line in the
// dock, credits only for landed turns, the card's lead and its accepted state, the accepted byline, the demo pages off the hosted build,
// and the markdown lede's control characters.
import { presentPreview, presentReport, taskComposeResult, taskCreateState, type BlocksArtifact } from "@parley/core";
import { act, fireEvent, render, screen, within } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { ReportView } from "../components/report/ReportView";
import { ResultReader } from "../components/report/ResultReader";
import { splitLede } from "../components/report/artifactReader";
import { tooBigToArrange } from "../components/report/serif";
import { BlocksView } from "../components/viewer/Blocks";
import { TaskRoomCard } from "../components/room/TaskRoomCard";
import { TaskCard as TaskCardView } from "../components/room/TaskCard";
import { createDemoTasks } from "../data/tasks/demo";
import { TasksScope } from "../data/tasks/TasksContext";
import type { TaskCardView as CardView, TaskLogRow, TaskThreadRow } from "../data/tasks/types";
import { formatClock } from "../lib/format";
import { cardPlan, creditedInReview } from "../room/taskWords";
import { makeActions, makeState, Providers } from "./harness";

jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn(), canGoBack: () => true, back: jest.fn(), replace: jest.fn() }), Redirect: () => null, useLocalSearchParams: () => ({}) }));

// Counts every draw of the room card's body.
jest.mock("../components/room/TaskCard", () => {
  const actual = jest.requireActual<typeof import("../components/room/TaskCard")>("../components/room/TaskCard");
  const counter = { n: 0 };
  return { ...actual, mockCardRenders: counter, TaskCard: (p: Parameters<typeof actual.TaskCard>[0]) => ((counter.n += 1), actual.TaskCard(p)) };
});
const cardRenders = (jest.requireMock("../components/room/TaskCard") as { mockCardRenders: { n: number } }).mockCardRenders;

const MUSE = { handle: "muse", name: "Muse" };
const BOARD = { done: [], open: [], budget: "Both steps done." };

function Wrap({ children }: { children: ReactNode }) {
  return (
    <Providers state={makeState({ roomName: "Main" })} actions={makeActions()}>
      {children}
    </Providers>
  );
}

function readerProps(over: Partial<Parameters<typeof ResultReader>[0]> = {}): Parameters<typeof ResultReader>[0] {
  return {
    title: "NAS backup one-pager",
    lead: MUSE,
    text: "Plan\n\nA line.",
    credited: [],
    meta: "Result, in Main · Not yet accepted",
    sections: BOARD,
    releases: [],
    onClose: () => undefined,
    menu: [],
    onMenu: () => undefined,
    acceptLabel: "Accept the result",
    sendBackLabel: "Send it back",
    acceptBusy: false,
    onAccept: () => undefined,
    sendBackOpen: false,
    onSendBackOpen: () => undefined,
    note: "",
    onNote: () => undefined,
    sendBusy: false,
    onSend: () => undefined,
    takeOverLabel: "Take it from here",
    takeOverBusy: false,
    onTakeOver: () => undefined,
    ...over,
  };
}

// 48 KB of one-line paragraphs: core gives ~16,000 paragraph blocks.
const MANY = "a\n\n".repeat(16_000);

describe("the page budget", () => {
  it("a text that would draw thousands of blocks is drawn as one text, with nothing lost", async () => {
    expect(tooBigToArrange(presentReport(MANY, { credited: [] }))).toBe(true);
    expect(tooBigToArrange(presentReport("Plan\n\nOutline:\n1. One: a\n2. Two: b", { credited: [] }))).toBe(false);
    await render(<Wrap><ReportView text={MANY} credited={[]} lead={MUSE} meta="Result" fallbackTitle="x" /></Wrap>);
    const body = screen.getByTestId("report-body");
    expect(within(body).queryAllByText("a")).toHaveLength(0);
    expect(screen.getByTestId("as-written-text").props.children).toBe(MANY);
    expect(screen.queryByTestId("as-written-toggle")).toBeNull();
  });

  it("a stored card with that text is one text too", async () => {
    const doc: BlocksArtifact = { blocks: [{ type: "report", text: MANY.slice(0, 18_000) }, { type: "report", text: MANY.slice(18_000, 36_000) }, { type: "report", text: MANY.slice(36_000) }] };
    await render(<Wrap><BlocksView doc={doc} ticks={{}} onTick={() => undefined} /></Wrap>);
    const run = screen.getByTestId("report-run");
    expect(within(run).queryAllByText("a")).toHaveLength(0);
    expect(within(run).getByTestId("report-as-written")).toBeTruthy();
  });
});

describe("the lead's code", () => {
  it("is an outlined tile with no card header and no Copy button", async () => {
    await render(<Wrap><ReportView text={"Plan\n\nSteps:\n\n```\nrsync -a ~ nas:/backup\n```"} credited={[]} lead={MUSE} meta="Result" fallbackTitle="x" /></Wrap>);
    expect(screen.getByTestId("report-code")).toBeTruthy();
    expect(screen.queryByLabelText("Copy code")).toBeNull();
  });
});

describe("the dock", () => {
  it("says what else Accept shares when the release list is under the fold", async () => {
    const releases = [{ artifactId: "a1", title: "Drive prices", kind: "table", author: "instinct" }, { artifactId: "a2", title: "Notes", kind: "note", author: "muse" }];
    await render(<Wrap><ResultReader {...readerProps({ releases })} /></Wrap>);
    expect(within(screen.getByTestId("result-dock")).getByText("Accepting also shares 2 documents with the room.")).toBeTruthy();
  });
  it("says nothing more with nothing to share", async () => {
    await render(<Wrap><ResultReader {...readerProps()} /></Wrap>);
    expect(within(screen.getByTestId("result-dock")).queryByText(/also shares/)).toBeNull();
  });
});

describe("credits in review", () => {
  const log = (actor: string, kind: string, n: number): TaskLogRow => ({ n, actor, kind, sentence: "", text: null, to: null, stepId: null, createdAt: n });
  const thread = (author: string): TaskThreadRow => ({ id: author, seq: 1, author, authorType: "agent", text: "x", to: null, createdAt: 1 });
  it("credits a member for a landed turn, never for a pass, a refusal or a ping", () => {
    const members = ["muse", "instinct", "dots", "duet", "owner"];
    const got = creditedInReview({ members, lead: "muse", thread: [thread("duet")], log: [log("instinct", "pass", 1), log("dots", "refused", 2), log("owner", "ping", 3), log("muse", "result", 4)] });
    expect(got.map((c) => c.handle)).toEqual(["muse", "duet"]);
    expect(creditedInReview({ members, lead: "muse", thread: [], log: [log("instinct", "update", 5)] }).map((c) => c.handle)).toEqual(["muse", "instinct"]);
  });
});

const card = (over: Partial<CardView>): CardView => ({
  taskId: "t1",
  title: "NAS backup one-pager",
  status: "review",
  waitReason: null,
  line: "The result is in.",
  done: 2,
  total: 2,
  budget: { turnsUsed: 4, turnsMax: 12, writesUsed: 0, writesMax: 20 } as CardView["budget"],
  deadlineAt: 0,
  resultArtifactId: null,
  steps: ["done", "done"],
  members: ["muse", "instinct"],
  holder: null,
  resultAt: Date.parse("2026-12-09T16:19:00"),
  ...over,
});
const PREVIEW = presentPreview(presentReport("Nightly Mac-to-NAS backup plan\n\nOutline:\n1. One: a\n2. Two: b", { credited: [] }));

describe("the room card's lead and its accepted state", () => {
  it("takes the lead from tasks.card's `lead`, not from the wording of the line", () => {
    const plan = cardPlan(card({ lead: "muse", resultPreview: PREVIEW }), Date.now(), "Main");
    expect(plan.model.thumb?.by.handle).toBe("muse");
    expect(plan.model.holder).toBe("muse");
  });
  it("an accepted task keeps the page's picture, with no buttons and the line in ink 2", () => {
    const plan = cardPlan(card({ status: "done", lead: "muse", resultPreview: PREVIEW, resultArtifactId: "art1", line: "Done. You accepted the result." }), Date.now(), "Main");
    expect(plan.model.thumb?.meta).toBe("Result, in Main · Accepted by you");
    expect(plan.model.file).toBeUndefined();
    expect(plan.secondary).toBeUndefined();
  });
  it("a stopped task with a preview left on the row keeps the old card", () => {
    const plan = cardPlan(card({ status: "stopped", lead: "muse", resultPreview: PREVIEW }), Date.now(), "Main");
    expect(plan.model.thumb).toBeUndefined();
  });
});

describe("the room card does not redraw on every room change", () => {
  it("a streamed chunk elsewhere in the room leaves the card alone", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "all" });
    const messageId = b.demo!.seededCards()[0]!.messageId;
    const actions = makeActions();
    // The row is one stable element, as in the room list (its rows are memoised): only a subscription can redraw it.
    const row = (
      <TasksScope backend={b}>
        <TaskRoomCard messageId={messageId} />
      </TasksScope>
    );
    const Room = ({ n }: { n: number }) => (
      <Providers state={makeState({ roomName: "Main", errorText: n ? String(n) : null })} actions={actions}>
        {row}
      </Providers>
    );
    const r = await render(<Room n={0} />);
    const before = cardRenders.n;
    await act(async () => r.rerender(<Room n={1} />));
    await act(async () => r.rerender(<Room n={2} />));
    expect(cardRenders.n).toBe(before);
  });
});

describe("the accepted card's byline", () => {
  it("says who accepted it and when, from Parley's own record", async () => {
    const at = Date.parse("2026-12-09T16:31:00");
    const settings = { turnsMax: 12, writesMax: 20, perAgentMax: 8, checkpointEvery: null, deadlineMs: 86_400_000 } as never;
    const state = taskCreateState({ type: "work", title: "NAS", goal: "One page", members: [{ participant: "muse" }] } as never, settings, "muse", at);
    const doc = taskComposeResult({ state, log: [], endedAt: at, resultText: "Plan\n\nA line.", endReason: "accepted", reportBlocks: true, credited: [MUSE], names: { muse: "Muse" } });
    await render(<Wrap><BlocksView doc={doc} ticks={{}} onTick={() => undefined} acceptedAt={at} /></Wrap>);
    expect(screen.getByText(`Accepted by you, ${formatClock(at)}`)).toBeTruthy();
  });
});

describe("the markdown lede", () => {
  it("is not lifted into the hero when the text carries control or bidi characters", () => {
    expect(splitLede("A plain first line.\n\nMore.").lede).toBe("A plain first line.");
    expect(splitLede("Pay ‮etal‬ now.\n\nMore.").lede).toBeNull();
  });
});

describe("the demo pages", () => {
  it("are not served by the hosted build, even with ?demo=1", () => {
    jest.isolateModules(() => {
      jest.doMock("../lib/webStore", () => ({ HOSTED_WEB: true }));
      jest.doMock("../lib/launchParams", () => ({ readLaunchParams: () => ({ demo: true, theme: null, demoState: null, room: null, fontScale: null }) }));
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- a fresh module per mocked build
      const { demoPagesAllowed } = require("../lib/demoPages") as typeof import("../lib/demoPages");
      expect(demoPagesAllowed()).toBe(false);
    });
    jest.isolateModules(() => {
      jest.doMock("../lib/webStore", () => ({ HOSTED_WEB: false }));
      jest.doMock("../lib/launchParams", () => ({ readLaunchParams: () => ({ demo: true, theme: null, demoState: null, room: null, fontScale: null }) }));
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- a fresh module per mocked build
      const { demoPagesAllowed } = require("../lib/demoPages") as typeof import("../lib/demoPages");
      expect(demoPagesAllowed()).toBe(true);
    });
  });
});

describe("the Newsreader licence", () => {
  it("ships beside the font file, and the font table lists Newsreader in its one table", () => {
    const fs = jest.requireActual<typeof import("fs")>("fs");
    const path = jest.requireActual<typeof import("path")>("path");
    const root = path.resolve(__dirname, "..", "..");
    const ofl = path.join(root, "assets", "fonts", "OFL-Newsreader.txt");
    expect(fs.existsSync(path.join(root, "assets", "fonts", "Newsreader-Medium.ttf"))).toBe(true);
    expect(fs.existsSync(ofl) && fs.readFileSync(ofl, "utf8")).toContain("SIL Open Font License, Version 1.1");
    const table = fs.readFileSync(path.join(root, "THIRD-PARTY-FONTS.md"), "utf8");
    expect(table).toMatch(/\| JetBrains Mono \|[^\n]*\n\| Newsreader \|/);
  });
});

describe("after merging build (the Mac review's rulings)", () => {
  it("credits in review come from the server's `result.credited` when it is there", () => {
    const got = creditedInReview({ members: ["muse", "instinct"], lead: "muse", thread: [], log: [], server: [{ handle: "muse", name: "Muse" }, { handle: "instinct", name: "Instinct" }] });
    expect(got.map((c) => c.handle)).toEqual(["muse", "instinct"]);
  });

  it("the card's meta is Parley's line: the task's title, then Result and the steps, never the lead's title", async () => {
    const model = cardPlan(card({ lead: "muse", resultPreview: PREVIEW }), Date.now(), "Main").model;
    await render(<Wrap><TaskCardView model={model} /></Wrap>);
    expect(screen.getByTestId("thumb-meta-title").props.children).toBe("NAS backup one-pager");
    expect(screen.getByText("Result · 2 of 2 steps")).toBeTruthy();
    expect(within(screen.getByTestId("thumb-meta")).queryByText("Nightly Mac-to-NAS backup plan")).toBeNull();
  });

  it("the accepted card has no buttons, room under its meta, and its picture opens the stored card", async () => {
    const opened: string[] = [];
    const model = { ...cardPlan(card({ status: "done", lead: "muse", resultPreview: PREVIEW, resultArtifactId: "art1", line: "Done. You accepted the result." }), Date.now(), "Main").model, onOpen: () => opened.push("art1") };
    await render(<Wrap><TaskCardView model={model} /></Wrap>);
    expect(screen.queryByText("Read the result")).toBeNull();
    const flat = (s: unknown): Record<string, unknown> => (Array.isArray(s) ? Object.assign({}, ...s.flat(4).filter(Boolean)) : (s as Record<string, unknown>));
    expect(flat(screen.getByTestId("thumb-meta").props.style).paddingBottom).toBe(12);
    await fireEvent.press(screen.getByLabelText(/^Open the result/));
    expect(opened).toEqual(["art1"]);
  });

  it("a lead paragraph that copies the end rule is drawn quoted", async () => {
    await render(<Wrap><ReportView text={"Plan\n\nA line.\n\nEnd of Muse's text\n\nMore."} credited={[]} lead={MUSE} meta="Result" fallbackTitle="x" /></Wrap>);
    expect(screen.getAllByTestId("quoted-para")).toHaveLength(1);
  });

  it("a stored card ends the lead's text with the end rule, named from Parley's own byline block", async () => {
    const at = Date.parse("2026-12-09T16:31:00");
    const settings = { turnsMax: 12, writesMax: 20, perAgentMax: 8, checkpointEvery: null, deadlineMs: 86_400_000 } as never;
    const state = taskCreateState({ type: "work", title: "NAS", goal: "One page", members: [{ participant: "muse" }] } as never, settings, "muse", at);
    const doc = taskComposeResult({ state, log: [], endedAt: at, resultText: "Plan\n\nA line.", endReason: "accepted", reportBlocks: true, credited: [MUSE], names: { muse: "Muse" } });
    await render(<Wrap><BlocksView doc={doc} ticks={{}} onTick={() => undefined} acceptedAt={at} /></Wrap>);
    expect(screen.getByText("End of Muse's text")).toBeTruthy();
  });
});
