// Ownership: V6 review fixes with their own small tests — pause while offline (S7), the thread observer attaches after loading (S8),
// one seatShape (S12), rundown links keep their labels and ask first (S11), the thumb strips hidden characters (S13), Count's label.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ui } from "../app/uiStore";
import { DemoBackend } from "../data/demo/demoBackend";
import { RoomProvider } from "../data/RoomContext";
import { renderInRoom } from "../test/renderRoom";
import { Count } from "../ui/Count";
import { Composer } from "./composer/Composer";
import { thumbLines } from "./playground/ShelfTextThumb";
import { seatShape as settingsSeatShape } from "./settings/seatDot";
import { seatShape } from "./shell/seatDot";
import { Thread } from "./room/Thread";
import { rundownWords } from "./today/TodayPlace";

vi.mock("./artifacts/NowPlayingBar", () => ({
  useNowPlayingShown: () => true,
  NowPlayingBar: () => <button type="button">Pause the song</button>,
}));

afterEach(() => vi.unstubAllGlobals());

describe("S7: audio keeps a pause control while offline", () => {
  it("the offline strip does not hide Now playing", async () => {
    renderInRoom(<Composer />, "offline");
    expect((await screen.findAllByRole("status"))[0]!.textContent).toMatch(/^You're offline/);
    expect(screen.getByRole("button", { name: "Pause the song" })).toBeTruthy();
  });
});

describe("S8: the thread follows a growing composer once the room has loaded", () => {
  it("attaches its ResizeObserver after loading, not only at mount", async () => {
    const observed: Element[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe(el: Element) {
          observed.push(el);
        }
        unobserve() {}
        disconnect() {}
      },
    );
    // A live room mounts while loading: no footer and no composer wrap exist yet.
    const backend = new DemoBackend("full");
    const { container } = render(
      <RoomProvider backend={backend}>
        <Thread />
      </RoomProvider>,
    );
    expect(container.querySelector('[role="log"]')).toBeNull();
    expect(observed).toHaveLength(0);
    act(() => {
      backend.start();
    });
    await screen.findByRole("log", { name: "Room messages" });
    expect(observed.length).toBeGreaterThan(0);
    void ui;
  });
});

describe("S12: one seatShape everywhere", () => {
  it("the sheets and the header agree, including a member with no facts but a key", () => {
    const seats = [
      { result: null, keyState: "filled", lightState: "none" },
      { result: null, keyState: "empty", lightState: "none" },
      { result: null, keyState: "filled", lightState: "on" },
      { result: null, keyState: "filled", lightState: "ping" },
      { result: null, keyState: "filled", lightState: "pause" },
      { result: null, keyState: "filled", lightState: "think" },
      { result: null, keyState: "filled", lightState: "reading" },
    ] as const;
    for (const s of seats) expect(settingsSeatShape(s)).toBe(seatShape(s));
    expect(seatShape(seats[0])).toBe("solid"); // has a key, no facts yet
    expect(seatShape(seats[1])).toBe("dim"); // never came
    expect(settingsSeatShape(undefined)).toBe("solid");
    expect(settingsSeatShape(undefined, "ring")).toBe("ring");
  });
});

describe("S11: the rundown keeps its links", () => {
  const text = "Plan is in [the brief](https://example.com/a_b__c) today. **Bold** [odd](javascript:void0) done.";
  it("plain text keeps each label, and no Markdown link syntax survives", () => {
    const w = rundownWords(text);
    expect(w.plain).toBe("Plan is in the brief today. Bold odd done.");
    expect(w.plain).not.toMatch(/\]\(|https?:/);
    expect(w.links.map((l) => l.href)).toEqual(["https://example.com/a_b__c", "javascript:void0"]);
  });
  it("a link is drawn as a link that asks first; anything not http(s) is only its label", async () => {
    const { Inline } = await import("./today/TodayPlace");
    const w = rundownWords(text);
    render(<p>{Inline({ text: w.marked, links: w.links })}</p>);
    const a = screen.getByRole("link", { name: "the brief" });
    fireEvent.click(a);
    expect(ui.get().linkConfirm?.url).toBe("https://example.com/a_b__c");
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByText("odd").tagName).toBe("SPAN");
  });
});

describe("S13: what the shelf thumb shows", () => {
  it("a memo: its title once, then its lines and ticks", () => {
    const text = JSON.stringify({ blocks: [{ type: "heading", text: "Backup plan" }, { type: "text", text: "Restic nightly at 03:00." }, { type: "checklist", items: [{ id: "a", text: "Check keys" }] }] });
    const lines = thumbLines("blocks", "Backup plan", text);
    expect(lines.map((l) => l.kind)).toEqual(["title", "text", "check"]);
    expect(lines.filter((l) => l.text === "Backup plan")).toHaveLength(1);
  });
  it("a table keeps its header and rows as cells", () => {
    const lines = thumbLines("csv", "sizes", "folder,files,size\n~/Notes,10432,3.1\n~/Archive,99411,198.6");
    expect(lines[0]).toMatchObject({ kind: "head", cells: ["folder", "files", "size"] });
    expect(lines[1]).toMatchObject({ kind: "row", cells: ["~/Notes", "10432", "3.1"] });
  });
  it("code is its first lines; hidden characters (a right-to-left override) never reach the thumb", () => {
    const lines = thumbLines("code", "x.sh", "#!/bin/bash‮evil\nset -eu");
    expect(lines.map((l) => l.kind)).toEqual(["code", "code"]);
    expect(lines[0]!.text).not.toContain("‮");
    expect(lines[0]!.text).toContain("evil");
  });
});

describe("Count", () => {
  it("with a label it is one image with that label; without one it is plain text", () => {
    const { rerender } = render(<Count value={2} total={5} ariaLabel="2 of 5 done" />);
    expect(screen.getByRole("img", { name: "2 of 5 done" }).textContent).toBe("2 of 5");
    rerender(<Count value={2} total={5} />);
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByText("2 of 5")).toBeTruthy();
  });
});
