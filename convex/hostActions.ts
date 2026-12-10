"use node";
/**
 * Ownership: Node-runtime Anthropic Messages API adapter and Host action entrypoints (`convex/hostActions.ts`).
 * Reads `ANTHROPIC_API_KEY` from Convex env (never printed, logged, or returned) and delegates
 * execution to `runHostTurn`.
 */

import Anthropic from "@anthropic-ai/sdk";
import type {
  Message,
  MessageParam,
  Tool,
} from "@anthropic-ai/sdk/resources/messages/messages";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { env, internalAction } from "./_generated/server";
import {
  createDryMockHostLlmClient,
  runHostTurn,
  type HostLlmClient,
  type HostLlmResponse,
} from "./hostEngine";
import { makeKindValidator } from "./schema";
import { COPY, getTodayBriefCronSlot } from "./validation";

export const ANTHROPIC_CLIENT_DEFAULTS = {
  timeout: 90_000,
  maxRetries: 1,
} as const;

function readAnthropicApiKey(): string | null {
  const raw = (env as { ANTHROPIC_API_KEY?: string }).ANTHROPIC_API_KEY;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Maps an Anthropic Message to HostLlmResponse, preserving thinking & redacted_thinking blocks verbatim. */
export function mapAnthropicMessageToHostResponse(
  finalMsg: Pick<Message, "content" | "stop_reason" | "usage">,
): HostLlmResponse {
  const content: HostLlmResponse["content"] = [];
  for (const block of finalMsg.content) {
    if (block.type === "text") {
      content.push({ type: "text", text: block.text });
    } else if (block.type === "thinking") {
      content.push({
        type: "thinking",
        thinking: block.thinking,
        signature: block.signature,
      });
    } else if (block.type === "redacted_thinking") {
      content.push({
        type: "redacted_thinking",
        data: block.data,
      });
    } else if (block.type === "tool_use") {
      content.push({
        type: "tool_use",
        id: block.id,
        name: block.name,
        input: (block.input ?? {}) as Record<string, unknown>,
      });
    }
  }

  return {
    content,
    stopReason: finalMsg.stop_reason,
    usage: {
      inputTokens: finalMsg.usage.input_tokens,
      outputTokens: finalMsg.usage.output_tokens,
    },
  };
}

function createAnthropicHostLlmClient(apiKey: string): HostLlmClient {
  const client = new Anthropic({
    apiKey,
    timeout: ANTHROPIC_CLIENT_DEFAULTS.timeout,
    maxRetries: ANTHROPIC_CLIENT_DEFAULTS.maxRetries,
  });
  return {
    async streamMessage({ model, maxTokens, system, messages, tools, onTextDelta }) {
      const sdkMessages: MessageParam[] = messages.map((m) => ({
        role: m.role,
        content: m.content as MessageParam["content"],
      }));
      const sdkTools: Tool[] = tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.input_schema as Tool.InputSchema,
      }));

      const stream = client.messages.stream({
        model,
        max_tokens: maxTokens,
        system,
        messages: sdkMessages,
        tools: sdkTools,
      });

      const pendingCallbacks: Array<Promise<void>> = [];
      stream.on("text", (textDelta) => {
        const res = onTextDelta(textDelta);
        if (res && typeof (res as Promise<void>).then === "function") {
          pendingCallbacks.push(res as Promise<void>);
        }
      });

      const finalMsg = await stream.finalMessage();
      await Promise.all(pendingCallbacks);
      return mapAnthropicMessageToHostResponse(finalMsg);
    },
  };
}

/** Runs a Host turn (reply, make, today brief, or compare) with streaming and budget caps. */
export const runHost = internalAction({
  args: {
    roomId: v.id("rooms"),
    runId: v.string(),
    messageId: v.id("messages"),
    feature: v.union(
      v.literal("reply"),
      v.literal("make"),
      v.literal("today"),
      v.literal("compare"),
      v.literal("pull_due"),
    ),
    triggerMessageId: v.optional(v.id("messages")),
    makeKind: v.optional(makeKindValidator),
    sourceMessageIds: v.optional(v.array(v.id("messages"))),
    instructions: v.optional(v.string()),
    askId: v.optional(v.id("asks")),
    dryRun: v.optional(v.boolean()),
  },
  returns: v.object({
    status: v.union(v.literal("done"), v.literal("resting"), v.literal("denied")),
    reason: v.optional(v.string()),
    loops: v.number(),
    artifactId: v.optional(v.id("artifacts")),
    artifactVersion: v.optional(v.number()),
  }),
  handler: async (ctx, args) => {
    try {
      if (args.dryRun) {
        return await runHostTurn(
          ctx,
          args,
          createDryMockHostLlmClient(args.feature),
        );
      }

      const apiKey = readAnthropicApiKey();
      if (!apiKey) {
        await ctx.runMutation(internal.host.markHostResting, {
          roomId: args.roomId,
          messageId: args.messageId,
          text: COPY.status.hostMissingKey,
        });
        return {
          status: "resting" as const,
          reason: "missing_key",
          loops: 0,
        };
      }

      return await runHostTurn(ctx, args, createAnthropicHostLlmClient(apiKey));
    } catch {
      await ctx.runMutation(internal.host.markHostResting, {
        roomId: args.roomId,
        messageId: args.messageId,
        text: "Host ran into a snag and paused. Try again in a moment.",
      });
      return {
        status: "resting" as const,
        reason: "error",
        loops: 0,
      };
    }
  },
});

/** Scheduled Today brief cron handler (06:00 and 22:00 America/New_York, DST-aware). */
export const runTodayCron = internalAction({
  args: {
    nowMs: v.optional(v.number()),
    dryRun: v.optional(v.boolean()),
  },
  returns: v.object({
    ran: v.boolean(),
    reason: v.optional(v.string()),
    slotKey: v.optional(v.string()),
  }),
  handler: async (ctx, args): Promise<{
    ran: boolean;
    reason?: string;
    slotKey?: string;
  }> => {
    const now = args.nowMs ?? Date.now();
    const slotKey = getTodayBriefCronSlot(now);
    if (!slotKey) {
      return { ran: false, reason: "outside_ny_schedule" };
    }

    // B5: the owner can switch the old brief off once Today runs on the keeper's rundown.
    if (await ctx.runQuery(internal.host.isTodayBriefCronOff, {})) {
      return { ran: false, reason: "disabled_by_owner", slotKey };
    }

    // Check API key presence BEFORE claiming a cron slot or posting any message.
    const apiKey = args.dryRun ? "dry-run" : readAnthropicApiKey();
    if (!apiKey) {
      return { ran: false, reason: "missing_key", slotKey };
    }

    // Check hostEndsAt, Maker setting, pause state, and daily cap BEFORE claiming slot or posting.
    const eligibility: { eligible: boolean; reason?: string } =
      await ctx.runQuery(internal.host.checkTodayCronEligibility, {
        slotKey,
        nowMs: now,
      });
    if (!eligibility.eligible) {
      return {
        ran: false,
        reason: eligibility.reason ?? "ineligible",
        slotKey,
      };
    }

    const claimed: boolean = await ctx.runMutation(
      internal.host.claimTodayCronSlot,
      { slotKey, nowMs: now },
    );
    if (!claimed) {
      return { ran: false, reason: "already_ran_for_slot", slotKey };
    }

    const runId = `cron-today-${slotKey}`;
    const prep: {
      roomId: Id<"rooms">;
      messageId: Id<"messages">;
      seq: number;
    } = await ctx.runMutation(internal.host.prepareScheduledHostRun, {
      feature: "today",
      runId,
    });

    try {
      const client = args.dryRun
        ? createDryMockHostLlmClient("today")
        : createAnthropicHostLlmClient(apiKey);
      const outcome = await runHostTurn(
        ctx,
        {
          roomId: prep.roomId,
          runId,
          messageId: prep.messageId,
          feature: "today",
          nowMs: now,
          ...(args.dryRun ? { dryRun: true } : {}),
        },
        client,
      );
      return {
        ran: outcome.status === "done",
        ...(outcome.reason ? { reason: outcome.reason } : {}),
        slotKey,
      };
    } catch {
      await ctx.runMutation(internal.host.markHostResting, {
        roomId: prep.roomId,
        messageId: prep.messageId,
        text: "Host ran into a snag and paused. Try again in a moment.",
      });
      return { ran: false, reason: "error", slotKey };
    }
  },
});

/** End-to-end dry-mode smoke action for live deployed backend verification (zero API calls). */
export const smokeDryRun = internalAction({
  args: {
    roomId: v.optional(v.id("rooms")),
    feature: v.optional(
      v.union(
        v.literal("reply"),
        v.literal("make"),
        v.literal("today"),
        v.literal("compare"),
      ),
    ),
  },
  returns: v.object({
    roomId: v.id("rooms"),
    messageId: v.id("messages"),
    status: v.union(v.literal("done"), v.literal("resting"), v.literal("denied")),
    loops: v.number(),
    artifactId: v.optional(v.id("artifacts")),
    artifactVersion: v.optional(v.number()),
  }),
  handler: async (ctx, args): Promise<{
    roomId: Id<"rooms">;
    messageId: Id<"messages">;
    status: "done" | "resting" | "denied";
    loops: number;
    artifactId?: Id<"artifacts">;
    artifactVersion?: number;
  }> => {
    const feature = args.feature ?? "today";
    const runId = `dry-smoke-${Date.now()}`;
    const prep: {
      roomId: Id<"rooms">;
      messageId: Id<"messages">;
      seq: number;
    } = await ctx.runMutation(internal.host.prepareScheduledHostRun, {
      roomId: args.roomId,
      feature,
      runId,
    });
    const outcome = await runHostTurn(
      ctx,
      {
        roomId: prep.roomId,
        runId,
        messageId: prep.messageId,
        feature,
        // Bug B: never touches the real spend ledger.
        dryRun: true,
      },
      createDryMockHostLlmClient(feature),
    );
    return {
      roomId: prep.roomId,
      messageId: prep.messageId,
      status: outcome.status,
      loops: outcome.loops,
      ...(outcome.artifactId ? { artifactId: outcome.artifactId } : {}),
      ...(outcome.artifactVersion
        ? { artifactVersion: outcome.artifactVersion }
        : {}),
    };
  },
});
