// Ownership: boards, maps and lists. Card previews: a board's first columns with counts and
// their first two cards as surface 2 chips; a map's root and first branches as an outline with author dots; a list's first rows.
// Viewers: board columns 248 wide and 16 apart (dragging lifts a card with the overlay elevation at 1.02 and leaves a dashed slot),
// the map as a canvas of small cards joined by 1 px curves, the list as 40 px rows. The Mac app has no board, map or list data yet,
// so these render from plain models (the demo gallery feeds them).
import type { ParticipantHandle } from "@parley/core";
import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Dot } from "../../ui/Dot";
import { Icon, type IconName } from "../../ui/icons";
import { CardFooter, CardHeader } from "./Card";

type Who = ParticipantHandle | string;

export type BoardCard = { id: string; text: string; author: Who; meta?: string; isNew?: boolean; proposal?: boolean };
export type BoardColumn = { id: string; title: string; cards: BoardCard[] };
export type BoardModel = { title: string; columns: BoardColumn[] };
export type MapNode = { id: string; text: string; author: Who; isNew?: boolean; children?: MapNode[] };
export type ListItem = { id: string; text: string; done: boolean; due?: string; adder: Who };

function nameOf(h: Who): string {
  return h === "owner" ? "You" : String(h).replace(/^./, (c) => c.toUpperCase());
}

/** The card around a board, map or list preview: header, the preview, and a footer of kind, count, room and dots. */
export function ObjectCard({ icon, title, meta, footer, dots, children }: { icon: IconName; title: string; meta?: string; footer: string; dots: Who[]; children: ReactNode }) {
  return (
    <div className="c-card object-card">
      <CardHeader icon={icon} title={title} meta={meta} />
      <div className="c-body">{children}</div>
      <CardFooter dots={dots} dotsLabel={dots.map(nameOf).join(", ")}>
        {footer}
      </CardFooter>
    </div>
  );
}

export function BoardPreview({ board }: { board: BoardModel }) {
  return (
    <div className="board-mini">
      {board.columns.slice(0, 3).map((c) => (
        <div key={c.id} className="board-mini-col">
          <h6>
            <span>{c.title}</span>
            <span className="tabular">{c.cards.length}</span>
          </h6>
          {c.cards.slice(0, 2).map((card) => (
            <p key={card.id} className={`board-chip hue-${card.author} ${card.isNew ? "is-new" : ""}`}>
              {card.author === "owner" ? null : <Dot handle={card.author} small />}
              <span>{card.text}</span>
            </p>
          ))}
        </div>
      ))}
    </div>
  );
}

export function MapPreview({ root }: { root: MapNode }) {
  return (
    <ul className="map-outline">
      <li className="is-root">
        <Dot handle={root.author} small />
        <span>{root.text}</span>
      </li>
      {(root.children ?? []).slice(0, 4).map((n) => (
        <li key={n.id}>
          <Dot handle={n.author} small />
          <span>{n.text}</span>
        </li>
      ))}
    </ul>
  );
}

export function ListPreview({ items }: { items: ListItem[] }) {
  return (
    <ul className="list-mini">
      {items.slice(0, 4).map((i) => (
        <li key={i.id} className={i.done ? "is-done" : ""}>
          <span className="doc-todo-box" aria-hidden="true">
            {i.done ? <Icon name="check" size={12} stroke={2} /> : null}
          </span>
          <span>{i.text}</span>
        </li>
      ))}
    </ul>
  );
}

// ---------- Board viewer ----------

type Drag = { cardId: string; fromCol: string; dx: number; dy: number; x: number; y: number; w: number; overCol: string; overIndex: number };

/** The board on the Mac: columns 248 wide, 16 apart. Cards move by dragging; a lifted card leaves a dashed slot where it lands. */
export function BoardView({ board, initialDrag }: { board: BoardModel; initialDrag?: { cardId: string; toCol: string; toIndex: number; x: number; y: number } }) {
  const [cols, setCols] = useState(board.columns);
  const rootRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(() => {
    if (!initialDrag) return null;
    const from = board.columns.find((c) => c.cards.some((k) => k.id === initialDrag.cardId));
    return from ? { cardId: initialDrag.cardId, fromCol: from.id, dx: 0, dy: 0, x: initialDrag.x, y: initialDrag.y, w: 248, overCol: initialDrag.toCol, overIndex: initialDrag.toIndex } : null;
  });
  const dragged = useMemo(() => (drag ? cols.flatMap((c) => c.cards).find((c) => c.id === drag.cardId) ?? null : null), [drag, cols]);

  const where = (clientX: number, clientY: number): { col: string; index: number } | null => {
    const root = rootRef.current;
    if (!root) return null;
    for (const colEl of Array.from(root.querySelectorAll<HTMLElement>("[data-col]"))) {
      const r = colEl.getBoundingClientRect();
      if (clientX < r.left - 8 || clientX > r.right + 8) continue;
      const cards = Array.from(colEl.querySelectorAll<HTMLElement>("[data-card]:not(.is-lifted)"));
      let index = cards.length;
      for (let i = 0; i < cards.length; i += 1) {
        const cr = cards[i]!.getBoundingClientRect();
        if (clientY < cr.top + cr.height / 2) {
          index = i;
          break;
        }
      }
      return { col: colEl.dataset["col"]!, index };
    }
    return null;
  };

  const start = (e: ReactPointerEvent<HTMLElement>, card: BoardCard, colId: string) => {
    if (e.button !== 0 || card.proposal) return;
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    const sx = e.clientX;
    const sy = e.clientY;
    let lifted = false;
    const move = (ev: PointerEvent) => {
      if (!lifted && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
      lifted = true;
      const over = where(ev.clientX, ev.clientY);
      setDrag((d) => ({
        cardId: card.id,
        fromCol: colId,
        dx: sx - r.left,
        dy: sy - r.top,
        x: ev.clientX,
        y: ev.clientY,
        w: r.width,
        overCol: over?.col ?? d?.overCol ?? colId,
        overIndex: over?.index ?? d?.overIndex ?? 0,
      }));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setDrag((d) => {
        if (d && lifted) {
          setCols((cs) => {
            const moving = cs.flatMap((c) => c.cards).find((c) => c.id === d.cardId);
            if (!moving) return cs;
            const without = cs.map((c) => ({ ...c, cards: c.cards.filter((k) => k.id !== d.cardId) }));
            return without.map((c) => (c.id === d.overCol ? { ...c, cards: [...c.cards.slice(0, d.overIndex), moving, ...c.cards.slice(d.overIndex)] } : c));
          });
        }
        return null;
      });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <div className="board-view" ref={rootRef}>
      {cols.map((col) => {
        const cards = col.cards.filter((c) => c.id !== drag?.cardId);
        return (
          <section key={col.id} className="board-col" data-col={col.id} aria-label={col.title}>
            <h3 className="board-head">
              <span>{col.title}</span>
              <span className="tabular">{cards.length + (drag && drag.overCol === col.id ? 1 : 0)}</span>
            </h3>
            <div className="board-cards">
              {cards.map((card, i) => (
                <FragmentWithSlot key={card.id} slot={drag !== null && drag.overCol === col.id && drag.overIndex === i}>
                  <BoardCardView card={card} onPointerDown={(e) => start(e, card, col.id)} />
                </FragmentWithSlot>
              ))}
              {drag && drag.overCol === col.id && drag.overIndex >= cards.length ? <div className="board-slot" aria-hidden="true" /> : null}
              <button type="button" className="board-add">
                <Icon name="plus" size={14} />
                Add a card
              </button>
            </div>
          </section>
        );
      })}
      {drag && dragged ? (
        <div className="board-lift" style={{ left: drag.x - drag.dx, top: drag.y - drag.dy, width: drag.w }} aria-hidden="true">
          <BoardCardView card={dragged} lifted />
        </div>
      ) : null}
    </div>
  );
}

function FragmentWithSlot({ slot, children }: { slot: boolean; children: ReactNode }) {
  return (
    <>
      {slot ? <div className="board-slot" aria-hidden="true" /> : null}
      {children}
    </>
  );
}

function BoardCardView({ card, lifted, onPointerDown }: { card: BoardCard; lifted?: boolean; onPointerDown?: (e: ReactPointerEvent<HTMLElement>) => void }) {
  const mine = card.author === "owner";
  if (card.proposal) {
    return (
      <article className={`board-card is-proposal hue-${card.author}`} data-card={card.id}>
        <p className="board-who">
          <Dot handle={card.author} small />
          {nameOf(card.author)} suggests
        </p>
        <p className="board-text">{card.text}</p>
        <div className="board-acts">
          <button type="button" className="btn-well btn-compact">
            Reject
          </button>
          <button type="button" className="btn-primary btn-compact">
            Accept
          </button>
        </div>
      </article>
    );
  }
  return (
    <article
      className={`board-card hue-${card.author} ${mine ? "is-mine" : ""} ${card.isNew ? "is-new" : ""} ${lifted ? "is-lifted" : ""}`}
      data-card={card.id}
      onPointerDown={onPointerDown}
    >
      <p className="board-text">
        {mine ? null : <Dot handle={card.author} />}
        <span>{card.text}</span>
      </p>
      {card.meta || card.isNew ? <small className="tabular">{[card.isNew ? "New." : null, card.meta].filter(Boolean).join(" ")}</small> : null}
    </article>
  );
}

// ---------- Map canvas ----------

const NODE_W = 184;
const NODE_H = 36;
const COL_GAP = 64;
const ROW_GAP = 14;

type Placed = { node: MapNode; x: number; y: number; depth: number };

function layout(root: MapNode): { placed: Placed[]; edges: [Placed, Placed][]; width: number; height: number } {
  const placed: Placed[] = [];
  const edges: [Placed, Placed][] = [];
  let row = 0;
  const walk = (n: MapNode, depth: number): Placed => {
    const kids = (n.children ?? []).map((c) => walk(c, depth + 1));
    const y = kids.length > 0 ? (kids[0]!.y + kids[kids.length - 1]!.y) / 2 : row++ * (NODE_H + ROW_GAP);
    const p = { node: n, x: depth * (NODE_W + COL_GAP), y, depth };
    placed.push(p);
    for (const k of kids) edges.push([p, k]);
    return p;
  };
  walk(root, 0);
  const width = Math.max(...placed.map((p) => p.x)) + NODE_W;
  const height = Math.max(...placed.map((p) => p.y)) + NODE_H;
  return { placed, edges, width, height };
}

/** The map on the Mac: nodes are small cards (8 / 10 padding, radius 8), edges are 1 px line.strong curves. */
export function MapCanvas({ root }: { root: MapNode }) {
  const { placed, edges, width, height } = useMemo(() => layout(root), [root]);
  return (
    <div className="map-canvas">
      <div className="map-plane" style={{ width, height }}>
        <svg className="map-edges" width={width} height={height} aria-hidden="true">
          {edges.map(([a, b]) => {
            const x1 = a.x + NODE_W;
            const y1 = a.y + NODE_H / 2;
            const x2 = b.x;
            const y2 = b.y + NODE_H / 2;
            const mx = (x1 + x2) / 2;
            return <path key={`${a.node.id}-${b.node.id}`} d={`M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`} />;
          })}
        </svg>
        {placed.map((p) => (
          <div key={p.node.id} className={`map-node hue-${p.node.author} ${p.node.isNew ? "is-new" : ""} ${p.depth === 0 ? "is-root" : ""}`} style={{ left: p.x, top: p.y, width: NODE_W }}>
            <Dot handle={p.node.author} small />
            <span>{p.node.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------- List viewer ----------

/** Rows 40 px: a checkbox, the text in body, the due day in caption, the adder's dot at the right. */
export function ListView({ items: initial }: { items: ListItem[] }) {
  const [items, setItems] = useState(initial);
  return (
    <ul className="list-view">
      {items.map((i) => (
        <li key={i.id} className={i.done ? "is-done" : ""}>
          <button
            type="button"
            role="checkbox"
            aria-checked={i.done}
            className="doc-todo-item"
            onClick={() => setItems((xs) => xs.map((x) => (x.id === i.id ? { ...x, done: !x.done } : x)))}
          >
            <span className="doc-todo-box" aria-hidden="true">
              {i.done ? <Icon name="check" size={12} stroke={2} /> : null}
            </span>
            <span className="doc-todo-label">{i.text}</span>
          </button>
          {i.due ? <span className="list-due tabular">{i.due}</span> : null}
          <Dot handle={i.adder} small />
        </li>
      ))}
    </ul>
  );
}
