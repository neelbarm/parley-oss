// Ownership: QUIET on the Mac — an asked agent that has not answered 15 minutes after an Ask everyone. The roll-call says so in one line,
// offers Ping where Ping reaches that agent, and one close action that names who will be absent. Written before the components.
import { act, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Tooltip } from "@base-ui/react/tooltip";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PING_FIXED_TEXT, type SuggestionChip } from "@parley/core";
import type { AskView } from "../../data/asks";
import { COUNCIL_ASK_ID } from "../../data/demo/councilFixtures";
import { DemoBackend } from "../../data/demo/demoBackend";
import { RoomProvider } from "../../data/RoomContext";
import type { RoomState } from "../../data/types";
import { renderInRoom } from "../../test/renderRoom";
import { ComposerChips, runChip } from "../chips/ChipRail";
import { useQuietClock } from "./QuietLine";
import { RollCall } from "./RollCall";
import { Thread } from "./Thread";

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

const opened = vi.hoisted(() => vi.fn());
vi.mock("../../platform/openLink", () => ({ openOrToast: opened }));

const writeText = vi.fn(async (_text: string) => undefined);
function newUser() {
  const user = userEvent.setup();
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true, writable: true });
  return user;
}

beforeEach(() => {
  writeText.mockClear();
  opened.mockReset();
});

function askOf(backend: DemoBackend): AskView {
  const ask = backend.getState().asks[COUNCIL_ASK_ID];
  if (!ask) throw new Error("no demo ask");
  return ask;
}

function patchAsk(backend: DemoBackend, patch: Partial<AskView>) {
  const store = (backend as unknown as { store: { update(fn: (s: RoomState) => RoomState): void } }).store;
  store.update((s) => ({ ...s, asks: { ...s.asks, [COUNCIL_ASK_ID]: { ...s.asks[COUNCIL_ASK_ID]!, ...patch } } }));
}

/** The roll-call alone, following the live ask in the demo store. */
function LiveRollCall({ backend }: { backend: DemoBackend }) {
  return <RollCall ask={askOf(backend)} />;
}

function renderRollCall(variant: "quiet" | "quietplain" | "blind", patch?: Partial<AskView>) {
  const backend = new DemoBackend(variant);
  const stop = backend.start();
  if (patch) patchAsk(backend, patch);
  const view = render(
    <Tooltip.Provider>
      <RoomProvider backend={backend}>
        <LiveRollCall backend={backend} />
      </RoomProvider>
    </Tooltip.Provider>,
  );
  const rerender = () =>
    view.rerender(
      <Tooltip.Provider>
        <RoomProvider backend={backend}>
          <LiveRollCall backend={backend} />
        </RoomProvider>
      </Tooltip.Provider>,
    );
  return { backend, stop, view, rerender };
}

describe("a quiet seat on a plain ask", () => {
  it("says who has not answered and for how long, in one line in Parley's words", () => {
    renderRollCall("quietplain");
    const card = screen.getByRole("region", { name: "Ask everyone" });
    expect(within(card).getByText("Instinct hasn't answered in 18 min.")).toBeTruthy();
    expect(card.textContent).not.toContain("!");
  });

  it("Ping Instinct copies the fixed line and opens Messages; it never sends", async () => {
    const user = newUser();
    renderRollCall("quietplain");
    await user.click(screen.getByRole("button", { name: "Ping Instinct" }));
    expect(writeText).toHaveBeenCalledWith(PING_FIXED_TEXT);
    expect(opened).toHaveBeenCalledTimes(1);
    expect(String(opened.mock.calls[0]![0])).toMatch(/^sms:/);
  });

  it("Close without Instinct closes the ask, and then the line, Ping and Paste are gone", async () => {
    const user = newUser();
    const { backend, rerender } = renderRollCall("quietplain");
    const close = vi.spyOn(backend, "closeAsk");
    await user.click(screen.getByRole("button", { name: "Close without Instinct" }));
    expect(close).toHaveBeenCalledWith(COUNCIL_ASK_ID);
    rerender();
    await waitFor(() => expect(screen.queryByText(/hasn't answered/)).toBeNull());
    expect(screen.queryByRole("button", { name: /Ping Instinct|Close without/ })).toBeNull();
    expect(screen.getByText("Closed without Instinct.")).toBeTruthy();
  });

  it("a connected Duet or Muse that is quiet gets no Ping: Ping does not reach them", () => {
    renderRollCall("quietplain", { answers: { instinct: "m2" } });
    expect(screen.getByText("Muse and Duet haven't answered in 18 min.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Ping (Muse|Duet)$/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Close without Muse and Duet" })).toBeTruthy();
  });

  it("with no answer in yet there is nothing to go on with: Ping only, no close", () => {
    renderRollCall("quietplain", { answers: {} });
    expect(screen.getByText("Muse, Instinct and Duet haven't answered in 18 min.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ping Instinct" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Close without/ })).toBeNull();
  });

  it("disappears once every seat has answered", () => {
    renderRollCall("quietplain", { answers: { muse: "m2", duet: "m3", instinct: "m9" } });
    expect(screen.queryByText(/answered in/)).toBeNull();
  });
});

describe("a quiet seat on a blind ask", () => {
  it("collapses several quiet seats to one line, and shows one close action that names who will be absent", () => {
    renderRollCall("quiet");
    const card = screen.getByRole("region", { name: "Blind ask" });
    expect(within(card).getByText("Instinct and Dots haven't answered in 18 min.")).toBeTruthy();
    const closes = within(card).getAllByRole("button", { name: /^Close/ });
    expect(closes.map((b) => b.textContent)).toEqual(["Close without Instinct and Dots"]);
    expect(within(card).queryByRole("button", { name: "Close the ask now" })).toBeNull();
    // The sentence beside it still says what closing does.
    expect(card.textContent).toContain("Instinct and Dots will be named absent, and both answers open to every agent in");
  });

  it("Ping is offered once per agent: Instinct in the quiet line, Dots on its own seat as before", () => {
    renderRollCall("quiet");
    const card = screen.getByRole("region", { name: "Blind ask" });
    expect(within(card).getAllByRole("button", { name: "Ping Instinct" })).toHaveLength(1);
    expect(within(card).getAllByRole("button", { name: "Ping Dots" })).toHaveLength(1);
    expect(within(card).queryByRole("button", { name: /^Ping (Muse|Duet)$/ })).toBeNull();
  });

  it("the one close action closes the ask, and the line goes", async () => {
    const user = newUser();
    const { backend, rerender } = renderRollCall("quiet");
    const close = vi.spyOn(backend, "closeAsk");
    await user.click(screen.getByRole("button", { name: "Close without Instinct and Dots" }));
    expect(close).toHaveBeenCalledWith(COUNCIL_ASK_ID);
    rerender();
    await waitFor(() => expect(screen.getByRole("region", { name: "Blind ask" }).textContent).toMatch(/Closed at .*, 2 of 4 answered/));
    expect(screen.queryByText(/haven't answered/)).toBeNull();
  });

  it("a fresh blind ask is not quiet: it keeps Close the ask now", () => {
    renderRollCall("blind");
    expect(screen.queryByText(/answered in/)).toBeNull();
    expect(screen.getByRole("button", { name: "Close the ask now" })).toBeTruthy();
  });
});

describe("the quiet clock", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("the line appears once fifteen minutes pass, with no new data, and the ticker stops on unmount", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    const { backend, view } = renderRollCall("quietplain");
    patchAsk(backend, { createdAt: Date.now() - 14 * 60_000 - 30_000 });
    view.rerender(
      <Tooltip.Provider>
        <RoomProvider backend={backend}>
          <LiveRollCall backend={backend} />
        </RoomProvider>
      </Tooltip.Provider>,
    );
    expect(screen.queryByText(/hasn't answered/)).toBeNull();
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByText("Instinct hasn't answered in 15 min.")).toBeTruthy();
    const before = vi.getTimerCount();
    expect(before).toBeGreaterThan(0);
    view.unmount();
    expect(vi.getTimerCount()).toBeLessThan(before);
  });

  it("does not tick at all once every seat has answered", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const before = vi.getTimerCount();
    renderRollCall("quietplain", { answers: { muse: "m2", duet: "m3", instinct: "m9" } });
    expect(vi.getTimerCount()).toBe(before);
  });
});

describe("the quiet line is one group with its actions (QUIET review)", () => {
  it("blind: the sealed sentence sits above the quiet line, and the close follows the line with nothing between", () => {
    renderRollCall("quiet");
    const card = screen.getByRole("region", { name: "Blind ask" });
    const sealed = within(card).getByText(/^Sealed: no agent can read/);
    const line = within(card).getByText("Instinct and Dots haven't answered in 18 min.");
    const ping = within(card).getByRole("button", { name: "Ping Instinct" });
    const close = within(card).getByRole("button", { name: "Close without Instinct and Dots" });
    const before = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(before(sealed, line)).toBe(true);
    expect(before(line, ping) && before(ping, close)).toBe(true);
    // The close note still describes the close.
    expect(close.getAttribute("aria-describedby")).toBeTruthy();
  });
});

describe("an old open ask (QUIET review)", () => {
  const WEEK = 7 * 24 * 60 * 60_000;
  it("a day or more: since when, never a count of days", () => {
    renderRollCall("quietplain", { createdAt: Date.now() - 3 * 24 * 60 * 60_000 });
    expect(screen.getByText(/^Instinct hasn't answered since (Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)\.$/)).toBeTruthy();
  });
  it("a week or older, plain: no line and no Ping, only Close without Instinct", () => {
    renderRollCall("quietplain", { createdAt: Date.now() - WEEK - 60_000 });
    expect(screen.queryByText(/hasn't answered/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Ping Instinct" })).toBeNull();
    expect(screen.getByRole("button", { name: "Close without Instinct" })).toBeTruthy();
  });
  it("a week or older, blind: no line, and the one close still names who will be absent", () => {
    renderRollCall("quiet", { createdAt: Date.now() - 12 * 24 * 60 * 60_000 });
    const card = screen.getByRole("region", { name: "Blind ask" });
    expect(card.textContent).not.toMatch(/answered (in|since)/);
    expect(within(card).queryByRole("button", { name: "Ping Instinct" })).toBeNull();
    expect(within(card).getByRole("button", { name: "Close without Instinct and Dots" })).toBeTruthy();
  });
});

describe("the quiet clock stays still when nothing is quiet (QUIET review)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  it("a fresh ask with a seat out runs no 30 s ticker before fifteen minutes", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    const intervals = vi.spyOn(window, "setInterval");
    renderRollCall("blind");
    expect(intervals.mock.calls.filter((c) => c[1] === 30_000)).toHaveLength(0);
    intervals.mockRestore();
  });
  it("a tick inside the same minute does not render again; the next minute does", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    let renders = 0;
    const askedAt = Date.now() - 18 * 60_000 - 5_000;
    renderHook(() => {
      renders += 1;
      return useQuietClock(askedAt);
    });
    const settled = renders;
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(renders).toBe(settled);
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(renders).toBe(settled + 1);
  });
  it("before fifteen minutes it waits with one timeout and renders nothing until then", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    let renders = 0;
    const askedAt = Date.now() - 5 * 60_000;
    renderHook(() => {
      renders += 1;
      return useQuietClock(askedAt);
    });
    const settled = renders;
    act(() => {
      vi.advanceTimersByTime(10 * 60_000 - 1);
    });
    expect(renders).toBe(settled);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(renders).toBe(settled + 1);
  });
});

describe("Compare is never offered on a sealed ask (QUIET review)", () => {
  it("the composer suggests no Compare answers while the blind ask is open", async () => {
    renderInRoom(<ComposerChips typing={false} />, "quiet");
    await waitFor(() => expect(screen.queryByRole("button", { name: /Make|Ping|Ask|Refresh|Compare/ })).toBeTruthy());
    expect(screen.queryByText("Compare answers")).toBeNull();
  });
  it("a stale Compare chip on a sealed ask does nothing", () => {
    const backend = new DemoBackend("quiet");
    backend.start();
    const compare = vi.spyOn(backend, "compareAsk");
    const chip: SuggestionChip = { id: `ask:compare:${COUNCIL_ASK_ID}`, label: "Compare answers", chipType: "action", icon: "git-compare", score: 100, action: { type: "compare_ask", askId: COUNCIL_ASK_ID } };
    runChip(chip, backend);
    expect(compare).not.toHaveBeenCalled();
  });
  it("the demo backend refuses to compare a sealed ask, as the server does (ASK_SEALED)", async () => {
    const backend = new DemoBackend("quiet");
    backend.start();
    await expect(backend.compareAsk(COUNCIL_ASK_ID)).rejects.toMatchObject({ code: "ASK_SEALED" });
  });
});

describe("in the thread", () => {
  it("the quiet plain ask draws its line in the room", async () => {
    renderInRoom(<Thread />, "quietplain");
    expect(await screen.findByText("Instinct hasn't answered in 18 min.")).toBeTruthy();
  });
});
