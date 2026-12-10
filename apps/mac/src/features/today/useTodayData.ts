// Ownership: Today v0 data — Main's latest rundown and the existing Today brief, from the data layer's
// `watchToday` feed, shared by the sidebar count and the Today place through one context.
import { blocksArtifactSchema, type BlocksArtifact } from "@parley/core";
import { createContext, createElement, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { useBackend, useRoom } from "../../data/RoomContext";
import type { TodayData } from "../../data/types";

const EMPTY_TODAY: TodayData = { mainRoomId: null, rundown: null, brief: null, briefText: null };

function parseBriefBlocks(text: string | null): BlocksArtifact | null {
  if (!text) return null;
  try {
    const res = blocksArtifactSchema.safeParse(JSON.parse(text));
    return res.success ? res.data : null;
  } catch {
    return null;
  }
}

export type TodayChecklistItem = { id: string; text: string; done: boolean };
export type TodayBriefSection = { heading: string; text: string };

/** Splits the brief into its to-dos (done ones sink to the bottom) and its prose sections. */
export function extractTodayBriefParts(
  blocks: BlocksArtifact | null,
  ticks: Record<string, boolean>,
): { items: TodayChecklistItem[]; sections: TodayBriefSection[]; doneCount: number; dueCount: number } {
  if (!blocks) return { items: [], sections: [], doneCount: 0, dueCount: 0 };
  const items: TodayChecklistItem[] = [];
  const sections: TodayBriefSection[] = [];
  let pendingHeading = "";
  for (const b of blocks.blocks) {
    if (b.type === "heading") {
      pendingHeading = b.text;
    } else if (b.type === "checklist") {
      for (const it of b.items) {
        const done = it.id in ticks ? Boolean(ticks[it.id]) : Boolean(it.done);
        items.push({ id: it.id, text: it.text, done });
      }
      pendingHeading = "";
    } else if (b.type === "text" || b.type === "callout") {
      sections.push({ heading: pendingHeading, text: b.text });
      pendingHeading = "";
    }
  }
  const open = items.filter((i) => !i.done);
  const done = items.filter((i) => i.done);
  return { items: [...open, ...done], sections, doneCount: done.length, dueCount: open.length };
}

export type TodayView = TodayData & {
  blocks: BlocksArtifact | null;
  items: TodayChecklistItem[];
  sections: TodayBriefSection[];
  doneCount: number;
  dueCount: number;
  loading: boolean;
  toggle: (item: TodayChecklistItem) => void;
};

const TodayContext = createContext<TodayView | null>(null);

function useTodayLoader(): TodayView {
  const backend = useBackend();
  const phase = useRoom((s) => s.phase);
  // Live ticks for the brief when Main is open; otherwise the local overrides below carry optimistic ticks.
  const roomArtifacts = useRoom((s) => s.artifacts);
  const [data, setData] = useState<TodayData>(EMPTY_TODAY);
  const [loading, setLoading] = useState(true);
  const [tickOverrides, setTickOverrides] = useState<Record<string, boolean>>({});

  // The data layer decides when Today changes (RoomBackend.watchToday); a room switch is not a reason to reload.
  useEffect(() => {
    if (!backend.watchToday) {
      setLoading(false);
      return;
    }
    return backend.watchToday((res) => {
      setData(res);
      setTickOverrides({});
      setLoading(false);
    });
  }, [backend]);

  const brief = data.brief ? roomArtifacts[data.brief.id] ?? data.brief : null;
  const ticks = useMemo(() => ({ ...(brief?.ticks ?? {}), ...tickOverrides }), [brief?.ticks, tickOverrides]);
  const blocks = useMemo(() => parseBriefBlocks(data.briefText), [data.briefText]);
  const parts = useMemo(() => extractTodayBriefParts(blocks, ticks), [blocks, ticks]);

  const toggle = useCallback(
    (item: TodayChecklistItem) => {
      if (!brief) return;
      setTickOverrides((t) => ({ ...t, [item.id]: !item.done }));
      void backend.tick(brief.id, item.id, !item.done).catch((e: Error) => {
        setTickOverrides((t) => ({ ...t, [item.id]: item.done }));
        toast.error(e.message);
      });
    },
    [backend, brief],
  );

  return useMemo(
    () => ({ ...data, brief, blocks, ...parts, loading: loading && phase !== "error", toggle }),
    [data, brief, blocks, parts, loading, phase, toggle],
  );
}

export function TodayProvider({ children }: { children: ReactNode }) {
  const value = useTodayLoader();
  return createElement(TodayContext.Provider, { value }, children);
}

export function useTodayData(): TodayView {
  const v = useContext(TodayContext);
  if (!v) throw new Error("useTodayData needs <TodayProvider>");
  return v;
}
