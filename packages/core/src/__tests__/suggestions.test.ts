/**
 * Ownership: Unit tests for suggestion-chip ranking rules, suppression, dedupe, and caps.
 */

import { describe, expect, it } from "vitest";
import type { ParticipantInfo, RoomArtifact, RoomAsk, RoomMessage, RoomPin } from "../schemas";
import { rankPostAnswerChips, rankSuggestionChips } from "../suggestions";

const baseParticipants: ParticipantInfo[] = [
  { handle: "owner", kind: "owner", displayName: "Owner", accent: "#D89B56", mode: "connected", paused: false },
  { handle: "host", kind: "host", displayName: "Host", accent: "#9BB968", mode: "connected", paused: false },
  { handle: "duet", kind: "agent", displayName: "Duet", accent: "#DF8264", mode: "connected", paused: false },
  { handle: "muse", kind: "agent", displayName: "Muse", accent: "#68B994", mode: "connected", paused: false },
  { handle: "instinct", kind: "agent", displayName: "Instinct", accent: "#DAA64C", mode: "connected", paused: false },
  { handle: "dots", kind: "agent", displayName: "Dots", accent: "#6BAED0", mode: "ping", paused: false },
];

function msg(seq: number, overrides?: Partial<RoomMessage>): RoomMessage {
  return {
    id: `m-${seq}`,
    seq,
    author: "owner",
    authorType: "human",
    text: `Message ${seq}`,
    mentions: [],
    via: "app",
    hop: 0,
    createdAt: 1_000_000 + seq * 1000,
    ...overrides,
  };
}

describe("suggestion chips", () => {
  const nowTs = 10_000_000;

  it("suppresses all chips when roomPaused or offline", () => {
    expect(
      rankSuggestionChips({
        messages: [],
        participants: baseParticipants,
        artifacts: [],
        pins: [],
        roomPaused: true,
        offline: false,
        nowTs,
      }),
    ).toEqual([]);

    expect(
      rankSuggestionChips({
        messages: [],
        participants: baseParticipants,
        artifacts: [],
        pins: [],
        roomPaused: false,
        offline: true,
        nowTs,
      }),
    ).toEqual([]);
  });

  it("returns up to 2 starter chips by default and 3 when maxChips=3", () => {
    const defaultChips = rankSuggestionChips({
      messages: [],
      participants: baseParticipants,
      artifacts: [],
      pins: [],
      roomPaused: false,
      offline: false,
      nowTs,
    });
    expect(defaultChips.length).toBe(2);
    expect(defaultChips.map((c) => c.id)).toEqual([
      "starter:ping_duet",
      "starter:build_today",
    ]);

    const chips = rankSuggestionChips({
      messages: [],
      participants: baseParticipants,
      artifacts: [],
      pins: [],
      roomPaused: false,
      offline: false,
      nowTs,
      maxChips: 3,
    });
    expect(chips.length).toBe(3);
    expect(chips.map((c) => c.id)).toEqual([
      "starter:ping_duet",
      "starter:build_today",
      "starter:ask_everyone",
    ]);
    for (const c of chips) {
      expect(c.label.length).toBeLessThanOrEqual(28);
    }
  });

  it("ranks Compare answers, Ping @Dots, Make chips, and deduplicates pinned Today brief", () => {
    const ask: RoomAsk = {
      id: "ask-1",
      messageId: "m-1",
      question: "Best option?",
      targets: ["duet", "muse", "instinct", "dots"],
      answers: { duet: "m-2", muse: "m-3" },
      compareArtifactId: null,
      createdAt: 1_000_000,
      updatedAt: 1_003_000,
    };
    const today: RoomArtifact = {
      id: "art-today",
      roomId: "r-1",
      author: "host",
      title: "Today",
      kind: "blocks",
      currentVersion: 1,
      slug: "today",
      createdAt: 1_000_000,
      updatedAt: 1_000_000,
    };
    const pins: RoomPin[] = [{ artifactId: "art-today", order: 0 }];

    const chips = rankSuggestionChips({
      messages: [
        msg(1, { mentions: ["dots"] }),
        msg(2, { author: "duet", authorType: "agent", via: "mcp" }),
        msg(3, { author: "muse", authorType: "agent", via: "mcp" }),
        msg(4, { author: "owner" }),
      ],
      participants: baseParticipants,
      artifacts: [today],
      pins,
      activeAsk: ask,
      roomPaused: false,
      offline: false,
      nowTs,
      localHour: 9,
      maxChips: 3,
    });

    expect(chips.length).toBe(3);
    expect(chips[0]!.label).toBe("Compare answers");
    expect(chips[1]!.label).toBe("Ping @Dots");
    expect(chips[2]!.label).toBe("Make decision memo");
    expect(chips.some((c) => c.id === "brief:refresh_today")).toBe(false);
  });

  it("returns post-answer chips (max 2 by default) only for the latest active turn", () => {
    expect(
      rankPostAnswerChips({
        isLatestTurn: false,
        roomPaused: false,
        offline: false,
      }),
    ).toEqual([]);

    const latest = rankPostAnswerChips({
      isLatestTurn: true,
      roomPaused: false,
      offline: false,
    });
    expect(latest.length).toBe(2);
    expect(latest.map((c) => c.label)).toEqual([
      "Turn into checklist",
      "Compare with Muse",
    ]);

    const latestThree = rankPostAnswerChips({
      isLatestTurn: true,
      roomPaused: false,
      offline: false,
      maxChips: 3,
    });
    expect(latestThree.length).toBe(3);
    expect(latestThree.map((c) => c.label)).toEqual([
      "Turn into checklist",
      "Compare with Muse",
      "Draft reply",
    ]);
  });

  it("produces Host-aware chips (Make a to-do list, Compare answers, Refresh Today, Ask everyone), suppresses when Host is thinking, and never repeats dismissed ones", () => {
    const afterHost = rankSuggestionChips({
      messages: [
        msg(1, { author: "owner", text: "@host summarize" }),
        msg(2, { author: "host", authorType: "agent", via: "host", status: "done", text: "Summary" }),
      ],
      participants: baseParticipants,
      artifacts: [],
      pins: [],
      roomPaused: false,
      offline: false,
      nowTs,
      hostStatus: "active",
    });
    expect(afterHost.length).toBe(2);
    expect(afterHost.map((c) => c.label)).toEqual([
      "Make a to-do list",
      "Ask everyone",
    ]);

    // Dismissing "make:todo_list" prevents repeating it and surfaces "Refresh Today"
    const afterDismiss = rankSuggestionChips({
      messages: [
        msg(1, { author: "owner", text: "@host summarize" }),
        msg(2, { author: "host", authorType: "agent", via: "host", status: "done", text: "Summary" }),
      ],
      participants: baseParticipants,
      artifacts: [],
      pins: [],
      roomPaused: false,
      offline: false,
      nowTs,
      localHour: 9,
      dismissedIds: ["make:todo_list"],
    });
    expect(afterDismiss.map((c) => c.label)).toEqual([
      "Ask everyone",
      "Refresh Today",
    ]);

    // Suppresses Host-triggering chips while Host is thinking
    const whileThinking = rankSuggestionChips({
      messages: [msg(1, { author: "owner", text: "@host summarize" })],
      participants: baseParticipants,
      artifacts: [],
      pins: [],
      roomPaused: false,
      offline: false,
      nowTs,
      localHour: 9,
      hostThinking: true,
    });
    expect(whileThinking).toEqual([]);
  });
});
