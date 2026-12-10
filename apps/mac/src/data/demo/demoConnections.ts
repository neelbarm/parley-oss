// Ownership: in-memory Connections for `?demo=1` — Google Calendar (reading, 6 trusted), one "Any MCP" in Ask mode with
// 3 unreviewed tools, activity rows, and the pending Duet card. Keys and client secrets are checked and dropped, never kept.
import { CONNECTOR_PRESETS, MAX_ACTIVE_CONNECTORS, checkConnectorUrl, redactConnectorUrl } from "@parley/core";
import {
  TOOL_CHANGED_SENTENCE,
  type AddConnectionInput,
  AddConnectionResult,
  ConnectionMode,
  ConnectionTool,
  ConnectionView,
  ConnectionsOverview,
  RefreshToolsResult,
  StartSignInInput,
  StartSignInResult,
  ToolCallView,
  ToolKindView,
} from "../types";

export const DEMO_NOTES_ID = "conn-notes";
export const DEMO_GCAL_ID = "conn-gcal";
/** The pending card Duet left in the main room; the seeded "waiting for you" row points at it. */
export const DEMO_TOOL_CARD_ID = "act-tool-1";

/** The payload of the demo's pending card, keys sorted like the server stores them. */
export const DEMO_TOOL_CARD_PAYLOAD = JSON.stringify({
  args: { note: "backup-plan", text: "Restic nightly at 03:00. Time Machine paused 02:00 to 04:00." },
  connectorId: DEMO_NOTES_ID,
  connectorName: "Notes",
  tool: "append_note",
});

/** Stable stand-in for the server's description+schema hash so the demo detects changes since listing. */
function demoHash(name: string, description: string): string {
  let h = 2166136261;
  for (const ch of `${name}\n${description}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return h.toString(16).padStart(8, "0");
}

function tool(name: string, description: string, kind: ToolKindView, trusted: boolean, schemaChanged = false): ConnectionTool {
  return { name, description, effectiveKind: kind, annotatedKind: kind, overridden: false, trusted, schemaChanged, contentHash: demoHash(name, description) };
}

function seed(now: number): ConnectionView[] {
  return [
    {
      id: DEMO_GCAL_ID,
      name: "Google Calendar",
      url: "https://calendarmcp.googleapis.com/mcp/v1",
      authKind: "oauth",
      mode: "read",
      status: "active",
      lastError: null,
      lastUsedAt: now - 14 * 60_000,
      createdAt: now - 2 * 86_400_000,
      tools: [
        tool("list_events", "Lists events in a time range.", "read", true),
        tool("get_event", "Gets one event by id.", "read", true),
        tool("list_calendars", "Lists the calendars you can see.", "read", true),
        tool("find_free_time", "Finds open slots across calendars.", "read", true),
        tool("search_events", "Searches event titles and notes.", "read", true),
        tool("get_settings", "Reads calendar settings like time zone.", "read", true),
        tool("create_event", "Creates an event.", "write", false),
        tool("update_event", "Changes an event.", "write", false),
      ],
    },
    {
      id: DEMO_NOTES_ID,
      name: "Notes",
      url: "https://notes.example.com/mcp",
      authKind: "bearer",
      mode: "ask",
      status: "active",
      lastError: null,
      lastUsedAt: now - 40 * 60_000,
      createdAt: now - 86_400_000,
      tools: [
        tool("search_notes", "Searches your notes by words in the title or body.", "read", false),
        tool("get_note", "Returns one note as plain text.", "read", false, true),
        tool("list_tags", "Lists the tags in use.", "read", false),
        tool("append_note", "Adds text to the end of a note.", "write", false),
      ],
    },
  ];
}

function seedCalls(now: number): ToolCallView[] {
  const row = (i: number, minsAgo: number, connectorId: string, connectorName: string, actor: string, t: string, status: ToolCallView["status"]): ToolCallView => ({
    id: `call-${i}`,
    ts: now - minsAgo * 60_000,
    connectorId,
    connectorName,
    actor,
    tool: t,
    status,
    actionId: status === "pending_tap" ? DEMO_TOOL_CARD_ID : null,
  });
  return [
    row(1, 3, DEMO_NOTES_ID, "Notes", "agent:duet", "append_note", "pending_tap"),
    row(2, 14, DEMO_GCAL_ID, "Google Calendar", "host", "list_events", "ok"),
    row(3, 15, DEMO_GCAL_ID, "Google Calendar", "host", "find_free_time", "ok"),
    row(4, 40, DEMO_NOTES_ID, "Notes", "host", "search_notes", "denied"),
    row(5, 62, DEMO_GCAL_ID, "Google Calendar", "host", "list_events", "ok"),
  ];
}

const GOOGLE = CONNECTOR_PRESETS[0];

export class DemoConnections {
  private connectors: ConnectionView[] = [];
  private calls: ToolCallView[] = [];
  private agentsOn = false;
  private callSeq = 100;
  private nextId = 1;
  /** Hosts that were shown to the owner (the server binds the confirmation to the issuer it showed). */
  private offered = new Set<string>();

  reset(now: number): void {
    this.connectors = seed(now);
    this.calls = seedCalls(now);
    this.agentsOn = false;
    this.offered.clear();
  }

  private find(id: string): ConnectionView {
    const c = this.connectors.find((x) => x.id === id);
    if (!c) throw new Error("Connection not found");
    return c;
  }

  private patch(id: string, fn: (c: ConnectionView) => ConnectionView): void {
    this.connectors = this.connectors.map((c) => (c.id === id ? fn(c) : c));
  }

  overview(): ConnectionsOverview {
    return {
      keyConfigured: true,
      statusNote: null,
      agentsCanUseConnections: this.agentsOn,
      maxConnectors: MAX_ACTIVE_CONNECTORS,
      presets: CONNECTOR_PRESETS.map((p) => ({ id: p.id, name: p.name, url: p.url, authKind: p.authKind, scopes: [...p.scopes], authorizeParams: p.authorizeParams.map((x) => ({ ...x })) })),
      connectors: this.connectors.map((c) => ({ ...c, tools: c.tools.map((t) => ({ ...t })) })),
    };
  }

  toolCalls(limit: number): ToolCallView[] {
    return [...this.calls].sort((a, b) => b.ts - a.ts).slice(0, limit);
  }

  logCall(connectorId: string, actor: string, toolName: string, status: ToolCallView["status"], actionId: string | null): void {
    const c = this.connectors.find((x) => x.id === connectorId);
    this.calls = [{ id: `call-${++this.callSeq}`, ts: Date.now(), connectorId, connectorName: c?.name ?? "Removed connection", actor, tool: toolName, status, actionId }, ...this.calls];
  }

  add(input: AddConnectionInput): AddConnectionResult {
    const name = input.name.trim();
    if (!name || name.length > 40) throw new Error("Name must be 1–40 characters");
    const check = checkConnectorUrl(input.url);
    if (!check.ok) throw new Error(check.reason);
    if (input.authKind === "bearer" && !input.bearerToken?.trim()) throw new Error("Paste the token for this connection");
    if (this.connectors.length >= MAX_ACTIVE_CONNECTORS) throw new Error("Three is the most Parley keeps.");
    // The key is only checked for presence; nothing about it is kept.
    const id = `conn-new-${this.nextId++}`;
    const oauth = input.authKind === "oauth";
    const view: ConnectionView = {
      id,
      name,
      url: redactConnectorUrl(check.url),
      authKind: input.authKind,
      mode: "read",
      status: oauth ? "needs_auth" : "active",
      lastError: null,
      lastUsedAt: null,
      createdAt: Date.now(),
      tools: oauth ? [] : [tool("search", "Searches the server.", "read", false), tool("fetch", "Fetches one item.", "read", false)],
    };
    this.connectors = [...this.connectors, view];
    return { connectorId: id, status: view.status, toolCount: view.tools.length, lastError: null };
  }

  /** Demo sign-in never opens a browser: a confirmed (or same-site) start marks the connection signed in. */
  startSignIn(connectorId: string, input: StartSignInInput): StartSignInResult {
    const c = this.find(connectorId);
    if (c.authKind !== "oauth") throw new Error("No OAuth connection with that id");
    const isGoogle = c.url.startsWith(GOOGLE.url);
    if (isGoogle && !input.clientId) throw new Error("This server needs a registered OAuth client. Add its client ID (and secret) to connect.");
    const mcpHost = new URL(c.url).host;
    const signInHost = isGoogle ? "accounts.google.com" : mcpHost;
    const crossOrigin = signInHost !== mcpHost;
    if (crossOrigin && !(input.confirmCrossOrigin && this.offered.has(`${connectorId}|${signInHost}`))) {
      this.offered.add(`${connectorId}|${signInHost}`);
      return { authorizeUrl: null, expiresAt: null, signInHost, crossOrigin, needsConfirmation: true };
    }
    this.patch(connectorId, (x) => ({
      ...x,
      status: "active",
      tools: x.tools.length > 0 ? x.tools : [tool("list_events", "Lists events in a time range.", "read", false), tool("create_event", "Creates an event.", "write", false)],
    }));
    return {
      authorizeUrl: `https://${signInHost}/o/oauth2/v2/auth?demo=1`,
      expiresAt: Date.now() + 600_000,
      signInHost,
      crossOrigin,
      needsConfirmation: false,
    };
  }

  refreshTools(connectorId: string): RefreshToolsResult {
    const c = this.find(connectorId);
    return { status: c.status, toolCount: c.tools.length, lastError: c.lastError };
  }

  setMode(connectorId: string, mode: ConnectionMode): void {
    this.find(connectorId);
    this.patch(connectorId, (c) => ({ ...c, mode }));
  }

  setToolMode(connectorId: string, name: string, mode: ToolKindView | "auto", expectedHash?: string): void {
    const c = this.find(connectorId);
    const existing = c.tools.find((t) => t.name === name);
    if (!existing) throw new Error("Tool not found");
    if (mode === "read" && expectedHash !== undefined && expectedHash !== existing.contentHash) {
      throw Object.assign(new Error(TOOL_CHANGED_SENTENCE), { code: "TOOL_CHANGED" });
    }
    this.patch(connectorId, (x) => ({
      ...x,
      tools: x.tools.map((t) => {
        if (t.name !== name) return t;
        const kind = mode === "auto" ? t.annotatedKind : mode;
        // A `read` override is the owner's confirmation of what the owner sees now; anything else clears trust.
        return { ...t, effectiveKind: kind, overridden: mode !== "auto", trusted: mode === "read", schemaChanged: false };
      }),
    }));
  }

  trust(connectorId: string, names: string[]): void {
    const c = this.find(connectorId);
    if (names.length === 0) throw new Error("Pick at least one tool");
    for (const n of names) {
      const t = c.tools.find((x) => x.name === n);
      if (!t) throw new Error(`Tool not found: ${n}`);
      if (t.effectiveKind !== "read") throw new Error(`${t.name} is not a read tool, so it can't be trusted as read-only`);
    }
    const set = new Set(names);
    this.patch(connectorId, (x) => ({ ...x, tools: x.tools.map((t) => (set.has(t.name) ? { ...t, trusted: true, schemaChanged: false } : t)) }));
  }

  remove(connectorId: string): void {
    this.find(connectorId);
    this.connectors = this.connectors.filter((c) => c.id !== connectorId);
  }

  setAgentAccess(enabled: boolean): void {
    this.agentsOn = enabled;
  }

  /** Test/demo helper: rewrites a tool's description and contentHash as a server change would. */
  rewriteTool(connectorId: string, name: string, description: string): void {
    this.patch(connectorId, (x) => ({
      ...x,
      tools: x.tools.map((t) => (t.name === name ? { ...t, description, contentHash: demoHash(name, description) } : t)),
    }));
  }
}
