// Ownership: LiveBackend Host / owner API wiring against a fake Convex client — roomId on every call, Ask routing,
// Host thinking → streaming → done from the feed, roll-call, pending actions (hash-bound), uploads and refusals, paste.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (value: unknown) => void;
type Call = { name: string; args: Record<string, unknown> };
const fake = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  updates: [] as Array<Call & { unsubscribed: boolean }>,
  queries: [] as Call[],
  mutations: [] as Call[],
  actions: [] as Call[],
  resolveStatus: "approved" as string,
  uploadUrl: "https://x.convex.site/uploads/up1/tok",
}));
const transport = vi.hoisted(() => ({ post: vi.fn() }));

vi.mock("convex/browser", async () => {
  const { getFunctionName: nameOf } = await import("convex/server");
  class ConvexClient {
    onUpdate(ref: never, args: Record<string, unknown>, cb: Handler) {
      const name = nameOf(ref);
      const rec = { name, args, unsubscribed: false };
      fake.updates.push(rec);
      fake.handlers.set(name, cb);
      return () => {
        rec.unsubscribed = true;
      };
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
      if (name === "maker:prepareAgentMake") {
        return { target: "duet", displayName: "Duet", kind: "todo", title: "To-do", draftText: "@duet please make a to-do list", topic: "make:todo", sourceSeqs: [1], pingFixedText: "x" };
      }
      return null;
    }
    async mutation(ref: never, args: Record<string, unknown>) {
      const name = nameOf(ref);
      fake.mutations.push({ name, args });
      switch (name) {
        case "messages:send":
          return { deduped: false, messageId: "srv1", seq: 10, mentions: [], hasControlChars: false };
        case "asks:create":
          return { askId: "ask1", messageId: "m-ask", seq: 11, targets: ["duet", "muse"], pendingActionIds: [] };
        case "maker:make":
        case "maker:refreshToday":
          return { mode: "host", target: "host", messageId: "mh", runId: "r1" };
        case "asks:compare":
          return { mode: "agent_required", target: "duet", displayName: "Duet", askId: args["askId"], draftText: "@duet compare", topic: "compare:ask1" };
        case "admin:resolvePendingAction":
          return { actionId: args["actionId"], status: args["decision"] === "dismiss" ? "dismissed" : fake.resolveStatus };
        case "messages:postAsAgent":
          return { deduped: false, messageId: "mp", seq: 12, participant: args["participant"], via: "paste", askId: null };
        case "uploads:create":
          return { uploadId: "up1", uploadUrl: fake.uploadUrl, expiresAt: Date.now() + 900_000, maxBytes: 10 * 1024 * 1024 };
        default:
          return null;
      }
    }
    async action(ref: never, args: Record<string, unknown>) {
      const name = nameOf(ref);
      fake.actions.push({ name, args });
      return { artifactId: "a1", version: 1, kind: "pdf", mime: "application/pdf", size: 9, sha256: "0".repeat(64), untrusted: false, messageId: "mf", seq: 13 };
    }
    async close() {}
  }
  return { ConvexClient };
});

vi.mock("./uploadTransport", async (importOriginal) => {
  const orig = await importOriginal<typeof import("./uploadTransport")>();
  return { ...orig, postUploadBytes: transport.post };
});

import { LiveBackend } from "./liveBackend";
import { sha256Hex } from "../uploadCheck";
import type { PendingActionView } from "../types";

const rooms = [
  { id: "room-main", slug: "main", name: "Main", purpose: null, members: ["duet", "muse", "dots", "host"], paused: false, order: 0, unreadCount: 0, unreadCapped: false, lastMessage: null },
  { id: "room-health", slug: "health", name: "Health", purpose: null, members: ["duet", "muse", "dots", "host"], paused: false, order: 1, unreadCount: 0, unreadCapped: false, lastMessage: null },
];
const hostStatus = (over: Record<string, unknown> = {}) => ({
  status: "active", reason: "ok", statusMessage: "Host is active", model: "claude-sonnet-5-5", maker: "host", hasApiKey: true,
  spentTodayCents: 142, reservedTodayCents: 0, dailyCapCents: 200, hostEndsAt: Date.now() + 10 * 86_400_000, ...over, // always in the future: the real 18 Dec cutoff must not turn these red
});
const msg = (seq: number, over: Record<string, unknown> = {}) => ({
  id: `m${seq}`, seq, author: "duet", authorType: "agent", text: `t${seq}`, replyTo: null, mentions: [], artifactId: null, artifactVersion: null,
  askId: null, topic: null, via: "mcp", clientId: null, status: "sent", hop: 0, hasControlChars: false, createdAt: seq, reactions: [], ...over,
});
const feed = (messages: unknown[]) => ({ roomName: "Health", roomPaused: false, nextSeq: 99, hasMore: false, messages });
const settle = () => new Promise((r) => setTimeout(r, 0));
function memory() {
  let v: string | null = null;
  return { getItem: () => v, setItem: (_k: string, x: string) => void (v = x), removeItem: () => void (v = null) };
}
function file(bytes: Uint8Array, name: string, type: string): File {
  return new File([new Uint8Array(bytes)], name, { type });
}
const PDF = new TextEncoder().encode("%PDF-1.4\n");

function startInHealth() {
  const backend = new LiveBackend("https://x.convex.cloud", "https://x.convex.site", "t".repeat(20), () => undefined, memory());
  const stop = backend.start();
  fake.handlers.get("rooms:list")?.(rooms);
  backend.switchRoom("room-health");
  fake.handlers.get("messages:feed")?.(feed([msg(1)]));
  return { backend, stop };
}

beforeEach(() => {
  fake.handlers.clear();
  fake.updates.length = 0;
  fake.queries.length = 0;
  fake.mutations.length = 0;
  fake.actions.length = 0;
  fake.resolveStatus = "approved";
  fake.uploadUrl = "https://x.convex.site/uploads/up1/tok";
  transport.post.mockReset().mockResolvedValue({ ok: true, storageId: "st1" });
});

describe("LiveBackend Host and owner APIs", () => {
  it("passes the current roomId on every new subscription, query, mutation and action", async () => {
    const { backend, stop } = startInHealth();
    fake.handlers.get("host:status")?.(hostStatus());
    const ping: PendingActionView = {
      id: "act1", type: "ping_agent", payload: JSON.stringify({ target: "dots", reason: "Dots hasn't weighed in." }), payloadHash: "",
      expiresAt: Date.now() + 60_000, proposedBy: "host", messageId: null, createdAt: 1,
    };
    ping.payloadHash = await sha256Hex(ping.payload);

    backend.send("@everyone which backup window?", "cli_ask");
    expect(await backend.make({ kind: "todo", messageIds: ["m1"] })).toEqual({ mode: "host" });
    await backend.refreshToday();
    expect((await backend.compareAsk("ask1")).mode).toBe("agent_required");
    expect(await backend.resolvePendingAction(ping, "approve")).toBe("approved");
    await backend.resolvePendingAction(ping, "dismiss");
    await backend.postAsAgent("dots", "Restic only.", { askId: "ask1" });
    await backend.fileIn({ name: "plan.pdf", size: PDF.byteLength, mime: "application/pdf", isLink: false, file: file(PDF, "plan.pdf", "application/pdf") }, "dots", "");
    fake.handlers.get("host:status")?.(hostStatus({ maker: "duet" }));
    expect((await backend.make({ kind: "todo", messageIds: ["m1"] })).mode).toBe("agent_required");
    await vi.waitFor(() => expect(fake.actions.some((a) => a.name === "uploads:finalize")).toBe(true));
    await settle();

    const names = new Set([...fake.mutations, ...fake.queries, ...fake.actions].map((c) => c.name));
    for (const n of ["asks:create", "maker:make", "maker:refreshToday", "asks:compare", "admin:resolvePendingAction", "messages:postAsAgent", "uploads:create", "uploads:finalize", "maker:prepareAgentMake"]) {
      expect(names.has(n), `${n} was not called`).toBe(true);
    }
    const GLOBAL = /^(rooms:|auth:|admin:listAgents$)/;
    const afterSwitch = fake.updates.filter((u) => !GLOBAL.test(u.name) && !u.unsubscribed);
    for (const call of [...afterSwitch, ...fake.queries, ...fake.mutations, ...fake.actions]) {
      if (!GLOBAL.test(call.name)) expect(call.args["roomId"], `${call.name} omitted roomId`).toBe("room-health");
    }
    stop();
  });

  it("B10: Undo on a document calls artifacts:revert in the document's room, as a mutation, once", async () => {
    const { backend, stop } = startInHealth();
    expect(await backend.revertArtifact("a-doc")).toBe(true);
    const calls = fake.mutations.filter((m) => m.name === "artifacts:revert");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.args).toMatchObject({ artifactId: "a-doc", roomId: "room-health" });
    stop();
  });

  it("routes @everyone through asks:create with the same clientId and the question only", async () => {
    const { backend, stop } = startInHealth();
    backend.send("@everyone  which backup window?", "cli_ask");
    await settle();
    const create = fake.mutations.find((m) => m.name === "asks:create");
    expect(create?.args).toMatchObject({ question: "which backup window?", clientId: "cli_ask", roomId: "room-health" });
    expect(fake.mutations.some((m) => m.name === "messages:send")).toBe(false);
    expect(backend.getState().outbox.items.find((i) => i.clientId === "cli_ask")?.status).toBe("sent");
    stop();
  });

  it("forwards an agent Make draft's topic with the send", async () => {
    const { backend, stop } = startInHealth();
    backend.send("@duet please make a to-do list", "cli_make", { topic: "make:todo" });
    await settle();
    expect(fake.mutations.find((m) => m.name === "messages:send")?.args).toMatchObject({ topic: "make:todo", roomId: "room-health" });
    stop();
  });

  it("turns Host's thinking row into the floor line, streams it, then shows the card; a done row never breaks the feed", () => {
    const { backend, stop } = startInHealth();
    fake.handlers.get("messages:feed")?.(feed([msg(1), msg(2, { author: "host", via: "host", text: "", status: "thinking", topic: "make:todo" })]));
    let s = backend.getState();
    expect(s.phase).toBe("ready");
    expect(s.thinking).toEqual([expect.objectContaining({ id: "m2", handle: "host" })]);
    fake.handlers.get("messages:feed")?.(feed([msg(1), msg(2, { author: "host", via: "host", text: "Here's", status: "streaming" })]));
    s = backend.getState();
    expect(s.thinking).toEqual([]);
    expect(s.streaming).toEqual({ m2: "Here's" });
    fake.handlers.get("messages:feed")?.(feed([msg(1), msg(2, { author: "host", via: "host", text: "Here's the list.", status: "done", artifactId: "a9", artifactVersion: 1 })]));
    s = backend.getState();
    expect(s.error).toBeNull();
    expect(s.streaming).toEqual({});
    expect(s.messages.find((m) => m.id === "m2")).toMatchObject({ status: "done", artifactId: "a9" });
    stop();
  });

  it("fills the roll-call from asks:list, including agents the server sees thinking", () => {
    const { backend, stop } = startInHealth();
    const ask = (answers: Record<string, string>, thinking: string[]) => ({
      id: "ask1", messageId: "m1", question: "Which window?", targets: ["duet", "muse", "dots"], answers, compareArtifactId: null,
      answeredCount: Object.keys(answers).length, canCompare: Object.keys(answers).length >= 2,
      rollCall: ["duet", "muse", "dots"].map((h) => ({ handle: h, displayName: h, status: answers[h] ? "answered" : thinking.includes(h) ? "thinking" : "pending_ping", answerMessageId: answers[h] ?? null, answerSeq: null })),
      createdAt: 1, updatedAt: 2,
    });
    fake.handlers.get("asks:list")?.([ask({}, ["muse"])]);
    expect(backend.getState().asks["ask1"]?.answers).toEqual({});
    expect(backend.getState().askThinking["ask1"]).toEqual(["muse"]);
    fake.handlers.get("asks:list")?.([ask({ duet: "m5", muse: "m6" }, [])]);
    expect(Object.keys(backend.getState().asks["ask1"]?.answers ?? {})).toEqual(["duet", "muse"]);
    expect(backend.getState().askThinking["ask1"]).toEqual([]);
    stop();
  });

  it("approves only with the hash of the payload it shows, and reports an expired card instead of throwing", async () => {
    const { backend, stop } = startInHealth();
    const payload = JSON.stringify({ text: "Ship it tonight." });
    const action: PendingActionView = { id: "act2", type: "post_as_owner", payload, payloadHash: await sha256Hex(payload), expiresAt: Date.now() + 60_000, proposedBy: "host", messageId: null, createdAt: 1 };
    fake.handlers.get("admin:listPendingActions")?.([{ ...action, status: "pending", resolvedAt: null }]);
    expect(backend.getState().pendingActions.map((p) => p.id)).toEqual(["act2"]);

    await expect(backend.resolvePendingAction({ ...action, payloadHash: "f".repeat(64) }, "approve")).rejects.toThrow(/changed/);
    expect(fake.mutations.some((m) => m.name === "admin:resolvePendingAction")).toBe(false);

    fake.resolveStatus = "expired";
    expect(await backend.resolvePendingAction(action, "approve")).toBe("expired");
    expect(fake.mutations.at(-1)?.args).toMatchObject({ actionId: "act2", decision: "approve", payloadHash: action.payloadHash, roomId: "room-health" });
    expect(backend.getState().pendingActions).toEqual([]);
    stop();
  });

  it("refuses a file over 10 MB or an executable before anything is created", async () => {
    const { backend, stop } = startInHealth();
    const big = { name: "huge.pdf", size: 11 * 1024 * 1024, type: "application/pdf", arrayBuffer: vi.fn() } as unknown as File;
    await expect(backend.fileIn({ name: "huge.pdf", size: big.size, mime: "application/pdf", isLink: false, file: big }, "dots", "")).rejects.toThrow(/up to 10 MB/);
    expect((big.arrayBuffer as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0);
    const exe = file(new Uint8Array([0x4d, 0x5a, 0x90, 0x00]), "tool.exe", "application/octet-stream");
    await expect(backend.fileIn({ name: "tool.exe", size: 4, mime: "application/octet-stream", isLink: false, file: exe }, "dots", "")).rejects.toThrow(/can't take that kind of file/);
    expect(fake.mutations.some((m) => m.name === "uploads:create")).toBe(false);
    expect(transport.post).not.toHaveBeenCalled();
    stop();
  });

  it("uploads with progress, then finalizes with the bound storageId; never posts bytes to another host", async () => {
    const { backend, stop } = startInHealth();
    transport.post.mockImplementation(async (_url: string, _bytes: Uint8Array, _mime: string, onProgress: (n: number) => void) => {
      onProgress(4);
      expect(backend.getState().uploads[0]).toMatchObject({ phase: "uploading", loaded: 4 });
      return { ok: true, storageId: "st1" };
    });
    await backend.fileIn({ name: "plan.pdf", size: PDF.byteLength, mime: "application/pdf", isLink: false, file: file(PDF, "plan.pdf", "application/pdf") }, "dots", "");
    await vi.waitFor(() => expect(backend.getState().uploads[0]?.phase).toBe("done"));
    const create = fake.mutations.find((m) => m.name === "uploads:create");
    expect(create?.args).toMatchObject({ filename: "plan.pdf", mime: "application/pdf", size: PDF.byteLength, sha256: await sha256Hex(PDF), attributedTo: "dots" });
    expect(fake.actions[0]?.args).toMatchObject({ uploadId: "up1", storageId: "st1", roomId: "room-health" });

    fake.uploadUrl = "https://evil.example/uploads/up1/tok";
    await backend.fileIn({ name: "b.pdf", size: PDF.byteLength, mime: "application/pdf", isLink: false, file: file(PDF, "b.pdf", "application/pdf") }, "dots", "");
    await vi.waitFor(() => expect(backend.getState().uploads.find((u) => u.name === "b.pdf")?.phase).toBe("failed"));
    expect(transport.post).toHaveBeenCalledTimes(1);
    expect(backend.getState().uploads.find((u) => u.name === "b.pdf")?.error).not.toMatch(/evil|uploads\//);
    stop();
  });

  it("files a link with a readable title (host + path), not the last path segment", async () => {
    const { backend, stop } = startInHealth();
    await backend.fileIn({ name: "https://docs.google.com/document/d/abc/edit", size: 0, mime: "text/uri-list", isLink: true }, "dots", "");
    expect(fake.mutations.find((m) => m.name === "uploads:create")?.args).toMatchObject({ mime: "text/uri-list", roomId: "room-health" });
    expect(fake.actions[0]?.args).toMatchObject({ url: "https://docs.google.com/document/d/abc/edit", title: "docs.google.com/document/d/abc/edit", roomId: "room-health" });
    stop();
  });

  it("posts a pasted reply as the agent with a clientId, and resets Host state on room switch", async () => {
    const { backend, stop } = startInHealth();
    await backend.postAsAgent("dots", "  Restic only.  ");
    expect(fake.mutations.find((m) => m.name === "messages:postAsAgent")?.args).toMatchObject({ participant: "dots", text: "Restic only.", clientId: expect.stringMatching(/^cli_/) });
    await expect(backend.postAsAgent("dots", "   ")).rejects.toThrow(/nothing to paste/);

    fake.handlers.get("host:status")?.(hostStatus());
    fake.handlers.get("admin:listPendingActions")?.([{ id: "x", type: "ping_agent", payload: "{}", payloadHash: "h", expiresAt: 9e15, proposedBy: "host", status: "pending", messageId: null, resolvedAt: null, createdAt: 1 }]);
    expect(backend.getState().hostStatus?.spentTodayCents).toBe(142);
    backend.switchRoom("room-main");
    expect(backend.getState().hostStatus).toBeNull();
    expect(backend.getState().pendingActions).toEqual([]);
    expect(backend.getState().askThinking).toEqual({});
    stop();
  });

  it("cancelling an upload aborts the bytes, removes the row and never finalizes", async () => {
    const { backend, stop } = startInHealth();
    let seen: AbortSignal | undefined;
    transport.post.mockImplementation(
      (_u: string, _b: Uint8Array, _m: string, _p: unknown, signal: AbortSignal) =>
        new Promise((resolve) => {
          seen = signal;
          signal.addEventListener("abort", () => resolve({ ok: false, status: 0, code: null, aborted: true }));
        }),
    );
    await backend.fileIn({ name: "plan.pdf", size: PDF.byteLength, mime: "application/pdf", isLink: false, file: file(PDF, "plan.pdf", "application/pdf") }, "dots", "");
    await vi.waitFor(() => expect(seen).toBeDefined());
    const id = backend.getState().uploads[0]?.id ?? "";
    backend.cancelUpload(id);
    expect(seen?.aborted).toBe(true);
    expect(backend.getState().uploads).toEqual([]);
    await settle();
    expect(fake.actions).toHaveLength(0);
    expect(backend.getState().uploads).toEqual([]);
    stop();
  });

  it("routes Make to an agent once the cutoff has passed, even if the cached host:status still says ok", async () => {
    const { backend, stop } = startInHealth();
    fake.handlers.get("host:status")?.(hostStatus({ hostEndsAt: Date.now() - 1000 }));
    const out = await backend.make({ kind: "todo", messageIds: ["m1"] });
    expect(out.mode).toBe("agent_required");
    expect(fake.mutations.some((x) => x.name === "maker:make")).toBe(false);
    stop();
  });

  it("posts a retried paste with the clientId it was given, in the room the sheet was opened in", async () => {
    const { backend, stop } = startInHealth();
    await backend.postAsAgent("dots", "Restic.", { clientId: "cli_sheet1", roomKey: "room-main" });
    await backend.postAsAgent("dots", "Restic.", { clientId: "cli_sheet1", roomKey: "room-main" });
    const posts = fake.mutations.filter((x) => x.name === "messages:postAsAgent");
    expect(posts.map((p) => p.args["clientId"])).toEqual(["cli_sheet1", "cli_sheet1"]);
    expect(posts[0]?.args["roomId"]).toBe("room-main");
    stop();
  });
});
