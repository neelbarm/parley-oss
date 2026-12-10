// Ownership: the only URL schemes Parley ever hands to the OS. Agent links are https-only; Ping uses sms:.

export type LinkVerdict = "https" | "insecure-http" | "sms" | "blocked";

export function classifyLink(url: string): LinkVerdict {
  try {
    const { protocol } = new URL(url);
    if (protocol === "https:") return "https";
    if (protocol === "http:") return "insecure-http";
    if (protocol === "sms:") return "sms";
    return "blocked";
  } catch {
    return "blocked";
  }
}

/** True when the link may be opened after confirmation (https only; plain http is refused). */
export function isOpenableAgentLink(url: string): boolean {
  return classifyLink(url) === "https";
}

/** True for anything `openExternal` accepts: https links and `sms:` (Ping, Open Messages). */
export function isOpenableExternal(url: string): boolean {
  const v = classifyLink(url);
  return v === "https" || v === "sms";
}
