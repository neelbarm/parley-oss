/**
 * Ownership: Parley's own Streamable HTTP MCP client + OAuth 2.1 (PKCE) client
 * (`convex/mcpClient.ts`). Plain `fetch` (default Convex runtime, also fine under Node), no
 * Convex function registrations. Every request: https-only SSRF guard on the URL, 15 s timeout,
 * 1 MB streamed body cap, manual redirects (same origin only, re-checked), no cookies.
 * Errors carry calm, secret-free messages; remote bodies are never echoed into errors.
 */

import {
  CONNECTION_MAX_REDIRECTS,
  CONNECTION_REQUEST_TIMEOUT_MS,
  CONNECTION_RESPONSE_MAX_BYTES,
  MCP_CLIENT_PROTOCOL_VERSION,
  authorizationServerMetadataUrls,
  checkConnectorUrl,
  findJsonRpcResponseInJson,
  findJsonRpcResponseInSse,
  oauthResourceFor,
  parseResourceMetadataFromWwwAuthenticate,
  sameOAuthIssuer,
  sameOAuthResource,
  protectedResourceMetadataUrls,
  type JsonRpcResponse,
} from "@parley/core";

export type ConnectionErrorCode =
  | "blocked_url"
  | "timeout"
  | "too_large"
  | "redirect"
  | "network"
  | "unauthorized"
  | "forbidden"
  | "http"
  | "protocol"
  | "oauth";

export class ConnectionError extends Error {
  readonly code: ConnectionErrorCode;
  readonly status?: number;
  readonly wwwAuthenticate?: string;
  constructor(
    code: ConnectionErrorCode,
    message: string,
    extra?: { status?: number; wwwAuthenticate?: string },
  ) {
    super(message);
    this.name = "ConnectionError";
    this.code = code;
    if (extra?.status !== undefined) this.status = extra.status;
    if (extra?.wwwAuthenticate !== undefined) this.wwwAuthenticate = extra.wwwAuthenticate;
  }
}

/** Calm, owner-facing text for an error (never includes remote bodies or secrets). */
export function describeConnectionError(err: unknown): string {
  if (err instanceof ConnectionError) return err.message.slice(0, 200);
  return "The connection failed unexpectedly.";
}

type GuardedResponse = { status: number; headers: Headers; bodyText: string };

type StopWhen = (headers: Headers, textSoFar: string) => boolean;

async function readCappedBody(res: Response, stopWhen?: StopWhen): Promise<string> {
  const declared = Number(res.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > CONNECTION_RESPONSE_MAX_BYTES) {
    throw new ConnectionError("too_large", "The server's response was too large.");
  }
  if (!res.body) return "";
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > CONNECTION_RESPONSE_MAX_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new ConnectionError("too_large", "The server's response was too large.");
      }
      text += decoder.decode(value, { stream: true });
      // SSE servers may keep the stream open after replying: stop once our answer arrived.
      if (stopWhen && value.byteLength > 0 && stopWhen(res.headers, text)) {
        await reader.cancel().catch(() => undefined);
        return text;
      }
    }
  }
  return text + decoder.decode();
}

/**
 * SSRF-guarded fetch. Redirects are followed manually only to the SAME origin (≤ 2 hops),
 * and only 307/308 for POST (so the body/method are preserved); every hop is re-checked.
 */
export async function guardedFetch(
  url: string,
  init: {
    method: "GET" | "POST" | "DELETE";
    headers: Record<string, string>;
    body?: string;
    stopWhen?: StopWhen;
  },
): Promise<GuardedResponse> {
  const first = checkConnectorUrl(url);
  if (!first.ok) throw new ConnectionError("blocked_url", first.reason);
  let current = first.url;
  const origin = first.origin;

  for (let hop = 0; hop <= CONNECTION_MAX_REDIRECTS; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CONNECTION_REQUEST_TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetch(current, {
        method: init.method,
        headers: init.headers,
        ...(init.body !== undefined ? { body: init.body } : {}),
        redirect: "manual",
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      if ((err as { name?: string })?.name === "AbortError") {
        throw new ConnectionError("timeout", "The server took too long to respond (15 s).");
      }
      throw new ConnectionError("network", "Couldn't reach the server.");
    }

    try {
      if (res.type === "opaqueredirect") {
        throw new ConnectionError("redirect", "The server redirected somewhere Parley won't follow.");
      }
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        const allowed =
          location !== null &&
          (init.method === "GET" || res.status === 307 || res.status === 308);
        if (!allowed) {
          throw new ConnectionError("redirect", "The server redirected somewhere Parley won't follow.");
        }
        let next: string;
        try {
          next = new URL(location, current).toString();
        } catch {
          throw new ConnectionError("redirect", "The server sent an invalid redirect.");
        }
        const check = checkConnectorUrl(next);
        if (!check.ok || check.origin !== origin) {
          throw new ConnectionError("redirect", "The server redirected to another host; Parley won't follow.");
        }
        await res.body?.cancel().catch(() => undefined);
        current = check.url;
        continue;
      }
      const bodyText = await readCappedBody(res, init.stopWhen);
      return { status: res.status, headers: res.headers, bodyText };
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError") {
        throw new ConnectionError("timeout", "The server took too long to respond (15 s).");
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new ConnectionError("redirect", "Too many redirects.");
}

// ---------------------------------------------------------------------------
// MCP Streamable HTTP
// ---------------------------------------------------------------------------

export type McpAuthHeaders = Record<string, string>;

type McpSession = {
  url: string;
  auth: McpAuthHeaders;
  sessionId: string | null;
  protocolVersion: string;
  nextId: number;
};

function sessionHeaders(session: McpSession, initialized: boolean): Record<string, string> {
  const h: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    ...session.auth,
  };
  if (initialized) h["MCP-Protocol-Version"] = session.protocolVersion;
  if (session.sessionId) h["Mcp-Session-Id"] = session.sessionId;
  return h;
}

function throwForStatus(res: GuardedResponse): void {
  // Only 401 means "sign in again / refresh". A 403 (e.g. insufficient scope) is the server
  // refusing this request: no refresh, no retry, no connector status change (review #4).
  if (res.status === 401) {
    const www = res.headers.get("www-authenticate") ?? undefined;
    throw new ConnectionError(
      "unauthorized",
      "The server refused Parley's credentials.",
      { status: res.status, ...(www !== undefined ? { wwwAuthenticate: www } : {}) },
    );
  }
  if (res.status === 403) {
    throw new ConnectionError(
      "forbidden",
      "The server refused this request (HTTP 403). The connection may not have permission for it.",
      { status: res.status },
    );
  }
  if (res.status < 200 || res.status >= 300) {
    throw new ConnectionError("http", `The server answered HTTP ${res.status}.`, {
      status: res.status,
    });
  }
}

/**
 * End index (exclusive) of the last complete SSE event that starts at or after `from`, or `from`
 * if none. Only text from `searchFrom` on is searched (callers pass the previous length minus 3,
 * so a separator split across chunks is still found), keeping the total work linear.
 */
function lastSseEventEnd(text: string, from: number, searchFrom: number): number {
  let end = from;
  const start = Math.max(from, searchFrom);
  for (const sep of ["\n\n", "\r\n\r\n", "\r\r"]) {
    for (let i = text.indexOf(sep, start); i !== -1; i = text.indexOf(sep, i + 1)) {
      if (i + sep.length > end) end = i + sep.length;
    }
  }
  return end;
}

async function rpc(
  session: McpSession,
  method: string,
  params: unknown,
  initialized: boolean,
): Promise<JsonRpcResponse> {
  const id = session.nextId++;
  // Review #16: only newly completed SSE events are parsed on each chunk (linear, not quadratic).
  let scanned = 0;
  let seenLength = 0;
  const res = await guardedFetch(session.url, {
    method: "POST",
    headers: sessionHeaders(session, initialized),
    body: JSON.stringify({ jsonrpc: "2.0", id, method, ...(params !== undefined ? { params } : {}) }),
    stopWhen: (headers, textSoFar) => {
      if (!(headers.get("content-type") ?? "").toLowerCase().includes("text/event-stream")) return false;
      const end = lastSseEventEnd(textSoFar, scanned, seenLength - 3);
      seenLength = textSoFar.length;
      if (end <= scanned) return false;
      const chunk = textSoFar.slice(scanned, end);
      scanned = end;
      return findJsonRpcResponseInSse(chunk, id) !== null;
    },
  });
  throwForStatus(res);
  const sid = res.headers.get("mcp-session-id");
  if (sid && /^[\x21-\x7e]{1,256}$/.test(sid)) session.sessionId = sid;

  const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
  let found: JsonRpcResponse | null;
  if (contentType.includes("text/event-stream")) {
    found = findJsonRpcResponseInSse(res.bodyText, id);
  } else {
    try {
      found = findJsonRpcResponseInJson(JSON.parse(res.bodyText), id);
    } catch {
      found = null;
    }
  }
  if (!found) throw new ConnectionError("protocol", "The server sent a reply Parley couldn't read.");
  if (found.error) {
    throw new ConnectionError("protocol", `The server reported an error (code ${Number(found.error.code) || 0}).`);
  }
  return found;
}

async function notify(session: McpSession, method: string): Promise<void> {
  const res = await guardedFetch(session.url, {
    method: "POST",
    headers: sessionHeaders(session, true),
    body: JSON.stringify({ jsonrpc: "2.0", method }),
  });
  throwForStatus(res);
}

export async function openMcpSession(url: string, auth: McpAuthHeaders): Promise<McpSession> {
  const session: McpSession = {
    url,
    auth,
    sessionId: null,
    protocolVersion: MCP_CLIENT_PROTOCOL_VERSION,
    nextId: 1,
  };
  const init = await rpc(
    session,
    "initialize",
    {
      protocolVersion: MCP_CLIENT_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "parley", version: "1.0.0" },
    },
    false,
  );
  const negotiated = (init.result as { protocolVersion?: unknown } | undefined)?.protocolVersion;
  if (typeof negotiated === "string" && /^\d{4}-\d{2}-\d{2}$/.test(negotiated)) {
    session.protocolVersion = negotiated;
  }
  await notify(session, "notifications/initialized");
  return session;
}

/** initialize → tools/list (≤ 5 pages). Returns the raw `tools` entries. */
export async function listMcpTools(url: string, auth: McpAuthHeaders): Promise<unknown[]> {
  const session = await openMcpSession(url, auth);
  const tools: unknown[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 5; page++) {
    const res = await rpc(session, "tools/list", cursor ? { cursor } : {}, true);
    const result = (res.result ?? {}) as { tools?: unknown; nextCursor?: unknown };
    if (Array.isArray(result.tools)) tools.push(...result.tools);
    if (typeof result.nextCursor !== "string" || result.nextCursor.length === 0) break;
    cursor = result.nextCursor.slice(0, 1024);
  }
  return tools;
}

/** initialize → tools/call, exactly one `tools/call` request. Returns the raw CallToolResult. */
export async function callMcpTool(
  url: string,
  auth: McpAuthHeaders,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const session = await openMcpSession(url, auth);
  const res = await rpc(session, "tools/call", { name, arguments: args }, true);
  return res.result ?? {};
}

// ---------------------------------------------------------------------------
// OAuth 2.1 + PKCE
// ---------------------------------------------------------------------------

export type OAuthServerConfig = {
  issuer: string;
  issuerOrigin: string;
  /** RFC 9207: the server says it adds `iss` to the authorization response. */
  issSupported: boolean;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint: string | null;
  scopes: string[];
  resource: string;
};

export type OAuthTokens = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number | null;
};

async function getJson(url: string): Promise<Record<string, unknown> | null> {
  try {
    const res = await guardedFetch(url, { method: "GET", headers: { Accept: "application/json" } });
    if (res.status !== 200) return null;
    const parsed: unknown = JSON.parse(res.bodyText);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch (err) {
    if (err instanceof ConnectionError && err.code === "blocked_url") throw err;
    return null;
  }
}

function requireSafeEndpoint(value: unknown, label: string): string {
  if (typeof value !== "string") throw new ConnectionError("oauth", `The server's ${label} is missing.`);
  const check = checkConnectorUrl(value);
  if (!check.ok) throw new ConnectionError("blocked_url", `The server's ${label} isn't allowed: ${check.reason}`);
  return check.url;
}

/** SSRF check first (so its message wins), then the endpoint must sit on the issuer's origin. */
function requireIssuerEndpoint(value: unknown, label: string, issuerOrigin: string): string {
  const url = requireSafeEndpoint(value, label);
  if (new URL(url).origin !== issuerOrigin) {
    throw new ConnectionError("oauth", `The server's ${label} is on a different site than its sign-in server.`);
  }
  return url;
}

/**
 * Discovery: protected-resource metadata (RFC 9728, incl. the `resource_metadata` hint from a
 * 401) → authorization-server metadata (RFC 8414 / OIDC) → MCP 2025-03-26 default paths.
 *
 * Binding (review #3): the PRM `resource` must equal this connector's resource; the AS metadata
 * `issuer` must equal the issuer Parley looked up; authorize/token/registration endpoints must
 * sit on the issuer's origin; a third-party issuer must publish metadata (no guessed endpoints);
 * scopes come only from the PRM (never the AS's full `scopes_supported`).
 */
export async function discoverOAuthServer(resourceUrl: string): Promise<OAuthServerConfig> {
  const resourceCheck = checkConnectorUrl(resourceUrl);
  if (!resourceCheck.ok) throw new ConnectionError("blocked_url", resourceCheck.reason);
  const resource = oauthResourceFor(resourceCheck.url);

  const prmCandidates: string[] = [];
  try {
    await openMcpSession(resourceCheck.url, {});
  } catch (err) {
    if (err instanceof ConnectionError && err.code === "unauthorized") {
      const hinted = parseResourceMetadataFromWwwAuthenticate(err.wwwAuthenticate);
      if (hinted) prmCandidates.push(hinted);
    } else if (err instanceof ConnectionError && err.code === "blocked_url") {
      throw err;
    }
  }
  prmCandidates.push(...protectedResourceMetadataUrls(resourceCheck.url));

  let prm: Record<string, unknown> | null = null;
  for (const u of prmCandidates) {
    prm = await getJson(u);
    if (prm) break;
  }
  if (prm && (typeof prm.resource !== "string" || !sameOAuthResource(prm.resource, resource))) {
    throw new ConnectionError("oauth", "The server's protected-resource metadata names a different resource.");
  }
  const servers = Array.isArray(prm?.authorization_servers) ? prm!.authorization_servers : [];
  const issuer =
    typeof servers[0] === "string" ? requireSafeEndpoint(servers[0], "authorization server") : resourceCheck.origin;
  const issuerOrigin = new URL(issuer).origin;
  const scopes = Array.isArray(prm?.scopes_supported)
    ? (prm!.scopes_supported as unknown[]).filter((s): s is string => typeof s === "string").slice(0, 20)
    : [];

  let asm: Record<string, unknown> | null = null;
  for (const u of authorizationServerMetadataUrls(issuer)) {
    asm = await getJson(u);
    if (asm && typeof asm.authorization_endpoint === "string" && typeof asm.token_endpoint === "string") break;
    asm = null;
  }
  if (asm === null && issuerOrigin !== resourceCheck.origin) {
    // Default /authorize, /token, /register paths are only assumed on the MCP server's own origin.
    throw new ConnectionError("oauth", "Couldn't read the sign-in server's metadata.");
  }
  if (asm !== null && (typeof asm.issuer !== "string" || !sameOAuthIssuer(asm.issuer, issuer))) {
    throw new ConnectionError("oauth", "The sign-in server's metadata names a different issuer.");
  }
  const methods = asm?.code_challenge_methods_supported;
  if (Array.isArray(methods) && !methods.includes("S256")) {
    throw new ConnectionError("oauth", "The server doesn't support PKCE (S256).");
  }
  return {
    issuer,
    issuerOrigin,
    issSupported: asm?.authorization_response_iss_parameter_supported === true,
    authorizationEndpoint: requireIssuerEndpoint(
      asm?.authorization_endpoint ?? `${issuerOrigin}/authorize`,
      "authorization endpoint",
      issuerOrigin,
    ),
    tokenEndpoint: requireIssuerEndpoint(asm?.token_endpoint ?? `${issuerOrigin}/token`, "token endpoint", issuerOrigin),
    registrationEndpoint:
      asm === null
        ? requireIssuerEndpoint(`${issuerOrigin}/register`, "registration endpoint", issuerOrigin)
        : asm.registration_endpoint !== undefined
          ? requireIssuerEndpoint(asm.registration_endpoint, "registration endpoint", issuerOrigin)
          : null,
    scopes,
    resource,
  };
}

/** RFC 7591 dynamic client registration as a public (PKCE, no secret) client. */
export async function registerOAuthClient(
  registrationEndpoint: string,
  redirectUri: string,
): Promise<{ clientId: string; clientSecret: string | null }> {
  const res = await guardedFetch(registrationEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      client_name: "Parley",
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }),
  });
  if (res.status < 200 || res.status >= 300) {
    throw new ConnectionError("oauth", "The server refused client registration.", { status: res.status });
  }
  let body: { client_id?: unknown; client_secret?: unknown };
  try {
    body = JSON.parse(res.bodyText) as typeof body;
  } catch {
    throw new ConnectionError("oauth", "The server's registration reply was unreadable.");
  }
  if (typeof body.client_id !== "string" || body.client_id.length === 0 || body.client_id.length > 512) {
    throw new ConnectionError("oauth", "The server didn't return a client id.");
  }
  return {
    clientId: body.client_id,
    clientSecret: typeof body.client_secret === "string" ? body.client_secret.slice(0, 1024) : null,
  };
}

async function postTokenRequest(tokenEndpoint: string, form: Record<string, string>): Promise<OAuthTokens> {
  const body = new URLSearchParams(form).toString();
  const res = await guardedFetch(tokenEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body,
  });
  if (res.status === 400 || res.status === 401) {
    throw new ConnectionError("unauthorized", "The sign-in was refused or has expired.", { status: res.status });
  }
  if (res.status < 200 || res.status >= 300) {
    throw new ConnectionError("oauth", `The token endpoint answered HTTP ${res.status}.`, { status: res.status });
  }
  let parsed: { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown; token_type?: unknown };
  try {
    parsed = JSON.parse(res.bodyText) as typeof parsed;
  } catch {
    throw new ConnectionError("oauth", "The token reply was unreadable.");
  }
  if (typeof parsed.access_token !== "string" || parsed.access_token.length === 0 || parsed.access_token.length > 4096) {
    throw new ConnectionError("oauth", "The token reply had no access token.");
  }
  const expiresIn = typeof parsed.expires_in === "number" && parsed.expires_in > 0 ? parsed.expires_in : null;
  return {
    accessToken: parsed.access_token,
    refreshToken:
      typeof parsed.refresh_token === "string" && parsed.refresh_token.length <= 4096 ? parsed.refresh_token : null,
    expiresAt: expiresIn !== null ? Date.now() + expiresIn * 1000 : null,
  };
}

export async function exchangeOAuthCode(input: {
  tokenEndpoint: string;
  clientId: string;
  clientSecret: string | null;
  code: string;
  codeVerifier: string;
  redirectUri: string;
  resource: string;
}): Promise<OAuthTokens> {
  return await postTokenRequest(input.tokenEndpoint, {
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: input.redirectUri,
    client_id: input.clientId,
    code_verifier: input.codeVerifier,
    resource: oauthResourceFor(input.resource),
    ...(input.clientSecret ? { client_secret: input.clientSecret } : {}),
  });
}

export async function refreshOAuthTokens(input: {
  tokenEndpoint: string;
  clientId: string;
  clientSecret: string | null;
  refreshToken: string;
  resource: string;
}): Promise<OAuthTokens> {
  return await postTokenRequest(input.tokenEndpoint, {
    grant_type: "refresh_token",
    refresh_token: input.refreshToken,
    client_id: input.clientId,
    resource: oauthResourceFor(input.resource),
    ...(input.clientSecret ? { client_secret: input.clientSecret } : {}),
  });
}
