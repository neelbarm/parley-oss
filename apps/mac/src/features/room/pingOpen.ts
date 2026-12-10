// Ownership: the one way Parley pings a ping-only agent — copy the fixed line, open Messages (or ChatGPT for Dots). Never sends.
import { AGENT_SETUP, buildPingLink, type AgentHandle } from "@parley/core";
import { toast } from "sonner";
import { openOrToast } from "../../platform/openLink";

export function pingTarget(handle: AgentHandle) {
  const link = buildPingLink({ channel: "sms", handle });
  // Dots lives in ChatGPT (spec §9.10); every other Ping-mode agent is reached through Messages with the fixed text pre-filled.
  const inChatGpt = handle === "dots" && AGENT_SETUP.dots.openUrl !== null;
  return {
    fixedText: link.fixedText,
    targetApp: inChatGpt ? "ChatGPT" : "Messages",
    openLabel: inChatGpt ? "Open ChatGPT" : link.actionLabel,
    url: inChatGpt ? (AGENT_SETUP.dots.openUrl ?? link.url) : link.url,
  };
}

/** Starts the copy now, inside the tap (WebKit only allows it while the click's user activation lasts). Resolves true when copied. */
export function copyPingText(handle: AgentHandle): Promise<boolean> {
  const write = navigator.clipboard?.writeText(pingTarget(handle).fixedText);
  return write ? write.then(() => true, () => false) : Promise.resolve(false);
}

/** Opens Messages (or ChatGPT). Call it only after the owner's tap, and after any approval has come back. */
export function openPingLink(handle: AgentHandle, copied: Promise<boolean> = Promise.resolve(false)): void {
  void copied.then((ok) => {
    if (ok) toast("Copied. Paste it and send.");
  });
  openOrToast(pingTarget(handle).url);
}

/** Copy the fixed line and open the link, both inside one tap. */
export function openPing(handle: AgentHandle): void {
  openPingLink(handle, copyPingText(handle));
}
