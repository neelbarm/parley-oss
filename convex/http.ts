/**
 * Ownership: Hardened Convex HTTP router (`convex/http.ts`).
 * Serves `POST /mcp`, `/v1/*` agent REST twins, and owner-authenticated `GET /files/:versionId`.
 * Hashes bearer tokens inside the HTTP action (plaintext never passed to mutations),
 * enforces 413 > 256 KB by Content-Length and byte length, and validates `.strict()` REST bodies.
 */

import { httpRouter } from "convex/server";
import { z } from "zod";
import { internal } from "./_generated/api";
import { env, httpAction, type ActionCtx } from "./_generated/server";
import { CONNECTIONS_OAUTH_CALLBACK_PATH } from "@parley/core";
import { completeOAuthFlow } from "./connections";
import {
  editArtifactBodySchema,
  handleMcpRequest,
  mcpAskOwnerArgsSchema,
  mcpReactArgsSchema,
  runGetArtifact,
} from "./mcp";
import { fileItemsInputSchema, isDeskKey, parseDeskPost, sniffThumbBytes } from "@parley/core";
import { verifyScopedToken } from "./signedTokens";
import {
  MAX_ARTIFACT_BYTES,
  MAX_ARTIFACT_ID_CHARS,
  MAX_ARTIFACT_TITLE_CHARS,
  MAX_IDEMPOTENCY_KEY_CHARS,
  MAX_MESSAGE_CHARS,
  MAX_REPLY_TO_CHARS,
  MAX_REQUEST_BYTES,
  MAX_ROOM_SLUG_CHARS,
  MAX_ANY_UPLOAD_BYTES,
  MAX_TOPIC_CHARS,
  MAX_UPLOAD_BYTES,
  SIGNED_FILE_TOKEN_TTL_MS,
  SIGNED_MEDIA_TOKEN_TTL_MS,
  UPLOAD_URL_TTL_MS,
  isAllowedFileCorsOrigin as isAllowedFileCorsOriginFor,
  inlineContentDisposition,
  parseByteRange,
  parseWebOrigins,
  sha256Hex,
} from "./validation";

const FORBIDDEN_TOKEN_QUERY_KEYS = [
  "token",
  "access_token",
  "api_key",
  "apikey",
  "auth",
  "bearer",
  "key",
  "secret",
  "session",
  "session_token",
] as const;

type BearerHashResult =
  | { ok: true; tokenHash: string }
  | { ok: false; response: Response };

async function extractBearerTokenHash(req: Request): Promise<BearerHashResult> {
  const url = new URL(req.url);
  for (const key of FORBIDDEN_TOKEN_QUERY_KEYS) {
    if (url.searchParams.has(key)) {
      return {
        ok: false,
        response: Response.json(
          {
            error:
              "Tokens in query strings are forbidden; send Authorization: Bearer <token> header only.",
            code: "TOKEN_IN_QUERY_FORBIDDEN",
          },
          {
            status: 401,
            headers: { "WWW-Authenticate": "Bearer" },
          },
        ),
      };
    }
  }

  const authHeader = req.headers.get("authorization");
  if (!authHeader) {
    return {
      ok: false,
      response: Response.json(
        { error: "Missing Authorization header", code: "UNAUTHORIZED" },
        { status: 401, headers: { "WWW-Authenticate": "Bearer" } },
      ),
    };
  }

  const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
  const rawToken = match?.[1];
  if (!rawToken || rawToken.length < 16 || rawToken.length > 256) {
    return {
      ok: false,
      response: Response.json(
        {
          error: "Invalid Authorization header; expected Bearer <token>",
          code: "UNAUTHORIZED",
        },
        { status: 401, headers: { "WWW-Authenticate": "Bearer" } },
      ),
    };
  }

  const tokenHash = await sha256Hex(rawToken);
  return { ok: true, tokenHash };
}

type BoundedBodyResult =
  | { ok: true; data: unknown }
  | { ok: false; response: Response };

async function readBoundedJsonBody(
  req: Request,
  isJsonRpc = false,
): Promise<BoundedBodyResult> {
  const contentLengthHeader = req.headers.get("content-length");
  if (contentLengthHeader !== null) {
    if (!/^\d+$/.test(contentLengthHeader.trim())) {
      return {
        ok: false,
        response: Response.json(
          { error: "Invalid Content-Length header", code: "BAD_REQUEST" },
          { status: 400 },
        ),
      };
    }
    const declaredLen = Number(contentLengthHeader.trim());
    if (declaredLen > MAX_REQUEST_BYTES) {
      return {
        ok: false,
        response: Response.json(
          {
            error: `Request body exceeds ${MAX_REQUEST_BYTES} bytes limit`,
            code: "PAYLOAD_TOO_LARGE",
          },
          { status: 413 },
        ),
      };
    }
  }

  // Stream the body and stop at the cap: Content-Length can be absent (chunked) or a lie.
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    const reader = req.body?.getReader();
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_REQUEST_BYTES) {
          await reader.cancel().catch(() => undefined);
          return {
            ok: false,
            response: Response.json(
              {
                error: `Request body exceeds ${MAX_REQUEST_BYTES} bytes limit`,
                code: "PAYLOAD_TOO_LARGE",
              },
              { status: 413 },
            ),
          };
        }
        chunks.push(value);
      }
    }
  } catch {
    return {
      ok: false,
      response: Response.json(
        { error: "Failed to read request body", code: "BAD_REQUEST" },
        { status: 400 },
      ),
    };
  }
  const buf = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    buf.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const text = new TextDecoder().decode(buf);
    return { ok: true, data: JSON.parse(text) as unknown };
  } catch {
    if (isJsonRpc) {
      return {
        ok: false,
        response: Response.json(
          {
            jsonrpc: "2.0",
            id: null,
            error: { code: -32700, message: "Parse error: invalid JSON" },
          },
          { status: 400 },
        ),
      };
    }
    return {
      ok: false,
      response: Response.json(
        { error: "Invalid JSON body", code: "BAD_REQUEST" },
        { status: 400 },
      ),
    };
  }
}

function gatewayFailureResponse(result: {
  status: number;
  error: string;
  code: string;
  retryAfterSeconds?: number;
  issues?: Array<{ path: string; message: string }>;
}): Response {
  const headers: Record<string, string> = {};
  if (result.status === 401) {
    headers["WWW-Authenticate"] = "Bearer";
  }
  if (result.status === 429 && result.retryAfterSeconds !== undefined) {
    headers["Retry-After"] = String(result.retryAfterSeconds);
  }
  return Response.json(
    {
      error: result.error,
      code: result.code,
      ...(result.retryAfterSeconds !== undefined
        ? { retry_after_seconds: result.retryAfterSeconds }
        : {}),
      ...(result.issues !== undefined ? { issues: result.issues } : {}),
    },
    { status: result.status, headers },
  );
}

/**
 * Response for a failed read-only pre-auth. A 403 (valid token, wrong scope) is metered
 * as a refusal; 401s have no participant to bill.
 */
async function authFailureResponse(
  ctx: ActionCtx,
  tokenHash: string,
  failure: Parameters<typeof gatewayFailureResponse>[0],
): Promise<Response> {
  const response = gatewayFailureResponse(failure);
  return failure.status === 403
    ? await meteredRefusal(ctx, tokenHash, response, "FORBIDDEN")
    : response;
}

/**
 * Meters a refused request body (malformed JSON, schema failure, oversize) against the caller's
 * read budget. Returns the response to send: 401 for a bad token, 429 over the limit, else `refusal`.
 */
async function meteredRefusal(
  ctx: ActionCtx,
  tokenHash: string,
  refusal: Response,
  code?: string,
): Promise<Response> {
  const metered = await ctx.runMutation(internal.gateway.meterRefusal, {
    tokenHash,
    ...(code !== undefined ? { code } : {}),
  });
  return metered.ok ? refusal : gatewayFailureResponse(metered);
}

function parseQueryInt(raw: string | null): number | undefined {
  if (raw === null || raw === "") {
    return undefined;
  }
  if (!/^\d+$/.test(raw)) {
    return Number.NaN;
  }
  return Number(raw);
}

const restPostMessageBodySchema = z
  .object({
    room: z.string().max(MAX_ROOM_SLUG_CHARS).optional(),
    text: z.string().max(MAX_MESSAGE_CHARS),
    reply_to: z.string().max(MAX_REPLY_TO_CHARS).optional(),
    topic: z.string().max(MAX_TOPIC_CHARS).optional(),
    idempotency_key: z.string().max(MAX_IDEMPOTENCY_KEY_CHARS),
  })
  .strict();

const restPostArtifactBodySchema = z
  .object({
    room: z.string().max(MAX_ROOM_SLUG_CHARS).optional(),
    title: z.string().max(MAX_ARTIFACT_TITLE_CHARS),
    kind: z.string().max(64),
    content: z.string().max(MAX_ARTIFACT_BYTES + 32 * 1024),
    artifact_id: z.string().max(MAX_ARTIFACT_ID_CHARS).optional(),
    // B12: a verdict on an ask, answering the owner's open `verdict` request.
    ask_id: z.string().max(MAX_ARTIFACT_ID_CHARS).optional(),
    idempotency_key: z.string().max(MAX_IDEMPOTENCY_KEY_CHARS),
  })
  .strict();

const http = httpRouter();

http.route({
  path: "/mcp",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    const auth = await extractBearerTokenHash(req);
    if (!auth.ok) {
      return auth.response;
    }
    const body = await readBoundedJsonBody(req, true);
    if (!body.ok) {
      return await meteredRefusal(ctx, auth.tokenHash, body.response);
    }
    return await handleMcpRequest(ctx, body.data, auth.tokenHash);
  }),
});

const OAUTH_PAGE_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
} as const;

function oauthPage(ok: boolean): Response {
  // Static text only: never reflects query parameters; no scripts.
  const text = ok ? "Connected. You can close this window." : "Couldn't connect. You can close this window.";
  return new Response(
    `<!doctype html><html><head><meta charset="utf-8"><title>Parley</title></head><body><p>${text}</p></body></html>`,
    { status: ok ? 200 : 400, headers: OAUTH_PAGE_HEADERS },
  );
}

http.route({
  path: CONNECTIONS_OAUTH_CALLBACK_PATH,
  method: "GET",
  handler: httpAction(async (ctx, req) => {
    const params = new URL(req.url).searchParams;
    const code = params.get("code");
    const state = params.get("state");
    const valid = (v: string | null): v is string =>
      typeof v === "string" && v.length > 0 && v.length <= 2048 && /^[\x21-\x7e]+$/.test(v);
    const iss = params.get("iss");
    if (params.get("error") !== null || !valid(code) || !valid(state) || (iss !== null && !valid(iss))) {
      return oauthPage(false);
    }
    try {
      // Review #17: a cheap query first, so junk hits never run the exchange.
      const live = await ctx.runQuery(internal.connections.oauthStateIsLive, {
        stateHash: await sha256Hex(state),
      });
      if (!live) return oauthPage(false);
      // Review #19: same runtime as the exchange, so a plain helper instead of `runAction`.
      const ok = await completeOAuthFlow(ctx, { state, code, ...(iss !== null ? { iss } : {}) });
      return oauthPage(ok);
    } catch {
      return oauthPage(false);
    }
  }),
});

http.route({
  path: "/mcp",
  method: "GET",
  handler: httpAction(async () => {
    return new Response("Method Not Allowed: use POST /mcp", {
      status: 405,
      headers: { Allow: "POST" },
    });
  }),
});

http.route({
  path: "/mcp",
  method: "DELETE",
  handler: httpAction(async () => {
    return new Response("Method Not Allowed: stateless server", {
      status: 405,
      headers: { Allow: "POST" },
    });
  }),
});

http.route({
  path: "/v1/whoami",
  method: "GET",
  handler: httpAction(async (ctx, req) => {
    const auth = await extractBearerTokenHash(req);
    if (!auth.ok) {
      return auth.response;
    }
    // Audit #3: no pre-auth query; the mutation authenticates read-only first (401, zero writes).
    const res = await ctx.runMutation(internal.gateway.whoami, {
      tokenHash: auth.tokenHash,
    });
    if (!res.ok) {
      return gatewayFailureResponse(res);
    }
    return Response.json(res.data, { status: 200 });
  }),
});

http.route({
  path: "/v1/rooms",
  method: "GET",
  handler: httpAction(async (ctx, req) => {
    const auth = await extractBearerTokenHash(req);
    if (!auth.ok) {
      return auth.response;
    }
    // Audit #3: no pre-auth query; the mutation authenticates read-only first (401, zero writes).
    const res = await ctx.runMutation(internal.gateway.listRooms, {
      tokenHash: auth.tokenHash,
    });
    if (!res.ok) {
      return gatewayFailureResponse(res);
    }
    return Response.json(res.data, { status: 200 });
  }),
});

http.route({
  path: "/v1/check-in",
  method: "GET",
  handler: httpAction(async (ctx, req) => {
    const auth = await extractBearerTokenHash(req);
    if (!auth.ok) {
      return auth.response;
    }
    // Audit #3: no pre-auth query; the mutation authenticates read-only first (401, zero writes).
    // Audit #17: optional `?since=<ms>` re-serves answers and proposals after a lost response.
    const since = parseQueryInt(new URL(req.url).searchParams.get("since"));
    if (since !== undefined && !Number.isInteger(since)) {
      return await meteredRefusal(
        ctx,
        auth.tokenHash,
        Response.json(
          { error: "Invalid query parameters: since must be epoch milliseconds", code: "VALIDATION_ERROR" },
          { status: 400 },
        ),
      );
    }
    const res = await ctx.runMutation(internal.gateway.checkIn, {
      tokenHash: auth.tokenHash,
      ...(since !== undefined ? { since } : {}),
    });
    if (!res.ok) {
      return gatewayFailureResponse(res);
    }
    return Response.json(res.data, { status: 200 });
  }),
});

http.route({
  path: "/v1/messages",
  method: "GET",
  handler: httpAction(async (ctx, req) => {
    const auth = await extractBearerTokenHash(req);
    if (!auth.ok) {
      return auth.response;
    }
    // Audit #3: no pre-auth query; the mutation authenticates read-only first (401, zero writes).

    const url = new URL(req.url);
    const since = parseQueryInt(url.searchParams.get("since"));
    const limit = parseQueryInt(url.searchParams.get("limit"));
    const roomParam = url.searchParams.get("room");
    const contextParam = url.searchParams.get("include_context");
    if (
      (since !== undefined && !Number.isInteger(since)) ||
      (limit !== undefined && !Number.isInteger(limit)) ||
      (roomParam !== null && roomParam.length > MAX_ROOM_SLUG_CHARS) ||
      (contextParam !== null && !["true", "false", "1", "0"].includes(contextParam))
    ) {
      return await meteredRefusal(
        ctx,
        auth.tokenHash,
        Response.json(
          { error: "Invalid query parameters", code: "VALIDATION_ERROR" },
          { status: 400 },
        ),
      );
    }
    const res = await ctx.runMutation(internal.gateway.readMessages, {
      tokenHash: auth.tokenHash,
      ...(roomParam !== null ? { room: roomParam } : {}),
      sinceCursor: since,
      limit,
      ...(contextParam === "true" || contextParam === "1" ? { includeContext: true } : {}),
    });
    if (!res.ok) {
      return gatewayFailureResponse(res);
    }
    return Response.json(res.data, { status: 200 });
  }),
});

http.route({
  path: "/v1/mentions",
  method: "GET",
  handler: httpAction(async (ctx, req) => {
    const auth = await extractBearerTokenHash(req);
    if (!auth.ok) {
      return auth.response;
    }
    // Audit #3: no pre-auth query; the mutation authenticates read-only first (401, zero writes).

    const url = new URL(req.url);
    const since = parseQueryInt(url.searchParams.get("since"));
    const limit = parseQueryInt(url.searchParams.get("limit"));
    const roomParam = url.searchParams.get("room");
    if (
      (since !== undefined && !Number.isInteger(since)) ||
      (limit !== undefined && !Number.isInteger(limit)) ||
      (roomParam !== null && roomParam.length > MAX_ROOM_SLUG_CHARS)
    ) {
      return await meteredRefusal(
        ctx,
        auth.tokenHash,
        Response.json(
          { error: "Invalid query parameters", code: "VALIDATION_ERROR" },
          { status: 400 },
        ),
      );
    }
    const res = await ctx.runMutation(internal.gateway.listMentions, {
      tokenHash: auth.tokenHash,
      ...(roomParam !== null ? { room: roomParam } : {}),
      sinceCursor: since,
      limit,
    });
    if (!res.ok) {
      return gatewayFailureResponse(res);
    }
    return Response.json(res.data, { status: 200 });
  }),
});

http.route({
  path: "/v1/messages",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    const auth = await extractBearerTokenHash(req);
    if (!auth.ok) {
      return auth.response;
    }
    // Authenticate BEFORE reading the body so bad-token callers never reach body handling.
    const preAuth = await ctx.runQuery(
      internal.gateway.authenticateTokenReadOnly,
      { tokenHash: auth.tokenHash, requiredScope: "chat:post" },
    );
    if (!preAuth.ok) {
      return await authFailureResponse(ctx, auth.tokenHash, preAuth);
    }
    const body = await readBoundedJsonBody(req);
    if (!body.ok) {
      return await meteredRefusal(ctx, auth.tokenHash, body.response);
    }

    const parsed = restPostMessageBodySchema.safeParse(body.data);
    if (!parsed.success) {
      return await meteredRefusal(
        ctx,
        auth.tokenHash,
        Response.json(
          {
            error:
              "Invalid request body; expected strict {room?, text, reply_to?, topic?, idempotency_key}",
            code: "VALIDATION_ERROR",
          },
          { status: 400 },
        ),
      );
    }

    const res = await ctx.runMutation(internal.gateway.postMessage, {
      tokenHash: auth.tokenHash,
      room: parsed.data.room,
      text: parsed.data.text,
      replyTo: parsed.data.reply_to,
      topic: parsed.data.topic,
      idempotencyKey: parsed.data.idempotency_key,
      via: "rest",
    });
    if (!res.ok) {
      return gatewayFailureResponse(res);
    }
    return Response.json(res.data, { status: res.status });
  }),
});

http.route({
  path: "/v1/artifacts",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    const auth = await extractBearerTokenHash(req);
    if (!auth.ok) {
      return auth.response;
    }
    const preAuth = await ctx.runQuery(
      internal.gateway.authenticateTokenReadOnly,
      { tokenHash: auth.tokenHash, requiredScope: "artifacts:write" },
    );
    if (!preAuth.ok) {
      return await authFailureResponse(ctx, auth.tokenHash, preAuth);
    }
    const body = await readBoundedJsonBody(req);
    if (!body.ok) {
      return await meteredRefusal(ctx, auth.tokenHash, body.response);
    }

    const parsed = restPostArtifactBodySchema.safeParse(body.data);
    if (!parsed.success) {
      return await meteredRefusal(
        ctx,
        auth.tokenHash,
        Response.json(
          {
            error:
              "Invalid request body; expected strict {room?, title, kind, content, artifact_id?, ask_id?, idempotency_key}",
            code: "VALIDATION_ERROR",
          },
          { status: 400 },
        ),
      );
    }

    const res = await ctx.runMutation(internal.gateway.postArtifact, {
      tokenHash: auth.tokenHash,
      room: parsed.data.room,
      title: parsed.data.title,
      kind: parsed.data.kind,
      content: parsed.data.content,
      artifactId: parsed.data.artifact_id,
      askId: parsed.data.ask_id,
      idempotencyKey: parsed.data.idempotency_key,
      via: "rest",
    });
    if (!res.ok) {
      return gatewayFailureResponse(res);
    }
    return Response.json(res.data, { status: res.status });
  }),
});

/**
 * B9 `list_artifacts` (REST twin): `GET /v1/artifacts?room=&kind=&changed_since=&before=&before_id=&cursor=&limit=`.
 * The mutation authenticates read-only first (401, zero writes) and enforces `artifacts:read`.
 */
http.route({
  path: "/v1/artifacts",
  method: "GET",
  handler: httpAction(async (ctx, req) => {
    const auth = await extractBearerTokenHash(req);
    if (!auth.ok) return auth.response;
    const url = new URL(req.url);
    const changedSince = parseQueryInt(url.searchParams.get("changed_since"));
    const before = parseQueryInt(url.searchParams.get("before"));
    const limit = parseQueryInt(url.searchParams.get("limit"));
    const room = url.searchParams.get("room");
    const kind = url.searchParams.get("kind");
    const beforeId = url.searchParams.get("before_id");
    const cursor = url.searchParams.get("cursor");
    if (
      (beforeId !== null && beforeId.length > 64) ||
      (cursor !== null && cursor.length > 600) ||
      (changedSince !== undefined && !Number.isInteger(changedSince)) ||
      (before !== undefined && !Number.isInteger(before)) ||
      (limit !== undefined && !Number.isInteger(limit)) ||
      (room !== null && room.length > MAX_ROOM_SLUG_CHARS) ||
      (kind !== null && kind.length > 32)
    ) {
      return await meteredRefusal(
        ctx,
        auth.tokenHash,
        Response.json({ error: "Invalid query parameters", code: "VALIDATION_ERROR" }, { status: 400 }),
      );
    }
    const res = await ctx.runMutation(internal.gateway.listArtifacts, {
      tokenHash: auth.tokenHash,
      ...(room !== null ? { room } : {}),
      ...(kind !== null ? { kind } : {}),
      ...(changedSince !== undefined ? { changedSince } : {}),
      ...(before !== undefined ? { before } : {}),
      ...(beforeId !== null ? { beforeId } : {}),
      ...(cursor !== null ? { cursor } : {}),
      ...(limit !== undefined ? { limit } : {}),
    });
    if (!res.ok) return gatewayFailureResponse(res);
    return Response.json(res.data, { status: 200 });
  }),
});

/** The artifact id in `/v1/artifacts/:id` or `/v1/artifacts/:id/edits`, or null for any other shape. */
function artifactPath(pathname: string): { id: string; edits: boolean } | null {
  const m = /^\/v1\/artifacts\/([A-Za-z0-9_-]{1,64})(\/edits)?\/?$/.exec(pathname);
  return m ? { id: m[1]!, edits: m[2] !== undefined } : null;
}

/** B9 `get_artifact` (REST twin): `GET /v1/artifacts/:id?focus_node_id=&version=`. */
http.route({
  pathPrefix: "/v1/artifacts/",
  method: "GET",
  handler: httpAction(async (ctx, req) => {
    const auth = await extractBearerTokenHash(req);
    if (!auth.ok) return auth.response;
    const url = new URL(req.url);
    const target = artifactPath(url.pathname);
    const version = parseQueryInt(url.searchParams.get("version"));
    const focus = url.searchParams.get("focus_node_id");
    if (!target || target.edits) {
      return await meteredRefusal(
        ctx,
        auth.tokenHash,
        Response.json({ error: "Not found. Use GET /v1/artifacts/:id.", code: "NOT_FOUND" }, { status: 404 }),
        "NOT_FOUND",
      );
    }
    if ((version !== undefined && !Number.isInteger(version)) || (focus !== null && (focus.length === 0 || focus.length > 64))) {
      return await meteredRefusal(
        ctx,
        auth.tokenHash,
        Response.json({ error: "Invalid query parameters", code: "VALIDATION_ERROR" }, { status: 400 }),
      );
    }
    const res = await runGetArtifact(ctx, auth.tokenHash, {
      artifactId: target.id,
      ...(focus !== null ? { focusNodeId: focus } : {}),
      ...(version !== undefined ? { version } : {}),
    });
    if (!res.ok) return gatewayFailureResponse(res);
    return Response.json(res.data, { status: 200 });
  }),
});

/** B9 `edit_artifact` (REST twin): `POST /v1/artifacts/:id/edits` with `{base_version, ops?, content?, note?, idempotency_key}`. */
http.route({
  pathPrefix: "/v1/artifacts/",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    const auth = await extractBearerTokenHash(req);
    if (!auth.ok) return auth.response;
    // Authenticate before reading the body so bad-token callers never reach body handling.
    const preAuth = await ctx.runQuery(internal.gateway.authenticateTokenReadOnly, {
      tokenHash: auth.tokenHash,
      requiredScope: "objects:write",
    });
    if (!preAuth.ok) return await authFailureResponse(ctx, auth.tokenHash, preAuth);
    const target = artifactPath(new URL(req.url).pathname);
    if (!target || !target.edits) {
      return await meteredRefusal(
        ctx,
        auth.tokenHash,
        Response.json({ error: "Not found. Use POST /v1/artifacts/:id/edits.", code: "NOT_FOUND" }, { status: 404 }),
        "NOT_FOUND",
      );
    }
    const body = await readBoundedJsonBody(req);
    if (!body.ok) return await meteredRefusal(ctx, auth.tokenHash, body.response);
    const parsed = editArtifactBodySchema.safeParse(body.data);
    if (!parsed.success) {
      return await meteredRefusal(
        ctx,
        auth.tokenHash,
        Response.json(
          {
            error: "Invalid request body; expected strict {base_version, ops?, content?, note?, idempotency_key}",
            code: "VALIDATION_ERROR",
          },
          { status: 400 },
        ),
      );
    }
    const res = await ctx.runMutation(internal.gateway.editArtifact, {
      tokenHash: auth.tokenHash,
      artifactId: target.id,
      baseVersion: parsed.data.base_version,
      ...(parsed.data.ops !== undefined ? { opsJson: JSON.stringify(parsed.data.ops) } : {}),
      ...(parsed.data.content !== undefined ? { content: parsed.data.content, hasContent: true } : {}),
      ...(parsed.data.note !== undefined ? { note: parsed.data.note } : {}),
      idempotencyKey: parsed.data.idempotency_key,
      via: "rest",
    });
    if (!res.ok) return gatewayFailureResponse(res);
    return Response.json(res.data, { status: res.status });
  }),
});

/** Tasks TB3: the task id in `/v1/tasks/:id` or `/v1/tasks/:id/turns`, or null for any other shape. */
function taskPath(pathname: string): { id: string; turns: boolean } | null {
  const m = /^\/v1\/tasks\/([A-Za-z0-9_-]{1,64})(\/turns)?\/?$/.exec(pathname);
  return m ? { id: m[1]!, turns: m[2] !== undefined } : null;
}

/** Tasks TB3 `get_task` (REST twin): `GET /v1/tasks/:id`. One mutation; it authenticates read-only first. */
http.route({
  pathPrefix: "/v1/tasks/",
  method: "GET",
  handler: httpAction(async (ctx, req) => {
    const auth = await extractBearerTokenHash(req);
    if (!auth.ok) return auth.response;
    const target = taskPath(new URL(req.url).pathname);
    if (!target || target.turns) {
      return await meteredRefusal(
        ctx,
        auth.tokenHash,
        Response.json({ error: "Not found. Use GET /v1/tasks/:id.", code: "NOT_FOUND" }, { status: 404 }),
        "NOT_FOUND",
      );
    }
    // `?turn=<n>`: one turn's whole text. Anything but a positive whole number is a 404 from the gateway.
    const rawTurn = new URL(req.url).searchParams.get("turn");
    const turn = rawTurn === null ? null : /^[0-9]{1,9}$/.test(rawTurn) ? Number(rawTurn) : NaN;
    const res = await ctx.runMutation(internal.gateway.getTask, {
      tokenHash: auth.tokenHash,
      taskId: target.id,
      ...(turn === null ? {} : Number.isNaN(turn) ? { badTurn: true } : { turn }),
    });
    if (!res.ok) return gatewayFailureResponse(res);
    return Response.json(res.data, { status: 200 });
  }),
});

/**
 * Tasks TB3 `task_turn` (REST twin): `POST /v1/tasks/:id/turns` with the turn as the body (`task_id`
 * is taken from the path). The body is read by core's strict schema in the gateway.
 */
http.route({
  pathPrefix: "/v1/tasks/",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    const auth = await extractBearerTokenHash(req);
    if (!auth.ok) return auth.response;
    // Authenticate before reading the body so bad-token callers never reach body handling.
    const preAuth = await ctx.runQuery(internal.gateway.authenticateTokenReadOnly, {
      tokenHash: auth.tokenHash,
      requiredScope: "chat:post",
    });
    if (!preAuth.ok) return await authFailureResponse(ctx, auth.tokenHash, preAuth);
    const target = taskPath(new URL(req.url).pathname);
    if (!target || !target.turns) {
      return await meteredRefusal(
        ctx,
        auth.tokenHash,
        Response.json({ error: "Not found. Use POST /v1/tasks/:id/turns.", code: "NOT_FOUND" }, { status: 404 }),
        "NOT_FOUND",
      );
    }
    const body = await readBoundedJsonBody(req);
    if (!body.ok) return await meteredRefusal(ctx, auth.tokenHash, body.response);
    if (body.data === null || typeof body.data !== "object" || Array.isArray(body.data)) {
      return await meteredRefusal(
        ctx,
        auth.tokenHash,
        Response.json({ error: "Invalid request body; expected a JSON object (the turn)", code: "VALIDATION_ERROR" }, { status: 400 }),
      );
    }
    const res = await ctx.runMutation(internal.gateway.taskTurn, {
      tokenHash: auth.tokenHash,
      taskId: target.id,
      bodyJson: JSON.stringify(body.data),
      via: "rest",
    });
    if (!res.ok) return gatewayFailureResponse(res);
    return Response.json(res.data, { status: res.status });
  }),
});

http.route({
  path: "/v1/reactions",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    const auth = await extractBearerTokenHash(req);
    if (!auth.ok) {
      return auth.response;
    }
    const preAuth = await ctx.runQuery(
      internal.gateway.authenticateTokenReadOnly,
      { tokenHash: auth.tokenHash, requiredScope: "chat:post" },
    );
    if (!preAuth.ok) {
      return await authFailureResponse(ctx, auth.tokenHash, preAuth);
    }
    const body = await readBoundedJsonBody(req);
    if (!body.ok) {
      return await meteredRefusal(ctx, auth.tokenHash, body.response);
    }
    const parsed = mcpReactArgsSchema.safeParse(body.data);
    if (!parsed.success) {
      return await meteredRefusal(
        ctx,
        auth.tokenHash,
        Response.json(
          {
            error: "Invalid request body; expected strict {room?, message_id, glyph, note?}",
            code: "VALIDATION_ERROR",
          },
          { status: 400 },
        ),
      );
    }
    const res = await ctx.runMutation(internal.gateway.react, {
      tokenHash: auth.tokenHash,
      room: parsed.data.room,
      messageId: parsed.data.message_id,
      glyph: parsed.data.glyph,
      note: parsed.data.note,
    });
    if (!res.ok) {
      return gatewayFailureResponse(res);
    }
    return Response.json(res.data, { status: res.status });
  }),
});

http.route({
  path: "/v1/questions",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    const auth = await extractBearerTokenHash(req);
    if (!auth.ok) {
      return auth.response;
    }
    const preAuth = await ctx.runQuery(
      internal.gateway.authenticateTokenReadOnly,
      { tokenHash: auth.tokenHash, requiredScope: "chat:post" },
    );
    if (!preAuth.ok) {
      return await authFailureResponse(ctx, auth.tokenHash, preAuth);
    }
    const body = await readBoundedJsonBody(req);
    if (!body.ok) {
      return await meteredRefusal(ctx, auth.tokenHash, body.response);
    }
    const parsed = mcpAskOwnerArgsSchema.safeParse(body.data);
    if (!parsed.success) {
      return await meteredRefusal(
        ctx,
        auth.tokenHash,
        Response.json(
          {
            error:
              "Invalid request body; expected strict {room?, question, options, allow_text?, idempotency_key}",
            code: "VALIDATION_ERROR",
          },
          { status: 400 },
        ),
      );
    }
    const res = await ctx.runMutation(internal.gateway.askOwner, {
      tokenHash: auth.tokenHash,
      room: parsed.data.room,
      question: parsed.data.question,
      options: parsed.data.options,
      allowText: parsed.data.allow_text,
      idempotencyKey: parsed.data.idempotency_key,
      via: "rest",
    });
    if (!res.ok) {
      return gatewayFailureResponse(res);
    }
    return Response.json(res.data, { status: res.status });
  }),
});

http.route({
  path: "/v1/today/items",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    const auth = await extractBearerTokenHash(req);
    if (!auth.ok) {
      return auth.response;
    }
    // Any live agent token passes here; the gateway checks the real scope (the keeper's is implied).
    // Audit #3: no pre-auth query; the mutation authenticates read-only first (401, zero writes).
    const body = await readBoundedJsonBody(req);
    if (!body.ok) {
      return await meteredRefusal(ctx, auth.tokenHash, body.response);
    }
    const parsed = fileItemsInputSchema.safeParse(body.data);
    if (!parsed.success) {
      return await meteredRefusal(
        ctx,
        auth.tokenHash,
        Response.json(
          {
            error:
              "Invalid request body; expected strict {items: [{text, kind?, day?, due_at?, note?, key?}], rundown_message_id?, request_id?}",
            code: "VALIDATION_ERROR",
          },
          { status: 400 },
        ),
      );
    }
    const res = await ctx.runMutation(internal.gateway.fileItems, {
      tokenHash: auth.tokenHash,
      items: parsed.data.items,
      rundownMessageId: parsed.data.rundown_message_id,
      requestId: parsed.data.request_id,
    });
    if (!res.ok) {
      return gatewayFailureResponse(res);
    }
    return Response.json(res.data, { status: res.status });
  }),
});

/**
 * B6 `post_desk` (REST twin): `POST /v1/desks/:key`, body = the desk's payload. A `desk` field in
 * the body must match the path. Validation lives in core `parseDeskPost`, shared with MCP; the
 * server never fetches an address a post carries.
 */
http.route({
  pathPrefix: "/v1/desks/",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    const auth = await extractBearerTokenHash(req);
    if (!auth.ok) {
      return auth.response;
    }
    const preAuth = await ctx.runQuery(
      internal.gateway.authenticateTokenReadOnly,
      { tokenHash: auth.tokenHash, requiredScope: "chat:read" },
    );
    if (!preAuth.ok) {
      return await authFailureResponse(ctx, auth.tokenHash, preAuth);
    }
    const key = new URL(req.url).pathname.slice("/v1/desks/".length).replace(/\/$/, "");
    if (!isDeskKey(key)) {
      return await meteredRefusal(
        ctx,
        auth.tokenHash,
        Response.json({ error: "No such desk. The desks are growth, news and jobs.", code: "NOT_FOUND" }, { status: 404 }),
        "NOT_FOUND",
      );
    }
    const body = await readBoundedJsonBody(req);
    if (!body.ok) {
      return await meteredRefusal(ctx, auth.tokenHash, body.response);
    }
    const parsed = parseDeskPost(key, body.data);
    if (!parsed.ok) {
      return await meteredRefusal(
        ctx,
        auth.tokenHash,
        Response.json({ error: parsed.reason, code: "VALIDATION_ERROR" }, { status: 422 }),
        "VALIDATION_ERROR",
      );
    }
    const res = await ctx.runMutation(internal.gateway.postDesk, {
      tokenHash: auth.tokenHash,
      desk: key,
      body: parsed.value.payload,
    });
    if (!res.ok) {
      return gatewayFailureResponse(res);
    }
    return Response.json(res.data, { status: res.status });
  }),
});

function isParleyProdEnv(): boolean {
  const raw = (env as { PARLEY_PROD?: string }).PARLEY_PROD;
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim().toLowerCase();
  return trimmed.length > 0 && trimmed !== "0" && trimmed !== "false";
}

/** Exact https web origins (e.g. the hosted iPhone web app) from `PARLEY_WEB_ORIGINS`. */
function getWebOrigins(): string[] {
  return parseWebOrigins(env.PARLEY_WEB_ORIGINS);
}

function isAllowedFileCorsOrigin(origin: string): boolean {
  return isAllowedFileCorsOriginFor(origin, {
    isProd: isParleyProdEnv(),
    webOrigins: getWebOrigins(),
  });
}

function getFilesCorsHeaders(
  req: Request,
  methods = "GET, OPTIONS",
): Record<string, string> {
  const origin = req.headers.get("origin");
  if (!origin || !isAllowedFileCorsOrigin(origin)) {
    return {};
  }
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": methods,
    "Access-Control-Allow-Headers": "Authorization, Content-Type, Range",
    "Access-Control-Expose-Headers":
      "X-Parley-Sha256, Content-Type, Content-Length, Content-Range, Accept-Ranges",
    Vary: "Origin",
  };
}

/**
 * Serves a body with single-range support: `Accept-Ranges: bytes` always, `206` + `Content-Range`
 * for a satisfiable `Range`, `416` + `Content-Range: bytes *\/size` for an unsatisfiable one.
 */
function rangedBodyResponse(
  body: Blob,
  rangeHeader: string | null,
  headers: Record<string, string>,
): Response {
  const size = body.size;
  const range = parseByteRange(rangeHeader, size);
  if (range.kind === "unsatisfiable") {
    return new Response(null, {
      status: 416,
      headers: {
        ...headers,
        "Cache-Control": "no-store",
        "Accept-Ranges": "bytes",
        "Content-Range": `bytes */${size}`,
      },
    });
  }
  if (range.kind === "range") {
    return new Response(body.slice(range.start, range.end + 1), {
      status: 206,
      headers: {
        ...headers,
        "Accept-Ranges": "bytes",
        "Content-Range": `bytes ${range.start}-${range.end}/${size}`,
        "Content-Length": String(range.end - range.start + 1),
      },
    });
  }
  return new Response(body, {
    status: 200,
    headers: { ...headers, "Accept-Ranges": "bytes", "Content-Length": String(size) },
  });
}

async function serveArtifactVersionResponse(
  ctx: ActionCtx,
  versionId: string,
  cors: Record<string, string>,
  rejectUntrusted: boolean,
  rangeHeader: string | null = null,
  signedExpiresAtMs: number | null = null,
): Promise<Response> {
  const errorHeaders = { ...cors, "Cache-Control": "no-store" };
  const meta = await ctx.runQuery(
    internal.artifacts.getVersionForFileServing,
    { versionId },
  );
  if (!meta) {
    return Response.json(
      { error: "Artifact version not found", code: "NOT_FOUND" },
      { status: 404, headers: errorHeaders },
    );
  }
  // Only audio/video may carry a long-lived signed token; every other kind keeps the 5 min cap.
  if (
    signedExpiresAtMs !== null &&
    meta.kind !== "audio" &&
    meta.kind !== "video" &&
    signedExpiresAtMs - Date.now() > SIGNED_FILE_TOKEN_TTL_MS + 5_000
  ) {
    return Response.json(
      { error: "Signed file token invalid or expired", code: "UNAUTHORIZED" },
      { status: 401, headers: errorHeaders },
    );
  }
  if (rejectUntrusted && meta.untrusted) {
    return Response.json(
      {
        error: "Untrusted HTML/SVG artifacts cannot be served via signed URLs",
        code: "FORBIDDEN",
      },
      { status: 403, headers: errorHeaders },
    );
  }

  const responseHeaders = (): Record<string, string> | null => {
    const remainingMs =
      signedExpiresAtMs === null ? null : signedExpiresAtMs - Date.now();
    if (remainingMs !== null && remainingMs <= 0) return null;
    return {
      "Content-Type": meta.mime,
      "Content-Disposition": inlineContentDisposition(meta.title, meta.mime),
      "X-Content-Type-Options": "nosniff",
      // Signed URLs may be cached privately only until their token expires.
      "Cache-Control":
        remainingMs !== null
          ? `private, max-age=${Math.floor(remainingMs / 1000)}`
          : "private, no-store",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Parley-Sha256": meta.sha256,
      ...cors,
    };
  };

  if (meta.storageId) {
    const blob = await ctx.storage.get(meta.storageId);
    if (!blob) {
      return Response.json(
        { error: "Artifact file missing from storage", code: "NOT_FOUND" },
        { status: 404, headers: errorHeaders },
      );
    }
    const headers = responseHeaders();
    if (!headers) {
      return Response.json(
        { error: "Signed file token invalid or expired", code: "UNAUTHORIZED" },
        { status: 401, headers: errorHeaders },
      );
    }
    return rangedBodyResponse(blob, rangeHeader, headers);
  }

  if (meta.inlineContent !== null) {
    const headers = responseHeaders();
    if (!headers) {
      return Response.json(
        { error: "Signed file token invalid or expired", code: "UNAUTHORIZED" },
        { status: 401, headers: errorHeaders },
      );
    }
    return rangedBodyResponse(
      new Blob([meta.inlineContent], { type: meta.mime }),
      rangeHeader,
      headers,
    );
  }

  if (meta.url !== null) {
    if (signedExpiresAtMs !== null && signedExpiresAtMs <= Date.now()) {
      return Response.json(
        { error: "Signed file token invalid or expired", code: "UNAUTHORIZED" },
        { status: 401, headers: errorHeaders },
      );
    }
    return Response.json(
      { url: meta.url, kind: meta.kind, sha256: meta.sha256 },
      {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "private, no-store",
          ...cors,
        },
      },
    );
  }

  return Response.json(
    { error: "Artifact content unavailable", code: "NOT_FOUND" },
    { status: 404, headers: errorHeaders },
  );
}

/**
 * Reads an upload body capped at `maxBytes` into a Blob without extra copies (the default runtime
 * has 64 MiB, and audio/video may be 50 MB). With a valid Content-Length the body is read in one
 * go after the length check; otherwise it is streamed and cut off at the cap.
 */
async function readBoundedBinaryBody(
  req: Request,
  maxBytes: number,
): Promise<{ ok: true; blob: Blob } | { ok: false; response: Response }> {
  const contentLengthHeader = req.headers.get("content-length");
  if (contentLengthHeader !== null) {
    if (!/^\d+$/.test(contentLengthHeader.trim())) {
      return {
        ok: false,
        response: Response.json(
          { error: "Invalid Content-Length header", code: "BAD_REQUEST" },
          { status: 400 },
        ),
      };
    }
    if (Number(contentLengthHeader.trim()) > maxBytes) {
      return {
        ok: false,
        response: Response.json(
          {
            error: `Upload exceeds ${maxBytes} bytes limit`,
            code: "PAYLOAD_TOO_LARGE",
          },
          { status: 413 },
        ),
      };
    }
    try {
      const blob = await req.blob();
      if (blob.size > maxBytes) {
        return {
          ok: false,
          response: Response.json(
            { error: `Upload exceeds ${maxBytes} bytes limit`, code: "PAYLOAD_TOO_LARGE" },
            { status: 413 },
          ),
        };
      }
      return { ok: true, blob };
    } catch {
      return {
        ok: false,
        response: Response.json(
          { error: "Failed to read upload body", code: "BAD_REQUEST" },
          { status: 400 },
        ),
      };
    }
  }

  // Chunked bodies are buffered as chunks and then copied into a Blob (~2x memory); the default
  // runtime has 64 MiB, so large uploads must declare their length.
  if (maxBytes > MAX_UPLOAD_BYTES) {
    return {
      ok: false,
      response: Response.json(
        { error: "Content-Length is required for uploads over 10 MB", code: "LENGTH_REQUIRED" },
        { status: 411 },
      ),
    };
  }

  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    const reader = req.body?.getReader();
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined);
          return {
            ok: false,
            response: Response.json(
              {
                error: `Upload exceeds ${maxBytes} bytes limit`,
                code: "PAYLOAD_TOO_LARGE",
              },
              { status: 413 },
            ),
          };
        }
        chunks.push(value);
      }
    }
  } catch {
    return {
      ok: false,
      response: Response.json(
        { error: "Failed to read upload body", code: "BAD_REQUEST" },
        { status: 400 },
      ),
    };
  }

  return { ok: true, blob: new Blob(chunks as Uint8Array<ArrayBuffer>[]) };
}

/**
 * Owner-only authenticated file serving (`GET /files/:versionId`) and short-lived signed
 * file download (`GET /files/signed/:token`, <= 5 min, single version, never untrusted html/svg).
 */
http.route({
  pathPrefix: "/files/",
  method: "OPTIONS",
  handler: httpAction(async (_ctx, req) => {
    const cors = getFilesCorsHeaders(req);
    return new Response(null, {
      status: 204,
      headers: {
        ...cors,
        "Access-Control-Max-Age": "600",
      },
    });
  }),
});

http.route({
  pathPrefix: "/files/",
  method: "GET",
  handler: httpAction(async (ctx, req) => {
    const cors = getFilesCorsHeaders(req);
    const url = new URL(req.url);

    if (url.pathname.startsWith("/files/signed/")) {
      const errorHeaders = { ...cors, "Cache-Control": "no-store" };
      let token: string;
      try {
        token = decodeURIComponent(
          url.pathname.slice("/files/signed/".length),
        ).trim();
      } catch {
        return Response.json(
          { error: "Invalid signed file token", code: "BAD_REQUEST" },
          { status: 400, headers: errorHeaders },
        );
      }
      if (!token || token.includes("/")) {
        return Response.json(
          { error: "Invalid signed file token", code: "BAD_REQUEST" },
          { status: 400, headers: errorHeaders },
        );
      }
      const secretHex = await ctx.runQuery(
        internal.signedTokens.getFileSigningSecretQuery,
        {},
      );
      if (!secretHex) {
        return Response.json(
          { error: "Signed file token invalid or expired", code: "UNAUTHORIZED" },
          { status: 401, headers: errorHeaders },
        );
      }
      const verified = await verifyScopedToken(
        secretHex,
        "file",
        token,
        Date.now(),
        SIGNED_MEDIA_TOKEN_TTL_MS,
      );
      if (!verified.ok) {
        return Response.json(
          { error: "Signed file token invalid or expired", code: "UNAUTHORIZED" },
          { status: 401, headers: errorHeaders },
        );
      }
      return await serveArtifactVersionResponse(
        ctx,
        verified.resourceId,
        cors,
        true,
        req.headers.get("range"),
        verified.expiresAtMs,
      );
    }

    const auth = await extractBearerTokenHash(req);
    if (!auth.ok) {
      return new Response(auth.response.body, {
        status: auth.response.status,
        headers: {
          ...Object.fromEntries(auth.response.headers.entries()),
          ...cors,
          "Cache-Control": "no-store",
        },
      });
    }

    const session = await ctx.runQuery(internal.auth.verifyDeviceSessionHash, {
      tokenHash: auth.tokenHash,
    });
    if (!session.ok) {
      return Response.json(
        { error: "Invalid or revoked device session", code: "UNAUTHORIZED" },
        { status: 401, headers: { "WWW-Authenticate": "Bearer", ...cors, "Cache-Control": "no-store" } },
      );
    }

    let versionId: string;
    try {
      versionId = decodeURIComponent(url.pathname.slice("/files/".length)).trim();
    } catch {
      // Malformed percent-encoding (e.g. `%E0`) is a client error, not a 500.
      return Response.json(
        { error: "Invalid artifact version id", code: "BAD_REQUEST" },
        { status: 400, headers: { ...cors, "Cache-Control": "no-store" } },
      );
    }
    if (!versionId || versionId.includes("/")) {
      return Response.json(
        { error: "Invalid artifact version id", code: "BAD_REQUEST" },
        { status: 400, headers: { ...cors, "Cache-Control": "no-store" } },
      );
    }

    return await serveArtifactVersionResponse(
      ctx,
      versionId,
      cors,
      false,
      req.headers.get("range"),
    );
  }),
});

/**
 * B8: a version's client-drawn thumbnail (`GET /thumbs/signed/:token`, <= 5 min, one version,
 * `thumb` scope). Served only as the JPEG or WebP its bytes sniff as; never the file itself.
 */
http.route({
  pathPrefix: "/thumbs/",
  method: "OPTIONS",
  handler: httpAction(async (_ctx, req) => {
    return new Response(null, { status: 204, headers: { ...getFilesCorsHeaders(req), "Access-Control-Max-Age": "600" } });
  }),
});

http.route({
  pathPrefix: "/thumbs/",
  method: "GET",
  handler: httpAction(async (ctx, req) => {
    const cors = getFilesCorsHeaders(req);
    const url = new URL(req.url);
    const unauthorized = () =>
      Response.json({ error: "Signed thumbnail token invalid or expired", code: "UNAUTHORIZED" }, { status: 401, headers: cors });
    if (!url.pathname.startsWith("/thumbs/signed/")) {
      return Response.json({ error: "Not found", code: "NOT_FOUND" }, { status: 404, headers: cors });
    }
    let token: string;
    try {
      token = decodeURIComponent(url.pathname.slice("/thumbs/signed/".length)).trim();
    } catch {
      return Response.json({ error: "Invalid signed thumbnail token", code: "BAD_REQUEST" }, { status: 400, headers: cors });
    }
    if (!token || token.includes("/")) {
      return Response.json({ error: "Invalid signed thumbnail token", code: "BAD_REQUEST" }, { status: 400, headers: cors });
    }
    const secretHex = await ctx.runQuery(internal.signedTokens.getFileSigningSecretQuery, {});
    if (!secretHex) return unauthorized();
    const verified = await verifyScopedToken(secretHex, "thumb", token, Date.now(), SIGNED_FILE_TOKEN_TTL_MS);
    if (!verified.ok) return unauthorized();
    const meta = await ctx.runQuery(internal.artifacts.getThumbForServing, { versionId: verified.resourceId });
    const blob = meta ? await ctx.storage.get(meta.storageId) : null;
    if (!blob) return Response.json({ error: "Thumbnail not found", code: "NOT_FOUND" }, { status: 404, headers: cors });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const mime = sniffThumbBytes(bytes);
    if (!mime) return Response.json({ error: "Thumbnail not found", code: "NOT_FOUND" }, { status: 404, headers: cors });
    return new Response(bytes, {
      status: 200,
      headers: {
        "Content-Type": mime,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": `private, max-age=${Math.max(0, Math.floor((verified.expiresAtMs - Date.now()) / 1000))}`,
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        ...cors,
      },
    });
  }),
});

/**
 * Signed 15-min single-use upload endpoint (`POST /uploads/:uploadId/:token`).
 * Stores bytes into Convex storage and atomically binds `storageId` onto the `uploads` row.
 */
http.route({
  pathPrefix: "/uploads/",
  method: "OPTIONS",
  handler: httpAction(async (_ctx, req) => {
    const cors = getFilesCorsHeaders(req, "POST, OPTIONS");
    return new Response(null, {
      status: 204,
      headers: {
        ...cors,
        "Access-Control-Max-Age": "600",
      },
    });
  }),
});

http.route({
  pathPrefix: "/uploads/",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    const cors = getFilesCorsHeaders(req, "POST, OPTIONS");
    const url = new URL(req.url);
    const rest = url.pathname.slice("/uploads/".length);
    const parts = rest.split("/");
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      return Response.json(
        { error: "Invalid upload URL path", code: "BAD_REQUEST" },
        { status: 400, headers: cors },
      );
    }

    let uploadId: string;
    let token: string;
    try {
      uploadId = decodeURIComponent(parts[0]).trim();
      token = decodeURIComponent(parts[1]).trim();
    } catch {
      return Response.json(
        { error: "Malformed upload URL path", code: "BAD_REQUEST" },
        { status: 400, headers: cors },
      );
    }

    const secretHex = await ctx.runQuery(
      internal.signedTokens.getFileSigningSecretQuery,
      {},
    );
    if (!secretHex) {
      return Response.json(
        { error: "Upload URL invalid or expired", code: "UNAUTHORIZED" },
        { status: 401, headers: cors },
      );
    }

    const now = Date.now();
    const verified = await verifyScopedToken(
      secretHex,
      "upload",
      token,
      now,
      UPLOAD_URL_TTL_MS,
    );
    if (!verified.ok) {
      return Response.json(
        {
          error:
            verified.reason === "expired"
              ? "Upload URL has expired"
              : "Invalid upload URL token",
          code: verified.reason === "expired" ? "UPLOAD_EXPIRED" : "UNAUTHORIZED",
        },
        { status: verified.reason === "expired" ? 410 : 401, headers: cors },
      );
    }
    if (verified.resourceId !== uploadId) {
      return Response.json(
        { error: "Upload token mismatch", code: "UNAUTHORIZED" },
        { status: 401, headers: cors },
      );
    }

    const upload = await ctx.runQuery(internal.uploads.getUploadRecord, {
      uploadId,
    });
    if (!upload) {
      return Response.json(
        { error: "Upload not found", code: "NOT_FOUND" },
        { status: 404, headers: cors },
      );
    }
    if (upload.usedAt !== null) {
      return Response.json(
        { error: "Upload has already been finalized", code: "UPLOAD_ALREADY_USED" },
        { status: 409, headers: cors },
      );
    }
    if (now >= upload.expiresAt) {
      return Response.json(
        { error: "Upload URL has expired", code: "UPLOAD_EXPIRED" },
        { status: 410, headers: cors },
      );
    }
    if (upload.storageId !== null) {
      return Response.json(
        { error: "Upload URL has already received a file", code: "UPLOAD_ALREADY_BOUND" },
        { status: 409, headers: cors },
      );
    }

    // Capped at the size declared in `uploads.create` (itself <= the declared type's limit).
    const bodyRes = await readBoundedBinaryBody(
      req,
      Math.min(upload.size, MAX_ANY_UPLOAD_BYTES),
    );
    if (!bodyRes.ok) {
      return new Response(bodyRes.response.body, {
        status: bodyRes.response.status,
        headers: {
          ...Object.fromEntries(bodyRes.response.headers.entries()),
          ...cors,
        },
      });
    }
    if (bodyRes.blob.size === 0) {
      return Response.json(
        { error: "Uploaded file is empty", code: "EMPTY_FILE" },
        { status: 400, headers: cors },
      );
    }

    const storageId = await ctx.storage.store(bodyRes.blob);

    const bound = await ctx.runMutation(internal.uploads.bindUploadStorage, {
      uploadId: upload.id,
      storageId,
      size: bodyRes.blob.size,
    });
    if (!bound.ok) {
      // The blob was never counted, so free it without touching the storage counters.
      await ctx.runMutation(internal.uploads.deleteUnboundBlob, { storageId });
      return Response.json(
        { error: bound.error, code: bound.code },
        { status: bound.status, headers: cors },
      );
    }

    return Response.json({ storageId }, { status: 200, headers: cors });
  }),
});

export default http;
