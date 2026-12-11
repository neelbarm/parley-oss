// Ownership: MAC3 acceptance — the five sidebar row kinds, ⌘\, ⌘1/⌘2/⌘3–9/⌘0, the 200 ms place cross-fade (none under
// Reduce Motion), empty states, the shelf as a ruled list (never a grid), opening objects in the existing
// viewer (across rooms), and the palette.
import fs from "node:fs";
import path from "node:path";
import { COPY, DESK_LABELS, PLACE_HOTKEY_DIGITS, hotkeyDigitForRoomIndex } from "@parley/core";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TAB_SWITCH_SEC } from "../../app/motion";
import { ui, uiActions } from "../../app/uiStore";
import { findRundown } from "../../data/today";
import type { PlaygroundArtifactItem } from "../../data/types";
import { renderInRoom } from "../../test/renderRoom";
import { filterShelf, kindSegment } from "../playground/PlaygroundPlace";
import { extractTodayBriefParts } from "../today/useTodayData";
import { AppShell, PlaceStage, REDUCED_FADE_SEC } from "./AppShell";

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
  uiActions.setPalette(false);
  uiActions.setRoomSettings(false);
  ui.update((s) => ({ ...s, railCollapsed: false, railToggledByUser: false }));
});

// v6 adds the lights row's Hide sidebar, the Search field, Archived and Settings to the V5 row kinds.
const ALLOWED_KINDS = new Set(["hide-sidebar", "search", "today", "desk", "playground", "room", "new-room", "archived", "agents", "settings"]);
const press = (key: string) => fireEvent.keyDown(window, { key, metaKey: true });
const sidebar = () => screen.getByRole("navigation", { name: "Sidebar" });

describe("MAC3 sidebar: only its row kinds", () => {
  it("every control in the sidebar is Hide sidebar, Search, Today (+ its desks), Playground, a room, New room, Archived, Agents or Settings", async () => {
    renderInRoom(<AppShell />, "full");
    await waitFor(() => expect(within(sidebar()).getByText("Career")).toBeTruthy());
    const check = () => {
      const controls = Array.from(sidebar().querySelectorAll<HTMLElement>("button, a, [role='button'], input, select, textarea"));
      expect(controls.length).toBeGreaterThan(0);
      for (const el of controls) expect(ALLOWED_KINDS.has(el.dataset.sidebarKind ?? "")).toBe(true);
      return controls.map((el) => el.dataset.sidebarKind);
    };
    const closedKinds = check();
    expect(closedKinds.filter((k) => k === "today")).toHaveLength(1);
    expect(closedKinds.filter((k) => k === "playground")).toHaveLength(1);
    expect(closedKinds.filter((k) => k === "new-room")).toHaveLength(1);
    expect(closedKinds.filter((k) => k === "agents")).toHaveLength(1);
    expect(closedKinds.filter((k) => k === "room")).toHaveLength(4);
    for (const k of ["hide-sidebar", "search", "archived", "settings"]) expect(closedKinds.filter((x) => x === k)).toHaveLength(1);
    expect(closedKinds).not.toContain("desk");
    // The old sections are gone: no Pinned or Library rows, and no preview lines.
    expect(sidebar().textContent).not.toMatch(/Pinned|Library/);
    expect(sidebar().querySelector(".room-row-sub, .room-preview-prose")).toBeNull();
    // Agents is pinned to the bottom, outside the scrolling list.
    expect(sidebar().querySelector(".sidebar-footer [data-sidebar-kind='agents']")).toBeTruthy();
    expect(sidebar().querySelector(".sidebar-scroll [data-sidebar-kind='agents']")).toBeNull();
    expect(sidebar().querySelector(".sidebar-footer [data-sidebar-kind='settings']")).toBeTruthy();

    // Selecting Today opens its three desk rows; leaving Today closes them.
    act(() => uiActions.openTodayOverview());
    const openKinds = check();
    const desks = Array.from(sidebar().querySelectorAll("[data-sidebar-kind='desk']")).map((el) => el.textContent);
    expect(desks).toEqual([DESK_LABELS.growth, DESK_LABELS.news, DESK_LABELS.jobs]);
    expect(openKinds.filter((k) => k === "desk")).toHaveLength(3);
    act(() => uiActions.openPlace("playground"));
    expect(sidebar().querySelector("[data-sidebar-kind='desk']")).toBeNull();
  });

  it("room rows carry their members as tiles after the name, 3 px apart; rows are 28 px; the sidebar is 236", async () => {
    renderInRoom(<AppShell />, "full");
    await waitFor(() => expect(within(sidebar()).getByText("Main")).toBeTruthy());
    const main = within(sidebar()).getByText("Main").closest("button")!;
    const dots = main.querySelectorAll(".room-dots .dot");
    expect(dots.length).toBeGreaterThan(0);
    for (const d of dots) expect(d.classList.contains("dot-small")).toBe(true);
    // The dots follow the name.
    expect(main.querySelector(".room-row-name")!.nextElementSibling!.classList.contains("room-dots")).toBe(true);
    const css = fs.readFileSync(path.resolve(__dirname, "../../styles/shell.css"), "utf8");
    expect(css).toMatch(/\.room-dots\s*\{[^}]*gap:\s*3px/);
    expect(css).not.toMatch(/\.room-dots > \.dot \+ \.dot\s*\{[^}]*margin-left:\s*-/);
    expect(css).toMatch(/\.srow, \.room-row\s*\{[^}]*height:\s*28px/);
    const base = fs.readFileSync(path.resolve(__dirname, "../../styles/base.css"), "utf8");
    expect(base).toMatch(/--sidebar-w:\s*236px/);
  });

  it("uses no ink 4 on the sidebar (it sits on vibrancy; v7 allows ink 3 for labels and keys)", () => {
    const css = fs.readFileSync(path.resolve(__dirname, "../../styles/shell.css"), "utf8");
    const sidebarRules = css.slice(css.indexOf("/* ---------- Sidebar"), css.indexOf("/* ---------- Main and side pane"));
    expect(sidebarRules.length).toBeGreaterThan(0);
    expect(sidebarRules).not.toMatch(/--ink-4|ink-4\)/);
  });

  it("⌘\\ hides the sidebar and makes it inert; pressing it again brings it back", async () => {
    const user = userEvent.setup();
    const { container } = renderInRoom(<AppShell />, "full");
    const app = container.querySelector(".app")!;
    await waitFor(() => expect(app.getAttribute("data-rail")).toBe("open"));
    await user.keyboard("{Meta>}\\{/Meta}");
    expect(app.getAttribute("data-rail")).toBe("collapsed");
    expect(container.querySelector(".sidebar-slot")!.hasAttribute("inert")).toBe(true);
    await user.keyboard("{Meta>}\\{/Meta}");
    expect(app.getAttribute("data-rail")).toBe("open");
  });
});

describe("MAC3 hotkeys: ⌘1 Today, ⌘2 Playground, ⌘3–9 rooms, ⌘0 Agents", () => {
  it("uses @parley/core's place digits", () => {
    expect(PLACE_HOTKEY_DIGITS).toEqual({ today: "1", playground: "2", agents: "0" });
    expect([0, 1, 6, 7].map(hotkeyDigitForRoomIndex)).toEqual(["3", "4", "9", null]);
  });

  it("switches places and rooms, and shows each place's heading", async () => {
    const { backend } = renderInRoom(<AppShell />, "full");
    await waitFor(() => expect(within(sidebar()).getByText("Career")).toBeTruthy());

    press("1");
    expect(ui.get().activePlace).toBe("today");
    expect(await screen.findByRole("heading", { level: 1, name: COPY.places.today })).toBeTruthy();

    press("2");
    expect(ui.get().activePlace).toBe("playground");
    expect(await screen.findByRole("heading", { level: 1, name: COPY.places.playground })).toBeTruthy();

    press("0");
    expect(ui.get().activePlace).toBe("agents");
    expect(await screen.findByRole("heading", { level: 1, name: COPY.places.agents })).toBeTruthy();

    press("4");
    expect(ui.get().activePlace).toBe("chats");
    expect(backend.getState().currentRoomId).toBe("room-health");
    press("6");
    expect(backend.getState().currentRoomId).toBe("room-career");
    press("3");
    expect(backend.getState().currentRoomId).toBe("room-main");
    expect(await screen.findByRole("textbox", { name: "Message the room" })).toBeTruthy();

    // ⌘7 has no fifth room: nothing moves.
    press("7");
    expect(backend.getState().currentRoomId).toBe("room-main");
    expect(ui.get().activePlace).toBe("chats");
  });

  it("does nothing while a sheet or the palette is open", async () => {
    renderInRoom(<AppShell />, "full");
    await waitFor(() => expect(within(sidebar()).getByText("Career")).toBeTruthy());
    act(() => uiActions.setRoomSettings(true));
    await screen.findByRole("dialog");
    for (const d of ["1", "2", "0", "4"]) press(d);
    expect(ui.get().activePlace).toBe("chats");
  });

  it("selecting a room row returns to Chats from any place", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<AppShell />, "full");
    await waitFor(() => expect(within(sidebar()).getByText("Wealth")).toBeTruthy());
    act(() => uiActions.openPlace("playground"));
    await user.click(within(sidebar()).getByText("Wealth"));
    expect(ui.get().activePlace).toBe("chats");
    expect(backend.getState().currentRoomId).toBe("room-wealth");
    expect(within(sidebar()).getByText("Wealth").closest("button")!.getAttribute("aria-current")).toBe("true");
    expect(within(sidebar()).getByText(COPY.places.playground).closest("button")!.hasAttribute("aria-current")).toBe(false);
  });
});

describe("MAC3 place cross-fade", () => {
  it("is 180 ms from v6 motion.duration.base", () => {
    expect(TAB_SWITCH_SEC).toBe(0.18);
  });

  it("overlaps the outgoing and incoming place, then leaves one", async () => {
    const { rerender, container } = render(<PlaceStage place="today">today</PlaceStage>);
    rerender(<PlaceStage place="playground">playground</PlaceStage>);
    const layers = () => Array.from(container.querySelectorAll(".place-layer")).map((el) => el.getAttribute("data-place"));
    expect(layers()).toEqual(["today", "playground"]);
    await waitFor(() => expect(layers()).toEqual(["playground"]), { timeout: 2000 });
  });

  it("with Reduce Motion, still cross-fades, in 120 ms", async () => {
    motionMock.reduce = true;
    const { rerender, container } = render(<PlaceStage place="today">today</PlaceStage>);
    rerender(<PlaceStage place="agents">agents</PlaceStage>);
    expect(REDUCED_FADE_SEC).toBe(0.12);
    await waitFor(() => expect(Array.from(container.querySelectorAll(".place-layer")).map((el) => el.getAttribute("data-place"))).toEqual(["agents"]), { timeout: 2000 });
  });

  it("does not fade between rooms: the stage keys on the place only", async () => {
    const { backend, container } = renderInRoom(<AppShell />, "full");
    await waitFor(() => expect(within(sidebar()).getByText("Career")).toBeTruthy());
    act(() => backend.switchRoom("room-health"));
    expect(container.querySelectorAll(".place-layer")).toHaveLength(1);
    expect(container.querySelector(".place-layer")!.getAttribute("data-place")).toBe("chats");
  });
});

describe("MAC3 Today v0", () => {
  it("shows Instinct's latest rundown as the brief and the brief's to-dos, with the due count in the sidebar", async () => {
    const user = userEvent.setup();
    renderInRoom(<AppShell />, "full");
    act(() => uiActions.openTodayOverview());
    const rundown = await screen.findByRole("group", { name: /^Instinct, the rundown/ });
    expect(rundown.textContent).toMatch(/Two things carry today/);
    // The rundown is a header (dot, name, time) and the text in lede, on the ground: no bubble.
    expect(rundown.querySelector(".brief-text")!.textContent).toMatch(/^Two things carry today/);
    expect(rundown.querySelector(".brief-head .dot.hue-instinct")).toBeTruthy();

    const due = screen.getByRole("region", { name: "Due today" });
    const boxes = within(due).getAllByRole("checkbox");
    expect(boxes.map((b) => b.getAttribute("aria-label"))).toEqual(["Ship the restic LaunchAgent tonight", "Get Dots' read on SFTP host keys"]);
    expect(within(sidebar()).getByRole("img", { name: "2 due today" })).toBeTruthy();

    // Checking a to-do fills it, sinks it to the bottom and ticks the count down.
    await user.click(boxes[0]!);
    await waitFor(() => expect(within(sidebar()).getByRole("img", { name: "1 due today" })).toBeTruthy());
    const after = within(due).getAllByRole("checkbox");
    expect(after.map((b) => b.getAttribute("aria-checked"))).toEqual(["false", "true"]);
    expect(after[1]!.getAttribute("aria-label")).toBe("Ship the restic LaunchAgent tonight");
  });

  it("finds the rundown by topic or by name, newest first, ignoring other speakers", () => {
    const m = (seq: number, author: "instinct" | "muse", text: string, topic: string | null = null) =>
      ({ id: `m${seq}`, seq, author, authorType: "agent", text, mentions: [], via: "mcp", hop: 0, createdAt: seq, topic }) as Parameters<typeof findRundown>[0][number];
    expect(findRundown([m(1, "instinct", "Morning.", "today"), m(2, "muse", "the rundown is late"), m(3, "instinct", "Unrelated")])?.id).toBe("m1");
    expect(findRundown([m(1, "instinct", "Here's the rundown."), m(2, "instinct", "New one", "today")])?.id).toBe("m2");
    expect(findRundown([m(1, "muse", "rundown")])).toBeNull();
  });

  it("splits the brief: open to-dos first, done ones sink, prose sections kept", () => {
    const parts = extractTodayBriefParts(
      {
        blocks: [
          { type: "checklist", items: [{ id: "a", text: "A", done: true }, { id: "b", text: "B" }] },
          { type: "heading", level: 2, text: "FYI" },
          { type: "text", text: "Note" },
        ],
      } as never,
      {},
    );
    expect(parts.items.map((i) => i.id)).toEqual(["b", "a"]);
    expect([parts.dueCount, parts.doneCount]).toEqual([1, 1]);
    expect(parts.sections).toEqual([{ heading: "FYI", text: "Note" }]);
  });
});

describe("MAC3 empty states: one title, one sentence, at most one button", () => {
  const expectEmpty = (el: HTMLElement, title: string, sentence: string, action: string | null) => {
    expect(within(el).getByRole("heading", { level: 2 }).textContent).toBe(title);
    expect(el.querySelectorAll("p.state-sub")).toHaveLength(1);
    expect(within(el).getByText(sentence)).toBeTruthy();
    const buttons = el.querySelectorAll("button");
    expect(buttons).toHaveLength(action ? 1 : 0);
    if (action) expect(buttons[0]!.textContent).toBe(action);
    expect(el.querySelector("img, svg, .emblem")).toBeNull();
  };

  it("Today with no rundown yet", async () => {
    renderInRoom(<AppShell />, "empty");
    act(() => uiActions.openTodayOverview());
    const e = await screen.findByTestId("empty-today");
    expectEmpty(e, COPY.places.empty.today.title, COPY.places.empty.today.sentence, COPY.places.empty.today.action);
    expect(within(sidebar()).queryByRole("img", { name: /due today/ })).toBeNull();
  });

  it("Today with the rundown but nothing due", async () => {
    renderInRoom(<AppShell />, "nodue");
    act(() => uiActions.openTodayOverview());
    await screen.findByRole("group", { name: /^Instinct, the rundown/ });
    const due = screen.getByRole("region", { name: "Due today" });
    expect(within(due).getByText(COPY.places.empty.todayNothingDue)).toBeTruthy();
    expect(within(due).queryAllByRole("checkbox")).toHaveLength(0);
    expect(within(sidebar()).queryByRole("img", { name: /due today/ })).toBeNull();
  });

  it("a desk with no keeper", async () => {
    renderInRoom(<AppShell />, "full");
    act(() => uiActions.openTodayDesk("growth"));
    const e = await screen.findByTestId("empty-desk-growth");
    expectEmpty(e, "Nobody keeps Growth.", COPY.places.empty.desk.sentence, COPY.places.empty.desk.action);
  });

  it("Playground with nothing made", async () => {
    renderInRoom(<AppShell />, "empty");
    act(() => uiActions.openPlace("playground"));
    const e = await screen.findByTestId("empty-playground");
    expectEmpty(e, COPY.places.empty.playground.title, COPY.places.empty.playground.sentence, COPY.places.empty.playground.action);
  });

  it("Agents with nobody set up opens on the Invite list", async () => {
    renderInRoom(<AppShell />, "empty");
    act(() => uiActions.openPlace("agents"));
    const page = await screen.findByTestId("empty-agents");
    const sections = within(page).getAllByRole("region");
    expect(sections[0]!.getAttribute("aria-label")).toBe("Invite");
    const list = within(sections[0]!).getByRole("group", { name: "Agents" });
    expect(within(list).getAllByText("Not set up").length).toBeGreaterThanOrEqual(4);
    // TR2: This Mac (the runner) sits under People.
    expect(sections.map((s) => s.getAttribute("aria-label"))).toEqual(["Invite", "People", "This Mac", "In each room", "Connections"]);
  });

  it("Chats with nobody here keeps the v4 empty room", async () => {
    renderInRoom(<AppShell />, "empty");
    expect(await screen.findByRole("heading", { name: COPY.places.empty.chats.title })).toBeTruthy();
  });
});

describe("MAC3 Playground v0", () => {
  it("is a grid of every room's objects, newest first; pinned objects are on it (there is no Pinned section)", async () => {
    window.localStorage.removeItem("parley.playground.lookedAt");
    renderInRoom(<AppShell />, "full");
    act(() => uiActions.openPlace("playground"));
    const shelf = await screen.findByRole("region", { name: "Shelf" });
    expect(screen.queryByRole("region", { name: "Pinned" })).toBeNull();
    const list = shelf.querySelector("ul.shelf")!;
    expect(list.getAttribute("data-layout")).toBe("grid");
    expect(list.children.length).toBeGreaterThan(0);
    for (const li of list.children) expect(li.tagName).toBe("LI");
    // Objects from other rooms are on the shelf (Health's plan is pinned there).
    expect(within(shelf).getByRole("button", { name: /Weekly Training Plan.*Health/ })).toBeTruthy();
    // Columns at least 212 wide, 16 apart, rows 20 apart; each cell a 3:2 miniature (never an icon on a tile).
    const css = fs.readFileSync(path.resolve(__dirname, "../../styles/places.css"), "utf8");
    expect(css).toMatch(/\.shelf\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fill, minmax\(212px, 1fr\)\)/);
    expect(css).toMatch(/\.shelf\s*\{[^}]*gap:\s*20px 16px/);
    expect(css).toMatch(/\.thumb\s*\{[^}]*aspect-ratio:\s*3 \/ 2/);
    for (const t of list.querySelectorAll(".thumb > .t")) expect(t.children.length === 1 && t.firstElementChild!.tagName.toLowerCase() === "svg").toBe(false);
    // No document is "Changed since you looked" on a first visit: nothing has been looked at yet. Only the server says a map, board or
    // list changed (`playground.list` `changedSinceSeen`), so those alone may be there.
    const changedRegion = screen.queryByRole("region", { name: "Changed since you looked" });
    if (changedRegion) expect(within(changedRegion).queryByText(/Weekly Training Plan|Backup Strategy/)).toBeNull();
  });

  it("filters by key, kind and room", async () => {
    const user = userEvent.setup();
    renderInRoom(<AppShell />, "full");
    act(() => uiActions.openPlace("playground"));
    await screen.findByRole("region", { name: "Shelf" });
    const rows = () => Array.from(document.querySelectorAll(".shelf-row")).map((r) => r.querySelector(".shelf-title")!.textContent);
    const all = rows();

    // The agent well is a menu: "Only Muse", then "Everyone" to show all again.
    await user.click(screen.getByRole("button", { name: "Agent: Everyone" }));
    await user.click(await screen.findByRole("menuitem", { name: "Only Muse" }));
    expect(screen.getByRole("button", { name: "Agent: Muse" })).toBeTruthy();
    expect(rows().length).toBeLessThan(all.length);
    expect(rows()).toContain("Desk layout notes");
    await user.click(screen.getByRole("button", { name: "Agent: Muse" }));
    await user.click(await screen.findByRole("menuitem", { name: /^Everyone/ }));
    expect(rows()).toEqual(all);

    await user.click(screen.getByRole("radio", { name: "Files" }));
    expect(rows()).toContain("Synology DS224+ manual.pdf");
    expect(rows()).not.toContain("Backup Strategy Memo");
    await user.click(screen.getByRole("radio", { name: "All" }));

    await user.click(screen.getByRole("button", { name: "Room: Any room" }));
    await user.click(await screen.findByRole("menuitem", { name: "Health" }));
    expect(rows()).toEqual(["Weekly Training Plan"]);
  });

  it("sorts kinds into the five segments", () => {
    expect(["map", "board", "blocks", "list", "csv", "image", "audio", "pdf", "office", "something-new"].map(kindSegment)).toEqual([
      "maps",
      "boards",
      "documents",
      "documents",
      "documents",
      "files",
      "files",
      "files",
      "files",
      "files",
    ]);
    const item = (id: string, author: "muse" | "duet", kind: string, roomId: string) =>
      ({ artifact: { id, author, kind }, roomId, roomName: roomId, pinned: false }) as unknown as PlaygroundArtifactItem;
    const items = [item("a", "muse", "image", "r1"), item("b", "duet", "blocks", "r2")];
    expect(filterShelf(items, { agent: "muse", segment: "all", roomId: "all" }).map((i) => i.artifact.id)).toEqual(["a"]);
    expect(filterShelf(items, { agent: "all", segment: "documents", roomId: "all" }).map((i) => i.artifact.id)).toEqual(["b"]);
    expect(filterShelf(items, { agent: "all", segment: "all", roomId: "r1" }).map((i) => i.artifact.id)).toEqual(["a"]);
  });

  it("opens an object in the existing viewer, also from another room, without leaving Playground", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<AppShell />, "full");
    act(() => uiActions.openPlace("playground"));
    const shelf = await screen.findByRole("region", { name: "Shelf" });
    await user.click(within(shelf).getByRole("button", { name: /Weekly Training Plan/ }));
    expect(ui.get().openArtifactId).toBe("a-health-plan");
    // The existing viewer: the solid artifact pane, titled by the object, loaded from Health while Main is the open room.
    const pane = await screen.findByRole("complementary", { name: "Weekly Training Plan" });
    expect(pane.classList.contains("artifact-pane")).toBe(true);
    await waitFor(() => expect(within(pane).getByText("Lights out before 23:00 on training nights")).toBeTruthy());
    expect(ui.get().activePlace).toBe("playground");
    expect(backend.getState().currentRoomId).toBe("room-main");
  });
});

describe("MAC3 palette", () => {
  it("still opens on ⌘K and reaches the places and rooms with their shortcuts", async () => {
    const user = userEvent.setup();
    renderInRoom(<AppShell />, "full");
    await waitFor(() => expect(within(sidebar()).getByText("Career")).toBeTruthy());
    await user.keyboard("{Meta>}k{/Meta}");
    const palette = await screen.findByRole("dialog", { name: "Command palette" });
    const playground = within(palette).getByRole("option", { name: /Playground/ });
    expect(playground.textContent).toContain("⌘2");
    // "Today" is both the place (⌘1) and Main's brief, which the palette also lists.
    expect(within(palette).getAllByRole("option", { name: /^Today/ }).some((o) => o.textContent?.includes("⌘1"))).toBe(true);
    expect(within(palette).getByRole("option", { name: /^Agents/ }).textContent).toContain("⌘0");
    expect(within(palette).getByRole("option", { name: /^Main/ }).textContent).toContain("⌘3");
    await user.click(playground);
    expect(ui.get().activePlace).toBe("playground");
    expect(ui.get().paletteOpen).toBe(false);
  });
});

describe("MAC3 accessibility", () => {
  it.each(["today", "playground", "agents"] as const)("%s has no axe violations", async (place) => {
    const { container } = renderInRoom(<AppShell />, "full");
    act(() => (place === "today" ? uiActions.openTodayOverview() : uiActions.openPlace(place)));
    await waitFor(() => expect(container.querySelector(`[data-place-view='${place}'], .agents-page`)).toBeTruthy());
    await waitFor(() => expect(container.querySelector(".thread-loading-line")).toBeNull());
    const results = await axe.run(container, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  });
});
