/**
 * Ownership: Ping link builder (`packages/core/src/ping.ts`).
 * Always uses fixed text (`PING_FIXED_TEXT`) and never includes room content.
 */

import { type AgentHandle } from "./constants";
import { COPY, PING_FIXED_TEXT } from "./copy";

export { PING_FIXED_TEXT };

export type PingTarget =
  | {
      channel: "sms";
      handle: AgentHandle;
      smsNumber?: string;
    }
  | {
      channel: "app";
      handle: AgentHandle;
      appUrl?: string;
    };

export type BuiltPingLink = {
  channel: "sms" | "app";
  handle: AgentHandle;
  url: string;
  fixedText: string;
  actionLabel: string;
};

const DEFAULT_AGENT_APP_URLS: Partial<Record<AgentHandle, string>> = {
  duet: "https://claude.ai/",
  dots: "https://chatgpt.com/",
  muse: "https://www.meta.ai/",
  // Instinct is reached by text only: no app URL, so an app-channel ping falls back to Messages.
};

const SAFE_SMS_RECIPIENT = /^[+a-zA-Z0-9._@-]{1,40}$/;

function validateHttpsAppUrl(raw: string): string {
  const parsed = new URL(raw);
  if (parsed.protocol !== "https:") {
    throw new Error("Ping app URL must use https://");
  }
  return parsed.toString();
}

/**
 * Builds a Ping URL using only the fixed prompt string.
 * By construction, accepts no message/room text parameters so room content never leaks.
 */
export function buildPingLink(target: PingTarget): BuiltPingLink {
  if (target.channel === "sms") {
    const encodedBody = encodeURIComponent(PING_FIXED_TEXT);
    const trimmedNumber = target.smsNumber?.trim();
    if (trimmedNumber) {
      if (!SAFE_SMS_RECIPIENT.test(trimmedNumber)) {
        throw new Error("Invalid SMS recipient format");
      }
      return {
        channel: "sms",
        handle: target.handle,
        url: `sms:${trimmedNumber}&body=${encodedBody}`,
        fixedText: PING_FIXED_TEXT,
        actionLabel: COPY.ping.openMessages,
      };
    }
    return {
      channel: "sms",
      handle: target.handle,
      url: `sms:?body=${encodedBody}`,
      fixedText: PING_FIXED_TEXT,
      actionLabel: COPY.ping.openMessages,
    };
  }

  const candidateUrl = target.appUrl ?? DEFAULT_AGENT_APP_URLS[target.handle];
  if (candidateUrl === undefined) return buildPingLink({ channel: "sms", handle: target.handle });
  const safeUrl = validateHttpsAppUrl(candidateUrl);
  return {
    channel: "app",
    handle: target.handle,
    url: safeUrl,
    fixedText: PING_FIXED_TEXT,
    actionLabel: COPY.ping.openApp,
  };
}
