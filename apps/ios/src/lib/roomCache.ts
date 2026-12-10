// Ownership: On-device room caches in expo-sqlite's kv-store — each room's last feed page, the per-room outbox and the
// room list — never tokens or secrets. Main keeps the pre-rooms key so an upgrade still opens with its cache.
import Storage from "expo-sqlite/kv-store";
import { MAIN_KEY } from "../data/rooms";

const LEGACY_ROOM_KEY = "parley.roomCache.v1";
const PREFIX = "parley.";

/** Main (by `__main__` or its real id) keeps the legacy key; every other room gets its own. */
export function roomCacheKey(roomKey: string, isMain: boolean): string {
  return isMain || roomKey === MAIN_KEY ? LEGACY_ROOM_KEY : `${LEGACY_ROOM_KEY}:${roomKey}`;
}

export function readKv(key: string): string | null {
  try {
    return Storage.getItemSync(key);
  } catch {
    return null;
  }
}

export function writeKv(key: string, value: string): void {
  try {
    Storage.setItemSync(key, value);
  } catch {
    // A full disk or locked database must never break the live room.
  }
}

export function readRoomCacheRaw(roomKey: string = MAIN_KEY, isMain = true): string | null {
  return readKv(roomCacheKey(roomKey, isMain));
}

export function writeRoomCacheRaw(value: string, roomKey: string = MAIN_KEY, isMain = true): void {
  writeKv(roomCacheKey(roomKey, isMain), value);
}

/** Sign-out and re-pairing wipe every room's cache, the outbox and the room list. */
export function clearRoomCache(): void {
  try {
    for (const k of Storage.getAllKeysSync()) if (k.startsWith(PREFIX)) Storage.removeItemSync(k);
  } catch {
    try {
      Storage.removeItemSync(LEGACY_ROOM_KEY);
    } catch {
      // Nothing to clear.
    }
  }
}
