// Ownership: Copy setup — reuse a fresh unused key, revoke superseded ones, clear the clipboard after 2 minutes.
import { IPHONE_SETUP_TOKEN_LABEL, SETUP_CLIPBOARD_TTL_MS, SETUP_REUSE_MS } from "@parley/core";
import * as Clipboard from "expo-clipboard";
import { cancelClipboardGuard, guardClipboard } from "../lib/clipboardGuard";
import { copySetupFlow, dropAllHeldSetups, getHeldSetup, revokeAgentKeys } from "../room/copySetup";
import type { TokenRow } from "../data/types";

const tok = (id: string, over: Partial<TokenRow> = {}): TokenRow => ({
  id,
  participant: "duet",
  label: IPHONE_SETUP_TOKEN_LABEL,
  createdAt: 0,
  revokedAt: null,
  lastUsedAt: null,
  ...over,
});

function setup(rows: TokenRow[]) {
  let n = 0;
  const table = [...rows];
  const deps = {
    handle: "duet" as const,
    siteUrl: "https://room.convex.site",
    mintToken: jest.fn(async () => {
      n += 1;
      table.push(tok(`new${n}`));
      return { token: `parley_tok_secret_${n}`, tokenId: `new${n}` };
    }),
    listTokens: jest.fn(async () => table.map((r) => ({ ...r }))),
    revokeToken: jest.fn(async (id: string) => {
      const r = table.find((t) => t.id === id);
      if (r) r.revokedAt = 1;
    }),
    copy: jest.fn(async (text: string) => void (await Clipboard.setStringAsync(text))),
    now: jest.fn(() => 1_000_000),
  };
  return { deps, table };
}

beforeEach(() => dropAllHeldSetups());

describe("copySetupFlow", () => {
  it("mints once, then re-copies the same unused key within 5 minutes without minting another", async () => {
    const { deps } = setup([]);
    const first = await copySetupFlow(deps);
    expect(first.reused).toBe(false);
    expect(first.text).toContain("parley_tok_secret_1");
    deps.now.mockReturnValue(1_000_000 + 4 * 60_000);
    const second = await copySetupFlow(deps);
    expect(second.reused).toBe(true);
    expect(second.text).toBe(first.text);
    expect(deps.mintToken).toHaveBeenCalledTimes(1);
  });

  it("mints a fresh key after the window and revokes the superseded unused iPhone keys only", async () => {
    const { deps, table } = setup([tok("stale"), tok("mac", { label: "From Mac" }), tok("used", { lastUsedAt: 5 })]);
    await copySetupFlow(deps);
    deps.now.mockReturnValue(1_000_000 + SETUP_REUSE_MS + 1);
    const again = await copySetupFlow(deps);
    expect(again.reused).toBe(false);
    expect(deps.mintToken).toHaveBeenCalledTimes(2);
    const revoked = table.filter((t) => t.revokedAt !== null).map((t) => t.id).sort();
    expect(revoked).toEqual(["new1", "stale"]);
    expect(table.find((t) => t.id === "mac")?.revokedAt).toBeNull();
    expect(table.find((t) => t.id === "used")?.revokedAt).toBeNull();
  });

  it("does not reuse a key the agent already used or that was revoked", async () => {
    const { deps, table } = setup([]);
    await copySetupFlow(deps);
    table.find((t) => t.id === "new1")!.lastUsedAt = 7;
    deps.now.mockReturnValue(1_000_000 + 60_000);
    expect((await copySetupFlow(deps)).reused).toBe(false);
    expect(deps.mintToken).toHaveBeenCalledTimes(2);
  });

  it("reuses the in-memory key inside the window when the key list cannot be fetched", async () => {
    const { deps } = setup([]);
    await copySetupFlow(deps);
    deps.listTokens.mockRejectedValue(new Error("offline"));
    deps.now.mockReturnValue(1_000_000 + 30_000);
    expect((await copySetupFlow(deps)).reused).toBe(true);
  });
});

describe("guardClipboard", () => {
  beforeEach(async () => {
    jest.useFakeTimers();
    await Clipboard.setStringAsync("");
  });
  afterEach(() => {
    cancelClipboardGuard();
    jest.useRealTimers();
  });

  it("clears the clipboard after 2 minutes if it still holds the setup text", async () => {
    await Clipboard.setStringAsync("SETUP TEXT");
    guardClipboard("SETUP TEXT");
    await jest.advanceTimersByTimeAsync(SETUP_CLIPBOARD_TTL_MS - 1);
    expect(await Clipboard.getStringAsync()).toBe("SETUP TEXT");
    await jest.advanceTimersByTimeAsync(2);
    expect(await Clipboard.getStringAsync()).toBe("");
  });

  it("leaves the clipboard alone if the owner copied something else meanwhile", async () => {
    await Clipboard.setStringAsync("SETUP TEXT");
    guardClipboard("SETUP TEXT");
    await Clipboard.setStringAsync("something else");
    await jest.advanceTimersByTimeAsync(SETUP_CLIPBOARD_TTL_MS + 5);
    expect(await Clipboard.getStringAsync()).toBe("something else");
  });

  it("re-arming restarts the 2 minutes", async () => {
    await Clipboard.setStringAsync("SETUP TEXT");
    guardClipboard("SETUP TEXT");
    await jest.advanceTimersByTimeAsync(90_000);
    guardClipboard("SETUP TEXT");
    await jest.advanceTimersByTimeAsync(90_000);
    expect(await Clipboard.getStringAsync()).toBe("SETUP TEXT");
    await jest.advanceTimersByTimeAsync(31_000);
    expect(await Clipboard.getStringAsync()).toBe("");
  });
});

describe("revokeAgentKeys", () => {
  it("revokes every live key and drops the held setup, reporting success", async () => {
    const { deps, table } = setup([tok("a"), tok("b", { revokedAt: 5 })]);
    await copySetupFlow(deps);
    expect(getHeldSetup("duet")).not.toBeNull();
    expect(await revokeAgentKeys("duet", deps)).toBe(true);
    expect(table.filter((r) => r.revokedAt === null)).toEqual([]);
    expect(deps.revokeToken).not.toHaveBeenCalledWith("b");
    expect(getHeldSetup("duet")).toBeNull();
  });

  it("reports failure (and keeps the held setup) when the list or a revoke fails, e.g. offline", async () => {
    const { deps } = setup([tok("a"), tok("b")]);
    await copySetupFlow(deps);
    const offline = { listTokens: jest.fn().mockRejectedValue(new Error("offline")), revokeToken: deps.revokeToken };
    expect(await revokeAgentKeys("duet", offline)).toBe(false);
    const refused = { listTokens: deps.listTokens, revokeToken: jest.fn().mockRejectedValue(new Error("no")) };
    expect(await revokeAgentKeys("duet", refused)).toBe(false);
    expect(getHeldSetup("duet")).not.toBeNull();
  });
});
