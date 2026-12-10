// Ownership: tests for session-error detection and tolerant artifact/feed Convex schemas.
import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";
import { artifactDetailSchema, artifactSummarySchema, feedSchema, isSessionError } from "./convexApi";

describe("isSessionError", () => {
  it("is true for the server's UNAUTHORIZED ConvexError", () => {
    expect(isSessionError(new ConvexError({ code: "UNAUTHORIZED", message: "Device session is invalid or revoked" }))).toBe(true);
  });
  it("is false for other structured errors", () => {
    expect(isSessionError(new ConvexError({ code: "VALIDATION_ERROR", message: "Unauthorized-looking text" }))).toBe(false);
    expect(isSessionError(new ConvexError({ code: "RATE_LIMITED", message: "slow down" }))).toBe(false);
  });
  it("never matches on message text alone", () => {
    expect(isSessionError(new Error("Unauthorized"))).toBe(false);
    expect(isSessionError(new Error("Invalid or revoked session"))).toBe(false);
    expect(isSessionError(new Error("[Request ID: x] Server Error: unauthorised network failure"))).toBe(false);
    expect(isSessionError("unauthorized")).toBe(false);
    expect(isSessionError(null)).toBe(false);
    expect(isSessionError(new ConvexError("UNAUTHORIZED"))).toBe(false);
  });
});

describe("tolerant artifact and feed schemas", () => {
  const baseSummary = {
    id: "art-1",
    author: "duet",
    title: "Clip",
    currentVersion: 1,
    filedBy: "owner",
    ticks: {},
    slug: null,
    pinOrder: null,
    hasControlChars: false,
    createdAt: 1,
    updatedAt: 1,
  };

  it("accepts audio, video, unknown future kinds, and optional preview metadata on summaries", () => {
    const preview = {
      bytes: 4096,
      mime: "audio/wav",
      durationMs: 1200,
      width: null,
      height: null,
      pageCount: null,
      waveform: new Array(48).fill(100),
      futurePreviewField: "ignored",
    };
    const parsed = artifactSummarySchema.array().parse([
      { ...baseSummary, id: "a-audio", kind: "audio", preview },
      { ...baseSummary, id: "a-video", kind: "video", preview: { bytes: 8192, mime: "video/mp4", durationMs: 5000, width: 1080, height: 1920, pageCount: null, waveform: null } },
      { ...baseSummary, id: "a-holo", kind: "hologram", preview: null },
      { ...baseSummary, id: "a-legacy", kind: "markdown" },
    ]);
    expect(parsed.map((a) => a.kind)).toEqual(["audio", "video", "hologram", "markdown"]);
    expect(parsed[0]?.preview?.durationMs).toBe(1200);
    expect(parsed[0]?.preview?.waveform).toHaveLength(48);
    expect(parsed[1]?.preview?.width).toBe(1080);
    expect(parsed[2]?.preview).toBeNull();
    expect(parsed[3]?.preview).toBeUndefined();
  });

  it("accepts audio, video, unknown kinds, and preview metadata in artifactDetailSchema", () => {
    const parsed = artifactDetailSchema.parse({
      artifact: { ...baseSummary, kind: "hologram" },
      versions: [
        {
          id: "v-1",
          n: 1,
          kind: "hologram",
          title: "Holo",
          size: 42,
          madeBy: "muse",
          url: null,
          createdAt: 2,
          preview: { bytes: 42, mime: "application/x-holo", durationMs: null, width: 640, height: 480, pageCount: null, waveform: null },
        },
      ],
    });
    expect(parsed?.artifact.kind).toBe("hologram");
    expect(parsed?.versions[0]?.kind).toBe("hologram");
    expect(parsed?.versions[0]?.preview?.width).toBe(640);
  });

  it("tolerates unknown via/status/mentions and extra fields in feedSchema", () => {
    const parsed = feedSchema.parse({
      roomName: "Main",
      roomPaused: false,
      nextSeq: 2,
      hasMore: false,
      messages: [
        {
          id: "m1",
          seq: 1,
          author: "duet",
          authorType: "agent",
          text: "hello",
          replyTo: null,
          mentions: ["muse", "future_bot"],
          artifactId: null,
          artifactVersion: null,
          askId: null,
          topic: null,
          via: "future_transport",
          clientId: null,
          status: "future_status",
          hop: 0,
          hasControlChars: false,
          createdAt: 1,
          reactions: [],
        },
      ],
    });
    expect(parsed.messages[0]?.mentions).toEqual(["muse"]);
    expect(parsed.messages[0]?.via).toBe("mcp");
    expect(parsed.messages[0]?.status).toBe("sent");
  });
});

describe("B12 fields are optional on the wire", () => {
  const msg = { id: "m1", seq: 1, author: "owner", authorType: "human", text: "x", replyTo: null, mentions: [], artifactId: null, artifactVersion: null, askId: null, topic: null, via: "app", clientId: null, status: "sent", hop: 0, hasControlChars: false, createdAt: 1 };
  it("reads a feed message with no aside or sealed, and with both", () => {
    const plain = feedSchema.parse({ roomName: "R", roomPaused: false, nextSeq: 2, hasMore: false, messages: [msg] });
    expect(plain.messages[0]).toBeTruthy();
    const marked = feedSchema.parse({ roomName: "R", roomPaused: false, nextSeq: 2, hasMore: false, messages: [{ ...msg, aside: true, sealed: true }] });
    expect(marked.messages[0]).toMatchObject({ aside: true, sealed: true });
  });
  it("does not choke on a wrong-typed sealed", () => {
    const r = feedSchema.parse({ roomName: "R", roomPaused: false, nextSeq: 2, hasMore: false, messages: [{ ...msg, sealed: "yes" }] });
    expect(r.messages[0]).toMatchObject({ sealed: false });
  });
});
