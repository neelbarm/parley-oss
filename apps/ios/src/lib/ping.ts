// Ownership: Ping — opens Messages (sms:) pre-filled with core's fixed line; the owner presses send personally.
import { buildPingLink, type AgentHandle } from "@parley/core";
import { Linking } from "react-native";

export async function openPing(handle: AgentHandle, smsNumber?: string): Promise<boolean> {
  const link = buildPingLink({ channel: "sms", handle, ...(smsNumber ? { smsNumber } : {}) });
  try {
    await Linking.openURL(link.url);
    return true;
  } catch {
    return false;
  }
}

/** Opens the agent's own app or web page (https only, validated by core). */
export async function openAgentApp(handle: AgentHandle, appUrl?: string): Promise<boolean> {
  const link = buildPingLink({ channel: "app", handle, ...(appUrl ? { appUrl } : {}) });
  try {
    await Linking.openURL(link.url);
    return true;
  } catch {
    return false;
  }
}
