/**
 * Ownership: Unit tests for Zod schemas, block catalog validation, and control/bidi inspection.
 */

import { describe, expect, it } from "vitest";
import { MAX_ARTIFACT_BYTES } from "../constants";
import {
  artifactSchema,
  artifactVersionSchema,
  blocksArtifactSchema,
  messageSchema,
  ownerPairDeviceInputSchema,
  postArtifactInputSchema,
  postMessageInputSchema,
  validateArtifactContent,
} from "../schemas";
import {
  constantTimeEqual,
  hasControlOrBidiChars,
  inspectUntrustedText,
  sha256Hex,
  stripControlAndBidiChars,
} from "../text";

describe("schemas and validation", () => {
  it("validates all 7 block catalog types and rejects unknown fields/types", () => {
    const valid = {
      blocks: [
        { type: "heading", level: 2, text: "Agenda" },
        { type: "text", text: "Notes" },
        { type: "checklist", items: [{ id: "a1", text: "Task 1", done: false }] },
        { type: "table", headers: ["A", "B"], rows: [["1", "2"]] },
        { type: "callout", tone: "warn", title: "Watch", text: "Careful" },
        {
          type: "link_list",
          items: [{ label: "Docs", url: "https://example.com/docs" }],
        },
        { type: "draft", recipient: "Duet", subject: "Hi", text: "Draft body" },
      ],
    };

    const parsed = blocksArtifactSchema.safeParse(valid);
    expect(parsed.success).toBe(true);

    const unknownType = validateArtifactContent(
      "blocks",
      JSON.stringify({ blocks: [{ type: "script", code: "alert(1)" }] }),
    );
    expect(unknownType.ok).toBe(false);

    const extraField = validateArtifactContent(
      "blocks",
      JSON.stringify({ blocks: [{ type: "text", text: "ok", extra: true }] }),
    );
    expect(extraField.ok).toBe(false);

    const badLink = validateArtifactContent(
      "blocks",
      JSON.stringify({
        blocks: [
          { type: "link_list", items: [{ label: "Bad", url: "javascript:alert(1)" }] },
        ],
      }),
    );
    expect(badLink.ok).toBe(false);

    const badTable = validateArtifactContent(
      "blocks",
      JSON.stringify({
        blocks: [{ type: "table", headers: ["A", "B"], rows: [["only-one"]] }],
      }),
    );
    expect(badTable.ok).toBe(false);
  });

  it("enforces 200 KB artifact cap and strict boundary schemas", () => {
    const tooBig = validateArtifactContent(
      "markdown",
      "x".repeat(MAX_ARTIFACT_BYTES + 1),
    );
    expect(tooBig.ok).toBe(false);

    const badJson = validateArtifactContent("json", "{not-json");
    expect(badJson.ok).toBe(false);

    expect(
      postMessageInputSchema.safeParse({
        text: "hello",
        idempotency_key: "k1",
        author: "spoof",
      }).success,
    ).toBe(false);

    expect(
      postArtifactInputSchema.safeParse({
        title: "t",
        kind: "markdown",
        content: "hi",
        idempotency_key: "k1",
        extra: 1,
      }).success,
    ).toBe(false);

    expect(
      ownerPairDeviceInputSchema.safeParse({
        setupCode: "abc",
        deviceName: "Mac",
        platform: "mac",
      }).success,
    ).toBe(true);
  });

  it("flags control, zero-width, line/paragraph separator, and bidi characters without mutating raw stored text", async () => {
    expect(hasControlOrBidiChars("Normal\n\ttext")).toBe(false);
    expect(hasControlOrBidiChars("spoof\u202Etxt")).toBe(true);
    expect(hasControlOrBidiChars("bell\u0007")).toBe(true);
    expect(hasControlOrBidiChars("zwsp\u200Bhere")).toBe(true);
    expect(hasControlOrBidiChars("zwnj\u200Chere")).toBe(true);
    expect(hasControlOrBidiChars("zwj\u200Dhere")).toBe(true);
    expect(hasControlOrBidiChars("!\u200D[x]")).toBe(true);
    expect(hasControlOrBidiChars("\u{1F468}\u200D\u{1F469}\u200D\u{1F467}")).toBe(false);
    expect(hasControlOrBidiChars("\u{1F3F3}\uFE0F\u200D\u{1F308}")).toBe(false);
    expect(hasControlOrBidiChars("\u{1F468}\u{1F3FB}\u200D\u{1F4BB}")).toBe(false);
    expect(hasControlOrBidiChars("\u{1F600}\u200D")).toBe(true);
    expect(stripControlAndBidiChars("a\u200D\u{1F468}\u200D\u{1F469}b\u200Dc")).toBe("a\u{1F468}\u200D\u{1F469}bc");
    expect(hasControlOrBidiChars("bom\uFEFFhere")).toBe(true);
    expect(hasControlOrBidiChars("ls\u2028here")).toBe(true);
    expect(hasControlOrBidiChars("ps\u2029here")).toBe(true);

    const inspected = inspectUntrustedText(
      "Hello\u202Eworld\u200B\uFEFF\u2028\u0000!",
    );
    expect(inspected.hasControlChars).toBe(true);
    expect(inspected.raw).toBe("Hello\u202Eworld\u200B\uFEFF\u2028\u0000!");
    expect(inspected.displayPlainText).toBe("Helloworld!");

    const h1 = await sha256Hex("parley");
    const h2 = await sha256Hex("parley");
    expect(h1).toBe(h2);
    expect(constantTimeEqual(h1, h2)).toBe(true);
    expect(constantTimeEqual(h1, "0".repeat(64))).toBe(false);
  });

  it("tolerates audio, video, preview metadata and additive fields in client schemas", () => {
    const preview = {
      bytes: 1234,
      mime: "audio/wav",
      durationMs: 100,
      width: null,
      height: null,
      pageCount: null,
      waveform: Array.from({ length: 48 }, (_, i) => i),
    };
    // B1: the parser knows stored + live kinds only; an unknown kind is normalised to a file card by the view-model.
    for (const kind of ["audio", "video", "map"]) {
      const art = artifactSchema.safeParse({
        id: `art_${kind}`,
        roomId: "room_1",
        author: "owner",
        title: `Sample ${kind}`,
        kind,
        currentVersion: 1,
        createdAt: 1,
        updatedAt: 2,
        preview,
        futureField: "ignored-safely",
      });
      expect(art.success).toBe(true);

      const ver = artifactVersionSchema.safeParse({
        id: `ver_${kind}`,
        artifactId: `art_${kind}`,
        n: 1,
        kind,
        title: `Sample ${kind}`,
        mime: "application/octet-stream",
        size: 1234,
        sha256: "a".repeat(64),
        madeBy: "owner",
        url: null,
        hasStorage: true,
        preview,
        createdAt: 1,
        futureVersionField: 42,
      });
      expect(ver.success).toBe(true);
    }

    const msg = messageSchema.safeParse({
      id: "m1",
      seq: 1,
      author: "owner",
      authorType: "human",
      text: "hi",
      mentions: [],
      via: "app",
      hop: 0,
      createdAt: 1,
      futureMsgField: true,
    });
    // Merge of build B4: the message shape is strict again (it names the v5 fields); other client shapes stay tolerant.
    expect(msg.success).toBe(false);
  });
});

describe("message schema tolerates the v5 feed fields", async () => {
  const { messageSchema, glyphGroupSchema } = await import("../schemas");
  const { REACTION_GLYPHS } = await import("../reactions");
  const base = {
    id: "m1",
    seq: 1,
    author: "muse",
    authorType: "agent",
    text: "Which night?",
    mentions: [],
    via: "mcp",
    hop: 0,
    createdAt: 1,
  } as const;
  const question = {
    id: "q1",
    agent: "muse",
    text: "Which night?",
    options: ["Friday", "Saturday"],
    allowText: true,
    status: "open",
    answerIndex: null,
    answerText: null,
    answeredAt: null,
    answerMessageId: null,
    expiresAt: 5,
    createdAt: 1,
  };

  it("keeps glyphs, question, questionId and answerToQuestionId on a parsed row", () => {
    const row = {
      ...base,
      glyphs: [{ glyph: "yes", participants: ["duet"], notes: [{ participant: "duet", note: "Agreed." }] }],
      questionId: "q1",
      answerToQuestionId: null,
      question,
    };
    const parsed = messageSchema.parse(row);
    expect(parsed).toEqual(row);
    expect(messageSchema.parse({ ...row, answerToQuestionId: "q0", question: null }).question).toBeNull();
  });

  it("still parses a row without them, and still rejects unknown fields", () => {
    expect(messageSchema.safeParse(base).success).toBe(true);
    expect(messageSchema.safeParse({ ...base, surprise: 1 }).success).toBe(false);
    expect(messageSchema.safeParse({ ...base, question: { ...question, extra: 1 } }).success).toBe(false);
    expect(messageSchema.safeParse({ ...base, question: { ...question, status: "weird" } }).success).toBe(false);
  });

  it("the glyph list mirrors REACTION_GLYPHS", () => {
    expect([...glyphGroupSchema.shape.glyph.options].sort()).toEqual([...REACTION_GLYPHS].sort());
  });
});
