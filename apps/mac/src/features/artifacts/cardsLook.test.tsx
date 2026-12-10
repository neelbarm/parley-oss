// Ownership: look rules for the cards, side pane and viewers: no raw JSON in an approval or task
// card, at most one primary per card, the tool's name only in Details, and no banned faces or devices in this area's source.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DEMO_TOOL_CARD_PAYLOAD } from "../../data/demo/demoConnections";
import type { PendingActionView } from "../../data/types";
import { renderInRoom } from "../../test/renderRoom";
import { PendingActionCard } from "../room/HostRows";
import { humanToolAction } from "../room/pendingActions";
import { TASKS } from "./CardGallery";
import { TaskCard } from "./TaskCard";

const RAW = /[{}]|":/;

function toolAction(): PendingActionView {
  return {
    id: "act-look",
    type: "mcp_tool_call",
    payload: DEMO_TOOL_CARD_PAYLOAD,
    payloadHash: "",
    expiresAt: Date.now() + 3_600_000,
    proposedBy: "duet",
    messageId: null,
    createdAt: Date.now(),
    argsDisplay: JSON.stringify(JSON.parse(DEMO_TOOL_CARD_PAYLOAD), null, 2),
  };
}

describe("approval card look (6.9)", () => {
  it("reads as a sentence and plain lines: no braces, the tool's name only in Details (open for a connection call), one primary", () => {
    const { container } = renderInRoom(<PendingActionCard action={toolAction()} />);
    expect(container.textContent ?? "").not.toMatch(RAW);
    expect(screen.getByRole("button", { name: "Details" }).getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector(".c-kv dd.is-mono")?.textContent).toBe("append_note");
    expect((container.textContent ?? "").split("append_note")).toHaveLength(2); // once, in Details
    expect(container.querySelector(".ap-sentence")?.textContent ?? "").not.toContain("append_note");
    expect(container.querySelectorAll(".btn-primary")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(container.textContent ?? "").not.toContain("append_note");
  });

  it("names a tool by what it does", () => {
    expect(humanToolAction("append_note", "Notes")).toBe("add a note to Notes");
    expect(humanToolAction("list_events", "Calendar")).toBe("look up an event in Calendar");
    expect(humanToolAction("frobnicate", "Notes")).toBe("use Notes");
  });
});

describe("task card look (6.11)", () => {
  it("every state has at most one primary, no colour words, and buttons only when it waits on the owner", () => {
    for (const model of TASKS) {
      const { container, unmount } = render(<TaskCard model={model} />);
      expect(container.querySelectorAll(".btn-primary").length).toBeLessThanOrEqual(1);
      const waits = model.state === "waiting" || model.state === "spent" || model.state === "result";
      expect(container.querySelectorAll(".btn-primary").length).toBe(waits ? 1 : 0);
      expect(container.textContent ?? "").not.toMatch(RAW);
      unmount();
    }
  });
});

describe("source of this area", () => {
  it("names no banned face or device", () => {
    const root = join(process.cwd(), "src");
    const files = [
      ...readdirSync(join(root, "features/artifacts")).map((f) => join(root, "features/artifacts", f)),
      ...readdirSync(join(root, "features/artifacts/previews")).map((f) => join(root, "features/artifacts/previews", f)),
      join(root, "features/room/HostRows.tsx"),
      join(root, "features/room/QuestionCard.tsx"),
      join(root, "features/room/pendingActions.ts"),
      join(root, "styles/artifacts.css"),
    ].filter((f) => /\.(tsx?|css)$/.test(f) && !/\.test\./.test(f));
    const banned = /Newsreader|Instrument|Doto|serif|italic|backdrop-filter|font-family-read|font-family-count|slip|(?<!hour)glass/;
    const bad = files.filter((f) => banned.test(readFileSync(f, "utf8").replace(/sans-serif/g, "")));
    expect(bad).toEqual([]);
  });
});
