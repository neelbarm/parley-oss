// Ownership: Mac wave 1 review fixes for MAC3 places — Today reads less and reloads less (25), Playground re-queries
// only changed rooms, survives a failing room and gates thumbnails (26), the viewer follows another room's object (27),
// place shortcuts never fire behind a sheet and work on AZERTY (28), Reduce Motion keeps a 120 ms fade and the leaving
// place is inert (29), and the narrow sidebar leaves the tab order (30).
import { getFunctionName } from "convex/server";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runCommand } from "../../app/useHotkeys";
import { ui, uiActions } from "../../app/uiStore";
import { LiveBackend } from "../../data/live/liveBackend";
import { RoomProvider } from "../../data/RoomContext";
import type { RoomState, RoomSummary } from "../../data/types";
import { renderInRoom } from "../../test/renderRoom";
import { ArtifactPane } from "../artifacts/ArtifactPane";
import { PlaygroundPlace } from "../playground/PlaygroundPlace";
import { TodayProvider, useTodayData } from "../today/useTodayData";
import { AppShell, PlaceStage } from "./AppShell";

const motionMock = vi.hoisted(() => ({ reduce: false }));
vi.mock("motion/react", async (orig) => {
  const actual = await orig<typeof import("motion/react")>();
  return { ...actual, useReducedMotion: () => motionMock.reduce };
});

vi.mock("../../platform/native", async (orig) => {
  const actual = await orig<typeof import("../../platform/native")>();
  return {
    ...actual,
    isTauri: false,
    setDockBadge: vi.fn(async () => undefined),
    notify: vi.fn(async () => undefined),
    onAttentionChange: vi.fn((cb: (attentive: boolean) => void) => {
      cb(true);
      return () => undefined;
    }),
    onNativeMenu: vi.fn(() => () => undefined),
    setPendingSends: vi.fn(async () => undefined),
  };
});

vi.mock("sonner", () => {
  const toast = Object.assign(() => undefined, { error: () => undefined });
  return { toast, Toaster: () => null };
});

afterEach(() => {
  motionMock.reduce = false;
  uiActions.closeSettings();
  uiActions.openPlace("chats");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------- a live backend over a fake Convex client

type Call = { name: string; args: Record<string, unknown> };
const room = (id: string, slug: string, name: string, last: RoomSummary["lastMessage"] = null): RoomSummary => ({
  id, slug, name, purpose: null, members: ["muse", "instinct"], paused: false, order: 0, unreadCount: 0, unreadCapped: false, lastMessage: last,
});
const art = (id: string, title: string, updatedAt: number, extra: Record<string, unknown> = {}) => ({
  id, author: "muse", title, kind: "markdown", currentVersion: 1, filedBy: null, ticks: {}, slug: null, pinOrder: null,
  hasControlChars: false, createdAt: updatedAt, updatedAt, preview: null, ...extra,
});
const feedMsg = (seq: number, author: string, text: string, createdAt: number) => ({
  id: `f${seq}`, seq, author, authorType: "agent", text, replyTo: null, mentions: [], artifactId: null, artifactVersion: null, askId: null,
  topic: null, via: "mcp", clientId: null, status: "sent", hop: 0, hasControlChars: false, createdAt,
});

function liveHarness(opts: { lists?: Record<string, unknown[] | Error> } = {}) {
  const calls: Call[] = [];
  const client = {
    query: async (ref: never, args: Record<string, unknown>) => {
      const name = getFunctionName(ref);
      calls.push({ name, args });
      if (name === "messages:feed") return { roomName: "Main", roomPaused: false, nextSeq: 3, hasMore: false, messages: [feedMsg(1, "instinct", "The rundown: two things.", 100)] };
      if (name === "artifacts:list") {
        const v = opts.lists?.[String(args["roomId"])] ?? [];
        if (v instanceof Error) throw v;
        return v;
      }
      if (name === "artifacts:listPins") return [];
      return null;
    },
    mutation: async () => null,
    action: async () => null,
  };
  const backend = new LiveBackend("https://x.convex.cloud", "https://site.test", "tok".repeat(8), () => undefined, null);
  const priv = backend as unknown as { client: unknown; currentRoomId: string | null; mainRoomId: string | null; store: { update: (fn: (s: RoomState) => RoomState) => void } };
  priv.client = client;
  priv.mainRoomId = "main";
  const setState = (fn: (s: RoomState) => RoomState) => act(() => priv.store.update(fn));
  const openRoom = (id: string) => {
    priv.currentRoomId = id;
    setState((s) => ({ ...s, currentRoomId: id, currentRoomSlug: id === "main" ? "main" : id, phase: "loading" }));
    setState((s) => ({ ...s, phase: "ready" }));
  };
  return { backend, calls, setState, openRoom, count: (name: string, roomId?: string) => calls.filter((c) => c.name === name && (roomId === undefined || c.args["roomId"] === roomId)).length };
}

function TodayProbe() {
  const t = useTodayData();
  return <p data-testid="rundown">{t.loading ? "loading" : (t.rundown?.text ?? "none")}</p>;
}

describe("25: Today reloads only when Main's keeper speaks, and reuses its result across room switches", () => {
  it("room switches and other agents' messages in Main do not re-read Main", async () => {
    const h = liveHarness();
    h.setState((s) => ({
      ...s,
      phase: "ready",
      currentRoomId: "r2",
      currentRoomSlug: "r2",
      rooms: [room("main", "main", "Main", { author: "instinct", preview: "rundown", createdAt: 100 }), room("r2", "r2", "Trip"), room("r3", "r3", "Health")],
    }));
    (h.backend as unknown as { currentRoomId: string }).currentRoomId = "r2";
    render(
      <RoomProvider backend={h.backend}>
        <TodayProvider>
          <TodayProbe />
        </TodayProvider>
      </RoomProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("rundown").textContent).toContain("The rundown"));
    expect(h.count("messages:feed", "main")).toBe(1);

    // Switching between other rooms: no read of Main.
    h.openRoom("r3");
    h.openRoom("r2");
    // Duet talks in Main while you are away: still nothing to read for Today.
    h.setState((s) => ({ ...s, rooms: s.rooms.map((r) => (r.id === "main" ? { ...r, lastMessage: { author: "duet", preview: "hi", createdAt: 200 } } : r)) }));
    await new Promise((r) => setTimeout(r, 30));
    expect(h.count("messages:feed", "main")).toBe(1);

    // Instinct (the keeper) posts in Main: one read.
    h.setState((s) => ({ ...s, rooms: s.rooms.map((r) => (r.id === "main" ? { ...r, lastMessage: { author: "instinct", preview: "rundown", createdAt: 300 } } : r)) }));
    await waitFor(() => expect(h.count("messages:feed", "main")).toBe(2));
    expect(h.count("artifacts:get")).toBe(0);
  });
});

describe("26: Playground re-queries only changed rooms, tolerates a failing room, drops listPins", () => {
  it("queries other rooms once, then only the room that got a message; a failing room does not blank the shelf", async () => {
    const h = liveHarness({ lists: { r2: [art("a2", "Trip budget", 50)], r3: new Error("boom") } });
    h.setState((s) => ({
      ...s,
      phase: "ready",
      currentRoomId: "main",
      currentRoomSlug: "main",
      rooms: [room("main", "main", "Main", { author: "muse", preview: "x", createdAt: 10 }), room("r2", "r2", "Trip", { author: "muse", preview: "x", createdAt: 20 }), room("r3", "r3", "Health")],
    }));
    (h.backend as unknown as { currentRoomId: string }).currentRoomId = "main";
    render(
      <RoomProvider backend={h.backend}>
        <PlaygroundPlace />
      </RoomProvider>,
    );
    expect(await screen.findByText("Trip budget")).toBeTruthy();
    expect(h.count("artifacts:listPins")).toBe(0);
    expect(h.count("artifacts:list", "main")).toBe(0);
    expect(h.count("artifacts:list", "r2")).toBe(1);

    // Main (the open room) gets a message: the store has its objects, nothing is re-queried.
    h.setState((s) => ({ ...s, rooms: s.rooms.map((r) => (r.id === "main" ? { ...r, lastMessage: { author: "duet", preview: "y", createdAt: 40 } } : r)) }));
    // r2 gets a message: only r2 is read again.
    h.setState((s) => ({ ...s, rooms: s.rooms.map((r) => (r.id === "r2" ? { ...r, lastMessage: { author: "duet", preview: "y", createdAt: 60 } } : r)) }));
    await waitFor(() => expect(h.count("artifacts:list", "r2")).toBe(2));
    expect(h.count("artifacts:list", "main")).toBe(0);
    expect(screen.getByText("Trip budget")).toBeTruthy();
  });

  it("an image thumbnail off screen loads nothing", async () => {
    const observers: Array<() => void> = [];
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(_cb: IntersectionObserverCallback) {
          observers.push(() => undefined);
        }
        observe() {}
        unobserve() {}
        disconnect() {}
        takeRecords() {
          return [];
        }
      },
    );
    const { backend } = renderInRoom(<PlaygroundPlace />, "full");
    const getArtifact = vi.spyOn(backend, "getArtifact");
    const bytes = vi.spyOn(backend, "getVersionBytes");
    act(() => uiActions.openPlace("playground"));
    await screen.findByText("nas-rack-layout.png");
    await new Promise((r) => setTimeout(r, 30));
    expect(getArtifact).not.toHaveBeenCalled();
    expect(bytes).not.toHaveBeenCalled();
  });
});

describe("27: the viewer for an object from another room", () => {
  it("shows that room's pin state and follows its new versions", async () => {
    const { backend } = renderInRoom(
      <>
        <PlaygroundPlace />
        <ArtifactPane artifactId="a-health-plan" />
      </>,
      "full",
    );
    const demo = backend as unknown as {
      roomsMap: Map<string, { pins: string[]; artifacts: Record<string, { currentVersion: number; updatedAt: number; title: string }> }>;
      artifacts: Map<string, { versions: Array<Record<string, unknown>> }>;
      publish: () => void;
    };
    const health = demo.roomsMap.get("room-health")!;
    await screen.findAllByText("Weekly Training Plan");
    act(() => {
      health.pins = ["a-health-plan"];
      demo.publish();
    });
    fireEvent.click(screen.getByRole("button", { name: "Artifact actions" }));
    expect(await screen.findByRole("menuitem", { name: /^Unpin/ })).toBeTruthy();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

    act(() => {
      const a = demo.artifacts.get("a-health-plan")!;
      const v1 = a.versions[0]!;
      a.versions.push({ ...v1, id: "v-health-plan-2", n: 2, content: JSON.stringify({ blocks: [{ type: "text", text: "Version two of the plan." }] }) });
      health.artifacts["a-health-plan"] = { ...health.artifacts["a-health-plan"]!, currentVersion: 2, updatedAt: Date.now() };
      demo.publish();
    });
    expect(await screen.findByText("Version two of the plan.")).toBeTruthy();
  });
});

describe("28: place shortcuts", () => {
  it("never change the place behind an open sheet (native menu included)", () => {
    renderInRoom(<AppShell />, "full");
    act(() => uiActions.openSettings());
    act(() => runCommand("library"));
    expect(ui.get().activePlace).toBe("chats");
    fireEvent.keyDown(window, { key: "1", code: "Digit1", metaKey: true });
    expect(ui.get().activePlace).toBe("chats");
  });

  it("use the physical digit (AZERTY ⌘& is ⌘1)", () => {
    renderInRoom(<AppShell />, "full");
    fireEvent.keyDown(window, { key: "&", code: "Digit1", metaKey: true });
    expect(ui.get().activePlace).toBe("today");
  });
});

describe("29: Reduce Motion keeps a short cross-fade; the leaving place is inert", () => {
  it("fades in 120 ms (both layers present at 60 ms, one after) and the outgoing layer is inert", async () => {
    motionMock.reduce = true;
    const { rerender, container } = render(<PlaceStage place="today">today</PlaceStage>);
    rerender(<PlaceStage place="agents">agents</PlaceStage>);
    const layers = () => Array.from(container.querySelectorAll<HTMLElement>(".place-layer"));
    expect(layers().map((l) => l.getAttribute("data-place"))).toEqual(["today", "agents"]);
    expect(layers()[0]!.hasAttribute("inert")).toBe(true);
    expect(layers()[1]!.hasAttribute("inert")).toBe(false);
    await act(async () => new Promise((r) => setTimeout(r, 40)));
    expect(layers()).toHaveLength(2);
    await waitFor(() => expect(layers().map((l) => l.getAttribute("data-place"))).toEqual(["agents"]), { timeout: 1500 });
  });
});

describe("30: the narrow sidebar leaves the tab order", () => {
  beforeEach(() => {
    const orig = window.matchMedia;
    vi.spyOn(window, "matchMedia").mockImplementation((q: string) => ({ ...orig(q), matches: q === "(max-width: 600px)" }) as MediaQueryList);
  });

  it("below 600 px the sidebar is inert and aria-hidden even when not collapsed", () => {
    ui.update((s) => ({ ...s, railCollapsed: false }));
    const { container } = renderInRoom(<AppShell />, "full");
    const slot = container.querySelector(".sidebar-slot")!;
    expect(slot.hasAttribute("inert")).toBe(true);
    expect(slot.getAttribute("aria-hidden")).toBe("true");
  });
});

describe("31 + 32: sidebar seats and Today's meter", () => {
  it("a streamed token does not change the sidebar's seats", async () => {
    const { seatsOf } = await import("../presence/usePresence");
    const { backend } = renderInRoom(<p />, "full");
    const s = backend.getState();
    const now = Date.now();
    const sig = (st: typeof s) => seatsOf(st, now, "agent").map((x) => `${x.handle}:${x.keyState}:${x.lightState}:${x.sentence}`).join(",");
    const id = s.messages.at(-1)!.id;
    expect(sig({ ...s, messages: s.messages.map((m) => (m.id === id ? { ...m, text: `${m.text} more` } : m)) })).toBe(sig(s));
  });

  it("Today's meter has one segment per to-do", async () => {
    const { Meter } = await import("../../ui/Count");
    const { container } = render(<Meter done={3} total={5} segments={5} />);
    expect(container.querySelectorAll(".meter-seg")).toHaveLength(5);
    expect(container.querySelectorAll(".meter-seg.is-on")).toHaveLength(3);
  });
});

describe("25 + 26: the watchers before data and after a failure", () => {
  it("the shelf stays 'Opening' until the rooms are known, then falls back to the open room", async () => {
    const h = liveHarness();
    const seen: number[] = [];
    const stop = h.backend.watchShelf((items) => seen.push(items.length));
    await new Promise((r) => setTimeout(r, 20));
    expect(seen).toEqual([]);
    h.setState((s) => ({ ...s, phase: "ready" }));
    await waitFor(() => expect(seen).toEqual([0]));
    stop();
  });

  it("a failed first read of Main is not kept as Today's result: the next change reads again", async () => {
    const h = liveHarness();
    const client = (h.backend as unknown as { client: { query: (ref: never, args: Record<string, unknown>) => Promise<unknown> } }).client;
    const real = client.query;
    let fail = true;
    client.query = async (ref, args) => {
      if (fail && getFunctionName(ref) === "messages:feed") {
        fail = false;
        throw new Error("network");
      }
      return real(ref, args);
    };
    (h.backend as unknown as { currentRoomId: string }).currentRoomId = "r2";
    h.setState((s) => ({ ...s, phase: "ready", currentRoomId: "r2", rooms: [room("main", "main", "Main", { author: "duet", preview: "x", createdAt: 5 }), room("r2", "r2", "Trip")] }));
    const got: Array<string | null> = [];
    const stop = h.backend.watchToday((d) => got.push(d.rundown?.text ?? null));
    await waitFor(() => expect(got).toEqual([null]));
    h.setState((s) => ({ ...s, rooms: [...s.rooms, room("r3", "r3", "Health")] }));
    await waitFor(() => expect(got.at(-1)).toContain("The rundown"));
    stop();
  });
});
