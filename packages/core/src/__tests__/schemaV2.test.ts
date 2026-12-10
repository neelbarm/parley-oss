/**
 * Ownership: Core tests for the schema v2 additions (`packages/core/src/__tests__/schemaV2.test.ts`):
 * reply modes, guidance and role schemas, token scopes, seeded slip paper, legacy emoji glyphs.
 */

import { describe, expect, it } from "vitest";
import {
  AGENT_HANDLES,
  DEFAULT_REPLY_MODE,
  DEFAULT_TOKEN_SCOPES,
  REPLY_MODES,
  TOKEN_SCOPES,
  defaultSlipPaper,
  glyphForLegacyEmoji,
  ownerCreateTokenInputSchema,
  ownerRoomMemberSetInputSchema,
  ownerRoomUpdateInputSchema,
  roomGuidanceSchema,
} from "../index";

describe("schema v2 core", () => {
  it("reply modes default to today's rule", () => {
    expect([...REPLY_MODES]).toEqual(["mentioned", "after_owner", "muted"]);
    expect(DEFAULT_REPLY_MODE).toBe("after_owner");
  });

  it("token scopes widen but the default set does not", () => {
    expect([...TOKEN_SCOPES]).toEqual(["chat:read", "chat:post", "artifacts:write", "artifacts:read", "objects:write", "today:write"]);
    expect([...DEFAULT_TOKEN_SCOPES]).toEqual(["chat:read", "chat:post", "artifacts:write"]);
    expect(ownerCreateTokenInputSchema.safeParse({ participant: "duet", scopes: [...TOKEN_SCOPES] }).success).toBe(true);
    expect(ownerCreateTokenInputSchema.safeParse({ participant: "duet", scopes: ["admin"] }).success).toBe(false);
  });

  it("guidance: trimmed, newlines allowed, at most 1,000 chars, no control or bidi characters", () => {
    expect(roomGuidanceSchema.parse("  Be brief.\nCite.  ")).toBe("Be brief.\nCite.");
    expect(roomGuidanceSchema.safeParse("x".repeat(1000)).success).toBe(true);
    expect(roomGuidanceSchema.safeParse("x".repeat(1001)).success).toBe(false);
    expect(roomGuidanceSchema.safeParse("a‮b").success).toBe(false);
    expect(roomGuidanceSchema.safeParse("a\u0007b").success).toBe(false);
    expect(ownerRoomUpdateInputSchema.safeParse({ guidance: null }).success).toBe(true);
    expect(ownerRoomUpdateInputSchema.safeParse({ name: "x" }).success).toBe(true);
  });

  it("member settings: agent handle, one-line role <= 40, known reply mode, at least one of them", () => {
    const ok = (v: unknown) => ownerRoomMemberSetInputSchema.safeParse(v).success;
    expect(ok({ participant: "duet", role: "skeptic" })).toBe(true);
    expect(ok({ participant: "duet", replyMode: "muted" })).toBe(true);
    expect(ok({ participant: "duet", role: null, replyMode: "mentioned" })).toBe(true);
    expect(ok({ participant: "duet" })).toBe(false);
    expect(ok({ participant: "host", role: "chair" })).toBe(false);
    expect(ok({ participant: "owner", replyMode: "muted" })).toBe(false);
    expect(ok({ participant: "duet", replyMode: "loud" })).toBe(false);
    expect(ok({ participant: "duet", role: "x".repeat(41) })).toBe(false);
    expect(ok({ participant: "duet", role: "a\nb" })).toBe(false);
    expect(ok({ participant: "duet", role: "ok", extra: 1 })).toBe(false);
  });

  it("seeded paper is the tokens-v5 hex for each agent", () => {
    for (const handle of AGENT_HANDLES) {
      const paper = defaultSlipPaper(handle);
      for (const value of Object.values(paper)) expect(value).toMatch(/^#[0-9A-F]{6}$/);
    }
    expect(defaultSlipPaper("dots")).toEqual({ day: "#E1EEF8", dayEdge: "#A8CBE3", night: "#153650", nightEdge: "#245A80" });
  });

  it("legacy emoji map to the nearest glyph, default yes", () => {
    expect(glyphForLegacyEmoji("\u{1F44D}")).toBe("yes");
    expect(glyphForLegacyEmoji("\u{1F44E}")).toBe("no");
    expect(glyphForLegacyEmoji("❌")).toBe("no");
    expect(glyphForLegacyEmoji("❓")).toBe("unclear");
    expect(glyphForLegacyEmoji("⏰")).toBe("later");
    expect(glyphForLegacyEmoji("\u{1F4CC}")).toBe("keep");
    expect(glyphForLegacyEmoji("pass")).toBe("pass");
    expect(glyphForLegacyEmoji("anything")).toBe("yes");
  });
});
