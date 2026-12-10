// Ownership: tests for Keychain-aware session reading and saving (a spent pairing code must never be lost).
import { describe, expect, it } from "vitest";
import { readStoredSession, saveSession } from "./sessionGate";

describe("readStoredSession", () => {
  it("reports a token, none, or a Keychain error — never 'none' for an error", async () => {
    expect(await readStoredSession({ get: async () => "tok" })).toEqual({ kind: "token", token: "tok" });
    expect(await readStoredSession({ get: async () => null })).toEqual({ kind: "none" });
    expect(await readStoredSession({ get: async () => { throw new Error("Couldn't read the Keychain"); } })).toEqual({ kind: "keychain-error" });
  });
});

describe("saveSession", () => {
  it("returns true on success and false (not a throw) when the Keychain write fails", async () => {
    expect(await saveSession({ set: async () => undefined }, "tok")).toBe(true);
    expect(await saveSession({ set: async () => { throw new Error("denied"); } }, "tok")).toBe(false);
  });
});
