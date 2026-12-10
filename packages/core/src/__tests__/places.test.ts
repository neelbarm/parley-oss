/**
 * Ownership: Unit tests for places, hotkeys, badges and reaction glyphs (`places.ts`, `reactions.ts`).
 */

import { describe, expect, it } from "vitest";
import {
  DESKS,
  MAX_ROOM_HOTKEYS,
  PLACES,
  PLACE_LABELS,
  PLACE_SIDEBAR_ORDER,
  PLACE_TAB_ORDER,
  deskEmptyTitle,
  hotkeyDigitForRoomIndex,
  placeBadge,
  placeForHotkey,
} from "../places";
import {
  AGENT_REACTION_GLYPHS,
  OWNER_REACTION_GLYPHS,
  REACTION_GLYPHS,
  REACTION_ICON,
  canReact,
  isCapsuleGlyph,
  normalizeReactionGlyph,
  passSentence,
  readAndPassedSentence,
} from "../reactions";

describe("places", () => {
  it("is exactly four places with labels, in tab and sidebar order", () => {
    expect([...PLACES]).toEqual(["today", "chats", "playground", "agents"]);
    expect([...PLACE_TAB_ORDER]).toEqual(["today", "chats", "playground", "agents"]);
    expect([...PLACE_SIDEBAR_ORDER].sort()).toEqual([...PLACES].sort());
    expect(PLACE_LABELS).toEqual({ today: "Today", chats: "Chats", playground: "Playground", agents: "Agents" });
    expect([...DESKS]).toEqual(["growth", "news", "jobs"]);
  });

  it("maps the hotkey digits", () => {
    expect(placeForHotkey("1")).toEqual({ place: "today" });
    expect(placeForHotkey("2")).toEqual({ place: "playground" });
    expect(placeForHotkey("0")).toEqual({ place: "agents" });
    expect(placeForHotkey("3")).toEqual({ place: "chats", roomIndex: 0 });
    expect(placeForHotkey("9")).toEqual({ place: "chats", roomIndex: 6 });
    expect(placeForHotkey("a")).toBeNull();
    expect(placeForHotkey("10")).toBeNull();
    expect(placeForHotkey("")).toBeNull();
  });

  it("round-trips room index to digit for the first seven rooms only", () => {
    expect(MAX_ROOM_HOTKEYS).toBe(7);
    for (let i = 0; i < 7; i += 1) {
      const digit = hotkeyDigitForRoomIndex(i)!;
      expect(placeForHotkey(digit)).toEqual({ place: "chats", roomIndex: i });
    }
    expect(hotkeyDigitForRoomIndex(7)).toBeNull();
    expect(hotkeyDigitForRoomIndex(-1)).toBeNull();
  });

  it("shows counts for Today and Chats only, hidden at zero", () => {
    expect(placeBadge("today", { dueToday: 3, unreadRooms: 1 })).toBe(3);
    expect(placeBadge("today", { dueToday: 0, unreadRooms: 4 })).toBeNull();
    expect(placeBadge("chats", { dueToday: 3, unreadRooms: 2 })).toBe(2);
    expect(placeBadge("chats", { dueToday: 3, unreadRooms: 0 })).toBeNull();
    expect(placeBadge("playground", { dueToday: 9, unreadRooms: 9 })).toBeNull();
    expect(placeBadge("agents", { dueToday: 9, unreadRooms: 9 })).toBeNull();
  });

  it("builds the empty desk title", () => {
    expect(deskEmptyTitle("growth")).toBe("Nobody keeps Growth.");
  });
});

describe("reaction glyphs", () => {
  it("is a closed set of six drawn glyphs; Pass has no icon and no capsule", () => {
    expect([...REACTION_GLYPHS]).toEqual(["yes", "no", "keep", "unclear", "later", "pass"]);
    expect(REACTION_ICON).toEqual({ yes: "tick", no: "cross", keep: "bookmark", unclear: "question", later: "clock", pass: null });
    expect(isCapsuleGlyph("pass")).toBe(false);
    expect(isCapsuleGlyph("keep")).toBe(true);
  });

  it("owner uses five (with Keep), agents use four plus Pass (no Keep)", () => {
    expect([...OWNER_REACTION_GLYPHS]).toEqual(["yes", "no", "keep", "unclear", "later"]);
    expect([...AGENT_REACTION_GLYPHS]).toEqual(["yes", "no", "unclear", "later", "pass"]);
    expect(canReact("owner", "keep")).toBe(true);
    expect(canReact("owner", "pass")).toBe(false);
    expect(canReact("agent", "pass")).toBe(true);
    expect(canReact("agent", "keep")).toBe(false);
  });

  it("renders old emoji rows as Yes and builds the Pass sentence", () => {
    expect(normalizeReactionGlyph("\u{1F44D}")).toBe("yes");
    expect(normalizeReactionGlyph(undefined)).toBe("yes");
    expect(normalizeReactionGlyph("later")).toBe("later");
    expect(passSentence("Muse")).toBe("Muse passed.");
    expect(readAndPassedSentence("Muse")).toBe("Muse read this and passed.");
  });
});
