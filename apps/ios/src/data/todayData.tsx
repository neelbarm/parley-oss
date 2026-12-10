// Ownership: Today's data behind one hook. v0 reads Main's own room subscription: the rundown is
// Instinct's newest `today` message in Main's feed and "Due today" is the existing brief's checklist. Nothing extra is
// read, and the last Main snapshot is kept while another room is open (the tab badge needs it). When the backend's
// `today.summary` lands, `useTodayData` returns that instead and nothing else changes.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { parseBlocks } from "../room/artifactPreview";
import { dueOpenCount, dueRows, findBrief, findRundown, type DueRow } from "../places/today";
import { useRoomActions, useRoomSelector } from "./RoomContext";
import type { ParticipantHandle } from "@parley/core";
import type { FeedMessage } from "./types";

export type TodayData = {
  /** True once Main has answered at least once; before that nothing is known (no empty state yet). */
  known: boolean;
  rundown: FeedMessage | null;
  due: DueRow[];
  openCount: number;
  hasBrief: boolean;
  /** The brief's words have arrived (or there is no brief): until then Due today draws nothing, not "nothing due". */
  dueReady: boolean;
  briefId: string | null;
  /** Who filed the brief its rows come from: the mark at the end of each Due today row (QA W-C 13). */
  briefAuthor: ParticipantHandle | null;
  /** Ticks a brief item in Main. Only acts while Main is the current room (Today makes it so). */
  tick: (itemId: string, done: boolean) => void;
};

const Ctx = createContext<TodayData | null>(null);

export function useTodayData(): TodayData {
  const v = useContext(Ctx);
  if (!v) throw new Error("useTodayData outside TodayDataProvider");
  return v;
}

/**
 * Today's brief id, read from Main's own room (no extra read), or null when it is not known yet or there is no Today here. Playground leaves the
 * brief out by this id: `playground.list` rows carry no slug, and the Host titles the brief itself (B10 UI review).
 */
export function useTodayBriefId(): string | null {
  return useContext(Ctx)?.briefId ?? null;
}

type Snapshot = Pick<TodayData, "rundown" | "due" | "openCount" | "hasBrief" | "dueReady" | "briefId" | "briefAuthor">;
const NONE: Snapshot = { rundown: null, due: [], openCount: 0, hasBrief: false, dueReady: false, briefId: null, briefAuthor: null };

/** The rundown is kept while its id and words are unchanged: the live feed hands a fresh row on every streamed chunk. */
function sameRundown(a: FeedMessage | null, b: FeedMessage | null): boolean {
  return a === b || (a !== null && b !== null && a.id === b.id && a.text === b.text && a.createdAt === b.createdAt);
}

function sameSnapshot(a: Snapshot | null, b: Snapshot | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    sameRundown(a.rundown, b.rundown) &&
    a.openCount === b.openCount &&
    a.hasBrief === b.hasBrief &&
    a.dueReady === b.dueReady &&
    a.briefId === b.briefId &&
    a.briefAuthor === b.briefAuthor &&
    a.due.length === b.due.length &&
    a.due.every((r, i) => r.id === b.due[i]!.id && r.text === b.due[i]!.text && r.done === b.due[i]!.done)
  );
}

export function TodayDataProvider({ children }: { children: ReactNode }) {
  // Selectors, not the whole room: a streamed chunk in Main changes the room on every token (review web wave 1 #24).
  const actions = useRoomActions();
  const onMain = useRoomSelector((v) => v.state.isMain && v.state.status === "ready");
  const isMain = useRoomSelector((v) => v.state.isMain);
  const brief = useRoomSelector((v) => (v.state.isMain && v.state.status === "ready" ? findBrief(v.state.artifacts) : null));
  const briefId = brief?.id ?? null;
  const briefVersions = useRoomSelector((v) => (briefId ? v.state.versions[briefId] : undefined));
  const version = brief ? briefVersions?.find((x) => x.n === brief.currentVersion) : undefined;
  const versionId = version?.id ?? null;
  const content = useRoomSelector((v) => (versionId ? v.state.content[versionId] : undefined));
  const contentFailed = useRoomSelector((v) => (versionId ? Boolean(v.state.contentFailed[versionId]) : false));
  const rundown = useRoomSelector((v) => (v.state.isMain && v.state.status === "ready" ? findRundown(v.state.messages) : null), sameRundown);

  useEffect(() => {
    if (brief && !briefVersions) actions.ensureArtifact(brief.id);
  }, [brief, briefVersions, actions]);
  useEffect(() => {
    if (versionId && content === undefined && !contentFailed) void actions.loadContent(versionId);
  }, [versionId, content, contentFailed, actions]);

  const liveRef = useRef<Snapshot | null>(null);
  const live = useMemo<Snapshot | null>(() => {
    if (!onMain) return null;
    const rows = dueRows(parseBlocks(content), brief?.ticks ?? {});
    const next: Snapshot = { rundown, due: rows, openCount: dueOpenCount(rows), hasBrief: Boolean(brief), dueReady: !brief || content !== undefined, briefId, briefAuthor: brief?.author ?? null };
    // Same as before (a brief re-read with nothing new): keep the old object so nothing below re-renders.
    if (sameSnapshot(liveRef.current, next)) return liveRef.current;
    liveRef.current = next;
    return next;
  }, [onMain, content, brief, briefId, rundown]);

  // Kept while another room is current, so the badge does not blink out when the owner opens Health.
  const [kept, setKept] = useState<Snapshot | null>(null);
  useEffect(() => {
    if (live) setKept((k) => (sameSnapshot(k, live) ? k : live));
  }, [live]);
  const snap = live ?? kept ?? NONE;

  const tick = useCallback(
    (itemId: string, done: boolean) => {
      if (isMain && briefId) actions.tick(briefId, itemId, done);
    },
    [isMain, briefId, actions],
  );
  const known = live !== null || kept !== null;
  const value = useMemo<TodayData>(() => ({ known, ...snap, tick }), [known, snap, tick]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
