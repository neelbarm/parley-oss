/**
 * Ownership: Unit tests for mention parsing and segmentation (ASCII `@`, fullwidth `＠`, case-insensitive, word boundaries).
 */

import { describe, expect, it } from "vitest";
import {
  extractMentions,
  hasEveryoneMention,
  parseMentionMatches,
  segmentTextWithMentions,
} from "../mentions";

describe("mention parsing and highlighting", () => {
  it("extracts case-insensitive ASCII @handle mentions with word boundaries", () => {
    expect(extractMentions("@Duet please check with @MUSE and @instinct.")).toEqual([
      "duet",
      "muse",
      "instinct",
    ]);
    expect(extractMentions("(@dots) and @Host!")).toEqual(["dots", "host"]);
    expect(extractMentions("@duet @DUET @duet")).toEqual(["duet"]);
  });

  it("accepts fullwidth ＠handle mentions", () => {
    expect(extractMentions("＠Duet and ＠muse?")).toEqual(["duet", "muse"]);
    const matches = parseMentionMatches("Ping ＠Dots now");
    expect(matches).toEqual([
      { handle: "dots", raw: "＠Dots", start: 5, end: 10 },
    ]);
  });

  it("rejects email addresses, Unicode letters, and hyphenated identifiers", () => {
    expect(extractMentions("email a@muse.ai and foo@duet")).toEqual([]);
    expect(extractMentions("@duet123 @muse_bot @instinct2")).toEqual([]);
    expect(extractMentions("not_a_mention@host")).toEqual([]);
    expect(extractMentions("café@muse")).toEqual([]);
    expect(extractMentions("cafe\u0301@muse")).toEqual([]);
    expect(extractMentions("@muse-bot and @duet-v2")).toEqual([]);
    expect(extractMentions("@museé")).toEqual([]);
    expect(extractMentions("👋@muse and @duet—thanks!")).toEqual(["muse", "duet"]);
  });

  it("handles @everyone and segments text cleanly for highlight rendering", () => {
    expect(hasEveryoneMention("Hey @EVERYONE check in")).toBe(true);
    expect(hasEveryoneMention("Hey ＠everyone")).toBe(true);
    expect(hasEveryoneMention("email@everyone.com")).toBe(false);
    expect(extractMentions("@everyone check")).toEqual([]);

    const segments = segmentTextWithMentions("Ask @Duet and ＠muse please.");
    expect(segments).toEqual([
      { type: "text", text: "Ask " },
      { type: "mention", text: "@Duet", handle: "duet" },
      { type: "text", text: " and " },
      { type: "mention", text: "＠muse", handle: "muse" },
      { type: "text", text: " please." },
    ]);
  });
});
