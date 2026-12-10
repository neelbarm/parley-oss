// Ownership: the board — columns 248 wide and 16 apart, heads in caption ink 3 with counts over a
// hairline, cards as small sheets: the owner's on surface 2 with no dot, an agent's on surface 1 with its dot, new ones with the author's 2 px
// line and the word New. Cards move by dragging (a lifted card leaves a dashed slot and a line marks the landing place) and with the
// keyboard: ⌥← ⌥→ to the neighbouring column, ⌥↑ ⌥↓ within it, M for a menu. Columns are the owner's alone.
import { indexLiveDoc, liveChildren, type LiveNode } from "@parley/core";
import { useMemo, type MouseEvent } from "react";
import { anchorFor, isContextMenuKey } from "../../ui/ContextMenu";
import { Icon } from "../../ui/icons";
import { DragGhost } from "./ListView";
import { LooseTray } from "./LooseTray";
import { ProposalRow, InlineEdit, LeadDot, NewWord, NodeNote, SecondDot, marksSentence } from "./parts";
import { useLiveSession, type Nav } from "./LiveSession";
import { WaitingLine } from "./WaitingLine";
import { afterForBefore, useDrag, type DropSpec } from "./useDrag";
import { movedHint, moveUnder, nameOf, plain } from "./liveModel";

export function BoardView() {
  const s = useLiveSession();
  const { doc } = s;
  const index = useMemo(() => indexLiveDoc(doc), [doc]);
  const cols = liveChildren(index, null);
  const cardsOf = (id: string) => liveChildren(index, id);

  const nav: Nav = useMemo(() => {
    const colOf = (id: string): LiveNode | null => {
      const n = index.byId.get(id);
      if (!n) return null;
      return n.parentId === null ? n : (index.byId.get(n.parentId) ?? null);
    };
    const flat = (col: LiveNode) => [col.id, ...cardsOf(col.id).map((c) => c.id)];
    const cross = (id: string, dir: -1 | 1): string | null => {
      const col = colOf(id);
      if (!col) return null;
      const at = cols.findIndex((c) => c.id === col.id);
      const to = cols[at + dir];
      if (!to) return null;
      const here = flat(col).indexOf(id);
      const target = flat(to);
      return target[Math.min(here, target.length - 1)] ?? to.id;
    };
    return {
      up: (id) => {
        const col = colOf(id);
        if (!col) return null;
        const f = flat(col);
        return f[f.indexOf(id) - 1] ?? null;
      },
      down: (id) => {
        const col = colOf(id);
        if (!col) return null;
        const f = flat(col);
        return f[f.indexOf(id) + 1] ?? null;
      },
      left: (id) => cross(id, -1),
      right: (id) => cross(id, 1),
    };
  }, [index]);
  const first = cols[0]?.id;
  const tabStop = s.selected && index.byId.has(s.selected) && !index.looseIds.has(s.selected) ? s.selected : first;

  const hit = (x: number, y: number, dragId: string): DropSpec | null => {
    const root = s.rootRef.current;
    if (!root) return null;
    const colEls = [...root.querySelectorAll<HTMLElement>("[data-col-id]")];
    if (colEls.length === 0) return null;
    let best: HTMLElement | null = null;
    let bestD = Infinity;
    for (const el of colEls) {
      const r = el.getBoundingClientRect();
      const d = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
      if (d < bestD) {
        bestD = d;
        best = el;
      }
    }
    if (!best || bestD > 60) return null;
    const colId = best.dataset.colId!;
    const colRect = best.getBoundingClientRect();
    const cards = [...best.querySelectorAll<HTMLElement>("[data-card-id]")].filter((el) => el.dataset.cardId !== dragId);
    const ids = cardsOf(colId).map((c) => c.id);
    for (const el of cards) {
      const r = el.getBoundingClientRect();
      if (y < r.top + r.height / 2) return { parentId: colId, afterId: afterForBefore(ids, el.dataset.cardId!, dragId), container: colId, line: { x: colRect.left, y: r.top - 4, w: colRect.width } };
    }
    const last = cards[cards.length - 1];
    const bottom = last ? last.getBoundingClientRect().bottom + 4 : colRect.top + 36;
    return { parentId: colId, afterId: afterForBefore(ids, null, dragId), container: colId, line: { x: colRect.left, y: bottom, w: colRect.width } };
  };
  const dnd = useDrag({
    enabled: !s.readOnly && !s.editing,
    hit,
    onDrop: (id, spec) => s.applyPlan(moveUnder(doc, id, spec.parentId, spec.afterId), { select: id, done: "Moved" }),
  });

  const cardEl = (n: LiveNode, i: number, count: number, colTitle: string) => {
    const selected = s.selected === n.id;
    const isNew = doc.unseen.includes(n.id);
    const arrived = s.ctl.arrived.has(n.id);
    const editing = s.editing === n.id;
    const mine = n.author === "owner";
    const lifted = dnd.drag?.id === n.id;
    const moved = isNew && !s.readOnly ? movedHint(s.ctl.data?.sinceSeen, n.id) : null;
    const label = `${plain(n.text)}. By ${mine ? "you" : nameOf(n.author)}.${isNew ? " New." : ""}${moved ? ` ${moved}.` : ""} ${i + 1} of ${count} in ${colTitle}.${n.due ? ` Due ${n.due}.` : ""} ${marksSentence(n)}`;
    return (
      <article
        key={n.id}
        className={`lv-card ${mine ? "is-mine" : ""} ${lifted ? "is-slot" : ""}`}
        style={{ ["--c" as string]: `var(--v6-color-agent-${mine ? "host" : n.author})` }}
        data-card-id={n.id}
        data-node-id={n.id}
        data-new={isNew || undefined}
        data-arriving={arrived || undefined}
        role="group"
        aria-roledescription="card"
        aria-label={editing ? undefined : label}
        aria-selected={selected}
        tabIndex={tabStop === n.id ? 0 : -1}
        onPointerDown={(e) => dnd.start(e, n.id, n.text)}
        onClick={() => !dnd.wasDrag() && s.select(n.id)}
        onDoubleClick={() => s.startEdit(n.id)}
        onContextMenu={(e: MouseEvent<HTMLElement>) => {
          e.preventDefault();
          s.openMenu({ x: e.clientX, y: e.clientY, returnFocus: e.currentTarget }, n.id);
        }}
        onKeyDown={(e) => {
          if (isContextMenuKey(e)) {
            e.preventDefault();
            s.openMenu(anchorFor(e.currentTarget), n.id);
            return;
          }
          s.onNodeKey(e, n.id, nav);
        }}
      >
        {isNew ? <span className="lv-bar" aria-hidden="true" /> : null}
        <p className="lv-ctext">
          <LeadDot node={n} />
          {editing ? <InlineEdit initial={n.text} max={s.limit} label="Edit card" onCommit={(t) => s.commitEdit(n.id, t)} onCancel={s.cancelEdit} /> : <span>{plain(n.text)}</span>}
          <SecondDot node={n} />
        </p>
        <NodeNote node={n} />
        {n.due || isNew ? (
          <small>
            {isNew ? <NewWord /> : null}
            {moved ? <>. <span className="lv-moved">{moved}</span></> : null}
            {isNew && n.due ? ". " : ""}
            {n.due ? `Due ${n.due}` : ""}
          </small>
        ) : null}
      </article>
    );
  };

  const draftCard = (parentId: string, afterId: string | null | undefined) =>
    s.draft && s.draft.parentId === parentId && (s.draft.afterId ?? null) === (afterId ?? null) && !s.draft.section ? (
      <article className="lv-card is-mine is-draft" key={`d${s.draft.token}`}>
        <InlineEdit initial="" max={s.limit} label="New card" placeholder="A card, then Return" onCommit={(t, via) => s.commitDraft(t, via === "enter")} onCancel={s.cancelEdit} />
      </article>
    ) : null;

  const columnDraft = s.draft && s.draft.parentId === null ? (
    <section className="lv-col is-draft">
      <InlineEdit initial="" max={s.limit} label="New column" placeholder="Name the column" onCommit={(t) => s.commitDraft(t, false)} onCancel={s.cancelEdit} />
    </section>
  ) : null;

  return (
    <div className="lv-board" role="group" aria-label={`${s.title}, board`}>
      <LooseTray variant="column" />
      {cols.length === 0 && !s.draft ? (
        <div className="lv-empty" data-testid="live-empty">
          <p className="state-title">No columns yet.</p>
          <p className="state-sub">Name the first column. Agents add cards once there is somewhere to put them.</p>
          {s.readOnly ? null : (
            <button type="button" className="btn-well" onClick={() => s.startDraft({ parentId: null })}>
              Add a column
            </button>
          )}
        </div>
      ) : null}
      {cols.map((col) => {
        const cards = cardsOf(col.id);
        const editing = s.editing === col.id;
        const dropHere = dnd.drag?.spec?.container === col.id;
        const reqs = s.requestsFor(col.id);
        return (
          <section key={col.id} className="lv-col" data-col-id={col.id} data-drop={dropHere || undefined} aria-label={`${plain(col.text)}, ${cards.length} ${cards.length === 1 ? "card" : "cards"}`}>
            <h3
              className="lv-chead"
              role="heading"
              aria-level={3}
              data-node-id={col.id}
              tabIndex={tabStop === col.id ? 0 : -1}
              onClick={() => s.select(col.id)}
              onDoubleClick={() => s.startEdit(col.id)}
              onContextMenu={(e) => {
                e.preventDefault();
                s.openMenu({ x: e.clientX, y: e.clientY, returnFocus: e.currentTarget }, col.id);
              }}
              onKeyDown={(e) => {
                if (isContextMenuKey(e)) {
                  e.preventDefault();
                  s.openMenu(anchorFor(e.currentTarget), col.id);
                  return;
                }
                s.onNodeKey(e, col.id, nav);
              }}
            >
              {editing ? <InlineEdit initial={col.text} max={s.limit} label="Edit column name" onCommit={(t) => s.commitEdit(col.id, t)} onCancel={s.cancelEdit} /> : <span>{plain(col.text)}</span>}
              <span className="tabular">{cards.length}</span>
            </h3>
            <div className="lv-cards">
              {cards.map((c, i) => (
                <div key={c.id} className="lv-cardwrap">
                  {cardEl(c, i, cards.length, plain(col.text))}
                  {s.requestsFor(c.id).map((r) => (
                    <WaitingLine key={r.requestId} request={r} />
                  ))}
                  {s.proposalsFor(c.id).map(({ proposal, item }) => (
                    <ProposalRow key={`${proposal.id}-${item.index}`} proposal={proposal} item={item} depth={1} />
                  ))}
                  {draftCard(col.id, c.id)}
                </div>
              ))}
              {draftCard(col.id, null)}
              {reqs.map((r) => (
                <WaitingLine key={r.requestId} request={r} />
              ))}
            </div>
            {s.readOnly ? null : (
              <button type="button" className="lv-add" onClick={() => s.startDraft({ parentId: col.id })}>
                <Icon name="plus" size={14} />
                Add a card
              </button>
            )}
          </section>
        );
      })}
      {columnDraft}
      {!s.readOnly && cols.length > 0 && !s.draft ? (
        <button type="button" className="lv-add lv-addcol" onClick={() => s.startDraft({ parentId: null })}>
          <Icon name="plus" size={14} />
          Add a column
        </button>
      ) : null}
      {s.requestsFor(null).map((r) => (
        <WaitingLine key={r.requestId} request={r} />
      ))}
      {dnd.drag ? <DragGhost drag={dnd.drag} /> : null}
    </div>
  );
}
