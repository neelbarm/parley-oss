// Ownership: The Connections contract (DESIGN-V4 §9.18) that the demo and the live backend both implement. Connections are
// global, not room-scoped. Names, hosts, tool names and descriptions come from remote servers: untrusted plain text.
// Nothing here ever holds a key or a client secret; those pass through `add` / `startSignIn` once and are gone.

export type ConnectionMode = "read" | "ask" | "off";
export type ConnectionStatus = "needs_auth" | "active" | "error" | "removed";
export type ConnectionAuthKind = "none" | "bearer" | "oauth";
export type ToolKind = "read" | "write";

export type ConnectionTool = {
  name: string;
  description: string;
  /** Owner override, else the (sticky) server label. */
  effectiveKind: ToolKind;
  annotatedKind: ToolKind;
  overridden: boolean;
  /** Owner-confirmed read-only and unchanged since. */
  trusted: boolean;
  /** The description or schema changed after the owner trusted it; trust lapsed. */
  schemaChanged: boolean;
  /** Hash of what the owner is shown now; sent back as `expectedHashes` so trust binds to it. */
  contentHash: string;
};

export type ConnectionView = {
  id: string;
  name: string;
  /** Shown without a query string (the server redacts it). */
  url: string;
  authKind: ConnectionAuthKind;
  mode: ConnectionMode;
  status: ConnectionStatus;
  lastError: string | null;
  lastUsedAt: number | null;
  createdAt: number;
  tools: ConnectionTool[];
};

export type ConnectionPreset = {
  id: string;
  name: string;
  url: string;
  authKind: ConnectionAuthKind;
  scopes: string[];
  authorizeParams: { name: string; value: string }[];
};

export type ConnectionsOverview = {
  keyConfigured: boolean;
  statusNote: string | null;
  agentsCanUseConnections: boolean;
  maxConnectors: number;
  presets: ConnectionPreset[];
  connectors: ConnectionView[];
};

/** Old and new server statuses; anything else reads neutrally. */
export type ToolCallStatus = "ok" | "pending_tap" | "approved" | "dismissed" | "expired" | "denied" | "error" | (string & {});

/** One activity row. Argument key names are dropped when the row is read; values never reach the app. */
export type ToolCallView = {
  id: string;
  ts: number;
  connectorId: string;
  connectorName: string;
  actor: string;
  tool: string;
  status: ToolCallStatus;
  actionId: string | null;
};

export type AddConnectionInput = { name: string; url: string; authKind: ConnectionAuthKind; bearerToken?: string };
export type AddConnectionResult = { connectorId: string; status: ConnectionStatus; toolCount: number; lastError: string | null };

export type StartSignInInput = {
  clientId?: string;
  clientSecret?: string;
  scopes?: string[];
  authorizeParams?: { name: string; value: string }[];
  confirmCrossOrigin?: boolean;
};

export type StartSignInResult = {
  authorizeUrl: string | null;
  expiresAt: number | null;
  signInHost: string;
  crossOrigin: boolean;
  needsConfirmation: boolean;
};

export type RefreshToolsResult = { status: ConnectionStatus; toolCount: number; lastError: string | null };

export type TrustToolsResult = { trusted: string[]; refused: { tool: string; message: string }[] };

/** A refused call: one calm sentence, and the server's code when it gave one (e.g. `OAUTH_CLIENT_REQUIRED`). Never a `cause`. */
export class ConnectionError extends Error {
  readonly code: string | null;
  constructor(message: string, code: string | null = null) {
    super(message);
    this.name = "ConnectionError";
    this.code = code;
  }
}

export type ConnectionsBackend = {
  mode: "demo" | "live";
  list: () => Promise<ConnectionsOverview>;
  listToolCalls: (limit?: number) => Promise<ToolCallView[]>;
  add: (input: AddConnectionInput) => Promise<AddConnectionResult>;
  startSignIn: (connectorId: string, input: StartSignInInput) => Promise<StartSignInResult>;
  refreshTools: (connectorId: string) => Promise<RefreshToolsResult>;
  setMode: (connectorId: string, mode: ConnectionMode) => Promise<void>;
  /** `expectedHash` (the tool's `contentHash` the owner was shown) binds a "read" override to what the owner saw: a changed tool is refused with `TOOL_CHANGED`. */
  setToolMode: (connectorId: string, tool: string, mode: ToolKind | "auto", expectedHash?: string) => Promise<void>;
  /** Trusts look-up tools exactly as the owner saw them: each tool's `contentHash` goes along, and a changed one is refused. */
  trustTools: (connectorId: string, tools: { name: string; contentHash: string }[]) => Promise<TrustToolsResult>;
  remove: (connectorId: string) => Promise<void>;
  setAgentAccess: (enabled: boolean) => Promise<void>;
  /** Today's and tomorrow's device events for the Today brief (titles and times only). */
  setDeviceCalendar: (events: { title: string; startAt: number; endAt: number; allDay: boolean }[]) => Promise<void>;
};
