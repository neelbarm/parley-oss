// Ownership: tests for Agents → This Mac (TR2) and the queued sentence: each state's sentence, the setup order (pick the program,
// mark this Mac, switch on), the cap bounded by the server's ceiling, and words that never claim a runner is online.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Tooltip } from "@base-ui/react/tooltip";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DemoBackend } from "../../data/demo/demoBackend";
import { DemoRunner, RUNNER_SCENES, type RunnerScene } from "../../data/demo/demoRunner";
import { RoomProvider } from "../../data/RoomContext";
import type { RunnerStatusView } from "../../data/runner/types";
import { runnerLocalActions } from "./runnerLocal";
import { rowSentence, rowState, type RowFacts } from "./runnerWords";
import { ThisMacSection } from "./ThisMacSection";
import { queueSentenceFor } from "./useRunner";

const NOW = 1_800_000_000_000;

function mount(scene: RunnerScene) {
  const backend = new DemoBackend("full", 0, null);
  const runner = new DemoRunner(scene, Date.now());
  Object.assign(backend, { runner, runnerNative: runner.nativeRunner });
  const stop = backend.start();
  const utils = render(
    <Tooltip.Provider>
      <RoomProvider backend={backend}>
        <ThisMacSection />
      </RoomProvider>
    </Tooltip.Provider>,
  );
  return { ...utils, backend, runner, stop };
}

beforeEach(() => runnerLocalActions.reset());
afterEach(() => cleanup());

function status(p: Partial<RunnerStatusView> = {}): RunnerStatusView {
  return {
    enabled: true,
    paused: false,
    dailyCap: 30,
    dailyCapCeiling: 60,
    deviceMarked: true,
    thisDevice: true,
    seats: [{ participant: "duet", cli: "claude", runsToday: 7 }],
    runnerSeenAt: NOW - 60_000,
    seenRecentlyMs: 11 * 60_000,
    resetsAt: NOW + 3_600_000,
    queued: 0,
    claimed: 0,
    ...p,
  };
}

const facts = (p: Partial<RowFacts> = {}, s: Partial<RunnerStatusView> = {}): RowFacts => ({
  participant: "duet",
  status: status(s),
  entry: { runner: "claude", path: "/x/claude", confirmedAt: 1, program: "ok", running: false },
  native: true,
  running: false,
  lastRun: null,
  now: NOW,
  ...p,
});

describe("This Mac words", () => {
  it("gives one sentence per state and none says online", () => {
    const cases: Array<[RowFacts, string]> = [
      [facts({ entry: null }), "setup"],
      [facts({ entry: { runner: "claude", path: "/x", confirmedAt: 1, program: "missing", running: false } }), "moved"],
      [facts({}, { deviceMarked: false, thisDevice: false }), "nodevice"],
      [facts({}, { thisDevice: false }), "othermac"],
      [facts({}, { enabled: false }), "off"],
      [facts({}, { paused: true, queued: 2 }), "paused"],
      [facts({}, { seats: [{ participant: "duet", cli: "claude", runsToday: 30 }] }), "cap"],
      [facts({ running: true }), "running"],
      [facts({}, { runnerSeenAt: NOW - 3 * 3_600_000, queued: 1 }), "unseen"],
      [facts({ lastRun: { at: NOW - 60_000, participant: "duet", ok: true, code: null } }), "on"],
      [facts({ entry: { runner: "claude", path: "/x", confirmedAt: 1, program: "version", version: "2.1.310", running: false } }), "version"],
      [facts({ stopped: { code: "TOOL_USE", at: NOW - 1000 } }), "stopped"],
      [facts({ heldStopped: true }), "stopped"],
    ];
    for (const [f, state] of cases) {
      expect(rowState(f)).toBe(state);
      const s = rowSentence(f);
      expect(s.length).toBeGreaterThan(10);
      expect(s).not.toMatch(/online/i);
    }
    expect(rowSentence(facts({}, { seats: [{ participant: "duet", cli: "claude", runsToday: 30 }] }))).toBe("Duet's runner has used its 30 runs today. They come back at midnight.");
    expect(rowSentence(facts({}, { paused: true, queued: 2 }))).toBe("Paused. Turns wait until you resume runners. 2 waiting.");
    expect(rowSentence(facts({ entry: { runner: "claude", path: "/x", confirmedAt: 1, program: "version", version: "2.1.310", running: false } }))).toBe(
      "Claude Code changed to 2.1.310. Parley needs to re-check it before Duet can run.",
    );
    expect(rowSentence(facts({ stopped: { code: "INIT_CHECK", at: NOW } }))).toBe("Runner stopped: Claude Code started with tools or settings it should not have.");
    expect(rowSentence(facts({ stopped: { code: "VERSION", at: NOW, version: "2.1.400" } }))).toBe(
      "Runner stopped: Claude Code changed to 2.1.400. Parley needs to re-check it before Duet can run.",
    );
    expect(rowSentence(facts({ stopped: { code: "NOT_SIGNED_IN", at: NOW } }))).toBe("Runner stopped: Claude Code is not signed in. Sign in to Claude Code, then resume.");
  });

  it("the queued sentence comes from core, with this client's time words", () => {
    expect(queueSentenceFor(status({ runnerSeenAt: NOW - 3 * 3_600_000 }), "duet", NOW)).toMatch(/^Queued for your Mac\. It was last awake at /);
    expect(queueSentenceFor(status({ runnerSeenAt: NOW - 60_000 }), "duet", NOW)).toMatch(/^Queued for your Mac\. It was last seen at /);
    expect(queueSentenceFor(status({ runnerSeenAt: null }), "duet", NOW)).toBe("Queued for your Mac. It has not been seen yet.");
    expect(queueSentenceFor(status({ paused: true }), "duet", NOW)).toBe("Runners are paused. It waits until you resume them.");
    expect(queueSentenceFor(status({ deviceMarked: false }), "duet", NOW)).toMatch(/^No Mac is set to run this/);
    for (const s of [status(), status({ paused: true }), status({ runnerSeenAt: null })]) expect(queueSentenceFor(s, "duet", NOW)).not.toMatch(/online/i);
  });
});

describe("This Mac panel", () => {
  it("renders every demo state without claiming online, a token or an environment value", async () => {
    for (const scene of RUNNER_SCENES) {
      const { container, stop } = mount(scene);
      await screen.findByTestId("this-mac");
      const text = container.textContent ?? "";
      expect(text).not.toMatch(/online/i);
      expect(text).not.toMatch(/token|api[_ ]key|PATH=|HOME=/i);
      stop();
      cleanup();
    }
  });

  it("first run: pick the program (confirmed natively), then mark this Mac, then switch on", async () => {
    const { runner, stop } = mount("setup");
    const pick = vi.spyOn(runner.nativeRunner, "pickBinary");
    const mark = vi.spyOn(runner, "markThisDevice");
    const enable = vi.spyOn(runner, "setEnabled");
    const panel = await screen.findByTestId("this-mac");
    expect(within(panel).getByTestId("runner-sentence").textContent).toMatch(/Pick the program to set it up/);
    // The switch cannot be turned on before the program is set up and this Mac is the runner.
    expect(within(panel).getByRole("switch", { name: "Duet's runner" }).getAttribute("data-disabled")).not.toBeNull();
    await act(async () => fireEvent.click(within(panel).getByRole("button", { name: "Choose the program…" })));
    expect(pick).toHaveBeenCalledWith("claude");
    await within(panel).findByText("/Users/you/.local/share/claude/versions/2.1.296");
    await act(async () => fireEvent.click(within(panel).getByRole("button", { name: "Mark this Mac as the runner" })));
    expect(mark).toHaveBeenCalled();
    await waitFor(() => expect(within(panel).getByRole("switch", { name: "Duet's runner" }).getAttribute("data-disabled")).toBeNull());
    await act(async () => fireEvent.click(within(panel).getByRole("switch", { name: "Duet's runner" })));
    expect(enable).toHaveBeenCalledWith(true);
    stop();
  });

  it("bounds the daily cap by the server's ceiling and pauses all runners", async () => {
    const { runner, stop } = mount("on");
    const cap = vi.spyOn(runner, "setDailyCap");
    const pause = vi.spyOn(runner, "setPaused");
    const panel = await screen.findByTestId("this-mac");
    await act(async () => fireEvent.click(within(panel).getByRole("button", { name: "More runs a day" })));
    expect(cap).toHaveBeenLastCalledWith(31);
    for (let i = 0; i < 40; i++) await runner.setDailyCap(Math.min(60, 31 + i));
    await waitFor(() => expect((within(panel).getByRole("button", { name: "More runs a day" }) as HTMLButtonElement).disabled).toBe(true));
    await act(async () => fireEvent.click(within(panel).getByRole("switch", { name: "Pause runners" })));
    expect(pause).toHaveBeenCalledWith(true);
    stop();
  });

  it("the keep-awake switch is this Mac's own preference", async () => {
    const { stop } = mount("on");
    const panel = await screen.findByTestId("this-mac");
    await act(async () => fireEvent.click(within(panel).getByRole("switch", { name: "Keep this Mac awake while a turn runs" })));
    expect(window.localStorage.getItem("parley.runner.keepAwake")).toBe("1");
    stop();
  });

  it("a stopped runner says why and resumes only through Rust's native confirm", async () => {
    const { runner, stop } = mount("stopped");
    const resume = vi.spyOn(runner.nativeRunner, "resume");
    const panel = await screen.findByTestId("this-mac");
    expect(within(panel).getByTestId("runner-sentence").textContent).toBe("Runner stopped: Claude Code started with tools or settings it should not have.");
    await act(async () => fireEvent.click(within(panel).getByRole("button", { name: "Resume runner" })));
    expect(resume).toHaveBeenCalled();
    await waitFor(() => expect(within(panel).getByTestId("runner-sentence").textContent).not.toMatch(/stopped/));
    stop();
  });

  it("a Claude Code version Parley has not checked says so", async () => {
    const { stop } = mount("version");
    await screen.findByTestId("this-mac");
    expect(screen.getByTestId("runner-sentence").textContent).toBe("Claude Code changed to 2.1.310. Parley needs to re-check it before Duet can run.");
    stop();
  });

  it("taking the runner from another Mac asks first", async () => {
    const { runner, stop } = mount("othermac");
    const mark = vi.spyOn(runner, "markThisDevice");
    const panel = await screen.findByTestId("this-mac");
    await act(async () => fireEvent.click(within(panel).getByRole("button", { name: "Make this Mac the runner" })));
    expect(mark).not.toHaveBeenCalled();
    expect(panel.textContent).toMatch(/A turn running on the other Mac now is lost/);
    await act(async () => fireEvent.click(within(panel).getByRole("button", { name: "Move it here" })));
    expect(mark).toHaveBeenCalled();
    stop();
  });

  it("a moved program asks to pick again and shows no path facts", async () => {
    const { container, stop } = mount("moved");
    await screen.findByTestId("this-mac");
    expect(screen.getByTestId("runner-sentence").textContent).toMatch(/has moved, maybe after an update/);
    expect(container.querySelector(".runner-path")).toBeNull();
    stop();
  });
});

describe("the queued sentence where a ticket waits on the Mac", () => {
  it("shows under the waiting sentence when the runner serves the seat, and not when it is off", async () => {
    const { WaitLine } = await import("../tasks/Board");
    const w = { ticket: { participant: "duet", stepId: null }, stage: 1 as const, name: "Duet", pingOnly: false, sentence: "Waiting on Duet since 9:16." };
    const acts = { busy: false } as unknown as Parameters<typeof WaitLine>[0]["acts"];
    for (const [scene, shown] of [["unseen", true], ["paused", true], ["off", false]] as const) {
      const backend = new DemoBackend("full", 0, null);
      const runner = new DemoRunner(scene, Date.now());
      Object.assign(backend, { runner, runnerNative: runner.nativeRunner });
      const stop = backend.start();
      render(
        <Tooltip.Provider>
          <RoomProvider backend={backend}>
            <WaitLine w={w as unknown as Parameters<typeof WaitLine>[0]["w"]} acts={acts} members={["duet"]} />
          </RoomProvider>
        </Tooltip.Provider>,
      );
      const line = screen.queryByTestId("runner-queued");
      if (shown) {
        expect(line?.textContent).toMatch(scene === "paused" ? /^Runners are paused/ : /^Queued for your Mac\. It was last awake at /);
        expect(line?.textContent).not.toMatch(/online/i);
      } else expect(line).toBeNull();
      stop();
      cleanup();
    }
  });
});
