// Ownership: The words for Connections (DESIGN-V4 §9.18): status, activity and kind sentences, the address rule, and
// which tools "Trust these" may send. Pure. Tool and connection names come from remote servers: plain text only, hidden
// characters removed, never markdown or links.
import { agentHandleSchema, checkConnectorUrl, inspectUntrustedText, PARTICIPANT_DEFAULTS, PENDING_ACTION_TTL_MS } from "@parley/core";
import { formatShortTime } from "../../lib/format";
import type { ConnectionPreset, ConnectionTool, ConnectionView, ToolCallView } from "./types";

export const ADDRESS_RULE = "Parley only connects to public https addresses on port 443 or 8443.";
export const MAX_REACHED = "Three is the most Parley keeps.";
export const LIST_INTRO = "Host can look things up here. Anything that changes something asks you first.";
export const AGENTS_FINE = "Your agents can look things up through these connections. Changes still need your tap.";
export const CALENDAR_LABEL = "Share today's and tomorrow's events with the Today brief";
export const CALENDAR_FINE = "Read on this device. Titles and times only. Kept for 48 hours.";
export const CALENDAR_DENIED = "Parley can't read your calendar. Allow it in Settings.";
export const CALENDAR_WEB_ONLY = "On the iPhone app only.";
export const TOOL_CHANGED_SENTENCE = "That tool changed since you looked at it, so it wasn't trusted. Look at it again.";
export const ACTIVITY_FAILED = "Couldn't load activity.";

export function plainText(text: string): string {
  return inspectUntrustedText(text).displayPlainText;
}

/** Server-labelled look-up tools the owner hasn't confirmed (these need the owner's review). */
export function untrustedReadTools(c: Pick<ConnectionView, "tools">): ConnectionTool[] {
  return c.tools.filter((t) => t.effectiveKind === "read" && !t.trusted);
}

/** What "Trust these" sends: unconfirmed look-up tools, minus any that changed since the owner trusted them (one at a time, on purpose). */
export function bulkTrustSet(c: Pick<ConnectionView, "tools">): ConnectionTool[] {
  return untrustedReadTools(c).filter((t) => !t.schemaChanged);
}

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** The sentence over the tools: "3 tools say they only look things up. Trust them?" */
export function trustPrompt(n: number): { sentence: string; button: string } {
  return n === 1
    ? { sentence: "1 tool says it only looks things up. Trust it?", button: "Trust it" }
    : { sentence: `${n} tools say they only look things up. Trust them?`, button: "Trust these" };
}

/** Errors are one plain sentence; the server's text is shown when it has one. */
export function errorSentence(lastError: string | null): string {
  const text = lastError ? plainText(lastError).trim() : "";
  if (!text) return "Couldn't reach the server.";
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

/** One sentence per row, in a fixed order: sign-in, error, off, review, then the mode. */
export function connectionStatusSentence(c: Pick<ConnectionView, "status" | "mode" | "tools" | "lastError" | "lastUsedAt">): string {
  if (c.status === "needs_auth") return c.tools.length > 0 || c.lastUsedAt !== null ? "Sign in again." : "Sign in to finish.";
  if (c.status === "error") return errorSentence(c.lastError);
  if (c.mode === "off") return "Off.";
  const review = untrustedReadTools(c).length;
  if (review > 0) return `${count(review, "tool needs", "tools need")} your review.`;
  if (c.mode === "ask") return "Asks before acting.";
  const trusted = c.tools.filter((t) => t.effectiveKind === "read" && t.trusted).length;
  return `Reading. ${count(trusted, "tool", "tools")} trusted.`;
}

export function toolKindLabel(kind: ConnectionTool["effectiveKind"]): string {
  return kind === "read" ? "Looks things up" : "Changes things";
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** The preset a connection was made from, matched by address (Google needs its client ID again to sign in). */
export function presetFor(url: string, presets: readonly ConnectionPreset[]): ConnectionPreset | null {
  return presets.find((p) => url === p.url || url.startsWith(`${p.url}?`)) ?? null;
}

/** Shown under the Address field before anything is sent; covers http, private addresses, credentials and other ports. */
export function addressProblem(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) return null;
  return checkConnectorUrl(trimmed).ok ? null : ADDRESS_RULE;
}

export function actorName(actor: string): string {
  if (actor === "host") return "Host";
  if (actor === "owner") return "You";
  const handle = agentHandleSchema.safeParse(actor.startsWith("agent:") ? actor.slice(6) : "");
  return handle.success ? PARTICIPANT_DEFAULTS[handle.data].displayName : "An agent";
}

/** The short time today (the system's clock, with am/pm where it has one), "Dec 7" before. */
export function when(ts: number, now: number): string {
  const d = new Date(ts);
  if (d.toDateString() === new Date(now).toDateString()) return formatShortTime(ts);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[d.getMonth()]} ${d.getDate()}`;
}

/**
 * The server settles a card's `pending_tap` row when it is answered or expires; until then it is "waiting for you".
 * Older servers didn't, so a row is only waiting while a card could still be open and no other loaded row answers it.
 */
export function stillWaiting(call: ToolCallView, now: number, all: readonly ToolCallView[]): boolean {
  if (call.status !== "pending_tap") return false;
  if (now - call.ts >= PENDING_ACTION_TTL_MS) return false;
  return !(call.actionId && all.some((o) => o !== call && o.actionId === call.actionId));
}

/**
 * "Host looked up list_events in Google Calendar, 9:14". Never argument values (the app never receives them).
 * `withConnection` is off in a connection's own detail.
 */
export function activitySentence(call: ToolCallView, now = Date.now(), withConnection = true, all: readonly ToolCallView[] = []): string {
  const who = actorName(call.actor);
  const you = who === "You";
  const tool = plainText(call.tool);
  const where = withConnection ? ` in ${plainText(call.connectorName)}` : "";
  const at = when(call.ts, now);
  const whose = you ? "your" : `${who}'s`;
  switch (call.status) {
    case "ok":
      if (!call.actionId) return `${who} looked up ${tool}${where}, ${at}`;
      // A run after the owner's tap: the tool is the subject.
      return you ? `${tool} ran${where} after your tap, ${at}` : `${who} ran ${tool}${where} after your tap, ${at}`;
    case "pending_tap":
      return stillWaiting(call, now, all) ? `${who} asked to run ${tool}${where}, waiting for you` : `${who} asked to run ${tool}${where}, ${at}`;
    case "approved":
      return you ? `You said yes to ${tool}${where}, ${at}` : `You let ${who} run ${tool}${where}, ${at}`;
    case "dismissed":
      return `You said not now to ${whose} ${tool}${where}, ${at}`;
    case "expired":
      return `${you ? "Your" : `${who}'s`} request to run ${tool}${where} expired, ${at}`;
    case "denied":
      return `${who} ${you ? "weren't" : "wasn't"} allowed to use ${tool}${where}, ${at}`;
    case "error":
      return `${whose[0]!.toUpperCase()}${whose.slice(1)} ${tool}${where} didn't work, ${at}`;
    default:
      return `${who} used ${tool}${where}, ${at}`;
  }
}
