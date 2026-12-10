// Ownership: Which suggestions backend the app uses (demo or live) and the small hooks the screens read it through. A backend that is absent (a test, a
// build without Convex) means "no suggestions": a document opens plain and the ledger has no state. The open proposals of a document are read only while
// that document is on screen (one subscription, never one per row), and the diff is read once per proposal and head version.
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { DeviceSession } from "../session";
import { getConvexClient } from "../convexApi";
import { getDemoLive } from "../live/demo";
import { DEMO_ROOM_IDS } from "../demoFixtures";
import { readLaunchParams } from "../../lib/launchParams";
import { createDemoSuggest } from "./demo";
import { createLiveSuggest } from "./live";
import type { DocProposalRow, LedgerState, SuggestBackend } from "./types";

export const SuggestContext = createContext<SuggestBackend | null>(null);

export function SuggestScope({ backend, children }: { backend: SuggestBackend | null; children: ReactNode }) {
  return <SuggestContext.Provider value={backend}>{children}</SuggestContext.Provider>;
}

let shared: SuggestBackend | null = null;
/** The one demo backend: seeded by `?state=b10` (a document with a suggestion, Main's ledger on), empty otherwise. */
export function getDemoSuggest(): SuggestBackend {
  if (!shared) {
    const on = readLaunchParams().demoState === "b10";
    shared = createDemoSuggest({ seed: on ? "all" : "none", mainRoomId: DEMO_ROOM_IDS.main, ledgerId: "demo-ledger", onOpened: (id) => void getDemoLive().markOpened(id), onLedgerOff: (id) => getDemoLive().demo?.withdrawOpen(id) });
  }
  return shared;
}

export function DemoSuggestProvider({ children }: { children: ReactNode }) {
  return <SuggestScope backend={getDemoSuggest()}>{children}</SuggestScope>;
}

export function LiveSuggestProvider({ session, children }: { session: DeviceSession; children: ReactNode }) {
  const token = session.sessionToken;
  const backend = useMemo(() => {
    const client = getConvexClient();
    return client ? createLiveSuggest(client, token) : null;
  }, [token]);
  return <SuggestScope backend={backend}>{children}</SuggestScope>;
}

export function useSuggestBackend(): SuggestBackend | null {
  return useContext(SuggestContext);
}

/** The open suggested versions of one document, oldest first; `undefined` until read, and nothing is read while `enabled` is false. */
export function useOpenSuggestions(artifactId: string, enabled: boolean): DocProposalRow[] | undefined {
  const b = useSuggestBackend();
  const [rows, setRows] = useState<DocProposalRow[] | undefined>(undefined);
  useEffect(() => {
    setRows(undefined);
    if (!b || !enabled) return;
    return b.watchOpen(artifactId, setRows);
  }, [b, artifactId, enabled]);
  return rows;
}

/** The room's ledger state (`ledger.get`): `undefined` until read. Read only while a screen that needs it is mounted. */
export function useLedgerState(roomId: string | null | undefined): LedgerState | null | undefined {
  const b = useSuggestBackend();
  const [s, setS] = useState<LedgerState | null | undefined>(undefined);
  useEffect(() => {
    setS(undefined);
    if (!b || !roomId) return;
    return b.watchLedger(roomId, setS);
  }, [b, roomId]);
  return s;
}

/** The owner opened a document: stamp it once (`playground.markOpened`) and read the shelf again, so what the owner just read leaves the table. */
export function useMarkOpened(artifactId: string, enabled: boolean, after: () => void): void {
  const b = useSuggestBackend();
  const afterRef = useRef(after);
  afterRef.current = after;
  useEffect(() => {
    if (!b || !enabled) return;
    void b.markOpened(artifactId).then(() => afterRef.current());
  }, [b, artifactId, enabled]);
}
