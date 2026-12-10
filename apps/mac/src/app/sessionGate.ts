// Ownership: pure session-gate helpers — read the stored session without hiding Keychain errors, and save a freshly
// paired token without ever losing it (a failed Keychain write keeps the token in memory for this run).

export type SessionVault = {
  get(): Promise<string | null>;
  set(token: string): Promise<void>;
  clear(): Promise<void>;
};

export type StoredSession = { kind: "token"; token: string } | { kind: "none" } | { kind: "keychain-error" };

/** Reads the stored session. A Keychain failure is reported as such, never as "not paired". */
export async function readStoredSession(vault: Pick<SessionVault, "get">): Promise<StoredSession> {
  try {
    const token = await vault.get();
    return token ? { kind: "token", token } : { kind: "none" };
  } catch {
    return { kind: "keychain-error" };
  }
}

/** Saves a paired token. Returns false (never throws) when the Keychain write fails; the caller keeps the token in memory. */
export async function saveSession(vault: Pick<SessionVault, "set">, token: string): Promise<boolean> {
  try {
    await vault.set(token);
    return true;
  } catch {
    return false;
  }
}

export const KEYCHAIN_SAVE_FAILED = "Couldn't save to Keychain";
export const KEYCHAIN_READ_FAILED = "Couldn't read this Mac's Keychain, so Parley can't tell whether it's paired.";
