// Ownership: grouping render, thread row assembly, chips cap, artifact block ticks across versions, palette, CSV, axe.
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import type { RoomMessage } from "@parley/core";
import { describe, expect, it } from "vitest";
import { renderInRoom } from "../../test/renderRoom";
import { emptyRoomState } from "../../data/types";
import { buildThreadRows, groupThreadRows } from "./threadRows";
import { RowView } from "./Thread";
import { ComposerChips } from "../chips/ChipRail";
import { BlocksView } from "../artifacts/Blocks";
import { parseCsv } from "../artifacts/Viewers";
import { CommandPalette } from "../palette/CommandPalette";
import { useHotkeys } from "../../app/useHotkeys";
import { buildDemoFixture } from "../../data/demo/fixtures";
import { parseBlocks } from "../artifacts/useArtifactContent";
import { ui } from "../../app/uiStore";

const t0 = Date.parse("2026-12-07T20:00:00Z");
function m(seq: number, author: RoomMessage["author"], text: string, at: number): RoomMessage {
  return { id: `m${seq}`, seq, author, authorType: author === "owner" ? "human" : "agent", text, mentions: [], via: "app", hop: 0, createdAt: at, status: "sent" };
}

describe("thread rows", () => {
  it("groups a 3-minute burst under one header and adds a day divider + unread divider", () => {
    const s = {
      ...emptyRoomState(),
      phase: "ready" as const,
      unreadAnchorSeq: 2,
      messages: [m(1, "owner", "hi", t0), m(2, "owner", "again", t0 + 30_000), m(3, "duet", "one", t0 + 60_000), m(4, "duet", "two", t0 + 90_000), m(5, "muse", "three", t0 + 120_000)],
    };
    const rows = buildThreadRows(s, t0 + 1_000_000, t0);
    expect(rows.map((r) => r.kind)).toEqual(["day", "message", "message", "readline", "unread", "message", "message", "message"]);
    const grouped = groupThreadRows(rows);
    expect(grouped.map((r) => r.kind)).toEqual(["day", "message_group", "readline", "unread", "message_group", "message_group"]);
    const { container } = renderInRoom(
      <>
        {grouped.map((r) => (
          <RowView key={r.key} row={r} />
        ))}
      </>,
    );
    expect(container.querySelectorAll(".msg-head")).toHaveLength(2); // Duet once, Muse once; the owner has no header
    expect(container.querySelectorAll(".msg-head .dot")).toHaveLength(2); // a 7 px dot per agent group, none for the owner
    expect(container.querySelectorAll(".msg-block + .msg-block")).toHaveLength(2); // stacked owner + stacked Duet
    // Which groups carry a name line (the rest sit tight under the row above: the row host's data-tight).
    const groups = grouped.filter((r) => r.kind === "message_group");
    expect(groups.map((g) => (g.kind === "message_group" ? `${g.author}:${g.showNameLine}` : ""))).toEqual(["owner:false", "duet:true", "muse:true"]);
    expect(container.querySelectorAll(".bubble")).toHaveLength(2); // the owner is the only bubble
    expect(container.querySelectorAll(".msg-text.is-agent")).toHaveLength(3);
  });

  it("puts a Ping chip under an owner message that mentions a ping-mode agent until it replies", () => {
    const fx = buildDemoFixture(Date.now());
    const s = { ...emptyRoomState(), participants: fx.participants, messages: fx.messages };
    const rows = buildThreadRows(s, 0);
    expect(rows.some((r) => r.kind === "ping" && r.handle === "dots")).toBe(true);
  });
});

describe("chips", () => {
  it("shows at most 1 suggestion on the composer and dismisses", async () => {
    const user = userEvent.setup();
    renderInRoom(<ComposerChips typing={false} />);
    const group = screen.getByRole("group", { name: "Suggested next actions" });
    expect(group.querySelectorAll(".suggestion-chip").length).toBe(1);
    await user.click(within(group).getByRole("button", { name: "Dismiss suggestions" }));
    await act(async () => new Promise((r) => setTimeout(r, 200)));
    expect(screen.queryByRole("group", { name: "Suggested next actions" })).toBeNull();
  });
});

describe("artifact blocks", () => {
  it("checklist ticks keyed by item id persist across versions", async () => {
    const fx = buildDemoFixture(Date.now());
    const memo = fx.artifacts.find((a) => a.summary.id === "a-memo")!;
    const ticks = { init: true, restore: true };
    for (const v of memo.versions) {
      const doc = parseBlocks(v.content)!;
      const { unmount } = render(<BlocksView doc={doc} ticks={ticks} onTick={() => undefined} />);
      const boxes = screen.getAllByRole("checkbox");
      expect(boxes[0]!.getAttribute("aria-checked")).toBe("true");
      expect(boxes[1]!.getAttribute("aria-checked")).toBe("true");
      unmount();
    }
  });

  it("toggling a tick reports the stable item id", async () => {
    const user = userEvent.setup();
    const fx = buildDemoFixture(Date.now());
    const doc = parseBlocks(fx.artifacts.find((a) => a.summary.id === "a-memo")!.versions[0]!.content)!;
    const calls: Array<[string, boolean]> = [];
    render(<BlocksView doc={doc} ticks={{ init: true }} onTick={(id, done) => calls.push([id, done])} />);
    await user.click(screen.getAllByRole("checkbox")[2]!);
    expect(calls).toEqual([["tm-off", true]]);
  });

  it("parses quoted CSV", () => {
    expect(parseCsv('a,b\n"x, y","he said ""hi"""\n')).toEqual([["a", "b"], ["x, y", 'he said "hi"']]);
  });
});

function PaletteHost() {
  useHotkeys();
  return <CommandPalette />;
}

describe("command palette", () => {
  it("opens instantly on ⌘K and lists artifacts and actions", async () => {
    const user = userEvent.setup();
    renderInRoom(<PaletteHost />);
    await user.keyboard("{Meta>}k{/Meta}");
    const dialog = screen.getByRole("dialog", { name: "Command palette" });
    expect(within(dialog).getByText("Backup Strategy Memo")).toBeTruthy();
    expect(within(dialog).getByText("Invite your agents")).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(ui.get().paletteOpen).toBe(false);
  });
});

describe("accessibility", () => {
  it("demo room chrome has no axe violations", async () => {
    const { AppShell } = await import("../shell/AppShell");
    const { container } = renderInRoom(<AppShell />);
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    const results = await axe.run(container, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  });
});
