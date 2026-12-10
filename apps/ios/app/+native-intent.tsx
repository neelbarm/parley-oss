// Ownership: Incoming links (expo-router native intent). Only the first screen and pairing are reachable from outside;
// a `parley://room/…` link, a sheet or an artifact never switches the room the owner is in.
import { safeSystemPath } from "../src/lib/nativeIntent";

export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  return safeSystemPath(path);
}
