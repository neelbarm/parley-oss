// Ownership: Device session persistence (Keychain on iPhone) and public Convex deployment URLs from env.
import { deleteItem, readItem, writeItem } from "../lib/storage";

export type DeviceSession = { sessionToken: string; deviceId: string; name: string };

const KEY = "parley.session.v1";

export const CONVEX_URL: string | null = process.env.EXPO_PUBLIC_CONVEX_URL ?? null;
export const CONVEX_SITE_URL: string | null =
  process.env.EXPO_PUBLIC_CONVEX_SITE_URL ??
  (CONVEX_URL ? CONVEX_URL.replace(".convex.cloud", ".convex.site") : null);

export async function readSession(): Promise<DeviceSession | null> {
  try {
    const raw = await readItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DeviceSession>;
    if (typeof parsed.sessionToken !== "string" || typeof parsed.deviceId !== "string") return null;
    return { sessionToken: parsed.sessionToken, deviceId: parsed.deviceId, name: parsed.name ?? "iPhone" };
  } catch {
    return null;
  }
}

export async function writeSession(session: DeviceSession): Promise<void> {
  await writeItem(KEY, JSON.stringify(session));
}

export async function clearSession(): Promise<void> {
  await deleteItem(KEY);
}
