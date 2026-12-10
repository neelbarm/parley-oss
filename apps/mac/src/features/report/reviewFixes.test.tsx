// Ownership: the Opus review fixes for the Mac result reader: who the room card names as the lead, which members get a credit dot,
// one parse per text, reduced motion on the section chips, the reader's CSS in WKWebView (named containers, no `zoom`), and the
// stored card's lead from the room's own names.
import { Tooltip } from "@base-ui/react/tooltip";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import path from "node:path";
import * as core from "@parley/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DemoBackend } from "../../data/demo/demoBackend";
import { RoomProvider } from "../../data/RoomContext";
import type { TaskPageData } from "../../data/tasks/types";
import { reportLead } from "../artifacts/Blocks";
import { creditedOf } from "../tasks/ResultReview";
import { leadOfCardLine, TaskRoomCard } from "../tasks/TaskRoomCard";
import { NAS_CREDITED, NAS_FULL_TEXT } from "./fixtures";
import { ReportView } from "./ReportView";
import { arrange, reportExcerpt } from "./reportModel";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }), Toaster: () => null }));
vi.mock("@parley/core", async (orig) => {
  const real = await orig<typeof import("@parley/core")>();
  return { ...real, presentReport: vi.fn(real.presentReport) };
});
afterEach(() => vi.restoreAllMocks());

const P = [
  { handle: "muse", displayName: "Atlas" },
  { handle: "instinct", displayName: "Instinct" },
];

describe("the lead the room card names", () => {
  it("is the member the sentence names, by the room's own name too", () => {
    expect(leadOfCardLine("Muse filed the result of NAS backup one-pager.", ["instinct", "muse"], [])).toBe("muse");
    expect(leadOfCardLine("Atlas filed the result of NAS backup one-pager.", ["instinct", "muse"], P)).toBe("muse");
  });
  it("is nobody when the name matches no member: never the first member", () => {
    expect(leadOfCardLine("Atlas filed the result of NAS backup one-pager.", ["instinct", "muse"], [])).toBeNull();
    expect(leadOfCardLine("Duet filed the result of X.", ["instinct", "muse"], [])).toBeNull();
  });
  it("an unknown name draws the file row, with no other agent's name or dot on the lead's text", async () => {
    const backend = new DemoBackend("full");
    backend.start();
    await backend.tasks.seed("nas");
    const w = backend.tasks.watchCard.bind(backend.tasks);
    vi.spyOn(backend.tasks, "watchCard").mockImplementation((m, cb) =>
      w(m, (c) => cb(c ? { ...c, line: "Atlas filed the result of NAS backup one-pager.", members: ["instinct", "muse"] } : c)),
    );
    const card = backend.getState().messages.find((m) => m.topic === "task")!;
    const { container } = render(
      <Tooltip.Provider>
        <RoomProvider backend={backend}>
          <TaskRoomCard messageId={card.id} fallbackText={card.text} />
        </RoomProvider>
      </Tooltip.Provider>,
    );
    await screen.findByText("Waiting for you");
    expect(container.querySelector(".rt-thumb")).toBeNull();
    expect(container.textContent).not.toContain("Instinct filed");
  });
});

describe("credit dots in review", () => {
  const data = (log: { actor: string; kind: string }[]) =>
    ({
      task: { members: [{ participant: "muse" }, { participant: "instinct" }, { participant: "duet" }], result: { by: "muse" } },
      log,
    }) as unknown as TaskPageData;
  it("only members with a landed turn: a pass, a ping or a non-member's row gives no dot", () => {
    const got = creditedOf(
      data([
        { actor: "instinct", kind: "handoff" },
        { actor: "duet", kind: "pass" },
        { actor: "duet", kind: "ping" },
        { actor: "dots", kind: "message" },
        { actor: "parley", kind: "budget" },
      ]),
    ).map((c) => c.handle);
    expect(got.sort()).toEqual(["instinct", "muse"]);
  });
  it("the server's list (from the row's agentTurns) wins over the log page when it is sent", () => {
    const d = data([{ actor: "duet", kind: "message" }]);
    (d.task.result as { credited?: unknown }).credited = [{ handle: "instinct", name: "Instinct" }];
    expect(creditedOf(d).map((c) => c.handle)).toEqual(["instinct"]);
  });
});

describe("one parse per text", () => {
  it("re-rendering the reader with equal (new) credit arrays does not parse again", () => {
    const spy = vi.mocked(core.presentReport);
    const text = `${NAS_FULL_TEXT}\n\nOne more line for this test.`;
    spy.mockClear();
    const props = { text, by: { handle: "muse", name: "Muse" }, status: "Result", layout: "panel" as const, fallbackTitle: "NAS" };
    const { rerender } = render(<ReportView {...props} credited={[...NAS_CREDITED]} />);
    rerender(<ReportView {...props} credited={[...NAS_CREDITED]} />);
    rerender(<ReportView {...props} credited={NAS_CREDITED.map((c) => ({ ...c }))} />);
    expect(spy).toHaveBeenCalledTimes(1);
  });
  it("the card excerpt and the shelf miniature share it", () => {
    const spy = vi.mocked(core.presentReport);
    const text = `${NAS_FULL_TEXT}\n\nAn excerpt line.`;
    spy.mockClear();
    reportExcerpt(text);
    reportExcerpt(text);
    arrange(text, []);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe("reduced motion", () => {
  it("a section chip jumps without the smooth scroll", async () => {
    const user = userEvent.setup();
    const mm = vi.fn((q: string) => ({ matches: q.includes("reduce"), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    vi.stubGlobal("matchMedia", mm);
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    render(<ReportView text={NAS_FULL_TEXT} credited={NAS_CREDITED} by={{ handle: "muse", name: "Muse" }} status="Result" layout="panel" fallbackTitle="NAS" />);
    await user.click(screen.getByRole("button", { name: "Rough costs" }));
    expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ behavior: "auto" }));
    vi.unstubAllGlobals();
  });
});

describe("the reader's CSS in WKWebView", () => {
  const css = readFileSync(path.join(import.meta.dirname, "../../styles/report.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  it("uses no CSS zoom", () => {
    expect(css).not.toMatch(/(^|[;{\s])zoom\s*:/);
  });
  it("every container query is named rd, and the stored card is an rd container", () => {
    const queries = css.match(/@container[^{]*\{/g) ?? [];
    expect(queries.length).toBeGreaterThan(0);
    for (const q of queries) expect(q).toMatch(/^@container rd \(/);
    expect(css).toMatch(/\.rd-doc\s*\{[^}]*container:\s*rd\s*\/\s*inline-size/);
    expect(css).toMatch(/\.rd-scroll\s*\{[^}]*container:\s*rd\s*\/\s*inline-size/);
  });
  it("a stored card in the artifact pane runs its hero to the pane's edges and sticks its chips at the pane's top", () => {
    expect(css).toMatch(/\.doc-view\.is-report \.rd-hero\s*\{[^}]*margin:\s*-20px -20px 0/);
    expect(css).toMatch(/\.doc-view\.is-report \.rd-jump\s*\{[^}]*top:\s*-16px/);
    expect(css).toMatch(/\.doc-view\.is-report \.rd-body[^{]*\{[^}]*padding-left:\s*0/);
  });
});

describe("the stored card's lead", () => {
  const doc = {
    blocks: [
      { type: "heading" as const, level: 2 as const, text: "Result" },
      { type: "text" as const, text: "Written by Atlas." },
      { type: "report" as const, text: "Title\n\nA line." },
    ],
  };
  it("a renamed agent is found by the room's own names, not given Host's dot", () => {
    expect(reportLead(doc, P)).toEqual({ handle: "muse", name: "Atlas" });
  });
});
