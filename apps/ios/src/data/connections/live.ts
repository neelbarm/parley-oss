// Ownership: Live Connections — the owner's `connections.*` and `today.setDeviceCalendarContext` over the shared Convex
// client. Every call carries the session only (never a room id). A refusal is rethrown as one sentence plus the server's
// code, never with `cause`: a transport error can quote what was sent, and what was sent may be a key.
import type { ConvexReactClient } from "convex/react";
import { api } from "../convexApi";
import { TOOL_CHANGED_SENTENCE } from "./copy";
import {
  ConnectionError,
  type ConnectionView,
  type ConnectionsBackend,
  type ConnectionsOverview,
  type ToolCallView,
} from "./types";

type Client = Pick<ConvexReactClient, "query" | "mutation" | "action">;

function readData(err: unknown): { message: string | null; code: string | null } {
  if (err && typeof err === "object" && "data" in err) {
    const data = (err as { data?: unknown }).data;
    if (data && typeof data === "object") {
      const d = data as { message?: unknown; code?: unknown };
      return { message: typeof d.message === "string" ? d.message : null, code: typeof d.code === "string" ? d.code : null };
    }
  }
  return { message: null, code: null };
}

/** Only the server's structured message (or a fixed sentence) ever reaches the screen. */
export function connectionError(err: unknown, fallback: string): ConnectionError {
  const { message, code } = readData(err);
  return new ConnectionError(message ?? fallback, code);
}

async function guard<T>(p: () => Promise<T>, fallback: string): Promise<T> {
  try {
    return await p();
  } catch (err) {
    throw connectionError(err, fallback);
  }
}

export function createLiveConnections(client: Client, sessionToken: string): ConnectionsBackend {
  return {
    mode: "live",
    list: () =>
      guard(async () => {
        const r = await client.query(api.connections.list, { sessionToken });
        const out: ConnectionsOverview = {
          keyConfigured: r.keyConfigured,
          statusNote: r.statusNote,
          agentsCanUseConnections: r.agentsCanUseConnections,
          maxConnectors: r.maxConnectors,
          presets: r.presets.map((p) => ({ ...p, scopes: [...p.scopes], authorizeParams: p.authorizeParams.map((x) => ({ ...x })) })),
          connectors: r.connectors.map(
            (c): ConnectionView => ({
              id: c.id,
              name: c.name,
              url: c.url,
              authKind: c.authKind,
              mode: c.mode,
              status: c.status,
              lastError: c.lastError,
              lastUsedAt: c.lastUsedAt,
              createdAt: c.createdAt,
              tools: c.tools.map((t) => ({
                name: t.name,
                description: t.description,
                effectiveKind: t.effectiveKind,
                annotatedKind: t.annotatedKind,
                overridden: t.overridden,
                trusted: t.trusted,
                schemaChanged: t.schemaChanged,
                contentHash: t.contentHash,
              })),
            }),
          ),
        };
        return out;
      }, "Couldn't load your connections."),
    listToolCalls: (limit = 20) =>
      guard(async () => {
        const rows = await client.query(api.connections.listToolCalls, { sessionToken, limit });
        // Argument key names are dropped right here: the app keeps none of what was sent.
        return rows.map(
          (r): ToolCallView => ({
            id: r.id,
            ts: r.ts,
            connectorId: r.connectorId,
            connectorName: r.connectorName,
            actor: r.actor,
            tool: r.tool,
            status: r.status,
            actionId: r.actionId,
          }),
        );
      }, "Couldn't load activity."),
    add: (input) =>
      guard(
        () =>
          client.action(api.connections.add, {
            sessionToken,
            name: input.name,
            url: input.url,
            authKind: input.authKind,
            ...(input.bearerToken !== undefined ? { bearerToken: input.bearerToken } : {}),
          }),
        "Couldn't add that connection.",
      ),
    startSignIn: (connectorId, input) =>
      guard(
        () =>
          client.action(api.connections.startOAuth, {
            sessionToken,
            connectorId: connectorId as never,
            ...(input.clientId !== undefined ? { clientId: input.clientId } : {}),
            ...(input.clientSecret !== undefined ? { clientSecret: input.clientSecret } : {}),
            ...(input.scopes ? { scopes: input.scopes } : {}),
            ...(input.authorizeParams ? { authorizeParams: input.authorizeParams } : {}),
            ...(input.confirmCrossOrigin ? { confirmCrossOrigin: true } : {}),
          }),
        "Couldn't start the sign-in.",
      ),
    refreshTools: (connectorId) => guard(() => client.action(api.connections.refreshTools, { sessionToken, connectorId: connectorId as never }), "Couldn't reach the server."),
    setMode: (connectorId, mode) =>
      guard(async () => {
        await client.mutation(api.connections.setMode, { sessionToken, connectorId: connectorId as never, mode });
      }, "Couldn't change that. Try again."),
    setToolMode: (connectorId, tool, mode, expectedHash) =>
      guard(async () => {
        try {
          await client.mutation(api.connections.setToolMode, {
            sessionToken,
            connectorId: connectorId as never,
            tool,
            mode,
            ...(mode === "read" && expectedHash ? { expectedHash } : {}),
          });
        } catch (err) {
          // The server's sentence names the tool (remote text); the screen gets one fixed calm sentence instead.
          if (readData(err).code === "TOOL_CHANGED") throw new ConnectionError(TOOL_CHANGED_SENTENCE, "TOOL_CHANGED");
          throw err;
        }
      }, "Couldn't change that. Try again."),
    trustTools: (connectorId, tools) =>
      guard(async () => {
        const r = await client.mutation(api.connections.trustReadTools, {
          sessionToken,
          connectorId: connectorId as never,
          tools: tools.map((t) => t.name),
          expectedHashes: tools.map((t) => ({ tool: t.name, contentHash: t.contentHash })),
        });
        return { trusted: r.trusted, refused: (r.refused ?? []).map((x) => ({ tool: x.tool, message: x.message })) };
      }, "Couldn't trust those tools. Try again."),
    remove: (connectorId) =>
      guard(async () => {
        await client.mutation(api.connections.remove, { sessionToken, connectorId: connectorId as never });
      }, "Couldn't remove it. Try again."),
    setAgentAccess: (enabled) =>
      guard(async () => {
        await client.mutation(api.connections.setAgentAccess, { sessionToken, enabled });
      }, "Couldn't change that. Try again."),
    setDeviceCalendar: (events) =>
      guard(async () => {
        await client.mutation(api.today.setDeviceCalendarContext, { sessionToken, events });
      }, "Couldn't share your calendar."),
  };
}
