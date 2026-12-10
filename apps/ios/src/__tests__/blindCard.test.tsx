// Ownership: WEB13 — the blind ask's card in the room: the sealed roll-call (who is in, who is out), Close the ask now naming who will be absent,
// the closed card, the verdict button and its refusals in plain words, the waiting and expired states, and the verdict card.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { RollCallCard } from "../components/room/RollCall";
import { TaskNavContext } from "../room/taskNav";
import type { ArtifactSummary, AskDetail, AskView, RoomActions } from "../data/types";
import { makeActions, makeState, Providers } from "./harness";

const T0 = new Date(2026, 11, 9, 9, 30).getTime();
const ask = (p: Partial<AskView> = {}): AskView => ({
  id: "a1", messageId: "m7", question: "Restic or Borg?", targets: ["muse", "instinct", "duet", "dots"], answers: { muse: "m8", instinct: "m9" },
  compareArtifactId: null, createdAt: T0, updatedAt: T0, blind: true, closedAt: null, absent: [], primaryAnswerId: null, verdictArtifactId: null, chair: null,
  seats: [
    { handle: "muse", answeredAt: T0 + 60_000, arrivalIndex: 1 },
    { handle: "instinct", answeredAt: T0 + 120_000, arrivalIndex: 2 },
    { handle: "duet", answeredAt: null, arrivalIndex: null },
    { handle: "dots", answeredAt: null, arrivalIndex: null },
  ], ...p,
});
const closed = (p: Partial<AskView> = {}) => ask({ closedAt: T0 + 600_000, absent: ["duet", "dots"], ...p });

async function setup(a: AskView, opts: { actions?: Partial<RoomActions>; state?: Parameters<typeof makeState>[0]; detail?: AskDetail | null } = {}) {
  const actions = { ...makeActions(), ...opts.actions };
  if (opts.detail !== undefined) {
    (actions as { watchAsk: unknown }).watchAsk = jest.fn((_id: string, cb: (d: AskDetail | null) => void) => {
      cb(opts.detail ?? null);
      return () => undefined;
    });
  }
  const nav = { openTask: jest.fn(), newTask: jest.fn(), openArtifact: jest.fn(), newMap: jest.fn() };
  const view = await render(
    <Providers state={makeState({ asks: [a], ...opts.state })} actions={actions}>
      <TaskNavContext.Provider value={nav}>
        <RollCallCard ask={a} />
      </TaskNavContext.Provider>
    </Providers>,
  );
  return { actions, nav, view };
}

describe("sealed roll-call", () => {
  // QUIET: these are a fresh ask (5 minutes old). A seat still out after 15 minutes is the quiet line's (quiet.test.tsx).
  let clock: jest.SpyInstance<number, []>;
  beforeEach(() => {
    clock = jest.spyOn(Date, "now").mockReturnValue(T0 + 5 * 60_000);
  });
  afterEach(() => clock.mockRestore());
  it("names who is in and who is out, with the count, and the sealed line", async () => {
    await setup(ask());
    expect(screen.getByText("Blind ask")).toBeTruthy();
    expect(screen.getByText("2 of 4 in")).toBeTruthy();
    expect(screen.getByLabelText(/^Muse, in at /)).toBeTruthy();
    expect(screen.getByLabelText("Duet, still out")).toBeTruthy();
    expect(screen.getByLabelText("Dots, still out")).toBeTruthy();
    expect(screen.getByText("Sealed: no agent can read another's answer. You see every answer with its name.")).toBeTruthy();
  });
  it("Close the ask now needs no confirmation: the sentence beside it names who will be absent, and one tap closes (14.2)", async () => {
    const { actions } = await setup(ask());
    expect(screen.getByText("Closing now leaves out Duet and Dots. They cannot answer after that.")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Close the ask now"));
    expect(actions.closeAsk).toHaveBeenCalledTimes(1);
    expect(actions.closeAsk).toHaveBeenCalledWith("a1");
    expect(screen.queryByLabelText("Close it")).toBeNull();
  });
  it("a refused close says why in plain words", async () => {
    await setup(ask(), { actions: { closeAsk: jest.fn(async () => { throw new Error("That ask is no longer in this room."); }) } });
    await fireEvent.press(screen.getByLabelText("Close the ask now"));
    expect(await screen.findByText("That ask is no longer in this room.")).toBeTruthy();
  });
  it("is never hidden, even when every agent is in", async () => {
    await setup(ask({ answers: { muse: "m8", instinct: "m9", duet: "m10", dots: "m11" }, compareArtifactId: "cmp" }));
    expect(screen.getByText("4 of 4 in")).toBeTruthy();
    expect(screen.getByText("Every agent is in. The answers open to the room.")).toBeTruthy();
  });
  it("a ping-only agent that is out keeps its Ping line", async () => {
    await setup(ask(), { state: { agents: makeState().agents.map((a) => (a.handle === "dots" ? { ...a, mode: "ping" as const } : a)) } });
    expect(screen.getByText(/Dots isn't in the room/)).toBeTruthy();
  });
});

describe("closed card", () => {
  it("heads it with the time and count, and names the absent agents", async () => {
    await setup(closed());
    expect(screen.getByText(/^Closed at .*, 2 of 4 answered$/)).toBeTruthy();
    expect(screen.getByText("Absent: Duet and Dots. They did not answer before the ask closed.")).toBeTruthy();
    expect(screen.getByLabelText("Duet, absent")).toBeTruthy();
    expect(screen.getByText(/^Open to the room since /)).toBeTruthy();
    expect(screen.queryByLabelText("Close the ask now")).toBeNull();
  });
});

describe("the verdict", () => {
  it("is offered by the Maker's name, and asks that agent explicitly", async () => {
    const { actions } = await setup(closed(), { state: { maker: "muse" } });
    await fireEvent.press(screen.getByLabelText("Ask Muse for the verdict"));
    expect(actions.requestVerdict).toHaveBeenCalledWith("a1", "muse");
  });
  it("names Duet when Host is the maker, so the button and the request are one agent", async () => {
    const { actions } = await setup(closed(), { state: { maker: "host" } });
    await fireEvent.press(screen.getByLabelText("Ask Duet for the verdict"));
    expect(actions.requestVerdict).toHaveBeenCalledWith("a1", "duet");
  });
  it("is not offered while sealed, with fewer than two answers, or once filed", async () => {
    await setup(ask());
    expect(screen.queryByLabelText(/for the verdict/)).toBeNull();
  });
  it("one answer is not enough", async () => {
    await setup(closed({ answers: { muse: "m8" } }));
    expect(screen.queryByLabelText(/for the verdict/)).toBeNull();
  });
  it("a refusal reads in plain words, never a code", async () => {
    await setup(closed(), { actions: { requestVerdict: jest.fn(async () => { throw new Error("Muse is reached by Ping or paste, so it cannot pick up a request. Ask a connected agent."); }) }, state: { maker: "muse" } });
    await fireEvent.press(screen.getByLabelText("Ask Muse for the verdict"));
    expect(await screen.findByText(/reached by Ping or paste/)).toBeTruthy();
    expect(screen.queryByText(/NOT_CONNECTED/)).toBeNull();
  });
  it("waits while a request is open, and offers Ask again once it expired", async () => {
    const open = { answers: [], verdictRequest: { requestId: "r1", target: "muse" as const, status: "open" as const, createdAt: T0, expiresAt: T0 + 1e9 } };
    const { view } = await setup(closed(), { detail: open });
    expect(screen.getByText("Asked Muse for the verdict. It can take a while.")).toBeTruthy();
    expect(screen.queryByLabelText("Ask Muse for the verdict")).toBeNull();
    await view.unmount();
    await setup(closed(), { detail: { answers: [], verdictRequest: { ...open.verdictRequest, status: "expired" } } });
    expect(screen.getByText("Muse did not write the verdict in time.")).toBeTruthy();
    expect(screen.getByLabelText("Ask Muse again")).toBeTruthy();
  });
});

describe("the verdict card", () => {
  const detail: AskDetail = {
    answers: [
      { participant: "muse", messageId: "m8", seq: 8, text: "Restic. Simple and quick.\nMore.", createdAt: T0 + 60_000, index: 1, sealed: false },
      { participant: "instinct", messageId: "m9", seq: 9, text: "Borg for the dedupe ratio.", createdAt: T0 + 120_000, index: 2, sealed: false },
    ],
    verdictRequest: null,
  };
  const art = (): Partial<Parameters<typeof makeState>[0]> => ({
    maker: "muse",
    artifacts: { art1: { id: "art1", roomId: "r", author: "muse", title: "Verdict", kind: "markdown", currentVersion: 1, createdAt: T0, updatedAt: T0, pinOrder: null } as ArtifactSummary },
    versions: { art1: [{ id: "v1", n: 1, kind: "markdown", title: "Verdict", mime: "text/markdown", size: 10, madeBy: "muse", createdAt: T0 } as never] },
    content: { v1: "## The call\nRestic.\n## How sure\nFairly.\n## Where we still disagree\nInstinct would take Borg for the ratio.\n## What would change the answer\nA 10 TB library." },
  });
  it("names positions, the basis, the absent agents and the disagreement, and opens the document", async () => {
    const { nav } = await setup(closed({ verdictArtifactId: "art1", chair: "muse", primaryAnswerId: "m9" }), { detail, state: art() });
    expect(screen.getByText("Verdict")).toBeTruthy();
    expect(screen.getByText("Muse wrote this verdict.")).toBeTruthy();
    expect(screen.getByText("Restic. Simple and quick.")).toBeTruthy();
    expect(screen.getByText("Borg for the dedupe ratio.")).toBeTruthy();
    expect(screen.getByText("The basis")).toBeTruthy();
    expect(screen.getByText("Absent: Duet and Dots.")).toBeTruthy();
    expect(screen.getByText("Where we still disagree")).toBeTruthy();
    expect(screen.getByText("Instinct would take Borg for the ratio.")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Open the verdict"));
    expect(nav.openArtifact).toHaveBeenCalledWith("art1");
  });
  it("agent text sits in flat quoted rows, not a filled card, and the card's own words are Parley's", async () => {
    await setup(closed({ verdictArtifactId: "art1", chair: "muse" }), { detail, state: art() });
    const text = screen.getByTestId("disagreement-text");
    expect(text.props.style).not.toEqual(expect.objectContaining({ backgroundColor: expect.anything() }));
    expect(screen.getByTestId("verdict-card").props.style).not.toEqual(expect.objectContaining({ backgroundColor: expect.anything() }));
  });
  it("a verdict with no disagreement section says so and does not invent one", async () => {
    const s = art();
    await setup(closed({ verdictArtifactId: "art1", chair: "muse" }), { detail, state: { ...s, content: { v1: "## The call\nRestic." } } });
    expect(screen.getByText("This verdict has no Where we still disagree section, so Parley cannot say where they differ.")).toBeTruthy();
  });
  it("loads the verdict's text when it is not loaded yet", async () => {
    const s = art();
    const { actions } = await setup(closed({ verdictArtifactId: "art1", chair: "muse" }), { detail, state: { ...s, content: {} } });
    await waitFor(() => expect(actions.loadContent).toHaveBeenCalledWith("v1"));
    expect(actions.ensureArtifact).toHaveBeenCalledWith("art1");
  });
});
void act;

describe("WEB13 review: the verdict on a plain Ask everyone (B12 allows it once two answers are in; ARCH 6.6)", () => {
  const plain = (p: Partial<AskView> = {}) => ask({ blind: false, ...p });
  it("offers Ask <Maker> for the verdict once two answers are in, naming the agent it asks", async () => {
    const { actions } = await setup(plain(), { state: { maker: "muse" } });
    await fireEvent.press(screen.getByLabelText("Ask Muse for the verdict"));
    expect(actions.requestVerdict).toHaveBeenCalledWith("a1", "muse");
  });
  it("is not offered with one answer", async () => {
    await setup(plain({ answers: { muse: "m8" } }), { state: { maker: "muse" } });
    expect(screen.queryByLabelText(/for the verdict/)).toBeNull();
  });
  it("a filed verdict shows its card on a plain ask, even after Compare and with every seat in", async () => {
    await setup(plain({ answers: { muse: "m8", instinct: "m9", duet: "m10", dots: "m11" }, compareArtifactId: "cmp", verdictArtifactId: "art1", chair: "muse" }), { detail: { answers: [], verdictRequest: null } });
    expect(screen.getByTestId("verdict-card")).toBeTruthy();
  });
});
