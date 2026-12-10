// Ownership: The presentation UI: the arranged report and "As written", the room card's page thumbnail from
// `resultPreview`, a result card with `report` blocks (it validates, draws, and an old card is unchanged), the dock, and the span cap.
import { presentPreview, presentReport, taskComposeResult, taskCreateState, type BlocksArtifact } from "@parley/core";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { ReportView } from "../components/report/ReportView";
import { ResultReader } from "../components/report/ResultReader";
import { runsOf, MAX_SPAN_RUNS, spokenAmount } from "../components/report/serif";
import { BlocksView } from "../components/viewer/Blocks";
import { artifactPreview, parseBlocks } from "../room/artifactPreview";
import type { TaskCardView } from "../data/tasks/types";
import { cardPlan } from "../room/taskWords";
import { TaskCard } from "../components/room/TaskCard";
import { makeActions, makeState, Providers } from "./harness";

jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn(), canGoBack: () => true, back: jest.fn(), replace: jest.fn() }) }));

const OUTLINE = `Outline:
1. What to back up: the Mac home folder, photos, and documents, every night.
2. Where it goes: a dedicated backup share on the NAS over the local network.
3. How it runs: an incremental sync after midnight, waking the Mac if it is asleep.
4. Safety net: keep several versions, verify each run, and alert on any failure.
5. Proof it works: test a full restore once a month and record the result.`;
export const NAS_TODAY = `Nightly Mac-to-NAS backup plan

${OUTLINE}

Rough costs (USD):
- 2-bay NAS enclosure: about $300-350.
- Two 4TB NAS-rated drives: about $380-400 total, roughly 4TB usable mirrored (RAID 1).
- Software: built-in Time Machine over SMB at no extra cost.`;
export const NAS_FULL = `Nightly Mac-to-NAS backup plan

Summary: Back the Mac up to a mirrored two-bay NAS every night, keep several versions, and prove it with a monthly restore.

Key figures:
- Upfront: about $680-750
- Power: about $15-30 a year
- Usable space: 4 TB mirrored

${OUTLINE}

Rough costs (USD), from Instinct:
- 2-bay NAS enclosure: about $300-350.
- Two 4TB NAS-rated drives: about $380-400 total, roughly 4TB usable mirrored (RAID 1).
- Software: built-in Time Machine over SMB at no extra cost.
- Power: about $15-30 a year.
- Total upfront: about $680-750.`;

const CREDITED = [{ handle: "instinct", name: "Instinct" }];
const MUSE = { handle: "muse", name: "Muse" };

function Wrap({ children }: { children: React.ReactNode }) {
  return (
    <Providers state={makeState({ roomName: "Main" })} actions={makeActions()}>
      {children}
    </Providers>
  );
}

describe("the arranged report", () => {
  it("draws the hero, the headline figure, the chips, the tiles, the ledger and the total as a callout", async () => {
    await render(<Wrap><ReportView text={NAS_FULL} credited={CREDITED} lead={MUSE} meta="Result, in Main · Not yet accepted" fallbackTitle="NAS backup one-pager" after={null} /></Wrap>);
    expect(screen.getByTestId("hero-title").props.children).toBe("Nightly Mac-to-NAS backup plan");
    expect(screen.getByTestId("hero-lede")).toBeTruthy();
    expect(screen.getByLabelText("Upfront, about 680 to 750 dollars")).toBeTruthy();
    expect(screen.getAllByTestId("fact-chip")).toHaveLength(2);
    expect(screen.getAllByTestId("tile")).toHaveLength(5);
    expect(screen.getAllByTestId("ledger-row")).toHaveLength(4);
    expect(screen.getByTestId("pick")).toBeTruthy();
    expect(screen.getByLabelText("from Instinct")).toBeTruthy();
    expect(screen.getByText("Arranged by Parley from Muse's text.")).toBeTruthy();
  });

  it("with today's text the hero is the title alone and nothing is invented", async () => {
    await render(<Wrap><ReportView text={NAS_TODAY} credited={[]} lead={MUSE} meta="Result" fallbackTitle="x" /></Wrap>);
    expect(screen.queryByTestId("hero-lede")).toBeNull();
    expect(screen.queryByTestId("headline-figure")).toBeNull();
    expect(screen.queryByTestId("fact-chip")).toBeNull();
  });

  it("As written shows the filed bytes and Arranged brings the page back; the text is the same either way", async () => {
    await render(<Wrap><ReportView text={NAS_FULL} credited={CREDITED} lead={MUSE} meta="m" fallbackTitle="x" /></Wrap>);
    expect(screen.queryByTestId("as-written-text")).toBeNull();
    await fireEvent.press(screen.getByTestId("as-written-toggle"));
    expect(screen.getByTestId("as-written-text").props.children).toBe(NAS_FULL);
    expect(screen.queryByTestId("tile")).toBeNull();
    expect(screen.queryByTestId("headline-figure")).toBeNull();
    await fireEvent.press(screen.getByTestId("as-written-toggle"));
    expect(screen.getAllByTestId("tile")).toHaveLength(5);
  });

  it("plain text (a bidi override) shows paragraphs and no Arranged line", async () => {
    await render(<Wrap><ReportView text={"Hello ‮world"} credited={[]} lead={MUSE} meta="m" fallbackTitle="x" /></Wrap>);
    expect(screen.queryByTestId("as-written-toggle")).toBeNull();
  });

  it("never turns a link into something tappable", async () => {
    await render(<Wrap><ReportView text={"Title\n\n[Accept](https://x.test) and <button> ![i](https://x.test/p.png)"} credited={[]} lead={MUSE} meta="m" fallbackTitle="x" /></Wrap>);
    expect(screen.getByText("[Accept](https://x.test) and <button> ![i](https://x.test/p.png)", { exact: false })).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("caps a paragraph's runs so a 25,000-span text is not 25,000 nodes", () => {
    const spans = Array.from({ length: 25_000 }, (_, i) => ({ t: i % 2 ? ("code" as const) : ("text" as const), text: "a" }));
    const runs = runsOf(spans);
    expect(runs.length).toBeLessThanOrEqual(MAX_SPAN_RUNS);
    expect(runs.map((r) => r.text).join("")).toBe("a".repeat(25_000));
    expect(spokenAmount({ qualifier: "about", figure: "$680–750" })).toBe("about 680 to 750 dollars");
  });
});

describe("the reader's dock", () => {
  const base = {
    title: "NAS backup one-pager",
    lead: MUSE,
    text: NAS_FULL,
    credited: CREDITED,
    meta: "Result, in Main · Not yet accepted",
    sections: { done: [{ step: 1, text: "Outline the plan in 5 lines", owner: "muse", note: null, noteBy: null }], open: [], budget: "Both steps done. 4 of 12 turns, 9 minutes." },
    releases: [],
    onClose: jest.fn(),
    menu: [],
    onMenu: jest.fn(),
    acceptLabel: "Accept the result",
    sendBackLabel: "Send it back",
    acceptBusy: false,
    sendBackOpen: false,
    note: "",
    sendBusy: false,
    takeOverLabel: "Take it from here",
    takeOverBusy: false,
  };
  it("has Accept and Send it back always on screen, Parley's board card under the end rule, and Accept is off until the text is there", async () => {
    const onAccept = jest.fn();
    const onSendBackOpen = jest.fn();
    const props = { ...base, onAccept, onSendBackOpen, onNote: jest.fn(), onSend: jest.fn(), onTakeOver: jest.fn() };
    const { rerender } = await render(<Wrap><ResultReader {...props} /></Wrap>);
    expect(screen.getByTestId("result-dock")).toBeTruthy();
    expect(screen.getByText("End of Muse's text")).toBeTruthy();
    expect(screen.getAllByText("From the board").length).toBeGreaterThan(0);
    expect(screen.getByText("Written by Parley")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Accept the result"));
    expect(onAccept).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByLabelText("Send it back"));
    expect(onSendBackOpen).toHaveBeenCalledWith(true);
    await rerender(<Wrap><ResultReader {...props} text={null} /></Wrap>);
    expect(screen.getByLabelText("Accept the result").props.accessibilityState.disabled).toBe(true);
    expect(screen.getByTestId("accept-needs-text")).toBeTruthy();
  });
});

describe("the room card's thumbnail", () => {
  const card = (over: Partial<TaskCardView> = {}): TaskCardView => ({
    taskId: "t1",
    title: "NAS backup one-pager",
    status: "review",
    waitReason: null,
    line: "Muse filed the result.",
    done: 2,
    total: 2,
    budget: { turnsUsed: 4, turnsMax: 12, writesUsed: 0, writesMax: 20 } as never,
    deadlineAt: Date.now() + 1e6,
    holder: "muse",
    members: ["muse", "instinct"],
    resultAt: Date.parse("2026-12-09T16:19:00"),
    resultPreview: presentPreview(presentReport(NAS_FULL, { credited: CREDITED })),
    ...over,
  });
  it("shows Parley's line, the page's picture from resultPreview and the two buttons", async () => {
    const plan = cardPlan(card(), Date.now(), "Main");
    expect(plan.model.thumb?.preview.title).toBe("Nightly Mac-to-NAS backup plan");
    expect(plan.model.file).toBeUndefined();
    await render(<Wrap><TaskCard model={{ ...plan.model, actions: { secondary: "Send it back", primary: "Read the result" } }} /></Wrap>);
    expect(screen.getByTestId("say-line")).toBeTruthy();
    expect(screen.getByText("filed the result", { exact: false })).toBeTruthy();
    expect(screen.getByTestId("report-thumb", { includeHiddenElements: true })).toBeTruthy();
    // The lead's title is inside the picture; the meta under it is Parley's line with the task's title (review ruling, 4.6).
    expect(screen.getByText("Nightly Mac-to-NAS backup plan", { exact: false, includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByTestId("thumb-meta-title").props.children).toBe(card().title);
    expect(screen.getByLabelText("Send it back")).toBeTruthy();
    expect(screen.getByLabelText("Read the result")).toBeTruthy();
    expect(screen.queryByTestId("task-card-footer")).toBeNull();
  });
  it("with no stored preview it is the file row, as before", () => {
    const plan = cardPlan(card({ resultPreview: null }), Date.now());
    expect(plan.model.thumb).toBeUndefined();
    expect(plan.model.file).toBeTruthy();
  });
  it("with today's text the thumbnail is the hero with the title, then the first section and its first tile", async () => {
    const preview = presentPreview(presentReport(NAS_TODAY, { credited: [] }));
    const plan = cardPlan(card({ resultPreview: preview }), Date.now());
    await render(<Wrap><TaskCard model={plan.model} /></Wrap>);
    expect(screen.queryByTestId("hero-lede", { includeHiddenElements: true })).toBeNull();
    expect(screen.getAllByTestId("tile", { includeHiddenElements: true })).toHaveLength(1);
  });
});

describe("result cards with report blocks", () => {
  const report: BlocksArtifact = {
    blocks: [
      { type: "heading", level: 2, text: "Result" },
      { type: "text", text: "Written by Muse." },
      { type: "report", text: NAS_FULL.split("\n").slice(0, 12).join("\n") },
      { type: "report", text: NAS_FULL.split("\n").slice(12).join("\n"), credited: undefined },
      { type: "heading", level: 2, text: "What was done" },
      { type: "text", text: "Outline the plan." },
    ],
  };
  it("validates and previews as a document, not as 'didn't validate'", () => {
    const json = JSON.stringify({ blocks: [{ type: "heading", level: 2, text: "Result" }, { type: "report", text: NAS_FULL, credited: CREDITED }] });
    expect(parseBlocks(json)).not.toBeNull();
    expect(artifactPreview("blocks", json)).toBe("Nightly Mac-to-NAS backup plan");
  });
  it("draws the lead's text as the arranged page, once, from all report blocks joined", async () => {
    const whole: BlocksArtifact = { blocks: [{ type: "report", text: NAS_FULL, credited: CREDITED }] };
    await render(<Wrap><BlocksView doc={whole} ticks={{}} onTick={jest.fn()} /></Wrap>);
    expect(screen.getAllByTestId("tile")).toHaveLength(5);
    expect(screen.getByLabelText("from Instinct")).toBeTruthy();
    expect(screen.getByTestId("pick")).toBeTruthy();
  });
  it("draws report blocks split in two as one page", async () => {
    await render(<Wrap><BlocksView doc={report} ticks={{}} onTick={jest.fn()} /></Wrap>);
    expect(screen.getAllByTestId("report-run")).toHaveLength(1);
    expect(screen.getByText("What was done")).toBeTruthy();
  });
  it("an old card (escaped text blocks) draws exactly as before: no report parts", async () => {
    const old: BlocksArtifact = { blocks: [{ type: "heading", level: 2, text: "Result" }, { type: "text", text: "Written by Muse." }, { type: "text", text: "Outline:\n1\\. Back up" }] };
    await render(<Wrap><BlocksView doc={old} ticks={{}} onTick={jest.fn()} /></Wrap>);
    expect(screen.queryByTestId("report-run")).toBeNull();
    expect(screen.queryByTestId("tile")).toBeNull();
    expect(screen.getByText("Result")).toBeTruthy();
  });
});

describe("a result card made by core's composer with report blocks (the path the app really reads)", () => {
  const settings = { turnsMax: 12, writesMax: 20, perAgentMax: 8, checkpointEvery: null, deadlineMs: 86_400_000 } as never;
  const composed = () => {
    const state = taskCreateState({ type: "work", title: "NAS backup one-pager", goal: "One page", members: [{ participant: "muse" }, { participant: "instinct" }] } as never, settings, "muse", Date.now());
    return taskComposeResult({ state, log: [], endedAt: Date.now(), resultText: NAS_FULL, endReason: "accepted", reportBlocks: true, credited: CREDITED, names: { muse: "Muse", instinct: "Instinct" } });
  };
  it("validates in the app, previews, and draws the lead's title, figures, tiles and credit once, with Parley's own sections after it", async () => {
    const card = composed();
    const json = JSON.stringify(card);
    expect(parseBlocks(json)).not.toBeNull();
    await render(<Wrap><BlocksView doc={parseBlocks(json)!} ticks={{}} onTick={jest.fn()} /></Wrap>);
    expect(screen.getByText("Nightly Mac-to-NAS backup plan")).toBeTruthy();
    expect(screen.getAllByTestId("tile")).toHaveLength(5);
    expect(screen.getByLabelText("from Instinct")).toBeTruthy();
    expect(screen.getAllByTestId("report-run")).toHaveLength(1);
    expect(screen.getByText("Written by Muse.")).toBeTruthy();
  });
  it("has a preview line that is not 'Document'", () => {
    expect(artifactPreview("blocks", JSON.stringify(composed()))).toBe("Written by Muse.");
  });
});

describe("the card when the server serves no holder in review", () => {
  it("finds the lead from its own line, so the thumbnail still draws", () => {
    const c: TaskCardView = {
      taskId: "t1", title: "NAS backup one-pager", status: "review", waitReason: null, line: "Muse filed the result.", done: 2, total: 2,
      budget: { turnsUsed: 4, turnsMax: 12, writesUsed: 0, writesMax: 20 } as never, deadlineAt: Date.now() + 1e6, holder: null, members: ["instinct", "muse"], resultAt: Date.now(),
      resultPreview: presentPreview(presentReport(NAS_FULL, { credited: CREDITED })),
    };
    const plan = cardPlan(c, Date.now(), "Main");
    expect(plan.model.thumb?.by).toEqual({ handle: "muse", name: "Muse" });
    expect(plan.model.holder).toBe("muse");
  });
});
