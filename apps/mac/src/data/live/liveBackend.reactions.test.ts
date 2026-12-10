// Ownership: MAC5 on the live backend — glyphs and question cards read from every feed site, the owner's toggle and the owner's answer go to
// `messages:toggleReaction` and `questions:answer` (never `messages:send`), offline refuses, unknown shapes never fail the feed.
import { describe, expect, it, vi, beforeEach } from "vitest";

type Handler = (value: unknown) => void;
const fake = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  queries: [] as Array<{ name: string; args: Record<string, unknown> }>,
  mutations: [] as Array<{ name: string; args: Record<string, unknown> }>,
  older: null as unknown,
  answerResult: null as unknown,
  failToggle: false,
  deferToggle: false,
  rejectToggle: null as null | ((err: Error) => void),
}));

vi.mock("convex/browser", async () => {
  const { getFunctionName: nameOf } = await import("convex/server");
  class ConvexClient {
    onUpdate(ref: never, _args: Record<string, unknown>, cb: Handler) {
      fake.handlers.set(nameOf(ref), cb);
      return () => undefined;
    }
    subscribeToConnectionState() {
      return () => undefined;
    }
    connectionState() {
      return { isWebSocketConnected: true, hasEverConnected: true };
    }
    async query(ref: never, args: Record<string, unknown>) {
      const name = nameOf(ref);
      fake.queries.push({ name, args });
      return name === "messages:feed" ? fake.older : null;
    }
    async mutation(ref: never, args: Record<string, unknown>) {
      const name = nameOf(ref);
      fake.mutations.push({ name, args });
      if (name === "messages:toggleReaction" && fake.deferToggle) {
        return new Promise((_, rej) => {
          fake.rejectToggle = rej;
        });
      }
      if (name === "messages:toggleReaction" && fake.failToggle) throw new Error("nope");
      if (name === "messages:toggleReaction") return { added: true };
      if (name === "questions:answer") return fake.answerResult ?? { deduped: false, messageId: "m99", seq: 99 };
      return null;
    }
    async close() {}
  }
  return { ConvexClient };
});

import { LiveBackend } from "./liveBackend";
import type { KeyValueStore } from "./outboxPersistence";

const mem = (): KeyValueStore => {
  let v: string | null = null;
  return { getItem: () => v, setItem: (_k, x) => void (v = x), removeItem: () => void (v = null) };
};
const feedMsg = (seq: number, extra: Record<string, unknown> = {}) => ({
  id: `m${seq}`, seq, author: "muse", authorType: "agent", text: `t${seq}`, replyTo: null, mentions: [], artifactId: null,
  artifactVersion: null, askId: null, topic: null, via: "mcp", clientId: null, status: "sent", hop: 1, hasControlChars: false, createdAt: seq,
  reactions: [], glyphs: [], questionId: null, answerToQuestionId: null, question: null, ...extra,
});
const window_ = (messages: unknown[], hasMore = false) => ({ roomName: "Main", roomPaused: false, nextSeq: 99, hasMore, messages });
const card = (over: Record<string, unknown> = {}) => ({
  id: "q1", agent: "muse", text: "Which night?", options: ["Thursday", "Friday"], allowText: true, status: "open",
  answerIndex: null, answerText: null, answeredAt: null, answerMessageId: null, expiresAt: Date.now() + 3 * 86_400_000, createdAt: 1, ...over,
});
function start() {
  const backend = new LiveBackend("https://x.convex.cloud", "https://x.convex.site", "t".repeat(20), () => undefined, mem());
  const stop = backend.start();
  return { backend, stop };
}

beforeEach(() => {
  fake.handlers.clear();
  fake.queries.length = 0;
  fake.mutations.length = 0;
  fake.older = null;
  fake.answerResult = null;
  fake.failToggle = false;
  fake.deferToggle = false;
  fake.rejectToggle = null;
});

describe("glyphs and question cards from the feed", () => {
  it("fills reactions and questions by message id", () => {
    const { backend, stop } = start();
    fake.handlers.get("messages:feed")?.(
      window_([
        feedMsg(1, { glyphs: [{ glyph: "later", participants: ["muse"], notes: [{ participant: "muse", note: "After the budget." }] }] }),
        feedMsg(2, { questionId: "q1", question: card() }),
      ]),
    );
    expect(backend.getState().reactions["m1"]).toEqual([{ glyph: "later", participants: ["muse"], notes: [{ participant: "muse", note: "After the budget." }] }]);
    expect(backend.getState().questions["m2"]?.options).toEqual(["Thursday", "Friday"]);
    stop();
  });

  it("never fails the feed on an unknown glyph, an unknown status, a bad glyph block, or the old emoji rows", () => {
    const { backend, stop } = start();
    fake.handlers.get("messages:feed")?.(
      window_([
        feedMsg(1, {
          reactions: [{ emoji: "\u{1F44D}", count: 1, participants: ["owner"] }],
          glyphs: [{ glyph: "sparkle", participants: ["muse"], notes: [] }, { glyph: "yes", participants: ["owner", "future_bot"], notes: [] }],
        }),
        feedMsg(2, { glyphs: "not a list", question: card({ status: "future_status" }) }),
      ]),
    );
    const s = backend.getState();
    expect(s.messages).toHaveLength(2);
    expect(s.reactions["m1"]).toEqual([{ glyph: "yes", participants: ["owner"], notes: [] }]);
    expect(s.reactions["m2"]).toBeUndefined();
    expect(s.questions["m2"]?.status).not.toBe("open");
    expect(s.questions["m2"]?.status).toBe("unknown");
    stop();
  });

  it("keeps an entry's reference when the next window carries the same glyphs (neighbours do not redraw)", () => {
    const { backend, stop } = start();
    const g = [{ glyph: "yes", participants: ["owner"], notes: [] }];
    fake.handlers.get("messages:feed")?.(window_([feedMsg(1, { glyphs: g }), feedMsg(2)]));
    const first = backend.getState().reactions["m1"];
    fake.handlers.get("messages:feed")?.(window_([feedMsg(1, { glyphs: g.map((x) => ({ ...x })) }), feedMsg(2, { glyphs: [{ glyph: "no", participants: ["dots"], notes: [] }] })]));
    expect(backend.getState().reactions["m1"]).toBe(first);
    expect(backend.getState().reactions["m2"]).toBeDefined();
    stop();
  });

  it("a glyph removed on the server leaves the window's entry", () => {
    const { backend, stop } = start();
    fake.handlers.get("messages:feed")?.(window_([feedMsg(1, { glyphs: [{ glyph: "yes", participants: ["owner"], notes: [] }] })]));
    fake.handlers.get("messages:feed")?.(window_([feedMsg(1)]));
    expect(backend.getState().reactions["m1"]).toBeUndefined();
    stop();
  });

  it("older pages carry theirs too", async () => {
    const { backend, stop } = start();
    fake.handlers.get("messages:feed")?.(window_([feedMsg(5)], true));
    fake.older = window_([feedMsg(3, { glyphs: [{ glyph: "keep", participants: ["owner"], notes: [] }] }), feedMsg(4)], false);
    await backend.loadOlder();
    expect(backend.getState().reactions["m3"]?.[0]?.glyph).toBe("keep");
    stop();
  });
});

describe("the owner's reaction and the owner's answer", () => {
  it("toggles by glyph name (never an emoji) and shows the owner's dot at once", async () => {
    const { backend, stop } = start();
    fake.handlers.get("messages:feed")?.(window_([feedMsg(1)]));
    await backend.toggleReaction("m1", "keep");
    const call = fake.mutations.find((m) => m.name === "messages:toggleReaction");
    expect(call?.args["glyph"]).toBe("keep");
    expect(call?.args["messageId"]).toBe("m1");
    expect("emoji" in (call?.args ?? {})).toBe(false);
    expect(backend.getState().reactions["m1"]).toEqual([{ glyph: "keep", participants: ["owner"], notes: [] }]);
    stop();
  });

  it("puts the owner's dot back when the server refuses", async () => {
    const { backend, stop } = start();
    fake.handlers.get("messages:feed")?.(window_([feedMsg(1)]));
    fake.failToggle = true;
    await expect(backend.toggleReaction("m1", "yes")).rejects.toThrow();
    expect(backend.getState().reactions["m1"]).toBeUndefined();
    stop();
  });

  it("refused toggle re-applies toggleOwnerGlyph on current state (preserves newer neighbour reactions) and skips wrong room", async () => {
    const { backend, stop } = start();
    fake.deferToggle = true;
    fake.handlers.get("messages:feed")?.(window_([feedMsg(1)]));
    const p = backend.toggleReaction("m1", "yes");
    // While in flight, a fresh feed arrives with Muse's reaction (and owner already present).
    fake.handlers.get("messages:feed")?.(window_([feedMsg(1, { glyphs: [{ glyph: "yes", participants: ["owner", "muse"], notes: [] }] })]));
    fake.rejectToggle!(new Error("refused"));
    await expect(p).rejects.toThrow();
    expect(backend.getState().reactions["m1"]).toEqual([{ glyph: "yes", participants: ["muse"], notes: [] }]);
    // Also: if the room switched while in flight, the refusal does not touch the new room's reactions.
    const p2 = backend.toggleReaction("m1", "keep");
    backend.switchRoom("another");
    fake.rejectToggle!(new Error("refused"));
    await expect(p2).rejects.toThrow();
    expect(backend.getState().reactions).toEqual({});
    stop();
  });

  it("answers with the option's index through questions:answer: one call, no send", async () => {
    const { backend, stop } = start();
    fake.handlers.get("messages:feed")?.(window_([feedMsg(2, { question: card() })]));
    await backend.answerQuestion("q1", { option: 1 });
    const calls = fake.mutations.filter((m) => m.name === "questions:answer");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.args["questionId"]).toBe("q1");
    expect(calls[0]?.args["option"]).toBe(1);
    expect(fake.mutations.some((m) => m.name === "messages:send")).toBe(false);
    expect(backend.getState().questions["m2"]?.status).toBe("answered");
    expect(backend.getState().questions["m2"]?.answerMessageId).toBe("m99");
    stop();
  });

  it("reconciles answerIndex and messageId when questions:answer returns deduped=true", async () => {
    const { backend, stop } = start();
    fake.answerResult = { deduped: true, messageId: "m55", seq: 55, answerIndex: 0 };
    fake.handlers.get("messages:feed")?.(window_([feedMsg(2, { question: card() })]));
    await backend.answerQuestion("q1", { option: 1 });
    expect(backend.getState().questions["m2"]?.answerIndex).toBe(0);
    expect(backend.getState().questions["m2"]?.answerMessageId).toBe("m55");
    stop();
  });

  it("sends the owner's own words as text", async () => {
    const { backend, stop } = start();
    fake.handlers.get("messages:feed")?.(window_([feedMsg(2, { question: card() })]));
    await backend.answerQuestion("q1", { text: "Neither, walk in." });
    expect(fake.mutations.find((m) => m.name === "questions:answer")?.args["text"]).toBe("Neither, walk in.");
    stop();
  });

  it("refuses both offline, with the one offline sentence, and calls nothing", async () => {
    const { backend, stop } = start();
    fake.handlers.get("messages:feed")?.(window_([feedMsg(2, { question: card() })]));
    (backend as unknown as { store: { update(f: (s: unknown) => unknown): void } }).store.update((s) => ({ ...(s as object), conn: "offline" }));
    await expect(backend.answerQuestion("q1", { option: 0 })).rejects.toThrow("You're offline.");
    await expect(backend.toggleReaction("m2", "yes")).rejects.toThrow("You're offline.");
    expect(fake.mutations.filter((m) => m.name === "questions:answer" || m.name === "messages:toggleReaction")).toHaveLength(0);
    stop();
  });

  it("clears both maps when the room changes", () => {
    const { backend, stop } = start();
    fake.handlers.get("messages:feed")?.(window_([feedMsg(2, { question: card(), glyphs: [{ glyph: "yes", participants: ["owner"], notes: [] }] })]));
    backend.switchRoom("another");
    expect(backend.getState().reactions).toEqual({});
    expect(backend.getState().questions).toEqual({});
    stop();
  });
});
