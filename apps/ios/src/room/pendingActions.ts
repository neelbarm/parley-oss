// Ownership: Reads a proposed card's payload (untrusted JSON) into what the card may offer. Anything unexpected is
// dismiss-only. A connection card may run only when what it shows is exactly what is hashed and sent.
import { agentHandleSchema, type AgentHandle } from "@parley/core";
import { z } from "zod";
import type { PendingActionView } from "../data/types";

export type PendingCardModel =
  | { kind: "ping"; target: AgentHandle; reason: string | null; askId: string | null }
  | { kind: "ask"; question: string }
  | { kind: "post"; text: string }
  | { kind: "tool"; connectorName: string; tool: string }
  | { kind: "unsupported" };

// Two ping shapes: Host's `{target, reason?}` and an Ask's `{askId, target, question, …}`.
const pingSchema = z.object({ target: agentHandleSchema, reason: z.string().max(400).optional(), askId: z.string().optional() }).passthrough();
const askSchema = z.object({ question: z.string().min(1).max(20_000) }).passthrough();
const postSchema = z.object({ text: z.string().min(1).max(20_000) }).passthrough();
// A connection card: `{connectorId, connectorName, tool, args}` (args a plain object), as the server stores it.
const toolSchema = z
  .object({
    connectorId: z.string().min(1),
    connectorName: z.string().min(1).max(200),
    tool: z.string().min(1).max(200),
    args: z.record(z.string(), z.unknown()),
  })
  .passthrough();

function json(payload: string): unknown {
  try {
    return JSON.parse(payload);
  } catch {
    return null;
  }
}

export function describePendingAction(action: Pick<PendingActionView, "type" | "payload">): PendingCardModel {
  const data = json(action.payload);
  switch (action.type) {
    case "ping_agent": {
      const p = pingSchema.safeParse(data);
      return p.success ? { kind: "ping", target: p.data.target, reason: p.data.reason ?? null, askId: p.data.askId ?? null } : { kind: "unsupported" };
    }
    case "ask_everyone": {
      const p = askSchema.safeParse(data);
      return p.success ? { kind: "ask", question: p.data.question } : { kind: "unsupported" };
    }
    case "post_as_owner": {
      const p = postSchema.safeParse(data);
      return p.success ? { kind: "post", text: p.data.text } : { kind: "unsupported" };
    }
    case "mcp_tool_call": {
      const p = toolSchema.safeParse(data);
      return p.success ? { kind: "tool", connectorName: p.data.connectorName, tool: p.data.tool } : { kind: "unsupported" };
    }
    default:
      return { kind: "unsupported" };
  }
}

/** The server's rendering of a payload (`renderActionPayload` in convex/admin.ts). */
export function prettyPayload(payload: string): string | null {
  const data = json(payload);
  return data === null ? null : JSON.stringify(data, null, 2);
}

/**
 * Anything that could draw nothing or reorder what the owner reads: every format (Cf) and private-use (Co) character, tag
 * characters, variation selectors, Hangul and combining fillers, line and paragraph separators, the unassigned U+2065,
 * and every control character except a newline. At least as strict as core's `validateToolArgs`, on purpose: this gates
 * what the owner is asked to approve.
 */
// eslint-disable-next-line no-misleading-character-class -- deliberately matches combining fillers and selectors
const HIDDEN_CHARS_RE = /[\p{Cf}\p{Co}\u00AD\u034F\u061C\u115F\u1160\u180E\u200B-\u200F\u2028-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]|[^\P{Cc}\n]/u;

export function hasHiddenChars(text: string): boolean {
  return HIDDEN_CHARS_RE.test(text);
}

export type ToolCardView = { shown: string; runnable: boolean; problem: string | null };

/**
 * What a connection card shows, and whether it may run. The card shows `argsDisplay`, but approval hashes `payload`, so
 * the two must be the same thing: the shown text has to equal the payload rendered here and carry no hidden characters.
 */
export function toolCardView(action: Pick<PendingActionView, "payload" | "argsDisplay">): ToolCardView {
  const mine = prettyPayload(action.payload);
  if (mine === null) return { shown: action.payload, runnable: false, problem: "Parley can't read this request, so it won't run it." };
  const shown = action.argsDisplay ?? mine;
  if (shown !== mine) return { shown: mine, runnable: false, problem: "What this card shows doesn't match what would run, so Parley won't run it." };
  if (hasHiddenChars(shown)) return { shown, runnable: false, problem: "This request has hidden characters, so Parley won't run it." };
  return { shown, runnable: true, problem: null };
}

/** The owner's own Ask creates one ping per target; those live on the roll-call seats, not as cards. */
export function isAskPing(action: Pick<PendingActionView, "type" | "payload" | "proposedBy">): boolean {
  if (action.proposedBy !== "owner" || action.type !== "ping_agent") return false;
  const m = describePendingAction(action);
  return m.kind === "ping" && m.askId !== null;
}

const VERBS: [RegExp, string, string][] = [
  [/^(append|add|create|insert|new|write|save)$/, "add", "to"],
  [/^(delete|remove|trash|clear)$/, "remove", "from"],
  [/^(update|edit|set|modify|rename|move)$/, "change", "in"],
  [/^(send|post|reply|share)$/, "send", "with"],
  [/^(get|read|list|search|find|fetch|lookup|show)$/, "look up", "in"],
];

/** "a note", "an event": the noun of a tool name with its article ("list_events" gives "events"). */
function nounPhrase(words: string[]): string {
  if (words.length === 0) return "";
  const last = words[words.length - 1]!;
  const single = last.length > 3 && last.endsWith("s") && !last.endsWith("ss") ? last.slice(0, -1) : last;
  const head = [...words.slice(0, -1), single].join(" ");
  return `${/^[aeiou]/i.test(head) ? "an" : "a"} ${head}`;
}

/**
 * The plain sentence for a tool call, never the tool's own name: "add a note to Notes" for `append_note` on Notes. A tool whose
 * name says no verb we know reads "use Notes". The identifier itself shows once, in Details, in mono.
 */
export function humanToolAction(tool: string, connector: string): string {
  const words = tool.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const verb = VERBS.find(([re]) => words[0] !== undefined && re.test(words[0]));
  if (!verb) return `use ${connector}`;
  // More than a known verb and one noun, or a second verb ("read_and_delete_messages"), can't be read safely from the name alone.
  if (words.length > 2 || words.slice(1).some((w) => VERBS.some(([re]) => re.test(w)))) return `use a ${connector} action`;
  const noun = nounPhrase(words.slice(1));
  return noun ? `${verb[1]} ${noun} ${verb[2]} ${connector}` : `${verb[1]} ${verb[2] === "to" ? "something to" : "in"} ${connector}`;
}

/** "Duet wants to add a note to Notes." */
export function toolCallSentence(proposer: string, tool: string, connector: string): string {
  return `${proposer} wants to ${humanToolAction(tool, connector)}`;
}
