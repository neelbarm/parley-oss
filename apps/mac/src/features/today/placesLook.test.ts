// Ownership: look checks for the M5 places: Needs you speaks in human sentences (never a tool name, never
// JSON), and the places' source and CSS carry no banned face, italic, glass or slip.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { PendingActionView } from "../../data/types";
import type { PlaygroundArtifactItem } from "../../data/types";
import { changedSince } from "../playground/lookedAt";
import { humanToolAction, needRows } from "./needs";

const action = (tool: string, args: Record<string, unknown>): PendingActionView => ({
  id: "a1",
  type: "mcp_tool_call",
  payload: JSON.stringify({ connectorId: "c1", connectorName: "Notes", tool, args }),
  payloadHash: "",
  expiresAt: Date.now() + 60_000,
  proposedBy: "duet",
  messageId: null,
  createdAt: Date.now(),
});

describe("Needs you sentences", () => {
  it("say what a tool call does in plain words, never the tool's name", () => {
    expect(humanToolAction("append_note", "Notes")).toBe("add a note to Notes");
    expect(humanToolAction("list_events", "Calendar")).toBe("look up an event in Calendar");
    expect(humanToolAction("frobnicate", "Notes")).toBe("use Notes");
    const [row] = needRows({ roomName: "Main", pendingActions: [action("append_note", { note: "plan", body: { a: 1, b: [2, 3] } })], questions: {}, seats: [], now: Date.now() });
    expect(row!.sentence).toBe("Duet wants to add a note to Notes.");
    expect(row!.sentence).not.toMatch(/append_note/);
    expect(row!.meta).toMatch(/^in Main, /);
    // The argument lines are plain: every leaf has a line, no braces or quotes.
    const lines = row!.kind === "tool" ? row!.lines : [];
    expect(lines.length).toBeGreaterThanOrEqual(3);
    for (const l of lines) expect(`${l.label} ${l.value}`).not.toMatch(/[{}"]/);
  });

  it("leave out expired requests", () => {
    const old = { ...action("append_note", {}), expiresAt: Date.now() - 1 };
    expect(needRows({ roomName: "Main", pendingActions: [old], questions: {}, seats: [], now: Date.now() })).toEqual([]);
  });
});

describe("Changed since you looked (8.5)", () => {
  const item = (id: string, kind: string, updatedAt: number, extra: Record<string, unknown> = {}) =>
    ({ artifact: { id, kind, author: "duet", filedBy: null, updatedAt, currentVersion: 1, ...extra }, roomId: "r", roomName: "Main", pinned: false }) as unknown as PlaygroundArtifactItem;
  const made = (at: number, madeBy: "duet" | "owner" = "duet") => ({ createdAt: at, madeBy });
  it("is empty on a first visit, leaves out what the owner filed, files and links, and sorts by the version's time, newest first", () => {
    const items = [
      item("old", "blocks", 5),
      item("doc", "blocks", 20),
      item("code", "code", 30),
      item("filed", "csv", 40, { filedBy: "owner" }),
      item("pdf", "pdf", 50),
      item("link", "link", 50),
    ];
    const versions = new Map(items.map((i) => [i.artifact.id, made(i.artifact.updatedAt)]));
    expect(changedSince(items, null, versions)).toEqual([]);
    expect(changedSince(items, 10, versions).map((i) => i.artifact.id)).toEqual(["code", "doc"]);
  });

  it("counts the version, not updatedAt: ticking an item or the owner's own edit is not an agent's change", () => {
    // A tick bumps updatedAt but not the version; the owner's own edit is a version the owner made.
    const ticked = item("ticked", "blocks", 90);
    const edited = item("edited", "blocks", 80, { author: "instinct" });
    const real = item("real", "blocks", 70);
    const unchecked = item("unchecked", "blocks", 95);
    const versions = new Map([
      ["ticked", made(5)],
      ["edited", made(80, "owner")],
      ["real", made(70)],
    ]);
    expect(changedSince([ticked, edited, real, unchecked], 10, versions).map((i) => i.artifact.id)).toEqual(["real"]);
  });
});

describe("M5 places carry nothing the look bans", () => {
  const files = [
    "features/today/TodayPlace.tsx",
    "features/today/needs.ts",
    "features/playground/PlaygroundPlace.tsx",
    "features/playground/ShelfTextThumb.tsx",
    "features/agents/AgentsPlace.tsx",
    "features/presence/PeopleRow.tsx",
    "features/presence/DoctorSheet.tsx",
    "features/presence/RoomRules.tsx",
    "styles/places.css",
    "styles/presence.css",
  ];
  it.each(files)("%s", (f) => {
    const text = fs.readFileSync(path.resolve(__dirname, "../..", f), "utf8");
    expect(text).not.toMatch(/Newsreader|Instrument|Doto|serif|italic|backdrop-filter|font-family-read|font-family-count|\bslip|glass/i);
    expect(text).not.toMatch(/--color-|--type-|--space-|--radius-|--motion-/);
    expect(text).not.toMatch(/ui\/(Key|Mark)"/);
  });
});
