/**
 * Ownership: Tests for reusing a fresh unused setup key and revoking superseded iPhone-minted keys.
 */

import { describe, expect, it } from "vitest";
import { canReuseSetup, IPHONE_SETUP_TOKEN_LABEL, SETUP_REUSE_MS, supersededSetupTokenIds } from "../agentSetup";

const row = (id: string, over: Partial<{ label: string | null; revokedAt: number | null; lastUsedAt: number | null }> = {}) => ({
  id,
  label: IPHONE_SETUP_TOKEN_LABEL,
  revokedAt: null,
  lastUsedAt: null,
  ...over,
});

describe("canReuseSetup", () => {
  const held = { tokenId: "a", mintedAt: 1_000_000 };
  it("reuses a fresh, unused, unrevoked key", () => {
    expect(canReuseSetup(held, [row("a")], held.mintedAt + 60_000)).toBe(true);
  });
  it("does not reuse after the window, once used, once revoked, or when the row is gone", () => {
    expect(canReuseSetup(held, [row("a")], held.mintedAt + SETUP_REUSE_MS + 1)).toBe(false);
    expect(canReuseSetup(held, [row("a", { lastUsedAt: 5 })], held.mintedAt + 1)).toBe(false);
    expect(canReuseSetup(held, [row("a", { revokedAt: 5 })], held.mintedAt + 1)).toBe(false);
    expect(canReuseSetup(held, [row("b")], held.mintedAt + 1)).toBe(false);
    expect(canReuseSetup(null, [row("a")], held.mintedAt + 1)).toBe(false);
  });
});

describe("supersededSetupTokenIds", () => {
  it("returns only unused iPhone-minted keys other than the one kept", () => {
    const tokens = [
      row("keep"),
      row("old1"),
      row("old2"),
      row("used", { lastUsedAt: 9 }),
      row("gone", { revokedAt: 9 }),
      row("mac", { label: "From Mac" }),
      row("unlabelled", { label: null }),
    ];
    expect(supersededSetupTokenIds(tokens, "keep")).toEqual(["old1", "old2"]);
    expect(supersededSetupTokenIds(tokens, null)).toEqual(["keep", "old1", "old2"]);
  });
});
