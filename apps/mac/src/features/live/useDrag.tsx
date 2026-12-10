// Ownership: pointer dragging for cards, rows and tree nodes. Press and move 4 px and the thing lifts; the view's
// `hit` turns the pointer into a landing place (a parent and the sibling it follows) and a line to draw; release writes one move, Escape
// puts it back. Every drag has a keyboard and menu twin in `LiveSession` (WCAG 2.5.7), so nothing here is the only way.
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

export type DropSpec = {
  parentId: string | null;
  /** The sibling it lands after; null: first. */
  afterId: string | null;
  /** The line to draw, in viewport coordinates. */
  line: { x: number; y: number; w: number; vertical?: boolean };
  /** The container (column, section, node) that lights up while the pointer is over it. */
  container?: string | null;
};

export type DragState = { id: string; x: number; y: number; dx: number; dy: number; w: number; h: number; label: string; spec: DropSpec | null };

const THRESHOLD = 4;

export function useDrag(opts: {
  enabled: boolean;
  hit: (x: number, y: number, dragId: string) => DropSpec | null;
  onDrop: (id: string, spec: DropSpec) => void;
}): { drag: DragState | null; start: (e: ReactPointerEvent<HTMLElement>, id: string, label: string) => void; wasDrag: () => boolean } {
  const [drag, setDrag] = useState<DragState | null>(null);
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const moved = useRef(false);

  const start = useCallback((e: ReactPointerEvent<HTMLElement>, id: string, label: string) => {
    if (!optsRef.current.enabled || e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest("input, textarea, [data-no-drag]")) return;
    const el = e.currentTarget;
    const rect = el.getBoundingClientRect();
    const sx = e.clientX;
    const sy = e.clientY;
    const dx = sx - rect.left;
    const dy = sy - rect.top;
    let live = false;
    moved.current = false;

    const onMove = (m: PointerEvent) => {
      if (!live) {
        if (Math.hypot(m.clientX - sx, m.clientY - sy) < THRESHOLD) return;
        live = true;
        moved.current = true;
        document.body.style.cursor = "grabbing";
      }
      setDrag({ id, x: m.clientX, y: m.clientY, dx, dy, w: rect.width, h: rect.height, label, spec: optsRef.current.hit(m.clientX, m.clientY, id) });
    };
    const finish = (commit: boolean, m?: PointerEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("keydown", onKey, true);
      document.body.style.cursor = "";
      setDrag(null);
      if (live && commit && m) {
        const spec = optsRef.current.hit(m.clientX, m.clientY, id);
        if (spec) optsRef.current.onDrop(id, spec);
      }
      // The click that ends a drag is not a click on the thing.
      setTimeout(() => {
        moved.current = false;
      }, 0);
    };
    const onUp = (m: PointerEvent) => finish(true, m);
    const onKey = (k: KeyboardEvent) => {
      if (k.key === "Escape") {
        k.preventDefault();
        k.stopPropagation();
        finish(false);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("keydown", onKey, true);
  }, []);

  useEffect(() => () => void (document.body.style.cursor = ""), []);
  const wasDrag = useCallback(() => moved.current, []);
  return { drag, start, wasDrag };
}

/** The sibling a drop lands after, among `siblingIds` in order, when the pointer is above row `beforeId` (null: below the last). */
export function afterForBefore(siblingIds: readonly string[], beforeId: string | null, dragId: string): string | null {
  const list = siblingIds.filter((x) => x !== dragId);
  if (beforeId === null) return list[list.length - 1] ?? null;
  const at = list.indexOf(beforeId);
  if (at < 0) return list[list.length - 1] ?? null;
  return at === 0 ? null : list[at - 1]!;
}
