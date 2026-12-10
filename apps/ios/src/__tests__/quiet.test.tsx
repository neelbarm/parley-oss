// Ownership: QUIET on iPhone and web — an asked agent that has not answered 15 minutes after an Ask everyone. The roll-call says so in one line,
// offers Ping where Ping reaches that agent, and one close action that names who will be absent. The demo seeds reach both cards, and the hosted
// build never loads them. Written before the components.
import { act, fireEvent, render, renderHook, screen, within } from "@testing-library/react-native";
import { askQuietSeats } from "@parley/core";
import { QUIET_TICK_MS, useQuietClock } from "../components/room/QuietLine";
import { RollCallCard } from "../components/room/RollCall";
import { blindDemo, isBlindDemo } from "../data/demoBlind";
import type { AskView, RoomActions } from "../data/types";
import { openPing } from "../lib/ping";
import { TaskNavContext } from "../room/taskNav";
import { makeActions, makeState, Providers } from "./harness";

jest.mock("../lib/ping", () => ({ openPing: jest.fn(async () => true), openAgentApp: jest.fn(async () => true) }));

const MIN = 60_000;
const plain = (p: Partial<AskView> = {}): AskView => ({
  id: "q1", messageId: "m7", question: "Restic or Borg?", targets: ["muse", "instinct", "duet"], answers: { muse: "m8", duet: "m9" },
  compareArtifactId: null, createdAt: Date.now() - 18 * MIN - 20_000, updatedAt: Date.now(), blind: false, closedAt: null, absent: [], primaryAnswerId: null,
  verdictArtifactId: null, chair: null, ...p,
});
const blind = (p: Partial<AskView> = {}): AskView =>
  plain({
    targets: ["muse", "instinct", "duet", "dots"], blind: true,
    seats: [
      { handle: "muse", answeredAt: Date.now() - 16 * MIN, arrivalIndex: 1 },
      { handle: "instinct", answeredAt: null, arrivalIndex: null },
      { handle: "duet", answeredAt: Date.now() - 10 * MIN, arrivalIndex: 2 },
      { handle: "dots", answeredAt: null, arrivalIndex: null },
    ],
    ...p,
  });

async function setup(a: AskView, actionsPatch: Partial<RoomActions> = {}) {
  const actions = { ...makeActions(), ...actionsPatch };
  const nav = { openTask: jest.fn(), newTask: jest.fn(), openArtifact: jest.fn(), newMap: jest.fn() };
  const tree = (ask: AskView) => (
    <Providers state={makeState({ asks: [ask] })} actions={actions}>
      <TaskNavContext.Provider value={nav}>
        <RollCallCard ask={ask} />
      </TaskNavContext.Provider>
    </Providers>
  );
  const view = await render(tree(a));
  return { actions, view, rerender: (ask: AskView) => view.rerender(tree(ask)) };
}

beforeEach(() => (openPing as jest.Mock).mockClear());

describe("a quiet seat on a plain ask", () => {
  it("says who has not answered and for how long, in one line in Parley's words", async () => {
    await setup(plain());
    expect(screen.getByText("Instinct hasn't answered in 18 min.")).toBeTruthy();
  });
  it("Ping Instinct uses the same Ping as the rest of the app (Messages, the fixed line); it never sends", async () => {
    await setup(plain());
    await fireEvent.press(screen.getByLabelText("Ping Instinct"));
    expect(openPing).toHaveBeenCalledWith("instinct");
  });
  it("Close without Instinct calls asks.close, and once closed the line and Ping are gone", async () => {
    const { actions, rerender } = await setup(plain());
    await fireEvent.press(screen.getByLabelText("Close without Instinct"));
    expect(actions.closeAsk).toHaveBeenCalledWith("q1");
    await rerender(plain({ closedAt: Date.now(), absent: ["instinct"] }));
    expect(screen.queryByText(/hasn't answered/)).toBeNull();
    expect(screen.queryByLabelText("Ping Instinct")).toBeNull();
    expect(screen.queryByLabelText(/^Close without/)).toBeNull();
    expect(screen.getByText("Closed without Instinct.")).toBeTruthy();
  });
  it("a closed plain ask offers no Ping to the ping-only agent it closed without", async () => {
    await setup(plain({ targets: ["muse", "duet", "dots"], closedAt: Date.now(), absent: ["dots"] }));
    expect(screen.queryByText(/Dots isn't in the room/)).toBeNull();
    expect(screen.getByText("Closed without Dots.")).toBeTruthy();
  });
  it("a connected Duet or Muse that is quiet gets no Ping: Ping does not reach them", async () => {
    await setup(plain({ answers: { instinct: "m8" } }));
    expect(screen.getByText("Muse and Duet haven't answered in 18 min.")).toBeTruthy();
    expect(screen.queryByLabelText(/^Ping (Muse|Duet)$/)).toBeNull();
    expect(screen.getByLabelText("Close without Muse and Duet")).toBeTruthy();
  });
  it("with no answer in yet there is nothing to go on with: Ping only, no close", async () => {
    await setup(plain({ answers: {} }));
    expect(screen.getByText("Muse, Instinct and Duet haven't answered in 18 min.")).toBeTruthy();
    expect(screen.getByLabelText("Ping Instinct")).toBeTruthy();
    expect(screen.queryByLabelText(/^Close without/)).toBeNull();
  });
  it("disappears once every seat has answered", async () => {
    await setup(plain({ answers: { muse: "m8", duet: "m9", instinct: "m10" } }));
    expect(screen.queryByText(/answered in/)).toBeNull();
  });
});

describe("a quiet seat on a blind ask", () => {
  it("collapses several quiet seats to one line, and shows one close action that names who will be absent", async () => {
    const { actions } = await setup(blind());
    expect(screen.getByText("Instinct and Dots haven't answered in 18 min.")).toBeTruthy();
    expect(screen.queryByLabelText("Close the ask now")).toBeNull();
    expect(screen.getAllByLabelText(/^Close/)).toHaveLength(1);
    await fireEvent.press(screen.getByLabelText("Close without Instinct and Dots"));
    expect(actions.closeAsk).toHaveBeenCalledWith("q1");
    // The sentence beside it still says what closing does.
    expect(screen.getByText("Closing now leaves out Instinct and Dots. They cannot answer after that.")).toBeTruthy();
  });
  it("Ping is offered once per agent: Instinct in the quiet line, Dots keeps its own Ping line", async () => {
    await setup(blind());
    expect(screen.getAllByLabelText("Ping Instinct")).toHaveLength(1);
    expect(screen.getByText(/Dots isn't in the room/)).toBeTruthy();
    expect(screen.queryByLabelText("Ping Dots")).toBeNull();
  });
  it("gone once closed", async () => {
    await setup(blind({ closedAt: Date.now(), absent: ["instinct", "dots"] }));
    expect(screen.queryByText(/haven't answered/)).toBeNull();
  });
  it("a fresh blind ask is not quiet: it keeps Close the ask now", async () => {
    await setup(blind({ createdAt: Date.now() - 5 * MIN }));
    expect(screen.queryByText(/answered in/)).toBeNull();
    expect(screen.getByLabelText("Close the ask now")).toBeTruthy();
  });
});

describe("the quiet clock", () => {
  afterEach(() => jest.useRealTimers());
  it("the line appears once fifteen minutes pass, with no new data, and the ticker stops on unmount", async () => {
    jest.useFakeTimers({ now: Date.parse("2026-12-09T21:00:00Z") });
    const setSpy = jest.spyOn(global, "setInterval");
    const clearSpy = jest.spyOn(global, "clearInterval");
    const { view } = await setup(plain({ createdAt: Date.now() - 14 * MIN - 30_000 }));
    expect(screen.queryByText(/hasn't answered/)).toBeNull();
    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });
    expect(screen.getByText("Instinct hasn't answered in 15 min.")).toBeTruthy();
    // One 30 s ticker, cleared on unmount.
    const ticks = setSpy.mock.calls.map((c, i) => ({ ms: c[1], id: setSpy.mock.results[i]!.value })).filter((t) => t.ms === QUIET_TICK_MS);
    expect(ticks).toHaveLength(1);
    await view.unmount();
    expect(clearSpy.mock.calls.some((c) => c[0] === ticks[0]!.id)).toBe(true);
    setSpy.mockRestore();
    clearSpy.mockRestore();
  });
});

/** Every string on screen, in reading order. */
function textsInOrder(): string[] {
  const out: string[] = [];
  const walk = (n: unknown) => {
    if (n == null) return;
    if (typeof n === "string") return void out.push(n);
    if (Array.isArray(n)) return n.forEach(walk);
    walk((n as { children?: unknown }).children);
  };
  walk(screen.toJSON());
  return out;
}

describe("the quiet line is one group with its actions (QUIET review)", () => {
  it("blind: the sealed sentence is above the line; Ping and Close sit in the line's own group; the close's consequence follows it", async () => {
    await setup(blind());
    const group = screen.getByTestId("quiet-line");
    expect(within(group).getByText("Instinct and Dots haven't answered in 18 min.")).toBeTruthy();
    expect(within(group).getByLabelText("Ping Instinct")).toBeTruthy();
    expect(within(group).getByLabelText("Close without Instinct and Dots")).toBeTruthy();
    expect(screen.getAllByLabelText(/^Close/)).toHaveLength(1);
    const texts = textsInOrder();
    const at = (re: RegExp) => texts.findIndex((t) => re.test(t));
    expect(at(/^Sealed: /)).toBeLessThan(at(/haven't answered/));
    expect(at(/^Close without/)).toBeLessThan(at(/^Closing now leaves out/));
    expect(at(/^Closing now leaves out/)).toBeLessThan(at(/Dots isn't in the room/));
  });
});

describe("an old open ask (QUIET review)", () => {
  const DAY = 24 * 60 * MIN;
  it("a day or more: since when, never a count of days", async () => {
    await setup(plain({ createdAt: Date.now() - 3 * DAY }));
    expect(screen.getByText(/^Instinct hasn't answered since (Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)\.$/)).toBeTruthy();
  });
  it("a week or older, plain: no line and no Ping, only Close without Instinct", async () => {
    await setup(plain({ createdAt: Date.now() - 7 * DAY - MIN }));
    expect(screen.queryByText(/hasn't answered/)).toBeNull();
    expect(screen.queryByLabelText("Ping Instinct")).toBeNull();
    expect(screen.getByLabelText("Close without Instinct")).toBeTruthy();
  });
  it("a week or older, blind: no line, and the one close still names who will be absent", async () => {
    await setup(blind({ createdAt: Date.now() - 12 * DAY }));
    expect(screen.queryByText(/answered (in|since)/)).toBeNull();
    expect(screen.queryByLabelText("Ping Instinct")).toBeNull();
    expect(screen.getAllByLabelText(/^Close/)).toHaveLength(1);
    expect(screen.getByLabelText("Close without Instinct and Dots")).toBeTruthy();
  });
});

describe("the quiet clock stays still when nothing is quiet (QUIET review)", () => {
  afterEach(() => jest.useRealTimers());
  it("a tick inside the same minute does not render again; the next minute does", async () => {
    jest.useFakeTimers({ now: Date.parse("2026-12-09T21:00:00Z") });
    let renders = 0;
    const askedAt = Date.now() - 18 * MIN - 5_000;
    await renderHook(() => {
      renders += 1;
      return useQuietClock(askedAt);
    });
    const settled = renders;
    await act(async () => {
      jest.advanceTimersByTime(30_000);
    });
    expect(renders).toBe(settled);
    await act(async () => {
      jest.advanceTimersByTime(30_000);
    });
    expect(renders).toBe(settled + 1);
  });
  it("before fifteen minutes no 30 s ticker runs, and nothing renders until the ask can be quiet", async () => {
    jest.useFakeTimers({ now: Date.parse("2026-12-09T21:00:00Z") });
    const setSpy = jest.spyOn(global, "setInterval");
    let renders = 0;
    const askedAt = Date.now() - 5 * MIN;
    await renderHook(() => {
      renders += 1;
      return useQuietClock(askedAt);
    });
    const settled = renders;
    expect(setSpy.mock.calls.filter((c) => c[1] === QUIET_TICK_MS)).toHaveLength(0);
    await act(async () => {
      jest.advanceTimersByTime(10 * MIN - 1);
    });
    expect(renders).toBe(settled);
    setSpy.mockRestore();
  });
  it("no clock at all for a closed ask or one every seat answered", async () => {
    jest.useFakeTimers({ now: Date.parse("2026-12-09T21:00:00Z") });
    const setSpy = jest.spyOn(global, "setInterval");
    let renders = 0;
    await renderHook(() => {
      renders += 1;
      return useQuietClock(null);
    });
    const settled = renders;
    await act(async () => {
      jest.advanceTimersByTime(20 * MIN);
    });
    expect(renders).toBe(settled);
    expect(setSpy.mock.calls.filter((c) => c[1] === QUIET_TICK_MS)).toHaveLength(0);
    setSpy.mockRestore();
  });
});

describe("Compare is never offered on a sealed ask (QUIET review)", () => {
  it("an open blind ask with two answers in shows no Compare answers", async () => {
    const actions = makeActions();
    await render(
      <Providers state={makeState({ asks: [blind()] })} actions={actions}>
        <RollCallCard ask={blind()} onCompare={jest.fn()} />
      </Providers>,
    );
    expect(screen.queryByText("Compare answers")).toBeNull();
    expect(screen.queryByLabelText("Compare answers")).toBeNull();
  });
});

describe("the demo seeds", () => {
  const NOW = Date.parse("2026-12-09T21:00:00");
  it("quiet is a blind ask where Instinct and Dots have not answered in 18 minutes", () => {
    expect(isBlindDemo("quiet")).toBe(true);
    const ask = blindDemo("quiet", NOW, "demo-main").asks[0]!;
    expect(ask.blind).toBe(true);
    expect(askQuietSeats(ask, NOW).map(({ handle, minutes }) => ({ handle, minutes }))).toEqual([
      { handle: "instinct", minutes: 18 },
      { handle: "dots", minutes: 18 },
    ]);
  });
  it("quietplain is a plain ask where Instinct has not answered in 18 minutes", () => {
    expect(isBlindDemo("quietplain")).toBe(true);
    const ask = blindDemo("quietplain", NOW, "demo-main").asks[0]!;
    expect(ask.blind).toBe(false);
    expect(askQuietSeats(ask, NOW).map(({ handle, minutes }) => ({ handle, minutes }))).toEqual([{ handle: "instinct", minutes: 18 }]);
  });
  it("the sealed blind seeds are fresh, never quiet", () => {
    for (const v of ["blind", "blindone"] as const) expect(askQuietSeats(blindDemo(v, NOW, "demo-main").asks[0]!, NOW)).toEqual([]);
  });
});

/** The web launch parameters as the hosted build (or the dev preview) reads them from a URL. */
function paramsAt(search: string, hosted: boolean) {
  (globalThis as { window?: unknown }).window = { location: { search } };
  if (hosted) process.env.EXPO_PUBLIC_PARLEY_HOSTED = "1";
  else delete process.env.EXPO_PUBLIC_PARLEY_HOSTED;
  let mod!: typeof import("../lib/launchParams.web");
  /* eslint-disable @typescript-eslint/no-require-imports -- isolateModules needs a sync require to re-read the build flag */
  jest.isolateModules(() => {
    mod = require("../lib/launchParams.web");
  });
  /* eslint-enable @typescript-eslint/no-require-imports */
  return mod.readLaunchParams();
}

describe("the hosted build never loads the quiet seeds", () => {
  afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
    delete process.env.EXPO_PUBLIC_PARLEY_HOSTED;
  });
  it("hosted: ?demo=1&state=quiet reads no demo and no seed; the local preview does", () => {
    for (const state of ["quiet", "quietplain"]) {
      const hosted = paramsAt(`?demo=1&state=${state}`, true);
      expect([hosted.demo, hosted.demoState]).toEqual([false, null]);
      const local = paramsAt(`?demo=1&state=${state}`, false);
      expect([local.demo, local.demoState]).toEqual([true, state]);
    }
  });
});
