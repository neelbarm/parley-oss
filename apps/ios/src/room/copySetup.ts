// Ownership: "Copy setup" flow — reuse a fresh unused key, else mint one and revoke superseded unused ones; guard the clipboard.
import {
  buildAgentSetupText,
  canReuseSetup,
  SETUP_REUSE_MS,
  supersededSetupTokenIds,
  type AgentHandle,
} from "@parley/core";
import type { TokenRow } from "../data/types";

type Held = { tokenId: string; text: string; mintedAt: number };
// In memory only (never persisted): the plaintext key must not outlive the app process.
const held = new Map<AgentHandle, Held>();

export function getHeldSetup(handle: AgentHandle): Held | null {
  return held.get(handle) ?? null;
}
export function dropHeldSetup(handle: AgentHandle): void {
  held.delete(handle);
}
export function dropAllHeldSetups(): void {
  held.clear();
}

export type CopySetupDeps = {
  handle: AgentHandle;
  siteUrl: string;
  mintToken: (handle: AgentHandle) => Promise<{ token: string; tokenId: string }>;
  listTokens: (handle: AgentHandle) => Promise<TokenRow[]>;
  revokeToken: (tokenId: string) => Promise<void>;
  copy: (text: string) => Promise<void>;
  now?: () => number;
};

/** Copies a setup for the agent; returns whether an existing fresh key was reused instead of minting another. */
export async function copySetupFlow(deps: CopySetupDeps): Promise<{ text: string; at: number; reused: boolean }> {
  const now = (deps.now ?? Date.now)();
  const current = held.get(deps.handle) ?? null;
  const listed = await deps.listTokens(deps.handle).catch(() => null);

  if (current) {
    const fresh = now - current.mintedAt <= SETUP_REUSE_MS && now >= current.mintedAt;
    // If the key list cannot be fetched, trust the in-memory record while it is inside the reuse window.
    const reusable = listed === null ? fresh : canReuseSetup(current, listed, now);
    if (reusable) {
      await deps.copy(current.text);
      return { text: current.text, at: current.mintedAt, reused: true };
    }
    held.delete(deps.handle);
  }

  const { token, tokenId } = await deps.mintToken(deps.handle);
  const text = buildAgentSetupText({ handle: deps.handle, siteUrl: deps.siteUrl, token });
  held.set(deps.handle, { tokenId, text, mintedAt: now });
  await deps.copy(text);
  // Best effort: older unused keys minted from this iPhone are now superseded.
  if (listed) {
    await Promise.all(supersededSetupTokenIds(listed, tokenId).map((id) => deps.revokeToken(id).catch(() => undefined)));
  }
  return { text, at: now, reused: false };
}

/**
 * Revokes every live key for an agent. Resolves true only when the key list was read and every revoke succeeded, so
 * callers never tell the owner "removed" when nothing happened (offline, or a revoke refused).
 */
export async function revokeAgentKeys(
  handle: AgentHandle,
  deps: Pick<CopySetupDeps, "listTokens" | "revokeToken">,
): Promise<boolean> {
  let listed: TokenRow[];
  try {
    listed = await deps.listTokens(handle);
  } catch {
    return false;
  }
  const results = await Promise.allSettled(listed.filter((tk) => tk.revokedAt === null).map((tk) => deps.revokeToken(tk.id)));
  if (results.some((r) => r.status === "rejected")) return false;
  dropHeldSetup(handle);
  return true;
}
