// Ownership: In-memory Connections for the demo — Google Calendar (reading, 6 tools trusted), one "Any MCP" server
// (Notes) in Ask mode with 3 untrusted look-up tools and one that changed, activity rows, and the pending Duet card in
// Main. Keys and client secrets are checked for presence and dropped; nothing is kept and nothing leaves the device.
import { CONNECTOR_PRESETS, MAX_ACTIVE_CONNECTORS, checkConnectorUrl, redactConnectorUrl } from "@parley/core";
import type { PendingActionView } from "../types";
import { TOOL_CHANGED_SENTENCE } from "./copy";
import {
  ConnectionError,
  type AddConnectionInput,
  type AddConnectionResult,
  type ConnectionMode,
  type ConnectionTool,
  type ConnectionView,
  type ConnectionsBackend,
  type ConnectionsOverview,
  type StartSignInInput,
  type StartSignInResult,
  type ToolCallView,
  type ToolKind,
  type TrustToolsResult,
} from "./types";

export const DEMO_GCAL_ID = "conn-gcal";
export const DEMO_NOTES_ID = "conn-notes";
/** Duet's pending card in Main; the seeded "waiting for you" row points at it. */
export const DEMO_TOOL_CARD_ID = "demo-tool-card-1";

/** The demo card's payload, keys sorted like the server stores them. */
export const DEMO_TOOL_CARD_PAYLOAD = JSON.stringify({
  args: { note: "backup-plan", text: "Restic nightly at 03:00. Time Machine paused 02:00 to 04:00." },
  connectorId: DEMO_NOTES_ID,
  connectorName: "Notes",
  tool: "append_note",
});

export function demoToolCard(now: number): PendingActionView {
  return {
    id: DEMO_TOOL_CARD_ID,
    type: "mcp_tool_call",
    payload: DEMO_TOOL_CARD_PAYLOAD,
    // The server's rendering of the stored payload (`renderActionPayload`).
    argsDisplay: JSON.stringify(JSON.parse(DEMO_TOOL_CARD_PAYLOAD), null, 2),
    payloadHash: "",
    expiresAt: now + 24 * 3_600_000,
    proposedBy: "duet",
    messageId: null,
    createdAt: now - 3 * 60_000,
  };
}

/** A stable stand-in for the server's description+schema hash (the demo only needs "changed or not"). */
function demoHash(name: string, description: string): string {
  let h = 2166136261;
  for (const ch of `${name}\n${description}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return h.toString(16).padStart(8, "0");
}

function tool(name: string, description: string, kind: ToolKind, trusted: boolean, schemaChanged = false): ConnectionTool {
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
        tool("list_tags", "Lists the tags in use.", "read", false),
        tool("list_recent", "Lists the notes you changed this week.", "read", false),
        tool("get_note", "Returns one note as plain text, with its attachments listed by name.", "read", false, true),
        tool("append_note", "Adds text to the end of a note.", "write", false),
      ],
    },
  ];
}

function seedCalls(now: number): ToolCallView[] {
  const row = (i: number, minsAgo: number, connectorId: string, connectorName: string, actor: string, t: string, status: ToolCallView["status"], actionId: string | null = null): ToolCallView => ({
    id: `call-${i}`,
    ts: now - minsAgo * 60_000,
    connectorId,
    connectorName,
    actor,
    tool: t,
    status,
    actionId,
  });
  return [
    row(1, 3, DEMO_NOTES_ID, "Notes", "agent:duet", "append_note", "pending_tap", DEMO_TOOL_CARD_ID),
    row(2, 14, DEMO_GCAL_ID, "Google Calendar", "host", "list_events", "ok"),
    row(3, 15, DEMO_GCAL_ID, "Google Calendar", "host", "find_free_time", "ok"),
    row(4, 40, DEMO_NOTES_ID, "Notes", "host", "search_notes", "denied"),
    row(5, 52, DEMO_NOTES_ID, "Notes", "agent:muse", "append_note", "dismissed", "demo-old-card"),
    row(6, 62, DEMO_GCAL_ID, "Google Calendar", "host", "list_events", "ok"),
    row(7, 26 * 60, DEMO_NOTES_ID, "Notes", "agent:duet", "append_note", "expired", "demo-older-card"),
  ];
}

const GOOGLE = CONNECTOR_PRESETS[0];

function refuse(message: string, code: string | null = null): never {
  throw new ConnectionError(message, code);
}

export class DemoConnections implements ConnectionsBackend {
  readonly mode = "demo" as const;
  private connectors: ConnectionView[] = [];
  private calls: ToolCallView[] = [];
  private agentsOn = false;
  private callSeq = 100;
  private nextId = 1;
  private seeded = false;
  /** Sign-in hosts shown to the owner (the server binds the confirmation to the issuer it showed). */
  private offered = new Set<string>();

  constructor(private readonly clock: () => number = Date.now) {}

  reset(now = this.clock()): void {
    this.connectors = seed(now);
    this.calls = seedCalls(now);
    this.agentsOn = false;
    this.offered.clear();
    this.seeded = true;
  }

  private ensure(): void {
    if (!this.seeded) this.reset();
  }

  private find(id: string): ConnectionView {
    this.ensure();
    return this.connectors.find((x) => x.id === id) ?? refuse("Connection not found");
  }

  private patch(id: string, fn: (c: ConnectionView) => ConnectionView): void {
    this.connectors = this.connectors.map((c) => (c.id === id ? fn(c) : c));
  }

  private log(connectorId: string, actor: string, toolName: string, status: ToolCallView["status"], actionId: string | null): void {
    const c = this.connectors.find((x) => x.id === connectorId);
    this.calls = [{ id: `call-${++this.callSeq}`, ts: this.clock(), connectorId, connectorName: c?.name ?? "Removed connection", actor, tool: toolName, status, actionId }, ...this.calls];
  }

  /** What the server does when a connection card is answered: the `pending_tap` row settles, and an approval runs once as the owner's. */
  resolveCard(actionId: string, decision: "approve" | "dismiss"): void {
    this.ensure();
    const waiting = this.calls.find((c) => c.actionId === actionId && c.status === "pending_tap");
    if (!waiting) return;
    this.calls = this.calls.map((c) => (c === waiting ? { ...c, status: decision === "approve" ? "approved" : "dismissed" } : c));
    if (decision === "approve") this.log(waiting.connectorId, "owner", waiting.tool, "ok", actionId);
  }

  list = async (): Promise<ConnectionsOverview> => {
    this.ensure();
    return {
      keyConfigured: true,
      statusNote: null,
      agentsCanUseConnections: this.agentsOn,
      maxConnectors: MAX_ACTIVE_CONNECTORS,
      presets: CONNECTOR_PRESETS.map((p) => ({ id: p.id, name: p.name, url: p.url, authKind: p.authKind, scopes: [...p.scopes], authorizeParams: p.authorizeParams.map((x) => ({ ...x })) })),
      connectors: this.connectors.map((c) => ({ ...c, tools: c.tools.map((t) => ({ ...t })) })),
    };
  };

  listToolCalls = async (limit = 20): Promise<ToolCallView[]> => {
    this.ensure();
    return [...this.calls].sort((a, b) => b.ts - a.ts).slice(0, limit);
  };

  add = async (input: AddConnectionInput): Promise<AddConnectionResult> => {
    this.ensure();
    const name = input.name.trim();
    if (!name || name.length > 40) refuse("Name must be 1–40 characters", "VALIDATION_ERROR");
    const check = checkConnectorUrl(input.url);
    if (!check.ok) refuse(check.reason, "VALIDATION_ERROR");
    if (input.authKind === "bearer" && !input.bearerToken?.trim()) refuse("Paste the token for this connection", "VALIDATION_ERROR");
    if (this.connectors.length >= MAX_ACTIVE_CONNECTORS) refuse("Three is the most Parley keeps.", "LIMIT_REACHED");
    // The key is only checked for presence above; nothing about it is kept.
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
      createdAt: this.clock(),
      tools: oauth ? [] : [tool("search", "Searches the server.", "read", false), tool("fetch", "Fetches one item.", "read", false), tool("save", "Saves an item.", "write", false)],
    };
    this.connectors = [...this.connectors, view];
    return { connectorId: id, status: view.status, toolCount: view.tools.length, lastError: null };
  };

  /** Demo sign-in never opens a browser: a confirmed (or same-site) start marks the connection signed in. */
  startSignIn = async (connectorId: string, input: StartSignInInput): Promise<StartSignInResult> => {
    const c = this.find(connectorId);
    if (c.authKind !== "oauth") refuse("No OAuth connection with that id", "NOT_FOUND");
    const isGoogle = c.url.startsWith(GOOGLE.url);
    const mcpHost = new URL(c.url).host;
    // Google offers no automatic registration; a server whose address mentions "noreg" behaves the same (for QA).
    if ((isGoogle || mcpHost.includes("noreg")) && !input.clientId) {
      refuse("This server needs a registered OAuth client. Add its client ID (and secret) to connect.", "OAUTH_CLIENT_REQUIRED");
    }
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
    return { authorizeUrl: `https://${signInHost}/o/oauth2/v2/auth?demo=1`, expiresAt: this.clock() + 600_000, signInHost, crossOrigin, needsConfirmation: false };
  };

  refreshTools = async (connectorId: string) => {
    const c = this.find(connectorId);
    return { status: c.status, toolCount: c.tools.length, lastError: c.lastError };
  };

  setMode = async (connectorId: string, mode: ConnectionMode): Promise<void> => {
    this.find(connectorId);
    this.patch(connectorId, (c) => ({ ...c, mode }));
  };

  setToolMode = async (connectorId: string, name: string, mode: ToolKind | "auto", expectedHash?: string): Promise<void> => {
    const c = this.find(connectorId);
    const tool = c.tools.find((t) => t.name === name);
    if (!tool) refuse("Tool not found", "NOT_FOUND");
    if (mode === "read" && expectedHash !== undefined && expectedHash !== tool.contentHash) refuse(TOOL_CHANGED_SENTENCE, "TOOL_CHANGED");
    this.patch(connectorId, (x) => ({
      ...x,
      tools: x.tools.map((t) => {
        if (t.name !== name) return t;
        const kind = mode === "auto" ? t.annotatedKind : mode;
        // A `read` override is the owner's confirmation of what the owner sees now; anything else clears trust.
        return { ...t, effectiveKind: kind, overridden: mode !== "auto", trusted: mode === "read", schemaChanged: false };
      }),
    }));
  };

  trustTools = async (connectorId: string, tools: { name: string; contentHash: string }[]): Promise<TrustToolsResult> => {
    const c = this.find(connectorId);
    if (tools.length === 0) refuse("Pick at least one tool", "VALIDATION_ERROR");
    for (const want of tools) {
      const t = c.tools.find((x) => x.name === want.name) ?? refuse(`Tool not found: ${want.name}`, "NOT_FOUND");
      if (t.effectiveKind !== "read") refuse(`${t.name} is not a read tool, so it can't be trusted as read-only`, "VALIDATION_ERROR");
    }
    const trusted: string[] = [];
    const refused: TrustToolsResult["refused"] = [];
    for (const want of tools) {
      const t = c.tools.find((x) => x.name === want.name)!;
      if (t.contentHash !== want.contentHash) refused.push({ tool: t.name, message: `${t.name} changed since you looked at it, so it was not trusted. Review it again.` });
      else trusted.push(t.name);
    }
    const set = new Set(trusted);
    this.patch(connectorId, (x) => ({ ...x, tools: x.tools.map((t) => (set.has(t.name) ? { ...t, trusted: true, schemaChanged: false } : t)) }));
    return { trusted: trusted.sort(), refused };
  };

  remove = async (connectorId: string): Promise<void> => {
    this.find(connectorId);
    this.connectors = this.connectors.filter((c) => c.id !== connectorId);
  };

  setAgentAccess = async (enabled: boolean): Promise<void> => {
    this.agentsOn = enabled;
  };

  /** The demo never sends a calendar anywhere. */
  setDeviceCalendar = async (): Promise<void> => undefined;

  /** For tests: rewrite a tool's description as a server would (its hash changes). */
  rewriteTool(connectorId: string, name: string, description: string): void {
    this.patch(connectorId, (x) => ({ ...x, tools: x.tools.map((t) => (t.name === name ? { ...t, description, contentHash: demoHash(name, description) } : t)) }));
  }
}

/** The one demo instance the demo rooms and Settings share. */
export const demoConnections = new DemoConnections();
