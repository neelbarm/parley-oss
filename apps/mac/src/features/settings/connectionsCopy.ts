// Ownership: the words for Connections (§9.18): status sentences, activity sentences, kinds. Pure and tested.
// Tool and connection names come from remote servers: plain text only, hidden characters removed.
import { PARTICIPANT_DEFAULTS, PENDING_ACTION_TTL_MS, agentHandleSchema, inspectUntrustedText } from "@parley/core";
import type { ConnectionPreset, ConnectionTool, ConnectionView, ToolCallView } from "../../data/types";
import { formatClock } from "../../ui/time";

export function plainText(text: string): string {
  return inspectUntrustedText(text).displayPlainText;
}

/** Server-labelled look-up tools the owner hasn't confirmed yet (the only ones "Trust these" may send). */
export function untrustedReadTools(c: Pick<ConnectionView, "tools">): ConnectionTool[] {
  return c.tools.filter((t) => t.effectiveKind === "read" && !t.trusted);
}

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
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

/** Errors are one plain sentence; the server's text is shown when it has one. */
export function errorSentence(lastError: string | null): string {
  const text = lastError ? plainText(lastError).trim() : "";
  if (!text) return "Couldn't reach the server.";
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

export function toolKindLabel(kind: ConnectionTool["effectiveKind"]): string {
  return kind === "read" ? "Looks things up" : "Changes things";
}

/** A tool's name as words for the connection page ("list_events" reads "List events"); the raw name stays in the activity log. */
export function toolLabel(name: string): string {
  const words = plainText(name)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_\-.\s]+/g, " ")
    .trim()
    .toLowerCase();
  if (!words) return plainText(name);
  return words.charAt(0).toUpperCase() + words.slice(1);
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

export function actorName(actor: string): string {
  if (actor === "host") return "Host";
  if (actor === "owner") return "You";
  const handle = agentHandleSchema.safeParse(actor.startsWith("agent:") ? actor.slice(6) : "");
  return handle.success ? PARTICIPANT_DEFAULTS[handle.data].displayName : "An agent";
}

const dayFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

function when(ts: number, now: number): string {
  const sameDay = new Date(ts).toDateString() === new Date(now).toDateString();
  return sameDay ? formatClock(ts) : dayFmt.format(ts);
}

/**
 * A "waiting for you" row is only true while its card can still be answered. The server never rewrites the row when the card is
 * approved, dismissed or expires, so it is waiting only if no other loaded row carries the same `actionId` (the approval's row)
 * and it is younger than a card lives.
 */
export function stillWaiting(call: ToolCallView, now: number, all: readonly ToolCallView[]): boolean {
  if (call.status !== "pending_tap") return false;
  if (now - call.ts >= PENDING_ACTION_TTL_MS) return false;
  return !(call.actionId && all.some((o) => o !== call && o.actionId === call.actionId));
}

/**
 * "Host looked up list_events in Google Calendar, 9:14". Never argument values (the app never receives them).
 * Pass the other loaded rows as `all` so a "waiting for you" row that has since been answered reads as past tense.
 */
export function activitySentence(call: ToolCallView, now = Date.now(), withConnection = true, all: readonly ToolCallView[] = []): string {
  const who = actorName(call.actor);
  const tool = plainText(call.tool);
  const where = withConnection ? ` in ${plainText(call.connectorName)}` : "";
  switch (call.status) {
    case "ok":
      if (!call.actionId) return `${who} looked up ${tool}${where}, ${when(call.ts, now)}`;
      // The owner's own tap on a card: the tool is the subject ("append_note ran in Notes after your tap").
      return call.actor === "owner" ? `${tool} ran${where} after your tap, ${when(call.ts, now)}` : `${who} ran ${tool}${where} after your tap, ${when(call.ts, now)}`;
    case "pending_tap":
      return stillWaiting(call, now, all)
        ? `${who} asked to run ${tool}${where}, waiting for you`
        : `${who} asked to run ${tool}${where}, ${when(call.ts, now)}`;
    case "denied":
      return `${who} ${who === "You" ? "weren't" : "wasn't"} allowed to use ${tool}${where}, ${when(call.ts, now)}`;
    case "error":
      return `${tool}${where} didn't work for ${who === "You" ? "you" : who}, ${when(call.ts, now)}`;
  }
}

/** Shown under the Address field before anything is sent. */
export function addressProblem(url: string, check: (u: string) => { ok: boolean }): string | null {
  const trimmed = url.trim();
  if (!trimmed) return null;
  return check(trimmed).ok ? null : "Parley only connects to public https addresses on port 443 or 8443.";
}
