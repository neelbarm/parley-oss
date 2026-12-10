// Ownership: "Skip the step" with its six-second undo, shared by every place a step can be skipped (the step's own menu and Delete key,
// the stalled wait line on the board, in the thread and loose). One entry point means one behaviour: the toast says "Skipped step 3",
// Undo takes it back, and when the time is up — or the page goes away first (another segment, another task, the pane closing) —
// the skip is made. A skip that was shown to the owner is never lost.
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { stepNo } from "./taskWords";
import type { useTaskActions } from "./useTaskActions";

export const UNDO_MS = 6000;

type Acts = ReturnType<typeof useTaskActions>;
export type Skipper = { pending: ReadonlySet<string>; skip: (stepId: string) => void };

const SkipContext = createContext<Skipper | null>(null);

function dismissToast(id: string | number | undefined): void {
  if (id === undefined) return;
  (toast as unknown as { dismiss?: (id: string | number) => void }).dismiss?.(id);
}

export function SkipProvider({ taskId, acts, children }: { taskId: string; acts: Acts; children: ReactNode }) {
  const run = useRef(acts.run);
  run.current = acts.run;
  const timers = useRef(new Map<string, { timer: number; toastId: string | number | undefined }>());
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());

  const settle = (stepId: string) => setPending((p) => (p.has(stepId) ? new Set([...p].filter((x) => x !== stepId)) : p));

  const commit = (stepId: string) => {
    const entry = timers.current.get(stepId);
    if (!entry) return;
    window.clearTimeout(entry.timer);
    timers.current.delete(stepId);
    dismissToast(entry.toastId);
    void run.current({ op: "editBoard", edits: [{ op: "skip", stepId }] }).finally(() => settle(stepId));
  };
  const commitRef = useRef(commit);
  commitRef.current = commit;

  // Leaving (the task changes, or the page goes) makes every skip the owner was shown.
  useEffect(() => {
    const t = timers.current;
    return () => {
      for (const stepId of [...t.keys()]) commitRef.current(stepId);
    };
  }, [taskId]);

  const value = useMemo<Skipper>(
    () => ({
      pending,
      skip: (stepId) => {
        if (timers.current.has(stepId)) return;
        setPending((p) => new Set(p).add(stepId));
        const timer = window.setTimeout(() => commitRef.current(stepId), UNDO_MS);
        const toastId = toast(`Skipped step ${stepNo(stepId)}`, {
          duration: UNDO_MS,
          action: {
            label: "Undo",
            onClick: () => {
              window.clearTimeout(timer);
              timers.current.delete(stepId);
              settle(stepId);
            },
          },
        }) as string | number | undefined;
        timers.current.set(stepId, { timer, toastId });
      },
    }),
    [pending],
  );
  return <SkipContext.Provider value={value}>{children}</SkipContext.Provider>;
}

/** The page's skipper; outside a page (a bare WaitLine in a test) it makes the skip at once through `fallback`. */
export function useSkipper(): Skipper | null {
  return useContext(SkipContext);
}
