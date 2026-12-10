// Ownership: the map as a tree — nodes are cards (8 / 10 padding, radius 8) joined by 1 px curves,
// laid out left to right by core's tidy layout; the owner shapes the tree, never positions it. New nodes carry the author's 2 px line and the
// word New (in the accessible label); the owner's are solid owner ink. Zoom with ⌘+ ⌘− ⌘0 or ⌘-scroll, pan by dragging the ground or scrolling.
// Nodes drag onto a parent or between siblings; the same moves are on the keyboard (⌥ keys, M). 300 nodes pan at full rate because the
// plane moves by one transform and never re-renders. The outline is the same map as a list, and the one VoiceOver reads.
import { indexLiveDoc, liveLayout, liveOutlineLabel, liveDescendants, type LiveLayoutBox, type LiveNode } from "@parley/core";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { useReducedMotion } from "../../app/useReducedMotion";
import { IconButton } from "../../ui/controls";
import { anchorFor, isContextMenuKey } from "../../ui/ContextMenu";
import { Icon } from "../../ui/icons";
import { DragGhost } from "./ListView";
import { LooseTray } from "./LooseTray";
import { ProposalRow, InlineEdit, LeadDot, NodeNote, SecondDot, marksSentence } from "./parts";
import { useLiveSession, type Nav } from "./LiveSession";
import { WaitingLine } from "./WaitingLine";
import { useDrag, type DropSpec } from "./useDrag";
import { movedHint, moveUnder, plain } from "./liveModel";

const MIN_K = 0.35;
const MAX_K = 2;
const MARGIN = 32;
const ROOT = { width: 200, height: 44 };
const ROOT_KEY = "__root";

/** Inter at 13 px: about 6.7 px a character, one line to 260 px and then two. */
function measure(node: LiveNode, depth: number, collapsed: boolean): { width: number; height: number } {
  const textPx = plain(node.text).length * 6.7;
  const lines = textPx > 260 ? 2 : 1;
  const second = node.author !== "owner" && node.textBy && node.textBy !== node.author ? 14 : 0;
  return { width: Math.ceil(Math.min(textPx, 260) + 22 + (node.author === "owner" ? 0 : 15) + second + (collapsed ? 30 : 0)), height: 18 * lines + 16 + (node.note ? 16 : 0) + (depth < 0 ? 0 : 0) };
}

type View = { x: number; y: number; k: number };

export function MapCanvas() {
  const s = useLiveSession();
  const { doc } = s;
  const reduced = useReducedMotion();
  const wrapRef = useRef<HTMLDivElement>(null);
  const planeRef = useRef<HTMLDivElement>(null);
  const view = useRef<View>({ x: MARGIN, y: MARGIN, k: 1 });
  const [kShown, setKShown] = useState(1);
  const fitted = useRef<string | null>(null);

  const index = useMemo(() => indexLiveDoc(doc), [doc]);
  const layout = useMemo(
    () =>
      liveLayout(doc, {
        collapsed: s.collapsed,
        root: ROOT,
        measure: (n, d) => measure(n, d, s.collapsed.has(n.id) && (index.children.get(n.id)?.length ?? 0) > 0),
      }),
    [doc, s.collapsed, index],
  );
  const boxes = useMemo(() => new Map(layout.boxes.filter((b): b is LiveLayoutBox & { id: string } => b.id !== null).map((b) => [b.id, b])), [layout]);
  const rootBox = layout.boxes.find((b) => b.id === null);

  const apply = useCallback((animate = false) => {
    const el = planeRef.current;
    if (!el) return;
    const v = view.current;
    el.style.transition = animate && !reduced ? "transform 240ms cubic-bezier(0.23, 1, 0.32, 1)" : "none";
    el.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.k})`;
    setKShown(Math.round(v.k * 100) / 100);
  }, [reduced]);

  // Start with the root at the left and the tree centred; once per object, never when a batch arrives.
  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || fitted.current === s.ctl.data?.artifact.id) return;
    fitted.current = s.ctl.data?.artifact.id ?? null;
    const h = wrap.clientHeight || 600;
    view.current = { x: MARGIN, y: Math.max(MARGIN, (h - layout.height) / 2), k: 1 };
    apply();
  }, [layout.height, apply, s.ctl.data?.artifact.id]);

  const zoomAt = useCallback(
    (factor: number, cx?: number, cy?: number, animate = false) => {
      const wrap = wrapRef.current;
      if (!wrap) return;
      const r = wrap.getBoundingClientRect();
      const px = cx ?? r.width / 2;
      const py = cy ?? r.height / 2;
      const v = view.current;
      const k = Math.min(MAX_K, Math.max(MIN_K, v.k * factor));
      const f = k / v.k;
      view.current = { x: px - (px - v.x) * f, y: py - (py - v.y) * f, k };
      apply(animate);
    },
    [apply],
  );
  const reset = useCallback(() => {
    const wrap = wrapRef.current;
    const h = wrap?.clientHeight ?? 600;
    view.current = { x: MARGIN, y: Math.max(MARGIN, (h - layout.height) / 2), k: 1 };
    apply(true);
  }, [apply, layout.height]);

  // Wheel: ⌘ or pinch zooms about the pointer, the rest pans. Not passive, so the page behind never scrolls.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect();
        zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
      } else {
        view.current = { ...view.current, x: view.current.x - e.deltaX, y: view.current.y - e.deltaY };
        apply();
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAt, apply]);

  // Pan: drag the ground.
  const onGroundDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("[data-node-id], button, input, .lv-overlay, .lv-zoom")) return;
    const sx = e.clientX;
    const sy = e.clientY;
    const v0 = { ...view.current };
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    el.dataset.panning = "true";
    const move = (m: PointerEvent) => {
      view.current = { ...v0, x: v0.x + m.clientX - sx, y: v0.y + m.clientY - sy };
      apply();
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      delete el.dataset.panning;
      s.select(null);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };

  const ensureVisible = useCallback(
    (id: string) => {
      const wrap = wrapRef.current;
      const b = boxes.get(id);
      if (!wrap || !b) return;
      const v = view.current;
      const r = wrap.getBoundingClientRect();
      const left = v.x + b.x * v.k;
      const right = left + b.width * v.k;
      const top = v.y + b.y * v.k;
      const bottom = top + b.height * v.k;
      let dx = 0;
      let dy = 0;
      if (left < 24) dx = 24 - left;
      else if (right > r.width - 24) dx = r.width - 24 - right;
      if (top < 24) dy = 24 - top;
      else if (bottom > r.height - 24) dy = r.height - 24 - bottom;
      if (dx !== 0 || dy !== 0) {
        view.current = { ...v, x: v.x + dx, y: v.y + dy };
        apply(true);
      }
    },
    [boxes, apply],
  );
  useEffect(() => {
    if (s.selected) ensureVisible(s.selected);
  }, [s.selected, ensureVisible]);

  // Focus moves by the tree: up and down within a depth, left to the parent, right to the first child.
  const nav: Nav = useMemo(() => {
    const byDepth = new Map<number, string[]>();
    for (const b of layout.boxes) {
      if (b.id === null) continue;
      const list = byDepth.get(b.depth) ?? [];
      list.push(b.id);
      byDepth.set(b.depth, list);
    }
    for (const list of byDepth.values()) list.sort((a, b) => boxes.get(a)!.y - boxes.get(b)!.y);
    const step = (id: string, d: -1 | 1) => {
      const b = boxes.get(id);
      const list = b ? byDepth.get(b.depth) : null;
      return list ? (list[list.indexOf(id) + d] ?? null) : null;
    };
    return {
      up: (id) => step(id, -1),
      down: (id) => step(id, 1),
      left: (id) => index.byId.get(id)?.parentId ?? ROOT_KEY,
      right: (id) => (index.children.get(id)?.[0]?.id && !s.collapsed.has(id) ? index.children.get(id)![0]!.id : null),
    };
  }, [layout, boxes, index, s.collapsed]);

  const tabStop = s.selected && boxes.has(s.selected) ? s.selected : (index.children.get(null)?.[0]?.id ?? ROOT_KEY);

  const hit = (x: number, y: number, dragId: string): DropSpec | null => {
    const wrap = wrapRef.current;
    if (!wrap) return null;
    const r = wrap.getBoundingClientRect();
    const v = view.current;
    const px = (x - r.left - v.x) / v.k;
    const py = (y - r.top - v.y) / v.k;
    const banned = new Set([dragId, ...liveDescendants(doc, dragId).map((n) => n.id)]);
    const toView = (bx: number, by: number) => ({ x: r.left + v.x + bx * v.k, y: r.top + v.y + by * v.k });
    for (const [id, b] of boxes) {
      if (banned.has(id)) continue;
      if (px < b.x - 6 || px > b.x + b.width + 6 || py < b.y - 8 || py > b.y + b.height + 8) continue;
      const rel = (py - b.y) / b.height;
      const node = index.byId.get(id)!;
      if (rel < 0.28 || rel > 0.72) {
        const sibs = (index.children.get(node.parentId) ?? []).map((n) => n.id).filter((n) => n !== dragId);
        const at = sibs.indexOf(id);
        const above = rel < 0.28;
        const after = above ? (at <= 0 ? null : sibs[at - 1]!) : id;
        const p = toView(b.x, above ? b.y - 3 : b.y + b.height + 3);
        return { parentId: node.parentId, afterId: after, container: node.parentId, line: { x: p.x, y: p.y, w: b.width * v.k } };
      }
      const kids = index.children.get(id) ?? [];
      const last = [...kids].reverse().find((k) => k.id !== dragId);
      const p = toView(b.x + b.width, b.y + b.height / 2);
      return { parentId: id, afterId: last?.id ?? null, container: id, line: { x: p.x, y: p.y, w: 0 } };
    }
    // Over the root sheet: the top level, last.
    if (rootBox && px >= rootBox.x && px <= rootBox.x + rootBox.width && py >= rootBox.y && py <= rootBox.y + rootBox.height) {
      const top = (index.children.get(null) ?? []).filter((n) => n.id !== dragId);
      const p = toView(rootBox.x + rootBox.width, rootBox.y + rootBox.height / 2);
      return { parentId: null, afterId: top[top.length - 1]?.id ?? null, container: ROOT_KEY, line: { x: p.x, y: p.y, w: 0 } };
    }
    return null;
  };
  const dnd = useDrag({
    enabled: !s.readOnly && !s.editing,
    hit,
    onDrop: (id, spec) => s.applyPlan(moveUnder(doc, id, spec.parentId, spec.afterId), { select: id, done: "Moved" }),
  });

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!(e.metaKey || e.ctrlKey) || (e.target as HTMLElement).tagName === "INPUT") return;
    if (e.key === "=" || e.key === "+") {
      e.preventDefault();
      zoomAt(1.2, undefined, undefined, true);
    } else if (e.key === "-" || e.key === "_") {
      e.preventDefault();
      zoomAt(1 / 1.2, undefined, undefined, true);
    } else if (e.key === "0") {
      e.preventDefault();
      reset();
    }
  };

  // The draft floats beside the node it follows (or the parent it goes under), above everything.
  const draftBox = (() => {
    const d = s.draft;
    if (!d) return null;
    if (d.afterId) {
      const b = boxes.get(d.afterId);
      return b ? { x: b.x, y: b.y + b.height + 8 } : null;
    }
    if (d.parentId === null) return rootBox ? { x: rootBox.x + rootBox.width + 24, y: rootBox.y + rootBox.height + 8 } : { x: 0, y: 0 };
    const b = boxes.get(d.parentId);
    return b ? { x: b.x + b.width + 24, y: b.y } : null;
  })();

  const nodes = useMemo(
    () => layout.boxes.filter((b): b is LiveLayoutBox & { id: string } => b.id !== null),
    [layout],
  );

  return (
    <div className="lv-canvaswrap" data-testid="map-canvas">
      <LooseTray />
      <div
        ref={wrapRef}
        className="lv-canvas"
        role="application"
        aria-label={`${s.title}, map canvas. The outline view reads the same map as a list.`}
        onPointerDown={onGroundDown}
        onKeyDown={onKeyDown}
      >
        <div ref={planeRef} className="lv-plane" style={{ width: layout.width, height: layout.height }}>
          <svg className="lv-edges" width={layout.width} height={layout.height} aria-hidden="true">
            {layout.edges.map((e) => (
              <path key={`${e.from ?? "r"}-${e.to}`} d={e.path} className={doc.unseen.includes(e.to) ? "is-new" : undefined} />
            ))}
          </svg>
          {rootBox ? (
            <div
              className="lv-node is-root"
              data-node-id={ROOT_KEY}
              data-drop={dnd.drag?.spec?.container === ROOT_KEY || undefined}
              style={{ left: rootBox.x, top: rootBox.y, width: rootBox.width, height: rootBox.height }}
              tabIndex={tabStop === ROOT_KEY ? 0 : -1}
              role="button"
              aria-label={`${s.title}, the title. Tab adds a thought under it.`}
              onClick={() => s.select(null)}
              onKeyDown={(e) => {
                if (s.readOnly || (e.target as HTMLElement).tagName === "INPUT") return;
                if ((e.key === "Tab" && !e.shiftKey) || e.key === "Enter") {
                  e.preventDefault();
                  s.startDraft({ parentId: null });
                } else if (e.key === "ArrowRight") {
                  const first = index.children.get(null)?.[0];
                  if (first) {
                    e.preventDefault();
                    s.select(first.id);
                    s.focusSoon(first.id);
                  }
                }
              }}
            >
              <span>{plain(s.title)}</span>
              {!s.readOnly ? (
                <button type="button" className="lv-plusbtn" aria-label="Add a thought under the title" tabIndex={-1} onClick={() => s.startDraft({ parentId: null })}>
                  <Icon name="plus" size={14} />
                </button>
              ) : null}
            </div>
          ) : null}
          {nodes.map((b) => (
            <MapNode key={b.id} box={b} nav={nav} tabStop={tabStop === b.id} dnd={dnd} />
          ))}
          {s.draft && draftBox ? (
            <div className="lv-overlay is-draft" style={{ left: draftBox.x, top: draftBox.y }} key={`d${s.draft.token}`}>
              <InlineEdit initial="" max={s.limit} label="New thought" placeholder="A thought, then Return" onCommit={(t, via) => s.commitDraft(t, via === "enter")} onCancel={s.cancelEdit} />
            </div>
          ) : null}
        </div>
        {doc.nodes.length === 0 ? (
          <div className="lv-empty is-canvas" data-testid="live-empty">
            <p className="state-title">Only the title so far.</p>
            <p className="state-sub">Add a thought under it, or ask an agent to start. What they add arrives marked new.</p>
          </div>
        ) : null}
        <div className="lv-float" hidden={s.readOnly}>
          {nodes.flatMap((b) => s.requestsFor(b.id).map((r) => <WaitingLine key={r.requestId} request={r} />))}
          {s.requestsFor(null).map((r) => (
            <WaitingLine key={r.requestId} request={r} />
          ))}
          {s.selected ? s.proposalsFor(s.selected).map(({ proposal, item }) => <ProposalRow key={`${proposal.id}-${item.index}`} proposal={proposal} item={item} />) : null}
        </div>
        <div className="lv-zoom" role="group" aria-label="Zoom">
          <IconButton icon="zoom-out" label="Zoom out" shortcut="⌘−" onClick={() => zoomAt(1 / 1.2, undefined, undefined, true)} />
          <button type="button" className="lv-zoomval tabular" aria-label="Reset zoom" onClick={reset}>
            {Math.round(kShown * 100)}%
          </button>
          <IconButton icon="zoom-in" label="Zoom in" shortcut="⌘+" onClick={() => zoomAt(1.2, undefined, undefined, true)} />
        </div>
      </div>
      {dnd.drag ? <DragGhost drag={dnd.drag} /> : null}
    </div>
  );
}

const MapNode = memo(function MapNode({ box, nav, tabStop, dnd }: { box: LiveLayoutBox & { id: string }; nav: Nav; tabStop: boolean; dnd: ReturnType<typeof useDrag> }) {
  const s = useLiveSession();
  const node = s.doc.nodes.find((n) => n.id === box.id);
  if (!node) return null;
  const selected = s.selected === node.id;
  const isNew = s.doc.unseen.includes(node.id);
  const editing = s.editing === node.id;
  const mine = node.author === "owner";
  const arrived = s.ctl.arrived.has(node.id);
  const hasProposal = !s.readOnly && s.proposalsFor(node.id).length > 0;
  const drop = dnd.drag?.spec?.container === node.id;
  const kids = (s.doc.nodes.filter((n) => n.parentId === node.id)).length;
  const moved = isNew && !s.readOnly ? movedHint(s.ctl.data?.sinceSeen, node.id) : null;
  const label = `${moved ? `${moved}. ` : ""}${liveOutlineLabel("map", {
    id: node.id,
    depth: box.depth,
    text: plain(node.text),
    author: node.author,
    container: false,
    isNew,
    isLoose: false,
    ownerDot: node.author !== "owner" && (node.editedBy === "owner" || node.via === "owner"),
    position: 1,
    setSize: 1,
    childCount: kids,
    collapsed: box.hiddenCount > 0,
    hiddenCount: box.hiddenCount,
    parentId: node.parentId,
    parentText: null,
  })} ${marksSentence(node)}`;
  return (
    <div
      className={`lv-node ${mine ? "is-mine" : ""} ${dnd.drag?.id === node.id ? "is-slot" : ""}`}
      style={{ left: box.x, top: box.y, width: box.width, minHeight: box.height, ["--c" as string]: `var(--v6-color-agent-${mine ? "host" : node.author})` }}
      data-node-id={node.id}
      data-new={isNew || undefined}
      data-arriving={arrived || undefined}
      data-proposal={hasProposal || undefined}
      data-drop={drop || undefined}
      data-selected={selected || undefined}
      role="button"
      aria-label={editing ? undefined : label}
      title={moved ?? undefined}
      aria-pressed={selected}
      tabIndex={tabStop ? 0 : -1}
      onPointerDown={(e) => dnd.start(e, node.id, node.text)}
      onClick={() => !dnd.wasDrag() && s.select(node.id)}
      onDoubleClick={() => s.startEdit(node.id)}
      onContextMenu={(e) => {
        e.preventDefault();
        s.openMenu({ x: e.clientX, y: e.clientY, returnFocus: e.currentTarget }, node.id);
      }}
      onKeyDown={(e) => {
        if (isContextMenuKey(e)) {
          e.preventDefault();
          s.openMenu(anchorFor(e.currentTarget), node.id);
          return;
        }
        s.onNodeKey(e, node.id, nav);
      }}
    >
      {isNew ? <span className="lv-bar" aria-hidden="true" /> : null}
      <LeadDot node={node} />
      {editing ? (
        <InlineEdit initial={node.text} max={s.limit} label="Edit text" onCommit={(t) => s.commitEdit(node.id, t)} onCancel={s.cancelEdit} />
      ) : (
        <span className="lv-ntext">
          {plain(node.text)}
          <NodeNote node={node} />
        </span>
      )}
      <SecondDot node={node} />
      {box.hiddenCount > 0 ? (
        <button
          type="button"
          className="lv-plus tabular"
          tabIndex={-1}
          data-no-drag
          aria-label={`${box.hiddenCount} inside. Open the branch`}
          onClick={(e) => {
            e.stopPropagation();
            s.toggleCollapse(node.id, false);
          }}
        >
          +{box.hiddenCount}
        </button>
      ) : null}
      {selected && !s.readOnly ? (
        <button
          type="button"
          className="lv-plusbtn"
          aria-label="Add a thought under this"
          tabIndex={-1}
          data-no-drag
          onClick={(e) => {
            e.stopPropagation();
            s.startDraft({ parentId: node.id });
          }}
        >
          <Icon name="plus" size={14} />
        </button>
      ) : null}
    </div>
  );
});
