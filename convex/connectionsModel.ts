/**
 * Ownership: Shared DB-side Connections helpers (`convex/connectionsModel.ts`): connector lookups,
 * the stored-state gate used before ANY remote call, pending-card payloads, approval re-checks,
 * and the secret-free `toolCalls` log. No Convex function registrations here.
 */

import {
  AGENT_HANDLES,
  canonicalizeJson,
  MAX_ACTIVE_CONNECTORS,
  MAX_PENDING_CONNECTION_CARDS_PER_ROOM,
  MAX_TOOL_ARGS_CHARS,
  decideConnectorToolUse,
  effectiveToolKind,
  sha256Hex,
  toolArgKeys,
  toolTrustState,
  validateToolArgs,
  type AgentHandle,
  type ToolKind,
} from "@parley/core";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { connectionsKeyConfigured } from "./connectionsCrypto";
import {
  getActionMembershipDenial,
  getGlobalSettings,
  getParticipantByHandle,
  insertPendingAction,
  isRoomEffectivelyPaused,
  isRoomMember,
  MAIN_ROOM_SLUG,
} from "./room";

export type ToolCallActor = Doc<"toolCalls">["actor"];
export type GateRequest = "read_only" | "auto" | "propose";

/** Plaintext shape of `connectorSecrets.ciphertext` (only ever held inside actions). */
export type ConnectorSecretBlob = {
  bearerToken?: string;
  oauth?: {
    clientId: string;
    clientSecret: string | null;
    tokenEndpoint: string;
    resource: string;
    accessToken: string;
    refreshToken: string | null;
    expiresAt: number | null;
  };
};

export type McpActionPayload = {
  connectorId: string;
  connectorName: string;
  tool: string;
  args: Record<string, unknown>;
};

export function actorFromHandle(handle: "host" | "owner" | AgentHandle): ToolCallActor {
  if (handle === "host" || handle === "owner") return handle;
  return `agent:${handle}` as ToolCallActor;
}

export function proposerFromActor(actor: ToolCallActor): Doc<"actions">["proposedBy"] {
  if (actor === "host" || actor === "owner") return actor;
  return actor.slice("agent:".length) as AgentHandle;
}

function isAgentHandle(handle: string): handle is AgentHandle {
  return (AGENT_HANDLES as readonly string[]).includes(handle);
}

export async function agentsCanUseConnections(ctx: QueryCtx): Promise<boolean> {
  const settings = await getGlobalSettings(ctx);
  return settings?.agentsCanUseConnections === true;
}

export async function listLiveConnectors(ctx: QueryCtx): Promise<Doc<"connectors">[]> {
  const out: Doc<"connectors">[] = [];
  for (const status of ["active", "needs_auth", "error"] as const) {
    const rows = await ctx.db
      .query("connectors")
      .withIndex("by_status", (q) => q.eq("status", status))
      .take(MAX_ACTIVE_CONNECTORS + 5);
    out.push(...rows);
  }
  return out.sort((a, b) => a.createdAt - b.createdAt);
}

export async function getConnectorByRawId(
  ctx: QueryCtx,
  rawId: string,
): Promise<Doc<"connectors"> | null> {
  const id = ctx.db.normalizeId("connectors", rawId);
  if (!id) return null;
  return await ctx.db.get("connectors", id);
}

/** Upper bound on stored tool rows per connector (64 live + soft-deleted rows with owner decisions). */
export const MAX_STORED_TOOL_ROWS = 160;

/** Every stored row, soft-deleted ones included (catalog refresh only). */
export async function listAllConnectorTools(
  ctx: QueryCtx,
  connectorId: Id<"connectors">,
): Promise<Doc<"connectorTools">[]> {
  return await ctx.db
    .query("connectorTools")
    .withIndex("by_connectorId_and_name", (q) => q.eq("connectorId", connectorId))
    .take(MAX_STORED_TOOL_ROWS + 40);
}

/** Tools the server currently offers (soft-deleted rows excluded). */
export async function listConnectorTools(
  ctx: QueryCtx,
  connectorId: Id<"connectors">,
): Promise<Doc<"connectorTools">[]> {
  return (await listAllConnectorTools(ctx, connectorId)).filter((r) => r.removedAt === undefined);
}

export async function getConnectorTool(
  ctx: QueryCtx,
  connectorId: Id<"connectors">,
  name: string,
): Promise<Doc<"connectorTools"> | null> {
  const row = await ctx.db
    .query("connectorTools")
    .withIndex("by_connectorId_and_name", (q) => q.eq("connectorId", connectorId).eq("name", name))
    .unique();
  return row && row.removedAt === undefined ? row : null;
}

export function toolKindOf(row: Doc<"connectorTools">): ToolKind {
  return effectiveToolKind(row.annotatedKind, row.override);
}

export function toolTrustOf(row: Doc<"connectorTools">) {
  return toolTrustState(row);
}

/** Recomputes `connectors.readTools` / `writeTools` from the tool rows. */
export async function syncConnectorToolLists(
  ctx: MutationCtx,
  connectorId: Id<"connectors">,
): Promise<void> {
  const rows = await listConnectorTools(ctx, connectorId);
  const readTools: string[] = [];
  const writeTools: string[] = [];
  for (const r of rows) (toolKindOf(r) === "read" ? readTools : writeTools).push(r.name);
  await ctx.db.patch("connectors", connectorId, {
    readTools: readTools.sort(),
    writeTools: writeTools.sort(),
    updatedAt: Date.now(),
  });
}

/**
 * When a pending `mcp_tool_call` card is approved, dismissed or expires, moves its original
 * `pending_tap` activity row to the matching status (the run, if any, gets its own row).
 */
export async function settlePendingToolCallRow(
  ctx: MutationCtx,
  actionId: Id<"actions">,
  status: "approved" | "dismissed" | "expired",
): Promise<void> {
  const rows = await ctx.db
    .query("toolCalls")
    .withIndex("by_actionId", (q) => q.eq("actionId", actionId))
    .take(10);
  for (const r of rows) {
    if (r.status === "pending_tap") await ctx.db.patch("toolCalls", r._id, { status });
  }
}

/**
 * Audit #23: dismisses pending connection cards that can no longer be honoured (the proposing
 * agent lost its last token, or the connection was removed), so they stop being approvable and
 * stop holding one of the room's card slots. Returns how many were dismissed.
 */
export async function withdrawPendingConnectionCards(
  ctx: MutationCtx,
  match: (action: Doc<"actions">, payload: McpActionPayload | null) => boolean,
  now: number,
): Promise<number> {
  const pending = await ctx.db
    .query("actions")
    .withIndex("by_status_and_createdAt", (q) => q.eq("status", "pending"))
    .order("desc")
    .take(200);
  let withdrawn = 0;
  for (const a of pending) {
    if (a.type !== "mcp_tool_call") continue;
    if (!match(a, parseMcpActionPayload(a.payload))) continue;
    await ctx.db.patch("actions", a._id, { status: "dismissed", resolvedAt: now });
    await settlePendingToolCallRow(ctx, a._id, "dismissed");
    withdrawn += 1;
  }
  return withdrawn;
}

export async function logToolCall(
  ctx: MutationCtx,
  row: Omit<Doc<"toolCalls">, "_id" | "_creationTime">,
): Promise<Id<"toolCalls">> {
  return await ctx.db.insert("toolCalls", row);
}

export function parseMcpActionPayload(payload: string): McpActionPayload | null {
  try {
    const p = JSON.parse(payload) as Partial<McpActionPayload>;
    if (
      typeof p.connectorId === "string" &&
      typeof p.connectorName === "string" &&
      typeof p.tool === "string" &&
      p.args &&
      typeof p.args === "object" &&
      !Array.isArray(p.args)
    ) {
      return p as McpActionPayload;
    }
  } catch {
    /* fall through */
  }
  return null;
}

function actorRoomDenial(room: Doc<"rooms">, actor: ToolCallActor): string | null {
  if (room.archivedAt !== undefined) return "Room is archived";
  if (actor === "owner") return null;
  const handle = actor === "host" ? "host" : actor.slice("agent:".length);
  if (handle !== "host" && !isAgentHandle(handle)) return "Unknown participant";
  // Audit #20: Host reads connections only in the main room.
  if (actor === "host" && room.slug !== MAIN_ROOM_SLUG) return "Host uses connections only in the main room.";
  return isRoomMember(room, handle as "host" | AgentHandle)
    ? null
    : actor === "host"
      ? "Host is not a member of this room"
      : `@${handle} is not a member of this room`;
}

export type GateResult =
  | {
      decision: "run";
      toolCallId: Id<"toolCalls">;
      connectorId: Id<"connectors">;
      connectorName: string;
    }
  | { decision: "pending"; actionId: Id<"actions"> }
  | { decision: "denied"; reason: string };

/**
 * The single stored-state gate in front of every Host / agent connection call. Decides
 * run / pending card / denied BEFORE anything touches the network, and logs the outcome.
 */
export async function gateConnectionCall(
  ctx: MutationCtx,
  input: {
    connectorId: string;
    tool: string;
    argsJson: string;
    requested: GateRequest;
    actor: ToolCallActor;
    roomId?: Id<"rooms">;
    runId?: string;
    messageId?: Id<"messages">;
  },
): Promise<GateResult> {
  const now = Date.now();
  if (!connectionsKeyConfigured()) {
    return { decision: "denied", reason: "Connections are off until CONNECTIONS_ENCRYPTION_KEY is set." };
  }
  const connector = await getConnectorByRawId(ctx, input.connectorId);
  if (!connector || connector.status === "removed") {
    return { decision: "denied", reason: "Connection not found." };
  }

  let parsedArgs: Record<string, unknown> = {};
  let argsOk = input.argsJson.length <= MAX_TOOL_ARGS_CHARS;
  if (argsOk) {
    try {
      const v: unknown = JSON.parse(input.argsJson);
      if (v && typeof v === "object" && !Array.isArray(v)) parsedArgs = v as Record<string, unknown>;
      else argsOk = false;
    } catch {
      argsOk = false;
    }
  }

  const base = {
    ts: now,
    connectorId: connector._id,
    actor: input.actor,
    tool: input.tool.slice(0, 128),
    mode: connector.mode,
    durationMs: 0,
    // Keys are logged only once they pass validation (hidden characters never reach the log).
    argKeys: argsOk && validateToolArgs(parsedArgs) === null ? toolArgKeys(parsedArgs) : [],
    ...(input.runId !== undefined ? { runId: input.runId } : {}),
    ...(input.roomId !== undefined ? { roomId: input.roomId } : {}),
  };
  const deny = async (reason: string): Promise<GateResult> => {
    await logToolCall(ctx, { ...base, status: "denied" });
    return { decision: "denied", reason };
  };

  if (input.actor.startsWith("agent:") && !(await agentsCanUseConnections(ctx))) {
    // Not logged (review #12): the setting is off, so this is noise an agent could repeat freely.
    return { decision: "denied", reason: "Agents can't use connections (the owner hasn't turned this on)." };
  }
  if (connector.status !== "active") return await deny("This connection isn't ready yet.");
  if (!argsOk) return await deny(`Tool arguments must be a JSON object under ${MAX_TOOL_ARGS_CHARS} characters.`);
  // Review #7: nothing hidden in what a card shows or a call sends.
  const argsProblem = validateToolArgs(parsedArgs);
  if (argsProblem) return await deny(argsProblem);

  let room: Doc<"rooms"> | null = null;
  if (input.roomId !== undefined) {
    room = await ctx.db.get("rooms", input.roomId);
    if (!room) return await deny("Room not found.");
    const denial = actorRoomDenial(room, input.actor);
    if (denial) return await deny(denial);
  } else if (input.actor !== "owner") {
    return await deny("A room is required.");
  }

  const toolRow = await getConnectorTool(ctx, connector._id, input.tool);
  if (!toolRow) return await deny("Unknown tool for this connection.");

  const trust = toolTrustOf(toolRow);
  const decision = decideConnectorToolUse({
    mode: connector.mode,
    kind: trust.effectiveKind,
    trusted: trust.trusted,
    requested: input.requested,
  });
  if (decision.decision === "denied") return await deny(decision.reason);

  if (decision.decision === "pending") {
    if (!room) return await deny("A room is required.");
    // Review #13: indexed by type, so other pending cards can't hide connection cards from the cap.
    const pending = await ctx.db
      .query("actions")
      .withIndex("by_roomId_and_type_and_status", (q) =>
        q.eq("roomId", room._id).eq("type", "mcp_tool_call").eq("status", "pending"),
      )
      .order("desc") // newest first: open cards are the newest; old expired ones sort last
      .take(100);
    const live = pending.filter((a) => a.expiresAt === undefined || a.expiresAt > now);
    const payload: McpActionPayload = {
      connectorId: connector._id,
      connectorName: connector.name,
      tool: toolRow.name,
      // Canonical (sorted keys) so the stored, hashed, and displayed payload are one text.
      args: canonicalizeJson(parsedArgs) as Record<string, unknown>,
    };
    const payloadJson = JSON.stringify(payload);
    // Audit #15: a retried proposal (same proposer, same canonical payload) gets the open card back
    // instead of a second one that would run the write twice when both are approved.
    const payloadHash = await sha256Hex(payloadJson);
    const proposer = proposerFromActor(input.actor);
    const same = live.find((a) => a.payloadHash === payloadHash && a.proposedBy === proposer);
    if (same) {
      await logToolCall(ctx, { ...base, status: "pending_tap", actionId: same._id });
      return { decision: "pending", actionId: same._id };
    }
    if (live.length >= MAX_PENDING_CONNECTION_CARDS_PER_ROOM) {
      return await deny(`There are already ${MAX_PENDING_CONNECTION_CARDS_PER_ROOM} connection cards waiting for the owner.`);
    }
    const actionId = await insertPendingAction(ctx, {
      roomId: room._id,
      type: "mcp_tool_call",
      payload: payloadJson,
      proposedBy: proposerFromActor(input.actor),
      ...(input.messageId !== undefined ? { messageId: input.messageId } : {}),
      now,
    });
    await logToolCall(ctx, { ...base, status: "pending_tap", actionId });
    return { decision: "pending", actionId };
  }

  // Placeholder row (patched by finishToolCall); stays "error" if the action dies mid-call.
  const toolCallId = await logToolCall(ctx, { ...base, status: "error" });
  return {
    decision: "run",
    toolCallId,
    connectorId: connector._id,
    connectorName: connector.name,
  };
}

/**
 * Approval-time re-check for an `mcp_tool_call` card: key present, connector active and still in
 * `ask` mode, tool still known, proposer still a room member, and (agent proposals) the
 * "Agents can use connections" setting still on. Returns a refusal reason or null.
 */
export async function getMcpActionDenial(
  ctx: QueryCtx,
  room: Doc<"rooms">,
  action: Doc<"actions">,
): Promise<string | null> {
  const payload = parseMcpActionPayload(action.payload);
  if (!payload) return "This connection card is malformed.";
  // Cards stored before argument validation existed are re-checked here (review #7).
  const argsProblem = validateToolArgs(payload.args);
  if (argsProblem) return argsProblem;
  if (!connectionsKeyConfigured()) return "Connections are off until CONNECTIONS_ENCRYPTION_KEY is set.";
  const connector = await getConnectorByRawId(ctx, payload.connectorId);
  if (!connector || connector.status !== "active") return "That connection is no longer available.";
  if (connector.mode !== "ask") return "That connection is no longer set to Ask before acting.";
  const toolRow = await getConnectorTool(ctx, connector._id, payload.tool);
  if (!toolRow) return "That tool is no longer offered by the connection.";
  if (room.archivedAt !== undefined) return "Room is archived";
  // Review #18: the owner's pauses hold at the tap (and at claim time) too.
  if (await isRoomEffectivelyPaused(ctx, room)) return "Room is paused by the owner.";
  const membership = getActionMembershipDenial(room, action);
  if (membership) return membership;
  if (isAgentHandle(action.proposedBy)) {
    if (!isRoomMember(room, action.proposedBy)) return `@${action.proposedBy} is not a member of this room`;
    if (!(await agentsCanUseConnections(ctx))) return "Agents can't use connections right now.";
  }
  if (action.proposedBy !== "owner" && (await getParticipantByHandle(ctx, action.proposedBy))?.paused) {
    return action.proposedBy === "host" ? "Host is paused by the owner." : `@${action.proposedBy} is paused by the owner.`;
  }
  return null;
}
