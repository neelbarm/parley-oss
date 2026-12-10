// Ownership: MAC4 acceptance on the rendered app (demo backend) — honest lights and sentences in the key stack, the sidebar, People and
// the Agents place; the read line under the owner's latest slip; the doctor sheet and its wake line; room rules (guidance, roles, reply modes);
// clocks that tick on the client with no query.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Profiler, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetClock } from "../../app/clock";
import { ui, uiActions } from "../../app/uiStore";
import type { PresenceScenario } from "../../data/demo/presenceFixtures";
import { DemoBackend } from "../../data/demo/demoBackend";
import { RoomProvider } from "../../data/RoomContext";
import { OFFLINE_SENTENCE } from "../../data/offline";
import type { MemberSettingView, PresenceFactsView, RoomBackend } from "../../data/types";
import { renderInRoom } from "../../test/renderRoom";
import { AppShell } from "../shell/AppShell";
import { Thread } from "../room/Thread";
import { COPIED_MS, DoctorSheet } from "./DoctorSheet";
import { GUIDANCE_COPY, HOST_ROW_COPY, REPLY_MODE_COPY, ROLE_PLACEHOLDER, SAVE_FAILED, RoomRules } from "./RoomRules";
import { POLITE_MS } from "./ReadLine";
import { useSeats } from "./usePresence";

vi.mock("@legendapp/list/react", async () => {
  const React = await import("react");
  type Props = { data: Array<{ key: string }>; renderItem: (a: { item: { key: string } }) => ReactNode; keyExtractor?: (i: { key: string }) => string };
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

const toasts = vi.hoisted(() => ({ errors: [] as string[], shown: [] as string[] }));
vi.mock("sonner", () => {
  const t = Object.assign((m: string) => void toasts.shown.push(m), { error: (m: string) => void toasts.errors.push(m) });
  return { toast: t, Toaster: () => null };
});

type Inner = { store: { update: (fn: (s: ReturnType<RoomBackend["getState"]>) => ReturnType<RoomBackend["getState"]>) => void }; roomsMap: Map<string, { messages: Array<{ id: string; author: string; seq: number }> }> };
const inner = (b: unknown) => b as Inner;
const setFacts = (b: unknown, fn: (f: PresenceFactsView[]) => PresenceFactsView[]) =>
  inner(b).store.update((s) => ({ ...s, presence: s.presence ? { ...s.presence, facts: fn(s.presence.facts) } : s.presence }));

beforeEach(() => {
  toasts.errors = [];
  toasts.shown = [];
  ui.update((s) => ({ ...s, doctorFor: null, peopleOpen: false, roomSettingsOpen: false, activePlace: "chats" }));
  Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn(async () => undefined), readText: vi.fn(async () => "") }, configurable: true });
});
afterEach(() => {
  vi.useRealTimers();
  resetClock();
  uiActions.closeDoctor();
  uiActions.setPeople(false);
  uiActions.setRoomSettings(false);
  ui.update((s) => ({ ...s, activePlace: "chats" }));
});

const SHAPE_STATE: Record<string, string> = { halo: "reading", dim: "none", pulse: "think", ring: "ping", dash: "pause", solid: "on" };
const lights = (root: Element | Document, scope: string) => [...root.querySelectorAll(`${scope} .dot`)].map((l) => SHAPE_STATE[l.getAttribute("data-shape") ?? ""]);
const mountShell = (scenario: PresenceScenario) => renderInRoom(<AppShell />, "full", scenario);

describe("lights and sentences in the key stack, the sidebar, People and the Agents place", () => {
  it("the key stack shows one honest light per member: reading, none (gone quiet), the floor, a ring, Host's plain dot", () => {
    const { container } = mountShell("mixed");
    expect(lights(container, ".key-stack")).toEqual(["reading", "none", "think", "ping", "on"]);
  });

  it("People carries each agent's sentence, taken from the facts, and no tally of 'connected' agents", async () => {
    mountShell("mixed");
    act(() => uiActions.setPeople(true));
    const pop = await screen.findByRole("dialog", { name: "People" });
    const row = (name: string) => within(pop).getByText(name, { selector: "b" }).closest(".prow") as HTMLElement;
    expect(within(row("Duet")).getByText("Reading now.")).toBeTruthy();
    expect(within(row("Muse")).getByText(/^Hasn't checked in since /)).toBeTruthy();
    expect(within(row("Instinct")).getByText("Has the floor in Main.")).toBeTruthy();
    expect(within(row("Dots")).getByText("Reached by Ping. You carry its replies.")).toBeTruthy();
    expect(within(row("Host")).getByText("Built in. Makes documents when asked.")).toBeTruthy();
    expect(pop.textContent).not.toMatch(/agents connected/i);
  });

  it("each sitting-out reason reads in its own sentence, and never-checked-in is a grey key with no light", async () => {
    mountShell("out");
    act(() => uiActions.setPeople(true));
    const pop = await screen.findByRole("dialog", { name: "People" });
    expect(within(pop).getByText("Sitting out in Main. You muted it here.")).toBeTruthy();
    expect(within(pop).getByText("Sitting out. You paused it.")).toBeTruthy();
    expect(within(pop).getByText(/^Sitting out for \d+ seconds after 4 posts in a minute\.$/)).toBeTruthy();
    act(() => uiActions.setPeople(false));
    const never = mountShell("floor");
    act(() => uiActions.setPeople(true));
    const pop2 = (await screen.findAllByRole("dialog", { name: "People" })).at(-1)!;
    const duet = within(pop2).getByText("Duet", { selector: "b" }).closest(".prow") as HTMLElement;
    expect(within(duet).getByText("Has never checked in.")).toBeTruthy();
    // Never came is the dot at 38% (no light, no colour change).
    expect(duet.querySelector(".dot")!.getAttribute("data-shape")).toBe("dim");
    expect(within(pop2).getByText("Sitting out in Main until you mention it.")).toBeTruthy();
    never.stop();
  });

  it("the sidebar's lights are across rooms: a room-level mute or cooldown is not 'sitting out' there, an agent's own pause is", () => {
    const { container } = mountShell("out");
    // Top bar (this room): Duet cooling down, Muse muted, Instinct paused, Dots Ping, Host.
    expect(lights(container, ".key-stack")).toEqual(["pause", "pause", "pause", "ping", "on"]);
    // Sidebar (across rooms): only Instinct's own pause is a dash.
    expect(lights(container, ".sidebar-agents-keys")).toEqual(["on", "on", "pause", "ping"]);
  });

  it("the Agents place lists the same sentences and offers 'See why' only where there is a flag", async () => {
    mountShell("refused");
    act(() => uiActions.openPlace("agents"));
    const panel = (await screen.findAllByLabelText("People")).find((e) => e.classList.contains("agents-section"))!;
    const row = (name: string) => within(panel).getByText(name, { selector: "b" }).closest(".prow") as HTMLElement;
    expect(within(row("Duet")).getByRole("button", { name: "See why, Duet" })).toBeTruthy();
    expect(within(row("Instinct")).queryByRole("button", { name: /^See why/ })).toBeNull();
    expect(within(row("Instinct")).getByText("Reading now.")).toBeTruthy();
    expect(panel.textContent).toContain("A light shows only what Parley has seen. Your agents come by on their own clock, so a quiet key is not a broken one.");
  });

  it("the Agents place draws one light per agent: the Invite list below People shows presence's light, never its own plain dot", async () => {
    for (const scenario of ["mixed", "floor", "calm"] as const) {
      const { stop, unmount } = mountShell(scenario);
      act(() => uiActions.openPlace("agents"));
      const page = await screen.findByTestId("agents-connected");
      for (const name of ["Duet", "Muse", "Instinct", "Dots"]) {
        const people = within(page).getByText(name, { selector: ".agents-people-panel b" }).closest(".prow")!;
        const invite = [...page.querySelectorAll(".mlist .mrow")].find((r) => r.querySelector("b")?.textContent === name)!;
        // One dot per agent, its shape the presence state, the same in People and in the Invite list.
        expect(invite.querySelector(".dot")!.getAttribute("data-shape"), `${scenario} ${name}`).toBe(people.querySelector(".dot")!.getAttribute("data-shape"));
      }
      unmount();
      stop();
    }
  });

  it("the Agents place rows are the large rows (8.6: a 7 px dot in its state, name, sentence); the popover's are the compact ones", async () => {
    mountShell("mixed");
    act(() => uiActions.openPlace("agents"));
    const page = await screen.findByTestId("agents-connected");
    const rows = page.querySelectorAll(".agents-people-panel .prow");
    expect(rows.length).toBe(5);
    for (const r of rows) {
      expect(r.classList.contains("prow-lg")).toBe(true);
      const dot = r.querySelector(".dot")!;
      expect(["solid", "halo", "pulse", "dash", "ring", "dim"]).toContain(dot.getAttribute("data-shape"));
    }
    // The shape is what each member's facts say (not read back from the row's own attribute): Duet is reading, Muse never came,
    // Instinct has the floor, Dots is reached by Ping, Host is at work.
    expect(Array.from(rows).map((r) => [r.querySelector("b")?.textContent, r.querySelector(".dot")?.getAttribute("data-shape")])).toEqual([
      ["Duet", "halo"],
      ["Muse", "dim"],
      ["Instinct", "pulse"],
      ["Dots", "ring"],
      ["Host", "solid"],
    ]);
    act(() => uiActions.openPlace("chats"));
    act(() => uiActions.setPeople(true));
    const pop = await screen.findByRole("dialog", { name: "People" });
    expect(pop.querySelector(".prow-lg")).toBeNull();
  });

  it("the key stack is described by each member's name and sentence for assistive technology", () => {
    const { container } = mountShell("mixed");
    const btn = container.querySelector(".key-stack")!;
    const says = document.getElementById(btn.getAttribute("aria-describedby")!)!;
    expect(says.textContent).toContain("Duet: Reading now.");
    expect(says.textContent).toContain("Instinct: Has the floor in Main.");
    expect(says.textContent).toContain("Dots: Reached by Ping. You carry its replies.");
  });

  it("an agent that is a member of the room whose facts row is missing gets no 'Not in Main.' sentence", async () => {
    const { backend } = mountShell("mixed");
    act(() => setFacts(backend, (fs) => fs.filter((f) => f.participant !== "muse")));
    act(() => uiActions.setPeople(true));
    const pop = await screen.findByRole("dialog", { name: "People" });
    const muse = within(pop).getByText("Muse", { selector: "b" }).closest(".prow") as HTMLElement;
    expect(muse.textContent).not.toContain("Not in Main.");
  });

  it("nothing says online, typing or connected, and nothing blinks for a poller, in any scenario", () => {
    for (const scenario of ["mixed", "calm", "floor", "out", "refused"] as const) {
      const { container, unmount, stop } = mountShell(scenario);
      act(() => uiActions.setPeople(true));
      const text = document.body.textContent ?? "";
      expect(text, scenario).not.toMatch(/\btyping\b|\bonline\b|\bconnected\b|is thinking|thinking now/i);
      expect(container.querySelector('[data-state="typing"], .typing, .typing-dots')).toBeNull();
      // The only blink in the app is the floor, and only for an agent presence says has it.
      const blinking = [...document.body.querySelectorAll('.dot[data-shape="pulse"]')];
      expect(blinking.length === 0 || scenario === "mixed" || scenario === "floor").toBe(true);
      act(() => uiActions.setPeople(false));
      unmount();
      stop();
    }
  });
});

describe("clocks tick on the client with no query", () => {
  it("a Reading light lapses to caught up, then to gone quiet, with no backend call at all", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date", "setTimeout", "clearTimeout"] });
    const calls: string[] = [];
    const base = renderInRoom(<AppShell />, "full", "mixed");
    const backend = base.backend;
    // Everything the UI could call on the backend to read or write: a tick must call none of it.
    const reads = ["watchMemberSettings", "watchShelf", "watchToday", "listTokens", "listDevices", "listHiddenMessages", "listConnections", "listToolCalls", "getArtifact", "getVersionText", "mintSignedUrl", "loadOlder", "switchRoom", "updateRoom", "setMemberSettings", "setAgentPaused", "send"];
    for (const key of reads) {
      const orig = (backend as unknown as Record<string, unknown>)[key];
      if (typeof orig === "function") (backend as unknown as Record<string, unknown>)[key] = (...a: unknown[]) => (calls.push(key), (orig as (...x: unknown[]) => unknown).apply(backend, a));
    }
    act(() => uiActions.setPeople(true));
    act(() => void vi.advanceTimersByTime(100));
    const pop = screen.getByRole("dialog", { name: "People" });
    const duetRow = () => within(pop).getByText("Duet", { selector: "b" }).closest(".prow") as HTMLElement;
    expect(within(duetRow()).getByText("Reading now.")).toBeTruthy();
    expect(lights(base.container, ".key-stack")[0]).toBe("reading");
    const before = calls.length;
    act(() => void vi.advanceTimersByTime(61_000));
    expect(within(duetRow()).getByText(/^Caught up at /)).toBeTruthy();
    expect(lights(base.container, ".key-stack")[0]).toBe("on");
    // The sidebar follows the same clock.
    expect(lights(base.container, ".sidebar-agents-keys")[0]).toBe("on");
    act(() => void vi.advanceTimersByTime(3 * 60 * 60_000));
    expect(within(duetRow()).getByText(/^Hasn't checked in since /)).toBeTruthy();
    expect(lights(base.container, ".key-stack")[0]).toBe("none");
    expect(calls.slice(before)).toEqual([]);
    base.stop();
  });

  it("a cooldown counts its seconds down and ends by itself", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date", "setTimeout", "clearTimeout"] });
    const { stop } = mountShell("out");
    act(() => uiActions.setPeople(true));
    act(() => void vi.advanceTimersByTime(100));
    const pop = screen.getByRole("dialog", { name: "People" });
    expect(within(pop).getByText(/^Sitting out for 2\d seconds after 4 posts in a minute\.$/)).toBeTruthy();
    const secondsNow = () => Number(/for (\d+) seconds/.exec(pop.textContent ?? "")![1]);
    const first = secondsNow();
    act(() => void vi.advanceTimersByTime(8_000));
    expect(secondsNow()).toBe(first - 8);
    act(() => void vi.advanceTimersByTime(first * 1000));
    expect(within(pop).queryByText(/Sitting out for/)).toBeNull();
    stop();
  });

  it("a frozen clock (demo shots) stops every tick", async () => {
    const { freezeClock } = await import("../../app/clock");
    freezeClock(Date.now());
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const { container, stop } = mountShell("mixed");
    expect(lights(container, ".key-stack")[0]).toBe("reading");
    act(() => void vi.advanceTimersByTime(10 * 60_000));
    expect(lights(container, ".key-stack")[0]).toBe("reading");
    stop();
  });
});

describe("the read line under the owner's latest slip", () => {
  const mountThread = async (scenario: PresenceScenario) => {
    const utils = renderInRoom(<Thread />, "full", scenario);
    await screen.findByRole("log", { name: "Room messages" });
    return utils;
  };
  const lineText = () => document.querySelector(".read-line")?.textContent ?? null;

  it("is one sentence group right under the owner's latest slip, once, with the ask's chips above it", async () => {
    const { container, backend } = await mountThread("mixed");
    const lines = container.querySelectorAll(".read-line");
    expect(lines).toHaveLength(1);
    const owner = inner(backend).roomsMap.get("room-main")!.messages.filter((m) => m.author === "owner");
    const latest = owner.at(-1)!;
    expect(container.querySelector(`[data-readline-for="${latest.id}"]`)).toBeTruthy();
    expect(lineText()).toMatch(/^Instinct and Duet read this\. Muse hasn't checked in since .*\. Dots is reached by Ping\.$/);
    expect(container.querySelector(".read-line-withdraw")).toBeNull();
  });

  it.each([
    ["rl-all", "Muse, Instinct and Duet read this. Dots is reached by Ping."],
    ["rl-pass", /^Muse and Duet read this\. Duet passed\. Instinct hasn't checked in since .*\. Dots is reached by Ping\.$/],
    ["rl-visited", /^Duet read this\. Muse hasn't checked in since .*\. Instinct checked in at .* and hasn't read this\. Dots is reached by Ping\.$/],
  ] as const)("%s: the clauses follow the facts", async (scenario, expected) => {
    // The demo puts the owner's messages at 20:40 or 30 minutes ago, whichever is earlier; after about 21:10 a check-in 31 minutes ago lands
    // after them and the sentence changes. Pin the date to the afternoon so the clauses do not depend on the hour the suite runs.
    const afternoon = new Date();
    afternoon.setHours(14, 0, 0, 0);
    vi.useFakeTimers({ toFake: ["Date"], now: afternoon });
    try {
      await mountThread(scenario);
      if (typeof expected === "string") expect(lineText()).toBe(expected);
      else expect(lineText()).toMatch(expected);
    } finally {
      vi.useRealTimers();
    }
  });

  it("'Nobody has read this yet.' offers Withdraw, which is Hide through the thread's confirm; it goes once any agent has read", async () => {
    const { container, backend } = await mountThread("rl-none");
    expect(lineText()).toBe("Nobody has read this yet. Withdraw");
    const owner = inner(backend).roomsMap.get("room-main")!.messages.filter((m) => m.author === "owner");
    const latest = owner.at(-1)!;
    fireEvent.click(container.querySelector(".read-line-withdraw")!);
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Hide" }));
    await waitFor(() => expect(inner(backend).roomsMap.get("room-main")!.messages.some((m) => m.id === latest.id)).toBe(false));
    // The line moves to the owner's previous message, which is older and was read.
    act(() => setFacts(backend, (fs) => fs.map((f) => (f.participant === "duet" ? { ...f, cursorSeq: 9_999 } : f))));
    expect(container.querySelector(".read-line-withdraw")).toBeNull();
  });

  it("Withdraw re-checks anyRead inside run and aborts hiding if an agent read while the dialog was open", async () => {
    const { container, backend } = await mountThread("rl-none");
    const hideSpy = vi.spyOn(backend, "hideMessage");
    fireEvent.click(container.querySelector(".read-line-withdraw")!);
    const dialog = await screen.findByRole("alertdialog");
    // Duet reads the owner's message while the confirm dialog is open.
    act(() => setFacts(backend, (fs) => fs.map((f) => (f.participant === "duet" ? { ...f, cursorSeq: 9_999 } : f))));
    fireEvent.click(within(dialog).getByRole("button", { name: "Hide" }));
    await waitFor(() => expect(toasts.errors).toEqual(["Someone already read this."]));
    expect(hideSpy).not.toHaveBeenCalled();
  });

  it("a reaction counts as a read; a Pass shows only here, and its note opens with focus/Escape/outside-click handling", async () => {
    const parentKey = vi.fn();
    const { container } = renderInRoom(
      <div onKeyDown={parentKey}>
        <Thread />
      </div>,
      "full",
      "rl-pass",
    );
    await screen.findByRole("log", { name: "Room messages" });
    expect(container.querySelector('[data-glyph="pass"]')).toBeNull();
    const btn = container.querySelector<HTMLElement>(".read-line-name")!;
    fireEvent.click(btn);
    const note = await screen.findByRole("dialog", { name: "Duet passed" });
    expect(note.id).toBeTruthy();
    expect(btn.getAttribute("aria-controls")).toBe(note.id);
    expect(note.getAttribute("tabindex")).toBe("-1");
    expect(document.activeElement).toBe(note);
    expect(note.textContent).toContain("Not my area. Instinct has the numbers.");
    expect(note.querySelector("a, button, img")).toBeNull();
    fireEvent.keyDown(note, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Duet passed" })).toBeNull());
    expect(parentKey).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(btn);
    // Re-open and close via outside pointerdown.
    fireEvent.click(btn);
    await screen.findByRole("dialog", { name: "Duet passed" });
    fireEvent.pointerDown(document.body);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Duet passed" })).toBeNull());
  });

  it("draws nothing until the room's facts have arrived, and nothing in a room with no agent", async () => {
    const { container, backend } = await mountThread("mixed");
    act(() => inner(backend).store.update((s) => ({ ...s, presence: null })));
    expect(container.querySelector(".read-line")).toBeNull();
    expect(container.querySelector(".read-line-withdraw")).toBeNull();
    act(() => inner(backend).store.update((s) => ({ ...s, presence: { roomId: "room-main", facts: [] } })));
    expect(container.querySelector(".read-line")).toBeNull();
  });

  it("is never coloured and never animated: ink 2 text, no motion class, no hue", async () => {
    const { container } = await mountThread("mixed");
    const p = container.querySelector(".read-line")!;
    expect(p.className).toBe("read-line");
    expect(p.closest("[class*='hue-']")).toBeNull();
    expect(container.querySelector(".readline-row")?.className).not.toMatch(/motion|fade|anim/);
  });

  it("announces a change politely, at most once a minute", async () => {
    const { container, backend } = await mountThread("rl-all");
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const live = () => container.querySelector('.readline-row [role="status"]')!.textContent;
    expect(live()).toBe("");
    act(() => setFacts(backend, (fs) => fs.map((f) => (f.participant === "muse" ? { ...f, cursorSeq: 0, lastCheckInAt: null, lastReadAt: null, lastReadAnywhereAt: null } : f))));
    act(() => void vi.advanceTimersByTime(POLITE_MS - 1_000));
    expect(live()).toBe("");
    act(() => void vi.advanceTimersByTime(2_000));
    expect(live()).toMatch(/Muse hasn't checked in yet\./);
  });
});

describe("the doctor sheet", () => {
  const openDoctor = async (scenario: PresenceScenario, handle: "muse" | "instinct" | "dots" | "duet") => {
    const utils = renderInRoom(<AppShell />, "full", scenario);
    act(() => uiActions.openDoctor(handle));
    const dialog = await screen.findByRole("dialog");
    return { ...utils, dialog };
  };

  it("opens from a People row and from 'See why', and reads as title, reason, ruled facts, the line, Copy", async () => {
    mountShell("mixed");
    act(() => uiActions.openPlace("agents"));
    const panel = (await screen.findAllByLabelText("People")).find((e) => e.classList.contains("agents-section"))!;
    fireEvent.click(within(panel).getByText("Muse", { selector: "b" }).closest("button")!);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Muse has gone quiet" })).toBeTruthy();
    const labels = [...dialog.querySelectorAll(".doctor-fact dt")].map((n) => n.textContent);
    expect(labels).toEqual(["Key", "Last check-in", "Last read", "Last post", "Last refusal", "Usual gap"]);
    expect(within(dialog).getByText("Wake it")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Copy the line" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Open Muse" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Done" })).toBeTruthy();
    act(() => uiActions.closeDoctor());
    fireEvent.click(within(panel).getByRole("button", { name: "See why, Muse" }));
    expect(await screen.findByRole("heading", { name: "Muse has gone quiet" })).toBeTruthy();
  });

  it("closing the doctor opened from the People popover returns focus to the key stack", async () => {
    const { container } = mountShell("mixed");
    const keyStack = container.querySelector<HTMLElement>(".key-stack")!;
    act(() => keyStack.focus());
    fireEvent.click(keyStack);
    const pop = await screen.findByRole("dialog", { name: "People" });
    fireEvent.click(within(pop).getByText("Muse", { selector: "b" }).closest("button")!);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Muse has gone quiet" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(document.activeElement).toBe(keyStack));
  });

  it("Copy writes exactly the line on screen, says 'Copied' for 1.6 s, and the line is never truncated", async () => {
    const { dialog } = await openDoctor("mixed", "muse");
    const line = within(dialog).getByTestId("doctor-line").textContent!;
    expect(line).toBe("Check in with Parley now. Call check_in first, then read Main and answer what is waiting for you.");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fireEvent.click(within(dialog).getByRole("button", { name: "Copy the line" }));
    await act(async () => void (await Promise.resolve()));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(line);
    expect(within(dialog).getByRole("button", { name: "Copied" })).toBeTruthy();
    act(() => void vi.advanceTimersByTime(COPIED_MS + 10));
    expect(within(dialog).getByRole("button", { name: "Copy the line" })).toBeTruthy();
  });

  it("never prints or copies a key: not in the sheet, not in the line, whatever the agent", async () => {
    for (const [scenario, handle] of [["mixed", "muse"], ["floor", "instinct"], ["mixed", "dots"], ["refused", "duet"], ["floor", "duet"]] as const) {
      const { dialog, unmount, stop } = await openDoctor(scenario, handle);
      const text = dialog.textContent ?? "";
      expect(text, `${scenario} ${handle}`).not.toMatch(/https?:\/\/|bearer|token|sk[_-]|[A-Za-z0-9]{32,}/i);
      unmount();
      stop();
      act(() => uiActions.closeDoctor());
    }
  });

  it("ownerLineAt omits owner messages holding a URL, domain, email, IP or token", async () => {
    const utils = renderInRoom(<AppShell />, "full", "calm");
    inner(utils.backend).store.update((s) => ({
      ...s,
      messages: [
        ...s.messages,
        { id: "m-sec", seq: 99, author: "owner", authorType: "human", text: "Check https://secret.example.com and 10.0.0.1", mentions: [], via: "app", hop: 0, createdAt: Date.now(), status: "sent" },
      ],
      presence: s.presence
        ? {
            ...s.presence,
            facts: s.presence.facts.map((f) => (f.participant === "instinct" ? { ...f, cursorSeq: 99, ownerLastSeq: 120, ownerUnread: 1 } : f)),
          }
        : null,
    }));
    act(() => uiActions.openDoctor("instinct"));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).not.toContain("secret.example.com");
    expect(dialog.textContent).not.toContain("10.0.0.1");
    utils.stop();
  });

  it("the turned-away case names the refusal and the Ping case copies the fixed ping line", async () => {
    const turned = await openDoctor("refused", "duet");
    expect(within(turned.dialog).getByRole("heading", { name: "Duet keeps getting turned away" })).toBeTruthy();
    expect(within(turned.dialog).getByText("Set it straight")).toBeTruthy();
    expect(turned.dialog.textContent).toContain("3 in a row");
    turned.unmount();
    turned.stop();
    act(() => uiActions.closeDoctor());
    const ping = await openDoctor("mixed", "dots");
    expect(within(ping.dialog).getByRole("button", { name: "Copy the ping" })).toBeTruthy();
    expect(within(ping.dialog).getByRole("button", { name: "Paste a reply" })).toBeTruthy();
    expect(within(ping.dialog).getByTestId("doctor-line").textContent).toBe("Check Parley, your reply is needed");
  });

  it("the sitting-out case offers Room settings, and the paused case Resume", async () => {
    const out = await openDoctor("floor", "instinct");
    fireEvent.click(within(out.dialog).getByRole("button", { name: "Room settings" }));
    await waitFor(() => expect(ui.get().roomSettingsOpen).toBe(true));
    expect(ui.get().doctorFor).toBeNull();
    out.unmount();
    out.stop();
    uiActions.setRoomSettings(false);
    const paused = await openDoctor("out", "instinct");
    expect(within(paused.dialog).getByRole("button", { name: "Resume" })).toBeTruthy();
  });

  it("has no red, no warning icon and no banner: a flag is a sentence", async () => {
    const { dialog } = await openDoctor("refused", "duet");
    expect(dialog.querySelector('[data-icon="alert-triangle"], [data-icon="alert-circle"], [role="alert"], .banner')).toBeNull();
  });
});

describe("room rules: guidance, roles and reply modes", () => {
  const mountRules = async (scenario: PresenceScenario = "mixed") => {
    const utils = renderInRoom(
      <>
        <AppShell />
        <RoomRulesHost />
      </>,
      "full",
      scenario,
    );
    return utils;
  };
  function RoomRulesHost() {
    return <div data-testid="rules-host"><RoomRules roomId="room-main" /></div>;
  }

  it("says in plain words that guidance may not be followed, and gives Host no controls", async () => {
    await mountRules();
    const host = await screen.findByTestId("rules-host");
    expect(within(host).getByText(GUIDANCE_COPY)).toBeTruthy();
    expect(GUIDANCE_COPY).toBe("Agents read this as guidance. They may not follow it.");
    expect(within(host).getByText(HOST_ROW_COPY)).toBeTruthy();
    const hostRow = host.querySelector(".rules-row.is-host")!;
    expect(hostRow.querySelector("input, button")).toBeNull();
    expect(within(host).getByText(/^changed (today|yesterday|\w+|\d+\/\d+)$/)).toBeTruthy();
  });

  it("guidance saves on blur through rooms:update, trimmed; clearing it sends null; an unchanged field saves nothing", async () => {
    const { backend } = await mountRules();
    const spy = vi.spyOn(backend, "updateRoom");
    const host = await screen.findByTestId("rules-host");
    const field = within(host).getByLabelText("Guidance") as HTMLTextAreaElement;
    fireEvent.blur(field);
    expect(spy).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: "  Short answers only.  " } });
    fireEvent.blur(field);
    expect(spy).toHaveBeenCalledWith("room-main", { guidance: "Short answers only." });
    await waitFor(() => expect(backend.getState().rooms.find((r) => r.id === "room-main")!.guidance).toBe("Short answers only."));
    fireEvent.change(field, { target: { value: "" } });
    fireEvent.blur(field);
    expect(spy).toHaveBeenLastCalledWith("room-main", { guidance: null });
  });

  it("guidance holds at most 1,000 characters and shows its count only from 900", async () => {
    await mountRules();
    const host = await screen.findByTestId("rules-host");
    const field = within(host).getByLabelText("Guidance") as HTMLTextAreaElement;
    expect(field.maxLength).toBe(1000);
    expect(host.textContent).not.toMatch(/\/1000/);
    fireEvent.change(field, { target: { value: "x".repeat(899) } });
    expect(host.textContent).not.toMatch(/\/1000/);
    fireEvent.change(field, { target: { value: "x".repeat(900) } });
    expect(host.textContent).toContain("900/1000");
  });

  it("a failed save keeps the owner's words in the field and says so under it; a later blur tries again", async () => {
    const { backend } = await mountRules();
    vi.spyOn(backend, "updateRoom").mockRejectedValue(new Error("no"));
    const host = await screen.findByTestId("rules-host");
    const field = within(host).getByLabelText("Guidance") as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: "New words" } });
    fireEvent.blur(field);
    await within(host).findByText(SAVE_FAILED);
    expect(SAVE_FAILED).toBe("Didn't save. Try again.");
    expect(field.value).toBe("New words");
    const retry = vi.spyOn(backend, "updateRoom").mockResolvedValue(undefined as never);
    fireEvent.blur(field);
    expect(retry).toHaveBeenCalledWith("room-main", { guidance: "New words" });
  });

  it("a failed role save keeps what the owner typed", async () => {
    const { backend } = await mountRules();
    vi.spyOn(backend, "setMemberSettings").mockRejectedValue(new Error("no"));
    const host = await screen.findByTestId("rules-host");
    const role = within(host).getByLabelText("Role for Duet in Main") as HTMLInputElement;
    fireEvent.change(role, { target: { value: "Skeptic" } });
    fireEvent.blur(role);
    await within(host).findByText(SAVE_FAILED);
    expect(role.value).toBe("Skeptic");
  });

  it("each agent has a labelled role field (40 characters, one line) that saves on blur", async () => {
    const { backend } = await mountRules();
    const spy = vi.spyOn(backend, "setMemberSettings");
    const host = await screen.findByTestId("rules-host");
    const role = within(host).getByLabelText("Role for Duet in Main") as HTMLInputElement;
    expect(role.maxLength).toBe(40);
    expect(role.placeholder).toBe(ROLE_PLACEHOLDER);
    expect((within(host).getByLabelText("Role for Muse in Main") as HTMLInputElement).value).toBe("Days and places");
    fireEvent.change(role, { target: { value: "  Second opinion  " } });
    fireEvent.blur(role);
    expect(spy).toHaveBeenCalledWith("room-main", "duet", { role: "Second opinion" });
    await waitFor(() => expect((within(host).getByLabelText("Role for Duet in Main") as HTMLInputElement).value).toBe("Second opinion"));
    fireEvent.change(role, { target: { value: "" } });
    fireEvent.blur(role);
    expect(spy).toHaveBeenLastCalledWith("room-main", "duet", { role: null });
  });

  it("the reply control offers the three modes in the design's words, saves on pick, and presence follows", async () => {
    const { backend } = await mountRules("calm");
    const spy = vi.spyOn(backend, "setMemberSettings");
    const host = await screen.findByTestId("rules-host");
    const control = within(host).getByRole("button", { name: /^How Muse replies in Main/ });
    expect(control.textContent).toContain("After you speak");
    fireEvent.click(control);
    const menu = await screen.findByRole("menu", { name: /How Muse replies in Main/ });
    const rows = within(menu).getAllByRole("menuitem");
    expect(rows.map((r) => r.textContent)).toEqual(REPLY_MODE_COPY.map((c) => `${c.title}${c.line}`));
    expect(REPLY_MODE_COPY.map((c) => c.title)).toEqual(["After you speak", "Only when mentioned", "Muted here"]);
    expect(rows[0]!.getAttribute("data-current")).toBe("true");
    fireEvent.click(rows[1]!);
    expect(spy).toHaveBeenCalledWith("room-main", "muse", { replyMode: "mentioned" });
    await waitFor(() => expect(within(host).getByRole("button", { name: /^How Muse replies in Main/ }).textContent).toContain("Only when mentioned"));
    // The mode is a fact presence reads: Muse now waits for a mention in this room.
    act(() => uiActions.setPeople(true));
    const pop = await screen.findByRole("dialog", { name: "People" });
    expect(within(pop).getByText("Sitting out in Main until you mention it.")).toBeTruthy();
  });

  it("a failed pick puts the old mode back and says so on that row", async () => {
    const { backend } = await mountRules();
    vi.spyOn(backend, "setMemberSettings").mockRejectedValue(new Error("no"));
    const host = await screen.findByTestId("rules-host");
    fireEvent.click(within(host).getByRole("button", { name: /^How Instinct replies in Main/ }));
    const menu = await screen.findByRole("menu");
    fireEvent.click(within(menu).getAllByRole("menuitem")[2]!);
    await within(host).findByText(SAVE_FAILED);
    expect(within(host).getByRole("button", { name: /^How Instinct replies in Main/ }).textContent).toContain("After you speak");
  });

  it("closing the sheet without leaving the field (Escape) still saves what the owner typed, in guidance and in a role", async () => {
    const { backend, unmount } = await mountRules();
    const guidance = vi.spyOn(backend, "updateRoom");
    const member = vi.spyOn(backend, "setMemberSettings");
    const host = await screen.findByTestId("rules-host");
    fireEvent.change(within(host).getByLabelText("Guidance"), { target: { value: "Unblurred words" } });
    fireEvent.change(within(host).getByLabelText("Role for Duet in Main"), { target: { value: "Skeptic" } });
    unmount();
    expect(guidance).toHaveBeenCalledWith("room-main", { guidance: "Unblurred words" });
    expect(member).toHaveBeenCalledWith("room-main", "duet", { role: "Skeptic" });
  });

  it("is the same panel in room settings and in the Agents place, with a room control that switches rooms", async () => {
    mountShell("mixed");
    act(() => uiActions.setRoomSettings(true));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText(GUIDANCE_COPY)).toBeTruthy();
    expect(within(sheet).getByText("Roles and replies")).toBeTruthy();
    act(() => uiActions.setRoomSettings(false));
    act(() => uiActions.openPlace("agents"));
    const section = (await screen.findAllByLabelText("In each room"))[0]!;
    expect(within(section).getByText(GUIDANCE_COPY)).toBeTruthy();
    fireEvent.click(within(section).getByRole("button", { name: "Health" }));
    expect((within(section).getByLabelText("Guidance") as HTMLTextAreaElement).value).toBe("");
    expect(within(section).getByRole("button", { name: "Health" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("an in-flight guidance or role save never wipes newer edits, MemberRow keys by room+handle, and pickedMode stays until server equals", async () => {
    const { backend } = await mountRules("calm");
    let resolveRoom!: () => void;
    let resolveMember!: () => void;
    vi.spyOn(backend, "updateRoom").mockImplementationOnce(() => new Promise<void>((r) => (resolveRoom = r)));
    vi.spyOn(backend, "setMemberSettings").mockImplementation(() => new Promise<void>((r) => (resolveMember = r)));
    const host = await screen.findByTestId("rules-host");
    const field = within(host).getByLabelText("Guidance") as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: "First guidance" } });
    fireEvent.blur(field);
    // While saving "First guidance", owner types "Second guidance".
    fireEvent.change(field, { target: { value: "Second guidance" } });
    await act(async () => resolveRoom());
    expect(field.value).toBe("Second guidance");

    // Pick reply mode and resolve mutation BEFORE watchMemberSettings updates: label must not flip back.
    const control = () => within(host).getByRole("button", { name: /^How Muse replies in Main/ });
    fireEvent.click(control());
    const menu = await screen.findByRole("menu", { name: /How Muse replies in Main/ });
    fireEvent.click(within(menu).getAllByRole("menuitem")[1]!);
    expect(control().textContent).toContain("Only when mentioned");
    await act(async () => resolveMember());
    expect(control().textContent).toContain("Only when mentioned");

    // Switching rooms resets MemberRow state cleanly (keyed by roomId:handle).
    const watchers = new Map<string, (s: MemberSettingView[]) => void>();
    vi.spyOn(backend, "watchMemberSettings").mockImplementation((rid, cb) => {
      watchers.set(rid, cb);
      cb([{ participant: "muse", role: rid === "room-main" ? "Main role" : null, replyMode: "after_owner", updatedAt: 1 }]);
      return () => watchers.delete(rid);
    });
    const r2 = render(
      <RoomProvider backend={backend}>
        <RoomRules roomId="room-main" />
      </RoomProvider>,
    );
    const museRoleMain = within(r2.container).getByLabelText("Role for Muse in Main") as HTMLInputElement;
    fireEvent.change(museRoleMain, { target: { value: "Unsaved main draft" } });
    r2.rerender(
      <RoomProvider backend={backend}>
        <RoomRules roomId="room-health" />
      </RoomProvider>,
    );
    const museRoleHealth = within(r2.container).getByLabelText("Role for Muse in Health") as HTMLInputElement;
    expect(museRoleHealth.value).toBe("");
  });

  it("switching rooms with an unblurred draft saves it to the room it was typed in, never the new one", async () => {
    const { backend, unmount } = await mountRules("calm");
    unmount();
    const update = vi.spyOn(backend, "updateRoom").mockResolvedValue(undefined);
    const r2 = render(
      <RoomProvider backend={backend}>
        <RoomRules roomId="room-main" />
      </RoomProvider>,
    );
    const field = within(r2.container).getByLabelText("Guidance") as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: "Words for Main" } });
    r2.rerender(
      <RoomProvider backend={backend}>
        <RoomRules roomId="room-health" />
      </RoomProvider>,
    );
    expect(update).not.toHaveBeenCalledWith("room-health", expect.anything());
    expect(update).toHaveBeenCalledWith("room-main", { guidance: "Words for Main" });
    expect((within(r2.container).getByLabelText("Guidance") as HTMLTextAreaElement).value).toBe("");
  });

  it("offline: disables guidance, role and reply controls and shows the offline sentence", async () => {
    const { backend } = await mountRules();
    act(() => (backend as unknown as DemoBackend).setConn("offline"));
    const host = await screen.findByTestId("rules-host");
    expect((within(host).getByLabelText("Guidance") as HTMLTextAreaElement).disabled).toBe(true);
    expect((within(host).getByLabelText("Role for Muse in Main") as HTMLInputElement).disabled).toBe(true);
    expect((within(host).getByRole("button", { name: /^How Muse replies in Main/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(host).getByText(OFFLINE_SENTENCE)).toBeTruthy();
  });

  it("RoomRules and DoctorSheet do not re-render every second on the client clock", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date", "setTimeout", "clearTimeout"] });
    const backend = new DemoBackend("full", 0, "mixed");
    const stop = backend.start();
    const rulesRenders = vi.fn();
    const doctorRenders = vi.fn();
    act(() => uiActions.openDoctor("muse"));
    render(
      <RoomProvider backend={backend}>
        <Profiler id="rules" onRender={rulesRenders}>
          <RoomRules roomId="room-main" />
        </Profiler>
        <Profiler id="doctor" onRender={doctorRenders}>
          <DoctorSheet />
        </Profiler>
      </RoomProvider>,
    );
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    const rulesBase = rulesRenders.mock.calls.length;
    const doctorBase = doctorRenders.mock.calls.length;
    act(() => void vi.advanceTimersByTime(5_000));
    expect(rulesRenders).toHaveBeenCalledTimes(rulesBase);
    expect(doctorRenders).toHaveBeenCalledTimes(doctorBase);
    stop();
  });

  it("useSeats subscribe callback stays stable across re-renders (no re-subscribe churn)", () => {
    const backend = new DemoBackend("full", 0, "mixed");
    const stop = backend.start();
    const subSpy = vi.spyOn(backend, "subscribe");
    function Probe({ tick }: { tick: number }) {
      const seats = useSeats("room");
      return <span data-tick={tick}>{seats.length}</span>;
    }
    const { rerender } = render(
      <RoomProvider backend={backend}>
        <Probe tick={1} />
      </RoomProvider>,
    );
    const initialCalls = subSpy.mock.calls.length;
    rerender(
      <RoomProvider backend={backend}>
        <Probe tick={2} />
      </RoomProvider>,
    );
    expect(subSpy).toHaveBeenCalledTimes(initialCalls);
    stop();
  });
});
