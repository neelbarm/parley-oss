// Ownership: whether the artifact open in the side pane is a map, board or list, which opens in the main pane instead (a board of four
// columns does not fit 380 px). The kind comes from the open room's summary, or from the Playground shelf for another room's object.
import { useUi } from "../../app/uiStore";
import { useRoom } from "../../data/RoomContext";
import { useCrossRoomItem } from "../artifacts/crossRoom";
import { isLiveKind } from "./liveModel";

/** Objects just made here, whose summary the open room may not hold yet (made in another room): they still open as live. */
const made = new Set<string>();
export function rememberMade(id: string): void {
  made.add(id);
}

export function useOpenLiveId(): string | null {
  const id = useUi((u) => u.openArtifactId);
  const here = useRoom((s) => (id ? s.artifacts[id]?.kind : undefined));
  const there = useCrossRoomItem(here ? null : id);
  const kind = here ?? there?.artifact.kind;
  return id && (isLiveKind(kind) || made.has(id)) ? id : null;
}

/** Ledgers the owner has opened, so a ledger switched off while it is open stays a ledger page (it leaves the room's summary then). */
const ledgers = new Set<string>();
export function rememberLedger(id: string): void {
  ledgers.add(id);
  made.add(id);
}

/** True when this live object is a room's ledger (B10): it opens as the ledger page, not as a list. */
export function useIsLedger(id: string | null): boolean {
  const inRooms = useRoom((s) => (id ? s.rooms.some((r) => r.ledgerArtifactId === id) : false));
  return id !== null && (inRooms || ledgers.has(id));
}
