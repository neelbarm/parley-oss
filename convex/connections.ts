/**
 * Ownership: M8 Connections (`convex/connections.ts`): owner API (list/add/OAuth/refresh/modes/
 * remove/log), the single remote-call chokepoint `runToolCall` used by Host and the agent gateway,
 * approved-card execution (exactly once), the OAuth callback exchange, and cleanup.
 *
 * Invariants: secrets are sealed (AES-256-GCM) inside actions and never returned by a public
 * function; every remote call passes `gateConnectionCall` (stored state only) first; writes from
 * Host/agents only ever become pending cards; tool results are ≤ 8 KB untrusted `tool_result` data.
 */

import { ConvexError, v } from "convex/values";
import {
  CONNECTIONS_OAUTH_CALLBACK_PATH,
  CONNECTOR_PRESETS,
  CONNECTIONS_KEY_MISSING_TEXT,
  HOST_CONNECTION_CATALOG_MAX_CHARS,
  MAX_ACTIVE_CONNECTORS,
  MAX_CONNECTOR_NAME_CHARS,
  MAX_CONNECTOR_SECRET_CHARS,
  MAX_CONNECTOR_TOOLS,
  OAUTH_REFRESH_SKEW_MS,
  OAUTH_STATE_TTL_MS,
  RESERVED_OAUTH_AUTHORIZE_PARAMS,
  TOOL_CALL_LOG_RETENTION_MS,
  TOOL_RESULT_NOTICE,
  buildToolResultEnvelope,
  checkConnectorUrl,
  pkceS256Challenge,
  randomBase64Url,
  redactConnectorUrl,
  oauthResourceFor,
  sameOAuthIssuer,
  ACTION_RESULT_PREVIEW_MAX_CHARS,
  sanitizeMcpToolList,
  serializeEnvelopeWithin,
  sha256Hex,
  toolArgKeys,
  toolContentHash,
} from "@parley/core";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
  type ActionCtx,
} from "./_generated/server";
import {
  connectionsKeyConfigured,
  connectorSecretPurpose,
  keyMissingError,
  oauthStatePurpose,
  openSecret,
  sealSecret,
} from "./connectionsCrypto";
import {
  gateConnectionCall,
  getConnectorTool,
  getMcpActionDenial,
  listAllConnectorTools,
  listConnectorTools,
  listLiveConnectors,
  logToolCall,
  MAX_STORED_TOOL_ROWS,
  parseMcpActionPayload,
  syncConnectorToolLists,
  toolKindOf,
  toolTrustOf,
  agentsCanUseConnections,
  withdrawPendingConnectionCards,
  type ConnectorSecretBlob,
} from "./connectionsModel";
import {
  ConnectionError,
  callMcpTool,
  describeConnectionError,
  discoverOAuthServer,
  exchangeOAuthCode,
  listMcpTools,
  refreshOAuthTokens,
  registerOAuthClient,
  type McpAuthHeaders,
} from "./mcpClient";
import { ownerAction, ownerMutation, ownerQuery } from "./ownerGuard";
import { ensureRoomAndParticipants, getRoomSettings } from "./room";
import {
  connectorAuthKindValidator,
  connectorModeValidator,
  connectorStatusValidator,
  toolCallActorValidator,
  toolCallStatusValidator,
  toolKindValidator,
} from "./schema";
import { getSiteBaseUrl } from "./signedTokens";

function oauthRedirectUri(): string {
  return `${getSiteBaseUrl()}${CONNECTIONS_OAUTH_CALLBACK_PATH}`;
}

// ---------------------------------------------------------------------------
// Owner queries
// ---------------------------------------------------------------------------

const connectorView = v.object({
  id: v.id("connectors"),
  name: v.string(),
  url: v.string(),
  authKind: connectorAuthKindValidator,
  mode: connectorModeValidator,
  status: connectorStatusValidator,
  lastError: v.union(v.string(), v.null()),
  lastUsedAt: v.union(v.number(), v.null()),
  createdAt: v.number(),
  readTools: v.array(v.string()),
  writeTools: v.array(v.string()),
  tools: v.array(
    v.object({
      name: v.string(),
      description: v.string(),
      kind: toolKindValidator,
      annotatedKind: toolKindValidator,
      overridden: v.boolean(),
      /** Same as `kind` (owner override, else the sticky server label). */
      effectiveKind: toolKindValidator,
      /** Owner-confirmed read-only (trust tap or `read` override) and unchanged since. */
      trusted: v.boolean(),
      /** The description/schema changed after the owner confirmed it; trust lapsed. */
      schemaChanged: v.boolean(),
      /** Hash of the description + input schema as stored now; pass it back as `expectedHashes`. */
      contentHash: v.string(),
    }),
  ),
});

export const list = ownerQuery({
  args: {},
  returns: v.object({
    keyConfigured: v.boolean(),
    statusNote: v.union(v.string(), v.null()),
    agentsCanUseConnections: v.boolean(),
    maxConnectors: v.number(),
    presets: v.array(
      v.object({
        id: v.string(),
        name: v.string(),
        url: v.string(),
        authKind: connectorAuthKindValidator,
        scopes: v.array(v.string()),
        authorizeParams: v.array(v.object({ name: v.string(), value: v.string() })),
      }),
    ),
    connectors: v.array(connectorView),
  }),
  handler: async (ctx) => {
    const keyConfigured = connectionsKeyConfigured();
    const connectors = await listLiveConnectors(ctx);
    const views = [];
    for (const c of connectors) {
      const tools = await listConnectorTools(ctx, c._id);
      const hashes = await Promise.all(tools.map((t) => toolContentHash(t.description, t.inputSchemaJson)));
      views.push({
        id: c._id,
        name: c.name,
        url: redactConnectorUrl(c.url),
        authKind: c.authKind,
        mode: c.mode,
        status: c.status,
        lastError: c.lastError ?? null,
        lastUsedAt: c.lastUsedAt ?? null,
        createdAt: c.createdAt,
        readTools: c.readTools,
        writeTools: c.writeTools,
        tools: tools.map((t, i) => {
          const trust = toolTrustOf(t);
          return {
            name: t.name,
            description: t.description,
            kind: trust.effectiveKind,
            annotatedKind: t.annotatedKind,
            overridden: t.override !== undefined,
            effectiveKind: trust.effectiveKind,
            trusted: trust.trusted,
            schemaChanged: trust.schemaChanged,
            contentHash: hashes[i]!,
          };
        }),
      });
    }
    return {
      keyConfigured,
      statusNote: keyConfigured ? null : CONNECTIONS_KEY_MISSING_TEXT,
      agentsCanUseConnections: await agentsCanUseConnections(ctx),
      maxConnectors: MAX_ACTIVE_CONNECTORS,
      presets: CONNECTOR_PRESETS.map((p) => ({
        id: p.id,
        name: p.name,
        url: p.url,
        authKind: p.authKind,
        scopes: [...p.scopes],
        authorizeParams: p.authorizeParams.map((x) => ({ name: x.name, value: x.value })),
      })),
      connectors: views,
    };
  },
});

export const listToolCalls = ownerQuery({
  args: { limit: v.optional(v.number()) },
  returns: v.array(
    v.object({
      id: v.id("toolCalls"),
      ts: v.number(),
      connectorId: v.id("connectors"),
      connectorName: v.string(),
      actor: toolCallActorValidator,
      tool: v.string(),
      mode: connectorModeValidator,
      status: toolCallStatusValidator,
      durationMs: v.number(),
      argKeys: v.array(v.string()),
      roomId: v.union(v.id("rooms"), v.null()),
      runId: v.union(v.string(), v.null()),
      actionId: v.union(v.id("actions"), v.null()),
    }),
  ),
  handler: async (ctx, args) => {
    const limit = Math.max(1, Math.min(100, Math.floor(args.limit ?? 50) || 50));
    const rows = await ctx.db.query("toolCalls").withIndex("by_ts").order("desc").take(limit);
    const names = new Map<Id<"connectors">, string>();
    const out = [];
    for (const r of rows) {
      if (!names.has(r.connectorId)) {
        const c = await ctx.db.get("connectors", r.connectorId);
        names.set(r.connectorId, c?.name ?? "Removed connection");
      }
      out.push({
        id: r._id,
        ts: r.ts,
        connectorId: r.connectorId,
        connectorName: names.get(r.connectorId) ?? "",
        actor: r.actor,
        tool: r.tool,
        mode: r.mode,
        status: r.status,
        durationMs: r.durationMs,
        argKeys: r.argKeys,
        roomId: r.roomId ?? null,
        runId: r.runId ?? null,
        actionId: r.actionId ?? null,
      });
    }
    return out;
  },
});

// ---------------------------------------------------------------------------
// Owner mutations
// ---------------------------------------------------------------------------

async function requireLiveConnector(
  ctx: { db: { get: (t: "connectors", id: Id<"connectors">) => Promise<Doc<"connectors"> | null> } },
  connectorId: Id<"connectors">,
): Promise<Doc<"connectors">> {
  const c = await ctx.db.get("connectors", connectorId);
  if (!c || c.status === "removed") {
    throw new ConvexError({ code: "NOT_FOUND", message: "Connection not found" });
  }
  return c;
}

export const setMode = ownerMutation({
  args: { connectorId: v.id("connectors"), mode: connectorModeValidator },
  returns: v.object({ connectorId: v.id("connectors"), mode: connectorModeValidator }),
  handler: async (ctx, args) => {
    const c = await requireLiveConnector(ctx, args.connectorId);
    await ctx.db.patch("connectors", c._id, { mode: args.mode, updatedAt: Date.now() });
    return { connectorId: c._id, mode: args.mode };
  },
});

export const setToolMode = ownerMutation({
  args: {
    connectorId: v.id("connectors"),
    tool: v.string(),
    mode: v.union(toolKindValidator, v.literal("auto")),
    /**
     * Optional: the `contentHash` the owner was shown (from `connections.list`). Checked only when
     * setting `read` (which also trusts the tool): a differing current hash is refused with
     * `TOOL_CHANGED` and nothing changes.
     */
    expectedHash: v.optional(v.string()),
  },
  returns: v.object({ tool: v.string(), kind: toolKindValidator }),
  handler: async (ctx, args) => {
    const c = await requireLiveConnector(ctx, args.connectorId);
    const row = await getConnectorTool(ctx, c._id, args.tool);
    if (!row) throw new ConvexError({ code: "NOT_FOUND", message: "Tool not found" });
    // An owner `read` override IS a confirmation of what the owner sees now; anything else clears trust.
    const hash = await toolContentHash(row.description, row.inputSchemaJson);
    if (args.mode === "read" && args.expectedHash !== undefined && args.expectedHash !== hash) {
      throw new ConvexError({
        code: "TOOL_CHANGED",
        tool: row.name,
        message: `${row.name} changed since you looked at it, so it was not trusted. Review it again.`,
      });
    }
    await ctx.db.patch("connectorTools", row._id, {
      override: args.mode === "auto" ? undefined : args.mode,
      contentHash: hash,
      trustedHash: args.mode === "read" ? hash : undefined,
      updatedAt: Date.now(),
    });
    await syncConnectorToolLists(ctx, c._id);
    const kind = args.mode === "auto" ? row.annotatedKind : args.mode;
    return { tool: row.name, kind };
  },
});

/**
 * The owner's "Trust these as read-only" tap: confirms server-labelled read tools so they may run
 * without a card. Refuses tools whose effective kind is write. Trust lapses automatically if the
 * tool's description/schema later changes (see `toolTrustState`).
 */
export const trustReadTools = ownerMutation({
  args: {
    connectorId: v.id("connectors"),
    tools: v.array(v.string()),
    /**
     * Optional: the `contentHash` the owner was shown for each tool (from `connections.list`).
     * A tool whose current hash differs is refused with `TOOL_CHANGED` instead of trusted.
     */
    expectedHashes: v.optional(v.array(v.object({ tool: v.string(), contentHash: v.string() }))),
  },
  returns: v.object({
    trusted: v.array(v.string()),
    /** Additive, present only when non-empty: tools that changed since the owner looked; not trusted. */
    refused: v.optional(v.array(v.object({ tool: v.string(), code: v.literal("TOOL_CHANGED"), message: v.string() }))),
  }),
  handler: async (ctx, args) => {
    const c = await requireLiveConnector(ctx, args.connectorId);
    if (args.tools.length === 0 || args.tools.length > MAX_CONNECTOR_TOOLS) {
      throw new ConvexError({ code: "VALIDATION_ERROR", message: `Pick 1–${MAX_CONNECTOR_TOOLS} tools` });
    }
    if (args.expectedHashes && args.expectedHashes.length > MAX_CONNECTOR_TOOLS) {
      throw new ConvexError({ code: "VALIDATION_ERROR", message: `Too many expected hashes (max ${MAX_CONNECTOR_TOOLS})` });
    }
    const expected = args.expectedHashes ? new Map(args.expectedHashes.map((e) => [e.tool, e.contentHash])) : null;
    const rows = [];
    for (const name of new Set(args.tools)) {
      const row = await getConnectorTool(ctx, c._id, name);
      if (!row) throw new ConvexError({ code: "NOT_FOUND", message: `Tool not found: ${name.slice(0, 128)}` });
      if (toolKindOf(row) !== "read") {
        throw new ConvexError({
          code: "VALIDATION_ERROR",
          message: `${row.name} is not a read tool, so it can't be trusted as read-only`,
        });
      }
      rows.push(row);
    }
    const now = Date.now();
    const trusted: string[] = [];
    const refused: Array<{ tool: string; code: "TOOL_CHANGED"; message: string }> = [];
    for (const row of rows) {
      const hash = await toolContentHash(row.description, row.inputSchemaJson);
      const want = expected?.get(row.name);
      if (want !== undefined && want !== hash) {
        refused.push({
          tool: row.name,
          code: "TOOL_CHANGED",
          message: `${row.name} changed since you looked at it, so it was not trusted. Review it again.`,
        });
        continue;
      }
      await ctx.db.patch("connectorTools", row._id, { contentHash: hash, trustedHash: hash, updatedAt: now });
      trusted.push(row.name);
    }
    return refused.length > 0 ? { trusted: trusted.sort(), refused } : { trusted: trusted.sort() };
  },
});

export const remove = ownerMutation({
  args: { connectorId: v.id("connectors") },
  returns: v.object({ connectorId: v.id("connectors"), status: connectorStatusValidator }),
  handler: async (ctx, args) => {
    const c = await ctx.db.get("connectors", args.connectorId);
    if (!c) throw new ConvexError({ code: "NOT_FOUND", message: "Connection not found" });
    const now = Date.now();
    const secrets = await ctx.db
      .query("connectorSecrets")
      .withIndex("by_connectorId", (q) => q.eq("connectorId", c._id))
      .take(10);
    for (const s of secrets) await ctx.db.delete("connectorSecrets", s._id);
    await ctx.db.patch("connectors", c._id, {
      status: "removed",
      mode: "off",
      removedAt: now,
      updatedAt: now,
    });
    // Audit #23: its waiting cards can never run now; free their slots.
    await withdrawPendingConnectionCards(ctx, (_a, payload) => payload?.connectorId === c._id, now);
    return { connectorId: c._id, status: "removed" as const };
  },
});

export const setAgentAccess = ownerMutation({
  args: { enabled: v.boolean() },
  returns: v.object({ agentsCanUseConnections: v.boolean() }),
  handler: async (ctx, args) => {
    const main = await ensureRoomAndParticipants(ctx);
    const settings = await getRoomSettings(ctx, main._id);
    if (!settings) throw new Error("Settings row missing after room bootstrap");
    await ctx.db.patch("settings", settings._id, {
      agentsCanUseConnections: args.enabled,
      updatedAt: Date.now(),
    });
    return { agentsCanUseConnections: args.enabled };
  },
});

// ---------------------------------------------------------------------------
// Owner actions (network)
// ---------------------------------------------------------------------------

function validateBearer(token: string): string {
  const trimmed = token.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_CONNECTOR_SECRET_CHARS ||
    // eslint-disable-next-line no-control-regex
    /[\s\u0000-\u001f\u007f]/.test(trimmed)
  ) {
    throw new ConvexError({ code: "VALIDATION_ERROR", message: "That token doesn't look valid" });
  }
  return trimmed;
}

export const add = ownerAction({
  args: {
    name: v.string(),
    url: v.string(),
    authKind: connectorAuthKindValidator,
    bearerToken: v.optional(v.string()),
  },
  returns: v.object({
    connectorId: v.id("connectors"),
    status: connectorStatusValidator,
    toolCount: v.number(),
    lastError: v.union(v.string(), v.null()),
  }),
  handler: async (ctx, args) => {
    if (!connectionsKeyConfigured()) throw keyMissingError();
    const name = args.name.trim();
    if (name.length === 0 || name.length > MAX_CONNECTOR_NAME_CHARS) {
      throw new ConvexError({
        code: "VALIDATION_ERROR",
        message: `Name must be 1–${MAX_CONNECTOR_NAME_CHARS} characters`,
      });
    }
    const urlCheck = checkConnectorUrl(args.url);
    if (!urlCheck.ok) throw new ConvexError({ code: "VALIDATION_ERROR", message: urlCheck.reason });
    if (args.authKind === "bearer" && args.bearerToken === undefined) {
      throw new ConvexError({ code: "VALIDATION_ERROR", message: "Paste the token for this connection" });
    }
    if (args.authKind !== "bearer" && args.bearerToken !== undefined) {
      throw new ConvexError({ code: "VALIDATION_ERROR", message: "A token is only used with bearer auth" });
    }
    const bearer = args.bearerToken !== undefined ? validateBearer(args.bearerToken) : null;

    const connectorId: Id<"connectors"> = await ctx.runMutation(internal.connections.insertConnector, {
      name,
      url: urlCheck.url,
      authKind: args.authKind,
    });
    if (bearer !== null) {
      const blob: ConnectorSecretBlob = { bearerToken: bearer };
      const sealed = await sealSecret(JSON.stringify(blob), connectorSecretPurpose(connectorId));
      await ctx.runMutation(internal.connections.saveSecret, { connectorId, ciphertext: sealed });
    }
    if (args.authKind === "oauth") {
      return { connectorId, status: "needs_auth" as const, toolCount: 0, lastError: null };
    }
    const res = await refreshCatalog(ctx, connectorId);
    return { connectorId, ...res };
  },
});

export const refreshTools = ownerAction({
  args: { connectorId: v.id("connectors") },
  returns: v.object({
    status: connectorStatusValidator,
    toolCount: v.number(),
    lastError: v.union(v.string(), v.null()),
  }),
  handler: async (ctx, args) => {
    if (!connectionsKeyConfigured()) throw keyMissingError();
    return await refreshCatalog(ctx, args.connectorId);
  },
});

export const startOAuth = ownerAction({
  args: {
    connectorId: v.id("connectors"),
    clientId: v.optional(v.string()),
    clientSecret: v.optional(v.string()),
    /** Overrides discovered scopes (e.g. a preset's read-only scope). */
    scopes: v.optional(v.array(v.string())),
    /** Extra authorize-URL params from a preset (e.g. Google's access_type=offline). */
    authorizeParams: v.optional(v.array(v.object({ name: v.string(), value: v.string() }))),
    confirmCrossOrigin: v.optional(v.boolean()),
  },
  returns: v.object({
    /** Null when the owner must first confirm signing in on another site (see below). */
    authorizeUrl: v.union(v.string(), v.null()),
    expiresAt: v.union(v.number(), v.null()),
    /** Where the owner will sign in ("You'll sign in at X"). */
    signInHost: v.string(),
    /** The sign-in server's origin differs from the MCP server's origin. */
    crossOrigin: v.boolean(),
    /** Call again with `confirmCrossOrigin: true` after the owner confirms `signInHost`. */
    needsConfirmation: v.boolean(),
  }),
  handler: async (ctx, args): Promise<StartOAuthResult> => {
    if (!connectionsKeyConfigured()) throw keyMissingError();
    const material: CallMaterial | null = await ctx.runQuery(internal.connections.getCallMaterial, {
      connectorId: args.connectorId,
    });
    if (!material || material.authKind !== "oauth") {
      throw new ConvexError({ code: "NOT_FOUND", message: "No OAuth connection with that id" });
    }
    const presetClientId = args.clientId !== undefined ? validateBearer(args.clientId) : null;
    const presetClientSecret = args.clientSecret !== undefined ? validateBearer(args.clientSecret) : null;
    const redirectUri = oauthRedirectUri();
    let config;
    try {
      config = await discoverOAuthServer(material.url);
    } catch (err) {
      throw new ConvexError({ code: "OAUTH_DISCOVERY_FAILED", message: describeConnectionError(err) });
    }

    const scopes = args.scopes ?? config.scopes;
    if (
      scopes.length > 20 ||
      scopes.some((sc) => sc.length === 0 || sc.length > 200 || !/^[\x21\x23-\x5b\x5d-\x7e]+$/.test(sc))
    ) {
      throw new ConvexError({ code: "VALIDATION_ERROR", message: "Invalid OAuth scopes" });
    }
    const extras = args.authorizeParams ?? [];
    if (
      extras.length > 5 ||
      extras.some(
        (p) =>
          !/^[a-z][a-z0-9_]{0,31}$/.test(p.name) ||
          (RESERVED_OAUTH_AUTHORIZE_PARAMS as readonly string[]).includes(p.name) ||
          p.value.length === 0 ||
          p.value.length > 200 ||
          !/^[\x20-\x7e]+$/.test(p.value),
      )
    ) {
      throw new ConvexError({ code: "VALIDATION_ERROR", message: "Invalid OAuth authorize parameters" });
    }

    // Review #3: a server can name any sign-in site. When it isn't the MCP server's own origin,
    // nothing further happens (no client registration, no saved state, no usable URL) until the
    // owner has seen "You'll sign in at <host>" and confirmed.
    // The confirmation is bound to the issuer whose host was shown: if discovery now names a
    // different one (a server swapping sign-in sites between the two calls), ask again.
    const signInHost = new URL(config.authorizationEndpoint).host;
    const crossOrigin = config.issuerOrigin !== new URL(material.url).origin;
    if (crossOrigin) {
      const confirmed =
        args.confirmCrossOrigin === true &&
        material.offeredIssuer !== null &&
        sameOAuthIssuer(material.offeredIssuer, config.issuer);
      if (!confirmed) {
        await ctx.runMutation(internal.connections.recordOAuthOffer, {
          connectorId: args.connectorId,
          issuer: config.issuer,
        });
        return { authorizeUrl: null, expiresAt: null, signInHost, crossOrigin, needsConfirmation: true };
      }
    }

    let clientId: string;
    let clientSecret: string | null;
    if (presetClientId !== null) {
      clientId = presetClientId;
      clientSecret = presetClientSecret;
    } else if (config.registrationEndpoint) {
      try {
        const reg = await registerOAuthClient(config.registrationEndpoint, redirectUri);
        clientId = reg.clientId;
        clientSecret = reg.clientSecret;
      } catch (err) {
        throw new ConvexError({ code: "OAUTH_REGISTRATION_FAILED", message: describeConnectionError(err) });
      }
    } else {
      throw new ConvexError({
        code: "OAUTH_CLIENT_REQUIRED",
        message: "This server needs a registered OAuth client. Add its client ID (and secret) to connect.",
      });
    }

    const state = randomBase64Url(32);
    const verifier = randomBase64Url(48);
    const challenge = await pkceS256Challenge(verifier);
    const now = Date.now();
    const pendingState: PendingOAuthState = {
      verifier,
      clientId,
      clientSecret,
      tokenEndpoint: config.tokenEndpoint,
      resource: config.resource,
      redirectUri,
      issuer: config.issuer,
      issRequired: config.issSupported,
    };
    const sealed = await sealSecret(JSON.stringify(pendingState), oauthStatePurpose(args.connectorId));
    const expiresAt = now + OAUTH_STATE_TTL_MS;
    await ctx.runMutation(internal.connections.saveOAuthState, {
      connectorId: args.connectorId,
      stateHash: await sha256Hex(state),
      ciphertext: sealed,
      expiresAt,
    });

    const u = new URL(config.authorizationEndpoint);
    u.searchParams.set("response_type", "code");
    u.searchParams.set("client_id", clientId);
    u.searchParams.set("redirect_uri", redirectUri);
    u.searchParams.set("code_challenge", challenge);
    u.searchParams.set("code_challenge_method", "S256");
    u.searchParams.set("state", state);
    u.searchParams.set("resource", config.resource);
    if (scopes.length > 0) u.searchParams.set("scope", scopes.join(" "));
    for (const extra of extras) u.searchParams.set(extra.name, extra.value);
    return { authorizeUrl: u.toString(), expiresAt, signInHost, crossOrigin, needsConfirmation: false };
  },
});

type StartOAuthResult = {
  authorizeUrl: string | null;
  expiresAt: number | null;
  signInHost: string;
  crossOrigin: boolean;
  needsConfirmation: boolean;
};

/** Sealed in `oauthStates` between `startOAuth` and the callback. */
type PendingOAuthState = {
  verifier: string;
  clientId: string;
  clientSecret: string | null;
  tokenEndpoint: string;
  resource: string;
  redirectUri: string;
  /** Issuer Parley bound the flow to (RFC 9207 `iss` must match it when present). */
  issuer?: string;
  /** The server advertised `authorization_response_iss_parameter_supported`. */
  issRequired?: boolean;
};

// ---------------------------------------------------------------------------
// Action-side helpers (secrets are only ever plaintext in here)
// ---------------------------------------------------------------------------

/** What the action-side helpers need (shared by actions and HTTP actions, same runtime). */
type ConnCtx = Pick<ActionCtx, "runQuery" | "runMutation">;

type CallMaterial = {
  connectorId: Id<"connectors">;
  name: string;
  url: string;
  authKind: Doc<"connectors">["authKind"];
  status: Doc<"connectors">["status"];
  sealed: string | null;
  version: number;
  offeredIssuer: string | null;
};

async function openBlob(material: CallMaterial): Promise<ConnectorSecretBlob> {
  if (!material.sealed) return {};
  const text = await openSecret(material.sealed, connectorSecretPurpose(material.connectorId));
  return JSON.parse(text) as ConnectorSecretBlob;
}

async function refreshAndStore(
  ctx: ConnCtx,
  material: CallMaterial,
  blob: ConnectorSecretBlob,
): Promise<ConnectorSecretBlob> {
  const o = blob.oauth;
  if (!o || !o.refreshToken) {
    throw new ConnectionError("unauthorized", "Sign in to this connection again.");
  }
  const tokens = await refreshOAuthTokens({
    tokenEndpoint: o.tokenEndpoint,
    clientId: o.clientId,
    clientSecret: o.clientSecret,
    refreshToken: o.refreshToken,
    resource: o.resource,
  });
  const next: ConnectorSecretBlob = {
    ...blob,
    oauth: {
      ...o,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken ?? o.refreshToken,
      expiresAt: tokens.expiresAt,
    },
  };
  const sealed = await sealSecret(JSON.stringify(next), connectorSecretPurpose(material.connectorId));
  const saved: boolean = await ctx.runMutation(internal.connections.saveSecret, {
    connectorId: material.connectorId,
    ciphertext: sealed,
    expectedVersion: material.version,
  });
  if (saved) return next;
  // Review #11: another refresh won the compare-and-set (or the connection went away). Never
  // carry on with tokens that were not stored: use whatever is stored now.
  const latest: CallMaterial | null = await ctx.runQuery(internal.connections.getCallMaterial, {
    connectorId: material.connectorId,
  });
  if (!latest) throw new ConnectionError("protocol", "Connection not found.");
  const stored = await openBlob(latest);
  if (!stored.oauth?.accessToken) throw new ConnectionError("unauthorized", "Sign in to this connection again.");
  return stored;
}

function headersFor(material: CallMaterial, blob: ConnectorSecretBlob): McpAuthHeaders {
  if (material.authKind === "bearer") {
    if (!blob.bearerToken) throw new ConnectionError("unauthorized", "This connection has no saved token.");
    return { Authorization: `Bearer ${blob.bearerToken}` };
  }
  if (material.authKind === "oauth") {
    if (!blob.oauth?.accessToken) throw new ConnectionError("unauthorized", "Sign in to this connection first.");
    return { Authorization: `Bearer ${blob.oauth.accessToken}` };
  }
  return {};
}

/** Runs `fn` with auth headers; for OAuth, refreshes when expired and once more on a 401. */
async function withAuth<T>(
  ctx: ConnCtx,
  material: CallMaterial,
  fn: (headers: McpAuthHeaders) => Promise<T>,
): Promise<T> {
  let blob = await openBlob(material);
  let refreshed = false;
  if (
    material.authKind === "oauth" &&
    blob.oauth?.expiresAt != null &&
    blob.oauth.expiresAt - OAUTH_REFRESH_SKEW_MS <= Date.now() &&
    blob.oauth.refreshToken
  ) {
    blob = await refreshAndStore(ctx, material, blob);
    refreshed = true;
  }
  try {
    return await fn(headersFor(material, blob));
  } catch (err) {
    // A 401 means the server did not run the request, so a single retry is safe.
    if (err instanceof ConnectionError && err.code === "unauthorized" && material.authKind === "oauth" && !refreshed) {
      blob = await refreshAndStore(ctx, material, blob);
      return await fn(headersFor(material, blob));
    }
    throw err;
  }
}

function authFailureNote(material: CallMaterial): string {
  return material.authKind === "oauth"
    ? `Sign in to ${material.name} again.`
    : "The server refused the saved token. Update it in Settings.";
}

/** Audit #13: the stored secret can't be decrypted (the encryption key changed or the row is bad). */
function isSecretUnreadable(err: unknown): boolean {
  return (
    err instanceof ConvexError &&
    typeof err.data === "object" &&
    err.data !== null &&
    (err.data as { code?: unknown }).code === "SECRET_UNREADABLE"
  );
}

async function recordFailure(ctx: ConnCtx, material: CallMaterial, err: unknown): Promise<string> {
  if (isSecretUnreadable(err)) {
    // Audit #13: never "failed unexpectedly" on a connector that still looks healthy. Its saved
    // sign-in is unusable until the owner connects again, so it needs auth (nothing was sent anywhere).
    const note = `The saved sign-in for ${material.name} can't be opened (CONNECTIONS_ENCRYPTION_KEY changed?). Connect it again.`;
    await ctx.runMutation(internal.connections.markConnectorError, {
      connectorId: material.connectorId,
      lastError: note,
      status: "needs_auth",
    });
    return note;
  }
  const unauthorized = err instanceof ConnectionError && err.code === "unauthorized";
  const forbidden = err instanceof ConnectionError && err.code === "forbidden";
  const note = unauthorized ? authFailureNote(material) : describeConnectionError(err);
  await ctx.runMutation(internal.connections.markConnectorError, {
    connectorId: material.connectorId,
    lastError: note,
    ...(unauthorized && material.authKind === "oauth" ? { status: "needs_auth" as const } : {}),
    // A 403 refuses one request; the connection itself is fine (review #4).
    ...(forbidden ? { keepStatus: true } : {}),
  });
  return note;
}

async function refreshCatalog(
  ctx: ConnCtx,
  connectorId: Id<"connectors">,
): Promise<{ status: Doc<"connectors">["status"]; toolCount: number; lastError: string | null }> {
  const material: CallMaterial | null = await ctx.runQuery(internal.connections.getCallMaterial, {
    connectorId,
  });
  if (!material || material.status === "removed") {
    throw new ConvexError({ code: "NOT_FOUND", message: "Connection not found" });
  }
  try {
    const raw = await withAuth(ctx, material, (headers) => listMcpTools(material.url, headers));
    const tools = sanitizeMcpToolList(raw);
    await ctx.runMutation(internal.connections.saveToolCatalog, { connectorId, tools });
    return { status: "active", toolCount: tools.length, lastError: null };
  } catch (err) {
    const note = await recordFailure(ctx, material, err);
    const after: CallMaterial | null = await ctx.runQuery(internal.connections.getCallMaterial, { connectorId });
    return { status: after?.status ?? "error", toolCount: 0, lastError: note };
  }
}

// ---------------------------------------------------------------------------
// Internal queries / mutations
// ---------------------------------------------------------------------------

export const insertConnector = internalMutation({
  args: { name: v.string(), url: v.string(), authKind: connectorAuthKindValidator },
  returns: v.id("connectors"),
  handler: async (ctx, args) => {
    const live = await listLiveConnectors(ctx);
    if (live.length >= MAX_ACTIVE_CONNECTORS) {
      throw new ConvexError({
        code: "CONNECTOR_LIMIT",
        message: `You can have up to ${MAX_ACTIVE_CONNECTORS} connections. Remove one first.`,
      });
    }
    const now = Date.now();
    return await ctx.db.insert("connectors", {
      name: args.name,
      url: args.url,
      authKind: args.authKind,
      mode: "read",
      readTools: [],
      writeTools: [],
      status: args.authKind === "oauth" ? "needs_auth" : "error",
      ...(args.authKind === "oauth" ? {} : { lastError: "Connecting…" }),
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const getCallMaterial = internalQuery({
  args: { connectorId: v.id("connectors") },
  returns: v.union(
    v.null(),
    v.object({
      connectorId: v.id("connectors"),
      name: v.string(),
      url: v.string(),
      authKind: connectorAuthKindValidator,
      status: connectorStatusValidator,
      sealed: v.union(v.string(), v.null()),
      version: v.number(),
      offeredIssuer: v.union(v.string(), v.null()),
    }),
  ),
  handler: async (ctx, args) => {
    const c = await ctx.db.get("connectors", args.connectorId);
    if (!c || c.status === "removed") return null;
    const secret = await ctx.db
      .query("connectorSecrets")
      .withIndex("by_connectorId", (q) => q.eq("connectorId", c._id))
      .unique();
    return {
      connectorId: c._id,
      name: c.name,
      url: c.url,
      authKind: c.authKind,
      status: c.status,
      sealed: secret?.ciphertext ?? null,
      version: secret?.version ?? 0,
      offeredIssuer: c.oauthOfferedIssuer ?? null,
    };
  },
});

/** Stores sealed ciphertext only. `expectedVersion` makes token refresh compare-and-set. */
export const saveSecret = internalMutation({
  args: {
    connectorId: v.id("connectors"),
    ciphertext: v.string(),
    expectedVersion: v.optional(v.number()),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    if (!args.ciphertext.startsWith("v1:")) throw new Error("Refusing to store an unsealed secret");
    const c = await ctx.db.get("connectors", args.connectorId);
    if (!c || c.status === "removed") return false;
    const existing = await ctx.db
      .query("connectorSecrets")
      .withIndex("by_connectorId", (q) => q.eq("connectorId", args.connectorId))
      .unique();
    const now = Date.now();
    if (!existing) {
      await ctx.db.insert("connectorSecrets", {
        connectorId: args.connectorId,
        ciphertext: args.ciphertext,
        version: 1,
        updatedAt: now,
      });
      return true;
    }
    if (args.expectedVersion !== undefined && existing.version !== args.expectedVersion) return false;
    await ctx.db.patch("connectorSecrets", existing._id, {
      ciphertext: args.ciphertext,
      version: existing.version + 1,
      updatedAt: now,
    });
    return true;
  },
});

export const saveToolCatalog = internalMutation({
  args: {
    connectorId: v.id("connectors"),
    tools: v.array(
      v.object({
        name: v.string(),
        description: v.string(),
        inputSchemaJson: v.string(),
        annotatedKind: toolKindValidator,
      }),
    ),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const c = await ctx.db.get("connectors", args.connectorId);
    if (!c || c.status === "removed") return null;
    const now = Date.now();
    const existing = await listAllConnectorTools(ctx, c._id);
    const byName = new Map(existing.map((r) => [r.name, r]));
    const keep = new Set<string>();
    for (const t of args.tools.slice(0, MAX_CONNECTOR_TOOLS)) {
      if (keep.has(t.name)) continue;
      keep.add(t.name);
      const contentHash = await toolContentHash(t.description, t.inputSchemaJson);
      const prev = byName.get(t.name);
      if (prev) {
        // Owner overrides and trust survive a refresh (and a tool coming back). The server's label
        // is sticky toward write: a tool once labelled write never becomes read by itself, and any
        // label flip clears trust. A changed description/schema makes trust lapse (hash mismatch).
        const annotatedKind = prev.annotatedKind === "write" ? "write" : t.annotatedKind;
        // Compared with the server's previous label (not the sticky one), so a label that flipped
        // once doesn't clear the owner's trust again on every later refresh.
        const flipped = t.annotatedKind !== (prev.serverKind ?? prev.annotatedKind);
        await ctx.db.patch("connectorTools", prev._id, {
          description: t.description,
          inputSchemaJson: t.inputSchemaJson,
          annotatedKind,
          serverKind: t.annotatedKind,
          contentHash,
          ...(flipped ? { trustedHash: undefined } : {}),
          removedAt: undefined,
          updatedAt: now,
        });
      } else {
        await ctx.db.insert("connectorTools", { connectorId: c._id, ...t, serverKind: t.annotatedKind, contentHash, updatedAt: now });
      }
    }
    // Missing tools: rows carrying an owner decision or a sticky write label are soft-deleted (so
    // they re-apply if the tool returns); plain untrusted read rows are deleted (they would come
    // back in the same state) so name churn can't crowd out live tools.
    const softDeleted: Doc<"connectorTools">[] = [];
    for (const r of existing) {
      if (keep.has(r.name)) continue;
      if (r.override === undefined && r.trustedHash === undefined && r.annotatedKind === "read") {
        await ctx.db.delete("connectorTools", r._id);
      } else if (r.removedAt === undefined) {
        await ctx.db.patch("connectorTools", r._id, { removedAt: now, updatedAt: now });
        softDeleted.push({ ...r, removedAt: now });
      } else {
        softDeleted.push(r);
      }
    }
    const spare = MAX_STORED_TOOL_ROWS - keep.size;
    if (softDeleted.length > spare) {
      softDeleted.sort((a, b) => (a.removedAt ?? 0) - (b.removedAt ?? 0));
      for (const r of softDeleted.slice(0, softDeleted.length - spare)) await ctx.db.delete("connectorTools", r._id);
    }
    await ctx.db.patch("connectors", c._id, { status: "active", lastError: undefined, updatedAt: now });
    await syncConnectorToolLists(ctx, c._id);
    return null;
  },
});

export const markConnectorError = internalMutation({
  args: {
    connectorId: v.id("connectors"),
    lastError: v.string(),
    status: v.optional(connectorStatusValidator),
    keepStatus: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const c = await ctx.db.get("connectors", args.connectorId);
    if (!c || c.status === "removed") return null;
    await ctx.db.patch("connectors", c._id, {
      lastError: args.lastError.slice(0, 200),
      // A failed call on an active connector keeps it active (transient); auth failures flip it.
      ...(args.keepStatus === true
        ? {}
        : args.status !== undefined
          ? { status: args.status }
          : c.status === "active"
            ? {}
            : { status: "error" as const }),
      updatedAt: Date.now(),
    });
    return null;
  },
});

/** Remembers which sign-in issuer's host `startOAuth` showed the owner (no secrets). */
export const recordOAuthOffer = internalMutation({
  args: { connectorId: v.id("connectors"), issuer: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const c = await ctx.db.get("connectors", args.connectorId);
    if (!c || c.status === "removed") return null;
    await ctx.db.patch("connectors", c._id, { oauthOfferedIssuer: args.issuer.slice(0, 2048), updatedAt: Date.now() });
    return null;
  },
});

export const saveOAuthState = internalMutation({
  args: {
    connectorId: v.id("connectors"),
    stateHash: v.string(),
    ciphertext: v.string(),
    expiresAt: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (!args.ciphertext.startsWith("v1:")) throw new Error("Refusing to store an unsealed secret");
    await ctx.db.insert("oauthStates", { ...args, createdAt: Date.now() });
    return null;
  },
});

/** Single-use: marks the state used in the same transaction it is read; expired → null. */
export const consumeOAuthState = internalMutation({
  args: { stateHash: v.string() },
  returns: v.union(v.null(), v.object({ connectorId: v.id("connectors"), ciphertext: v.string() })),
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("oauthStates")
      .withIndex("by_stateHash", (q) => q.eq("stateHash", args.stateHash))
      .unique();
    if (!row || row.usedAt !== undefined) return null;
    const now = Date.now();
    await ctx.db.patch("oauthStates", row._id, { usedAt: now, ciphertext: "" });
    if (now >= row.expiresAt) return null;
    const c = await ctx.db.get("connectors", row.connectorId);
    if (!c || c.status === "removed") return null;
    return { connectorId: row.connectorId, ciphertext: row.ciphertext };
  },
});

export const gateToolCall = internalMutation({
  args: {
    connectorId: v.string(),
    tool: v.string(),
    argsJson: v.string(),
    requested: v.union(v.literal("read_only"), v.literal("auto"), v.literal("propose")),
    actor: toolCallActorValidator,
    roomId: v.optional(v.id("rooms")),
    runId: v.optional(v.string()),
    messageId: v.optional(v.id("messages")),
  },
  returns: v.union(
    v.object({
      decision: v.literal("run"),
      toolCallId: v.id("toolCalls"),
      connectorId: v.id("connectors"),
      connectorName: v.string(),
    }),
    v.object({ decision: v.literal("pending"), actionId: v.id("actions") }),
    v.object({ decision: v.literal("denied"), reason: v.string() }),
  ),
  handler: async (ctx, args) => {
    return await gateConnectionCall(ctx, args);
  },
});

export const finishToolCall = internalMutation({
  args: {
    toolCallId: v.id("toolCalls"),
    status: v.union(v.literal("ok"), v.literal("error")),
    durationMs: v.number(),
    lastError: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db.get("toolCalls", args.toolCallId);
    if (!row) return null;
    await ctx.db.patch("toolCalls", row._id, { status: args.status, durationMs: Math.max(0, Math.round(args.durationMs)) });
    const c = await ctx.db.get("connectors", row.connectorId);
    if (c && c.status !== "removed") {
      await ctx.db.patch("connectors", c._id, {
        lastUsedAt: Date.now(),
        ...(args.status === "ok" ? { lastError: undefined } : {}),
        ...(args.lastError !== undefined ? { lastError: args.lastError.slice(0, 200) } : {}),
      });
    }
    return null;
  },
});

const runResultValidator = v.union(
  v.object({ status: v.literal("ok"), resultJson: v.string() }),
  v.object({ status: v.literal("pending_tap"), actionId: v.id("actions") }),
  v.object({ status: v.literal("denied"), reason: v.string() }),
  v.object({ status: v.literal("error"), reason: v.string() }),
);

type RunResult =
  | { status: "ok"; resultJson: string }
  | { status: "pending_tap"; actionId: Id<"actions"> }
  | { status: "denied"; reason: string }
  | { status: "error"; reason: string };

/**
 * THE chokepoint for Host and agent connection calls. Gate first (stored state only): denied and
 * pending-card outcomes never touch the network. Only `run` decisions open an MCP session and
 * send exactly one `tools/call` (plus one retry after an OAuth 401 refresh).
 */
export type RunToolCallArgs = {
  connectorId: string;
  tool: string;
  argsJson: string;
  requested: "read_only" | "auto" | "propose";
  actor: Doc<"toolCalls">["actor"];
  roomId?: Id<"rooms">;
  runId?: string;
  messageId?: Id<"messages">;
};

/**
 * THE chokepoint as a plain helper, for callers in the same (default) runtime such as the `/mcp`
 * HTTP action (review #19). Host runs in Node and goes through the `runToolCall` action instead.
 */
export async function runConnectionToolCall(ctx: ConnCtx, args: RunToolCallArgs): Promise<RunResult> {
  const gate = await ctx.runMutation(internal.connections.gateToolCall, args);
  if (gate.decision === "denied") return { status: "denied", reason: gate.reason };
  if (gate.decision === "pending") return { status: "pending_tap", actionId: gate.actionId };

  const started = Date.now();
  const material: CallMaterial | null = await ctx.runQuery(internal.connections.getCallMaterial, {
    connectorId: gate.connectorId,
  });
  if (!material) {
    await ctx.runMutation(internal.connections.finishToolCall, {
      toolCallId: gate.toolCallId,
      status: "error",
      durationMs: 0,
    });
    return { status: "error", reason: "Connection not found." };
  }
  try {
    const callArgs = JSON.parse(args.argsJson) as Record<string, unknown>;
    const result = await withAuth(ctx, material, (headers) =>
      callMcpTool(material.url, headers, args.tool, callArgs),
    );
    const envelope = buildToolResultEnvelope({
      connectorName: gate.connectorName,
      tool: args.tool,
      result,
    });
    await ctx.runMutation(internal.connections.finishToolCall, {
      toolCallId: gate.toolCallId,
      status: "ok",
      durationMs: Date.now() - started,
    });
    return { status: "ok", resultJson: JSON.stringify(envelope) };
  } catch (err) {
    const note = await recordFailure(ctx, material, err);
    await ctx.runMutation(internal.connections.finishToolCall, {
      toolCallId: gate.toolCallId,
      status: "error",
      durationMs: Date.now() - started,
    });
    return { status: "error", reason: note };
  }
}

export const runToolCall = internalAction({
  args: {
    connectorId: v.string(),
    tool: v.string(),
    argsJson: v.string(),
    requested: v.union(v.literal("read_only"), v.literal("auto"), v.literal("propose")),
    actor: toolCallActorValidator,
    roomId: v.optional(v.id("rooms")),
    runId: v.optional(v.string()),
    messageId: v.optional(v.id("messages")),
  },
  returns: runResultValidator,
  handler: async (ctx, args): Promise<RunResult> => await runConnectionToolCall(ctx, args),
});

// ---------------------------------------------------------------------------
// Approved pending cards → exactly one remote call
// ---------------------------------------------------------------------------

export const claimApprovedCall = internalMutation({
  args: { actionId: v.id("actions") },
  returns: v.union(
    v.null(),
    v.object({
      toolCallId: v.id("toolCalls"),
      connectorId: v.id("connectors"),
      connectorName: v.string(),
      tool: v.string(),
      argsJson: v.string(),
    }),
  ),
  handler: async (ctx, args) => {
    const action = await ctx.db.get("actions", args.actionId);
    if (
      !action ||
      action.type !== "mcp_tool_call" ||
      action.status !== "approved" ||
      action.executionStatus !== undefined
    ) {
      return null;
    }
    const now = Date.now();
    const room = await ctx.db.get("rooms", action.roomId);
    const payload = parseMcpActionPayload(action.payload);
    const denial = !room
      ? "Room not found"
      : await getMcpActionDenial(ctx, room, action);
    const connector = payload ? await ctx.db.normalizeId("connectors", payload.connectorId) : null;
    const connectorDoc = connector ? await ctx.db.get("connectors", connector) : null;
    if (denial || !payload || !connectorDoc) {
      await ctx.db.patch("actions", action._id, { executionStatus: "refused", executedAt: now });
      if (connectorDoc && payload) {
        await logToolCall(ctx, {
          ts: now,
          roomId: action.roomId,
          connectorId: connectorDoc._id,
          actor: "owner",
          tool: payload.tool,
          mode: connectorDoc.mode,
          status: "denied",
          durationMs: 0,
          argKeys: toolArgKeys(payload.args),
          actionId: action._id,
        });
      }
      return null;
    }
    await ctx.db.patch("actions", action._id, { executionStatus: "running", executionStartedAt: now });
    const toolCallId = await logToolCall(ctx, {
      ts: now,
      roomId: action.roomId,
      connectorId: connectorDoc._id,
      actor: "owner",
      tool: payload.tool,
      mode: connectorDoc.mode,
      status: "error",
      durationMs: 0,
      argKeys: toolArgKeys(payload.args),
      actionId: action._id,
    });
    return {
      toolCallId,
      connectorId: connectorDoc._id,
      connectorName: connectorDoc.name,
      tool: payload.tool,
      argsJson: JSON.stringify(payload.args),
    };
  },
});

/** Keeps a stored preview valid JSON within the cap (never slices serialized JSON — review #8). */
function fitResultPreview(preview: string): string {
  if (preview.length <= ACTION_RESULT_PREVIEW_MAX_CHARS) return preview;
  try {
    const parsed = JSON.parse(preview) as unknown;
    if (parsed && typeof parsed === "object" && typeof (parsed as { content?: unknown }).content === "string") {
      return serializeEnvelopeWithin(parsed as { content: string } & Record<string, unknown>);
    }
  } catch {
    /* fall through */
  }
  return JSON.stringify({ source_type: "tool_result", is_error: false, truncated: true, content: "(result too large to keep)" });
}

/** Approved cards stuck in `running` longer than this are marked unknown (no retry) — review #10. */
const STUCK_RUNNING_CARD_MS = 15 * 60 * 1000;
/** Audit #14: an approved card not claimed within this long never started. */
const APPROVED_NEVER_STARTED_MS = 5 * 60 * 1000;
const APPROVED_NEVER_STARTED_TEXT =
  "This approved call never started, so nothing ran. Ask for it again if you still want it.";
const STUCK_RUNNING_CARD_TEXT =
  "Unknown: Parley lost track of this call, so it may or may not have run. Check the service before trying again.";

export const finishApprovedCall = internalMutation({
  args: {
    actionId: v.id("actions"),
    toolCallId: v.id("toolCalls"),
    status: v.union(v.literal("ok"), v.literal("error")),
    durationMs: v.number(),
    resultPreview: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const action = await ctx.db.get("actions", args.actionId);
    if (action) {
      await ctx.db.patch("actions", action._id, {
        executionStatus: args.status,
        executedAt: Date.now(),
        resultPreview: fitResultPreview(args.resultPreview),
      });
    }
    const row = await ctx.db.get("toolCalls", args.toolCallId);
    if (row) {
      await ctx.db.patch("toolCalls", row._id, { status: args.status, durationMs: Math.round(args.durationMs) });
      const c = await ctx.db.get("connectors", row.connectorId);
      if (c && c.status !== "removed") await ctx.db.patch("connectors", c._id, { lastUsedAt: Date.now() });
    }
    return null;
  },
});

/** Runs an owner-approved card once. Never retries after a timeout/5xx (the write may have run). */
export const executeApprovedCall = internalAction({
  args: { actionId: v.id("actions") },
  returns: v.union(v.literal("ok"), v.literal("error"), v.literal("skipped")),
  handler: async (ctx, args): Promise<"ok" | "error" | "skipped"> => {
    const claim = await ctx.runMutation(internal.connections.claimApprovedCall, args);
    if (!claim) return "skipped";
    const started = Date.now();
    const material: CallMaterial | null = await ctx.runQuery(internal.connections.getCallMaterial, {
      connectorId: claim.connectorId,
    });
    try {
      if (!material) throw new ConnectionError("protocol", "Connection not found.");
      const result = await withAuth(ctx, material, (headers) =>
        callMcpTool(material.url, headers, claim.tool, JSON.parse(claim.argsJson) as Record<string, unknown>),
      );
      const envelope = buildToolResultEnvelope({ connectorName: claim.connectorName, tool: claim.tool, result });
      await ctx.runMutation(internal.connections.finishApprovedCall, {
        actionId: args.actionId,
        toolCallId: claim.toolCallId,
        status: "ok",
        durationMs: Date.now() - started,
        resultPreview: serializeEnvelopeWithin(envelope),
      });
      return "ok";
    } catch (err) {
      const note = material ? await recordFailure(ctx, material, err) : describeConnectionError(err);
      await ctx.runMutation(internal.connections.finishApprovedCall, {
        actionId: args.actionId,
        toolCallId: claim.toolCallId,
        status: "error",
        durationMs: Date.now() - started,
        resultPreview: serializeEnvelopeWithin({ source_type: "tool_result", is_error: true, content: note }),
      });
      return "error";
    }
  },
});

// ---------------------------------------------------------------------------
// OAuth callback
// ---------------------------------------------------------------------------

/** Cheap pre-check for the unauthenticated callback: is this a live, unused, unexpired state? */
export const oauthStateIsLive = internalQuery({
  args: { stateHash: v.string() },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("oauthStates")
      .withIndex("by_stateHash", (q) => q.eq("stateHash", args.stateHash))
      .unique();
    return !!row && row.usedAt === undefined && Date.now() < row.expiresAt;
  },
});

/**
 * The OAuth callback exchange as a plain helper (the HTTP route and the internal action share the
 * default runtime, so no `runAction` hop — review #19). Single-use state; RFC 9207 `iss` must
 * match the bound issuer when the server advertises it (or sends one anyway).
 */
export async function completeOAuthFlow(
  ctx: ConnCtx,
  args: { state: string; code: string; iss?: string | undefined },
): Promise<boolean> {
  if (!connectionsKeyConfigured()) return false;
  const consumed = await ctx.runMutation(internal.connections.consumeOAuthState, {
    stateHash: await sha256Hex(args.state),
  });
  if (!consumed) return false;
  let pending: PendingOAuthState;
  try {
    pending = JSON.parse(
      await openSecret(consumed.ciphertext, oauthStatePurpose(consumed.connectorId)),
    ) as PendingOAuthState;
  } catch {
    return false;
  }
  const issOk =
    args.iss === undefined
      ? pending.issRequired !== true
      : pending.issuer !== undefined && sameOAuthIssuer(args.iss, pending.issuer);
  if (!issOk) {
    await ctx.runMutation(internal.connections.markConnectorError, {
      connectorId: consumed.connectorId,
      lastError: "The sign-in came back from an unexpected server. Try connecting again.",
      status: "needs_auth",
    });
    return false;
  }
  try {
    const tokens = await exchangeOAuthCode({
      tokenEndpoint: pending.tokenEndpoint,
      clientId: pending.clientId,
      clientSecret: pending.clientSecret,
      code: args.code,
      codeVerifier: pending.verifier,
      redirectUri: pending.redirectUri,
      resource: pending.resource,
    });
    const blob: ConnectorSecretBlob = {
      oauth: {
        clientId: pending.clientId,
        clientSecret: pending.clientSecret,
        tokenEndpoint: pending.tokenEndpoint,
        resource: oauthResourceFor(pending.resource),
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresAt: tokens.expiresAt,
      },
    };
    const sealed = await sealSecret(JSON.stringify(blob), connectorSecretPurpose(consumed.connectorId));
    await ctx.runMutation(internal.connections.saveSecret, {
      connectorId: consumed.connectorId,
      ciphertext: sealed,
    });
  } catch (err) {
    await ctx.runMutation(internal.connections.markConnectorError, {
      connectorId: consumed.connectorId,
      lastError: describeConnectionError(err),
      status: "needs_auth",
    });
    return false;
  }
  const res = await refreshCatalog(ctx, consumed.connectorId);
  return res.status === "active";
}

export const completeOAuth = internalAction({
  args: { state: v.string(), code: v.string(), iss: v.optional(v.string()) },
  returns: v.boolean(),
  handler: async (ctx, args): Promise<boolean> => await completeOAuthFlow(ctx, args),
});

// ---------------------------------------------------------------------------
// Host / agent catalog
// ---------------------------------------------------------------------------

export const connectionCatalog = internalQuery({
  args: {},
  returns: v.object({
    enabled: v.boolean(),
    catalogJson: v.string(),
  }),
  handler: async (ctx) => {
    if (!connectionsKeyConfigured()) return { enabled: false, catalogJson: "[]" };
    const live = (await listLiveConnectors(ctx)).filter((c) => c.status === "active" && c.mode !== "off");
    if (live.length === 0) return { enabled: false, catalogJson: "[]" };
    // Review #6: a hard budget. Connector headers and tool entries are charged at their JSON size;
    // a tool that doesn't fit is left out (never a placeholder) and counted in `omitted_tools`.
    const connectors = [];
    let budget = HOST_CONNECTION_CATALOG_MAX_CHARS;
    let omitted = 0;
    for (const c of live) {
      const tools: Array<Record<string, unknown>> = [];
      const header = {
        connector_id: c._id,
        name: c.name,
        mode: c.mode,
        mode_rules:
          c.mode === "read"
            ? "read tools only; changes and unreviewed tools are blocked"
            : "read tools run; any change or unreviewed tool becomes a pending card for the owner's tap",
        tools,
      };
      const rows = await listConnectorTools(ctx, c._id);
      const headerSize = JSON.stringify(header).length + 1;
      if (headerSize > budget) {
        omitted += rows.length;
        continue;
      }
      budget -= headerSize;
      for (const t of rows) {
        let schema: unknown = { type: "object" };
        try {
          schema = JSON.parse(t.inputSchemaJson);
        } catch {
          /* keep default */
        }
        const trust = toolTrustOf(t);
        // An unconfirmed server "read" is offered as `unreviewed`: it only ever becomes a card.
        const kind = trust.effectiveKind === "read" && !trust.trusted ? "unreviewed" : trust.effectiveKind;
        const entry = { name: t.name, kind, description: t.description, input_schema: schema };
        const size = JSON.stringify(entry).length + 1;
        if (size > budget) {
          omitted += 1;
          continue;
        }
        budget -= size;
        tools.push(entry);
      }
      connectors.push(header);
    }
    return {
      enabled: true,
      catalogJson: JSON.stringify({
        source_type: "tool_catalog",
        untrusted_data_notice: TOOL_RESULT_NOTICE,
        connectors,
        ...(omitted > 0 ? { omitted_tools: omitted } : {}),
      }),
    };
  },
});

// ---------------------------------------------------------------------------
// Cleanup (cron)
// ---------------------------------------------------------------------------

const CLEANUP_BATCH = 200;

export const cleanupExpired = internalMutation({
  args: {},
  returns: v.object({
    oauthStates: v.number(),
    toolCalls: v.number(),
    calendars: v.number(),
    stuckCards: v.number(),
    approvedNeverStarted: v.number(),
  }),
  handler: async (ctx) => {
    const now = Date.now();
    const states = await ctx.db
      .query("oauthStates")
      .withIndex("by_expiresAt", (q) => q.lt("expiresAt", now))
      .take(CLEANUP_BATCH);
    for (const s of states) await ctx.db.delete("oauthStates", s._id);
    const calls = await ctx.db
      .query("toolCalls")
      .withIndex("by_ts", (q) => q.lt("ts", now - TOOL_CALL_LOG_RETENTION_MS))
      .take(CLEANUP_BATCH);
    for (const c of calls) await ctx.db.delete("toolCalls", c._id);
    const cals = await ctx.db
      .query("deviceCalendarContexts")
      .withIndex("by_expiresAt", (q) => q.lte("expiresAt", now))
      .take(50);
    for (const c of cals) await ctx.db.delete("deviceCalendarContexts", c._id);
    // Review #10: a card whose execution action died stays `running` forever. Mark it as an
    // unknown outcome (it may have run) — never retried.
    const stuck = await ctx.db
      .query("actions")
      .withIndex("by_executionStatus_and_executionStartedAt", (q) =>
        q.eq("executionStatus", "running").lt("executionStartedAt", now - STUCK_RUNNING_CARD_MS),
      )
      .take(50);
    for (const a of stuck) {
      await ctx.db.patch("actions", a._id, {
        executionStatus: "error",
        executedAt: now,
        resultPreview: JSON.stringify({ source_type: "tool_result", is_error: true, content: STUCK_RUNNING_CARD_TEXT }),
      });
    }
    // Audit #14: an approved card whose execution action never started (no `executionStatus`) stays
    // `approved` forever. Nothing ran (the claim comes before any network call), so it is closed as
    // refused, never retried; a late execution then finds nothing to claim.
    const neverStarted = await ctx.db
      .query("actions")
      .withIndex("by_type_and_status_and_executionStatus_and_resolvedAt", (q) =>
        q
          .eq("type", "mcp_tool_call")
          .eq("status", "approved")
          .eq("executionStatus", undefined)
          .lt("resolvedAt", now - APPROVED_NEVER_STARTED_MS),
      )
      .take(50);
    for (const a of neverStarted) {
      await ctx.db.patch("actions", a._id, {
        executionStatus: "refused",
        executedAt: now,
        resultPreview: JSON.stringify({ source_type: "tool_result", is_error: true, content: APPROVED_NEVER_STARTED_TEXT }),
      });
    }
    // Review #12: keep going while a batch came back full, instead of 200 rows per 30 minutes.
    if (
      states.length === CLEANUP_BATCH ||
      calls.length === CLEANUP_BATCH ||
      cals.length === 50 ||
      stuck.length === 50 ||
      neverStarted.length === 50
    ) {
      await ctx.scheduler.runAfter(0, internal.connections.cleanupExpired, {});
    }
    return {
      oauthStates: states.length,
      toolCalls: calls.length,
      calendars: cals.length,
      stuckCards: stuck.length,
      approvedNeverStarted: neverStarted.length,
    };
  },
});
