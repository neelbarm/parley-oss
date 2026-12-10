// Ownership: LiveBackend Connections against a fake Convex client — global calls (no roomId), the key sent once and
// never echoed, the cross-site confirm passed through, argsDisplay kept, and approval bound to the payload hash.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (value: unknown) => void;
type Call = { name: string; args: Record<string, unknown> };
const fake = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  queries: [] as Call[],
  mutations: [] as Call[],
  actions: [] as Call[],
  actionError: null as unknown,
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
      if (name === "connections:list") {
        return {
          keyConfigured: true,
          statusNote: null,
          agentsCanUseConnections: false,
          maxConnectors: 3,
          presets: [],
          connectors: [
            {
              id: "c1", name: "Notes", url: "https://notes.example.com/mcp", authKind: "bearer", mode: "ask", status: "active", lastError: null,
              lastUsedAt: null, createdAt: 1, readTools: [], writeTools: [],
              tools: [{ name: "search", description: "d", kind: "read", annotatedKind: "read", overridden: false, effectiveKind: "read", trusted: false, schemaChanged: false, contentHash: "h1" }],
            },
          ],
        };
      }
      if (name === "connections:listToolCalls") {
        return [{ id: "t1", ts: 5, connectorId: "c1", connectorName: "Notes", actor: "host", tool: "search", mode: "ask", status: "ok", durationMs: 3, argKeys: ["secret_key_name"], roomId: null, runId: null, actionId: null }];
      }
      return null;
    }
    async mutation(ref: never, args: Record<string, unknown>) {
      const name = nameOf(ref);
      fake.mutations.push({ name, args });
      if (fake.actionError) throw fake.actionError;
      if (name === "admin:resolvePendingAction") return { actionId: args["actionId"], status: "approved" };
      if (name === "connections:setAgentAccess") return { agentsCanUseConnections: args["enabled"] };
      return null;
    }
    async action(ref: never, args: Record<string, unknown>) {
      const name = nameOf(ref);
      fake.actions.push({ name, args });
      if (fake.actionError) throw fake.actionError;
      if (name === "connections:add") return { connectorId: "c2", status: args["authKind"] === "oauth" ? "needs_auth" : "active", toolCount: 2, lastError: null };
      if (name === "connections:startOAuth") {
        return args["confirmCrossOrigin"]
          ? { authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth?x=1", expiresAt: 9, signInHost: "accounts.google.com", crossOrigin: true, needsConfirmation: false }
          : { authorizeUrl: null, expiresAt: null, signInHost: "accounts.google.com", crossOrigin: true, needsConfirmation: true };
      }
      if (name === "connections:refreshTools") return { status: "active", toolCount: 4, lastError: null };
      return null;
    }
    async close() {}
  }
  return { ConvexClient };
});

import { LiveBackend } from "./liveBackend";
import { sha256Hex } from "../uploadCheck";
import type { PendingActionView } from "../types";

const KEY = "sk_live_SENTINEL_9c1f";
const SECRET = "GOCSPX-SENTINEL-77";

function memory() {
  let v: string | null = null;
  return { getItem: () => v, setItem: (_k: string, x: string) => void (v = x), removeItem: () => void (v = null) };
}
function started() {
  const storage = memory();
  const backend = new LiveBackend("https://x.convex.cloud", "https://x.convex.site", "t".repeat(20), () => undefined, storage);
  const stop = backend.start();
  fake.handlers.get("rooms:list")?.([
    { id: "room-main", slug: "main", name: "Main", purpose: null, members: ["duet", "host"], paused: false, order: 0, unreadCount: 0, unreadCapped: false, lastMessage: null },
  ]);
  return { backend, stop, storage };
}

beforeEach(() => {
  fake.handlers.clear();
  fake.queries.length = 0;
  fake.mutations.length = 0;
  fake.actions.length = 0;
  fake.actionError = null;
});

describe("LiveBackend connections", () => {
  it("calls every connections function with the session only, never a roomId", async () => {
    const { backend, stop } = started();
    const overview = await backend.listConnections();
    expect(overview.connectors[0]?.tools[0]).toMatchObject({ name: "search", effectiveKind: "read", trusted: false, contentHash: "h1" });
    const calls = await backend.listToolCalls(20);
    expect(calls[0]).not.toHaveProperty("argKeys"); // the app never keeps what was sent
    await backend.setConnectionMode("c1", "read");
    await backend.setConnectionToolMode("c1", "search", "auto");
    await backend.trustConnectionTools("c1", ["search"]);
    await backend.removeConnection("c1");
    await backend.setAgentConnectionAccess(true);
    await backend.refreshConnectionTools("c1");
    await backend.addConnection({ name: "Open", url: "https://open.example.com/mcp", authKind: "none" });
    await backend.startConnectionSignIn("c1", {});
    const all = [...fake.queries, ...fake.mutations, ...fake.actions].filter((c) => c.name.startsWith("connections:"));
    expect(all.map((c) => c.name).sort()).toEqual(
      [
        "connections:add", "connections:list", "connections:listToolCalls", "connections:refreshTools", "connections:remove",
        "connections:setAgentAccess", "connections:setMode", "connections:setToolMode", "connections:startOAuth", "connections:trustReadTools",
      ].sort(),
    );
    for (const c of all) {
      expect(c.args).not.toHaveProperty("roomId");
      expect(c.args["sessionToken"]).toBe("t".repeat(20));
    }
    expect(fake.actions.find((c) => c.name === "connections:add")?.args).not.toHaveProperty("bearerToken");
    stop();
  });

  it("sends a bearer key exactly once, keeps it nowhere, and never echoes it in an error", async () => {
    const { backend, stop, storage } = started();
    await backend.addConnection({ name: "Notes", url: "https://notes.example.com/mcp", authKind: "bearer", bearerToken: KEY });
    const adds = fake.actions.filter((c) => c.name === "connections:add");
    expect(adds).toHaveLength(1);
    expect(adds[0]?.args["bearerToken"]).toBe(KEY);
    expect(JSON.stringify(backend.getState())).not.toContain(KEY);
    expect(storage.getItem() ?? "").not.toContain(KEY);

    // A transport error that quotes the arguments must not carry the key into the UI.
    fake.actionError = new Error(`ArgumentValidationError: Value: {"bearerToken":"${KEY}"}`);
    const err = (await backend.addConnection({ name: "Notes", url: "https://notes.example.com/mcp", authKind: "bearer", bearerToken: KEY }).catch((e: unknown) => e)) as Error;
    expect(err.message).not.toContain(KEY);
    expect(err.cause).toBeUndefined();
    expect(JSON.stringify(backend.getState())).not.toContain(KEY);
    stop();
  });

  it("passes the cross-site confirmation and the client details through, only when asked", async () => {
    const { backend, stop } = started();
    const input = { clientId: "cid.apps.googleusercontent.com", clientSecret: SECRET, scopes: ["https://www.googleapis.com/auth/calendar.readonly"], authorizeParams: [{ name: "access_type", value: "offline" }] };
    const first = await backend.startConnectionSignIn("c2", input);
    expect(first).toMatchObject({ needsConfirmation: true, authorizeUrl: null, signInHost: "accounts.google.com" });
    expect(fake.actions[0]?.args).not.toHaveProperty("confirmCrossOrigin");
    const second = await backend.startConnectionSignIn("c2", { ...input, confirmCrossOrigin: true });
    expect(second.authorizeUrl).toMatch(/^https:\/\/accounts\.google\.com\//);
    expect(fake.actions[1]?.args).toMatchObject({ connectorId: "c2", confirmCrossOrigin: true, clientId: input.clientId, clientSecret: SECRET, scopes: input.scopes });
    expect(JSON.stringify(backend.getState())).not.toContain(SECRET);
    stop();
  });

  it("keeps argsDisplay on a connection card and approves with the hash of the payload it shows", async () => {
    const { backend, stop } = started();
    const payload = JSON.stringify({ args: { title: "Dentist" }, connectorId: "c1", connectorName: "Google Calendar", tool: "create_event" });
    const argsDisplay = JSON.stringify(JSON.parse(payload), null, 2);
    const payloadHash = await sha256Hex(payload);
    fake.handlers.get("admin:listPendingActions")?.([
      { id: "a1", type: "mcp_tool_call", payload, payloadHash, expiresAt: Date.now() + 60_000, proposedBy: "duet", status: "pending", messageId: null, resolvedAt: null, createdAt: 1, argsDisplay },
    ]);
    const card = backend.getState().pendingActions[0] as PendingActionView;
    expect(card.argsDisplay).toBe(argsDisplay);
    expect(await backend.resolvePendingAction(card, "approve")).toBe("approved");
    const resolve = fake.mutations.find((m) => m.name === "admin:resolvePendingAction");
    expect(resolve?.args).toMatchObject({ actionId: "a1", decision: "approve", payloadHash, roomId: "room-main" });

    fake.mutations.length = 0;
    await expect(backend.resolvePendingAction({ ...card, payloadHash: "0".repeat(64) }, "approve")).rejects.toThrow(/changed/);
    expect(fake.mutations).toHaveLength(0);
    stop();
  });

  it("keeps the server's structured code on a refusal, still without a cause", async () => {
    const { backend, stop } = started();
    fake.actionError = Object.assign(new Error(`Server Error: {"clientSecret":"${SECRET}"}`), {
      data: { code: "OAUTH_CLIENT_REQUIRED", message: "Add its client ID (and secret) to connect." },
    });
    const err = (await backend.startConnectionSignIn("c1", { clientSecret: SECRET }).catch((e: unknown) => e)) as Error & { code?: string };
    expect(err.message).toBe("Add its client ID (and secret) to connect.");
    expect(err.code).toBe("OAUTH_CLIENT_REQUIRED");
    expect(err.cause).toBeUndefined();
    expect(JSON.stringify(err)).not.toContain(SECRET);
    // An error with no structured code carries none.
    fake.actionError = new Error("boom");
    const plain = (await backend.startConnectionSignIn("c1", {}).catch((e: unknown) => e)) as Error & { code?: string };
    expect(plain.code).toBeUndefined();
    stop();
  });

  it("sends expectedHash for read overrides only, and turns TOOL_CHANGED into one calm sentence", async () => {
    const { backend, stop } = started();
    await backend.setConnectionToolMode("c1", "search", "read", "h1");
    expect(fake.mutations.at(-1)?.args).toMatchObject({ connectorId: "c1", tool: "search", mode: "read", expectedHash: "h1" });
    await backend.setConnectionToolMode("c1", "search", "write", "h1");
    expect(fake.mutations.at(-1)?.args).not.toHaveProperty("expectedHash");

    fake.actionError = Object.assign(new Error("Server Error"), {
      data: { code: "TOOL_CHANGED", message: "search changed since you looked at it, so it was not trusted. Review it again." },
    });
    const err = (await backend.setConnectionToolMode("c1", "search", "read", "stale").catch((e: unknown) => e)) as Error & { code?: string };
    expect(err.code).toBe("TOOL_CHANGED");
    expect(err.message).toBe("This tool changed since you looked. Review it again.");
    expect(err.cause).toBeUndefined();
    stop();
  });
});
