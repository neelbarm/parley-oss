// Ownership: Web room caches (hosted build: localStorage; dev preview: sessionStorage). Same surface as the iPhone kv-store cache.
// Wiped on sign-out and on a new pairing, like the iPhone cache.
import { MAIN_KEY } from "../data/rooms";
import { webStore } from "./webStore";

const LEGACY_ROOM_KEY = "parley.roomCache.v1";
const PREFIX = "parley.";
const NS_PREFIX = "parley:";

const store = webStore;

export function roomCacheKey(roomKey: string, isMain: boolean): string {
  return isMain || roomKey === MAIN_KEY ? LEGACY_ROOM_KEY : `${LEGACY_ROOM_KEY}:${roomKey}`;
}

export function readKv(key: string): string | null {
  try {
    return store()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function writeKv(key: string, value: string): void {
  try {
    store()?.setItem(key, value);
  } catch {
    // Quota or privacy mode: skip.
  }
}

export function readRoomCacheRaw(roomKey: string = MAIN_KEY, isMain = true): string | null {
  return readKv(roomCacheKey(roomKey, isMain));
}

export function writeRoomCacheRaw(value: string, roomKey: string = MAIN_KEY, isMain = true): void {
  writeKv(roomCacheKey(roomKey, isMain), value);
}

export function clearRoomCache(): void {
  const s = store();
  if (!s) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < s.length; i += 1) {
      const k = s.key(i);
      if (k?.startsWith(PREFIX) || k?.startsWith(NS_PREFIX + "session.") || k?.startsWith(NS_PREFIX + "demo")) keys.push(k);
    }
    for (const k of keys) s.removeItem(k);
  } catch {
    // Nothing to clear.
  }
}
