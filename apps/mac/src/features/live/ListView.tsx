// Ownership: the list — one column 600 wide, sections optional, rows 40 high: a checkbox, the text, a due
// day, and at the right end the dot of whoever added it. Space ticks, Return adds below, E edits, ⌥↑ ⌥↓ reorder (across sections),
// M moves; a grip drags the same move. New rows carry the author's line and the word New. Done rows stay where they are.
import { indexLiveDoc, liveChildren, type LiveNode } from "@parley/core";
import { useMemo, type MouseEvent } from "react";
import { anchorFor, isContextMenuKey } from "../../ui/ContextMenu";
import { Dot } from "../../ui/Dot";
import { Icon } from "../../ui/icons";
import { LooseTray } from "./LooseTray";
import { ProposalRow, InlineEdit, NewWord, NodeNote, SecondDot, marksSentence } from "./parts";
import { useLiveSession, type Nav } from "./LiveSession";
import { WaitingLine } from "./WaitingLine";
import { afterForBefore, useDrag, type DropSpec } from "./useDrag";
import { movedHint, moveUnder, nameOf, plain } from "./liveModel";

export function ListView() {
  const s = useLiveSession();
  const { doc } = s;
  const index = useMemo(() => indexLiveDoc(doc), [doc]);
  const top = liveChildren(index, null);
  const isSection = (n: LiveNode) => n.done === undefined;
  const order = useMemo(() => {
    const out: string[] = [];
    for (const n of top) {
      out.push(n.id);
      if (isSection(n)) for (const r of liveChildren(index, n.id)) out.push(r.id);
    }
    return out;
  }, [index]);
  const nav: Nav = { up: (id) => order[order.indexOf(id) - 1] ?? null, down: (id) => order[order.indexOf(id) + 1] ?? null };
  const tabStop = s.selected && order.includes(s.selected) ? s.selected : order[0];

  const hit = (x: number, y: number, dragId: string): DropSpec | null => {
    const root = s.rootRef.current;
    if (!root) return null;
    const rows = [...root.querySelectorAll<HTMLElement>("[data-row-id]")];
    const box = (root.querySelector(".lv-list") as HTMLElement | null)?.getBoundingClientRect();
    if (!box || x < box.left - 40 || x > box.right + 40) return null;
    for (const el of rows) {
      const id = el.dataset.rowId!;
      if (id === dragId) continue;
      const r = el.getBoundingClientRect();
      if (y > r.bottom) continue;
      const node = index.byId.get(id)!;
      if (isSection(node)) return { parentId: id, afterId: null, container: id, line: { x: r.left + 20, y: r.bottom, w: r.width - 20 } };
      const sibs = liveChildren(index, node.parentId).map((n) => n.id);
      const before = y < r.top + r.height / 2;
      if (before) return { parentId: node.parentId, afterId: afterForBefore(sibs, id, dragId), container: node.parentId, line: { x: r.left, y: r.top, w: r.width } };
      const next = sibs[sibs.indexOf(id) + 1] ?? null;
      return { parentId: node.parentId, afterId: id, container: node.parentId, line: { x: r.left, y: r.bottom, w: r.width }, ...(next ? {} : {}) };
    }
    const last = rows[rows.length - 1];
    if (!last) return null;
    const r = last.getBoundingClientRect();
    return { parentId: null, afterId: afterForBefore(top.map((n) => n.id), null, dragId), line: { x: r.left, y: r.bottom, w: r.width } };
  };
  const dnd = useDrag({
    enabled: !s.readOnly && !s.editing,
    hit,
    onDrop: (id, spec) => s.applyPlan(moveUnder(doc, id, spec.parentId, spec.afterId), { select: id, done: "Moved" }),
  });

  const draftFor = (parentId: string | null, afterId: string | null | undefined) =>
    s.draft && s.draft.parentId === parentId && (s.draft.afterId ?? null) === (afterId ?? null) ? (
      <li className="lv-lrow is-draft" key={`d${s.draft.token}`}>
        <span className="lv-box" aria-hidden="true" />
        <InlineEdit initial="" max={s.limit} label="New row" placeholder="A row, then Return" onCommit={(t, via) => s.commitDraft(t, via === "enter")} onCancel={s.cancelEdit} />
      </li>
    ) : null;
  const sectionDraft = s.draft?.section && s.draft.parentId === null ? (
    <div className="lv-lhead is-draft">
      <InlineEdit initial="" max={s.limit} label="New section" placeholder="A section name" onCommit={(t) => s.commitDraft(t, false)} onCancel={s.cancelEdit} />
    </div>
  ) : null;

  const rowOf = (n: LiveNode, i: number, siblings: readonly LiveNode[]) => {
    const selected = s.selected === n.id;
    const arrived = s.ctl.arrived.has(n.id);
    const isNew = doc.unseen.includes(n.id);
    const editing = s.editing === n.id;
    const moved = isNew && !s.readOnly ? movedHint(s.ctl.data?.sinceSeen, n.id) : null;
    const label = `${plain(n.text)}. ${n.done ? "Done" : "Not done"}. Added by ${n.author === "owner" ? "you" : nameOf(n.author)}.${isNew ? " New." : ""}${moved ? ` ${moved}.` : ""}${n.due ? ` Due ${n.due}.` : ""} ${i + 1} of ${siblings.length}${n.parentId ? ` in ${plain(index.byId.get(n.parentId)?.text)}` : ""}. ${marksSentence(n)}`;
    const dragging = dnd.drag?.id === n.id;
    return (
      <li
        key={n.id}
        className={`lv-lrow ${n.done ? "is-done" : ""} ${dragging ? "is-slot" : ""}`}
        data-row-id={n.id}
        data-node-id={n.id}
        data-new={isNew || undefined}
        data-arriving={arrived || undefined}
        style={{ ["--c" as string]: `var(--v6-color-agent-${n.author === "owner" ? "host" : n.author})` }}
        role="checkbox"
        aria-checked={n.done === true}
        aria-label={editing ? undefined : label}
        aria-selected={selected}
        tabIndex={tabStop === n.id ? 0 : -1}
        onPointerDown={(e) => dnd.start(e, n.id, n.text)}
        onClick={(e) => {
          if (dnd.wasDrag()) return;
          if ((e.target as HTMLElement).closest(".lv-box")) return;
          s.select(n.id);
        }}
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
        {s.readOnly ? null : <span className="lv-grip" aria-hidden="true"><Icon name="grip" size={14} /></span>}
        <button
          type="button"
          className="lv-box"
          role="presentation"
          tabIndex={-1}
          data-no-drag
          disabled={s.readOnly}
          data-done={n.done === true}
          aria-hidden="true"
          onClick={() => s.tickNode(n.id)}
        >
          {n.done ? <Icon name="check" size={12} stroke={2} /> : null}
        </button>
        {editing ? (
          <InlineEdit initial={n.text} max={s.limit} label="Edit row" onCommit={(t) => s.commitEdit(n.id, t)} onCancel={s.cancelEdit} />
        ) : (
          <span className="lv-ltext">{plain(n.text)}</span>
        )}
        <NodeNote node={n} />
        {isNew ? <NewWord /> : null}
        {moved ? <span className="lv-moved">{moved}</span> : null}
        {n.due ? <span className="lv-due tabular">{n.due}</span> : null}
        <SecondDot node={n} />
        {n.author === "owner" ? <Dot handle="owner" size={7} className="lv-own" /> : <Dot handle={n.author} />}
      </li>
    );
  };

  const sections = top.filter(isSection);
  const empty = top.length === 0 && !s.draft;

  return (
    <div className="lv-list-wrap">
      <LooseTray />
      <div className="lv-list" role="group" aria-label={`${s.title}, list`}>
        {empty ? (
          <div className="lv-empty" data-testid="live-empty">
            <p className="state-title">Nothing on this list yet.</p>
            <p className="state-sub">Add the first row. Agents in the room can add rows too, and theirs arrive marked new.</p>
            {s.readOnly ? null : (
              <button type="button" className="btn-well" onClick={() => s.startDraft({ parentId: null })}>
                Add a row
              </button>
            )}
          </div>
        ) : null}
        {top.map((n, ti) => {
          if (!isSection(n)) {
            return (
              <ul key={n.id} className="lv-lrows">
                {rowOf(n, ti, top)}
                {draftFor(null, n.id)}
              </ul>
            );
          }
          const rows = liveChildren(index, n.id);
          const done = rows.filter((r) => r.done).length;
          const proposals = s.proposalsFor(n.id);
          return (
            <section key={n.id} className="lv-lsection" aria-label={plain(n.text)} data-drop={dnd.drag?.spec?.container === n.id || undefined}>
              <h3
                className="lv-lhead"
                role="heading"
                aria-level={3}
                tabIndex={tabStop === n.id ? 0 : -1}
                data-row-id={n.id}
                data-node-id={n.id}
                onClick={() => s.select(n.id)}
                onDoubleClick={() => s.startEdit(n.id)}
                onKeyDown={(e) => {
                  if (isContextMenuKey(e)) {
                    e.preventDefault();
                    s.openMenu(anchorFor(e.currentTarget), n.id);
                    return;
                  }
                  s.onNodeKey(e, n.id, nav);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  s.openMenu({ x: e.clientX, y: e.clientY, returnFocus: e.currentTarget }, n.id);
                }}
              >
                {s.editing === n.id ? <InlineEdit initial={n.text} max={s.limit} label="Edit section" onCommit={(t) => s.commitEdit(n.id, t)} onCancel={s.cancelEdit} /> : <span>{plain(n.text)}</span>}
                <span className="lv-lcount tabular">
                  {done} of {rows.length}
                </span>
              </h3>
              <ul className="lv-lrows">
                {rows.map((r, i) => (
                  <li key={r.id} className="lv-lwrap">
                    <ul className="lv-lrows">{rowOf(r, i, rows)}</ul>
                    {s.requestsFor(r.id).map((q) => (
                      <WaitingLine key={q.requestId} request={q} />
                    ))}
                    {s.proposalsFor(r.id).map(({ proposal, item }) => (
                      <div key={`${proposal.id}-${item.index}`} className="lv-lprop">
                        <ProposalRow proposal={proposal} item={item} />
                      </div>
                    ))}
                    {draftFor(n.id, r.id) ? <ul className="lv-lrows">{draftFor(n.id, r.id)}</ul> : null}
                  </li>
                ))}
                {s.draft && s.draft.parentId === n.id && (s.draft.afterId ?? null) === null ? <ul className="lv-lrows">{draftFor(n.id, null)}</ul> : null}
              </ul>
              {proposals.map(({ proposal, item }) => (
                <ProposalRow key={`${proposal.id}-${item.index}`} proposal={proposal} item={item} />
              ))}
              {s.readOnly ? null : (
                <button type="button" className="lv-add" onClick={() => s.startDraft({ parentId: n.id })}>
                  <Icon name="plus" size={14} />
                  Add a row
                </button>
              )}
            </section>
          );
        })}
        {sectionDraft}
        {s.requestsFor(null).map((q) => (
          <WaitingLine key={q.requestId} request={q} />
        ))}
        {s.proposalsFor(null).map(({ proposal, item }) => (
          <ProposalRow key={`top-${proposal.id}-${item.index}`} proposal={proposal} item={item} />
        ))}
        {!s.readOnly && !empty ? (
          <div className="lv-ladd-row">
            {sections.length === 0 || top.some((n) => !isSection(n)) ? (
              <button type="button" className="lv-add" onClick={() => s.startDraft({ parentId: null })}>
                <Icon name="plus" size={14} />
                Add a row
              </button>
            ) : null}
            <button type="button" className="lv-add" onClick={() => s.startDraft({ parentId: null, section: true })}>
              <Icon name="plus" size={14} />
              Add a section
            </button>
          </div>
        ) : null}
        {s.draft && s.draft.parentId === null && !s.draft.section && (s.draft.afterId ?? null) === null ? (
          <ul className="lv-lrows">{draftFor(null, null)}</ul>
        ) : null}
      </div>
      {dnd.drag ? <DragGhost drag={dnd.drag} /> : null}
    </div>
  );
}

export function DragGhost({ drag }: { drag: NonNullable<ReturnType<typeof useDrag>["drag"]> }) {
  return (
    <>
      <div className="lv-lift" style={{ left: drag.x - drag.dx, top: drag.y - drag.dy, width: drag.w, height: drag.h }} aria-hidden="true">
        <span>{plain(drag.label)}</span>
      </div>
      {drag.spec ? <div className="lv-dropline" style={{ left: drag.spec.line.x, top: drag.spec.line.y - 1, width: drag.spec.line.w }} aria-hidden="true" /> : null}
    </>
  );
}
