// Ownership: the outline — the same tree as an indented list, the view VoiceOver reads for every kind and the way
// into a map without the canvas. Rows are tree items: arrows move, ← → close and open, and every key of 6.4 works here. Loose is a
// group before the tree. All text is plain.
import { liveOutline, liveOutlineLabel, type LiveOutlineRow } from "@parley/core";
import { useMemo, type MouseEvent } from "react";
import { anchorFor, isContextMenuKey } from "../../ui/ContextMenu";
import { Icon } from "../../ui/icons";
import { LooseTray } from "./LooseTray";
import { ProposalRow, InlineEdit, LeadDot, NewWord, NodeNote, SecondDot, marksSentence } from "./parts";
import { useLiveSession, type Nav } from "./LiveSession";
import { WaitingLine } from "./WaitingLine";
import { movedHint, plain } from "./liveModel";

const STEP = 26;

export function OutlineView() {
  const s = useLiveSession();
  const { doc, kind } = s;
  const outline = useMemo(() => liveOutline(doc, { collapsed: s.collapsed }), [doc, s.collapsed]);
  const rows = outline.rows;
  const byId = useMemo(() => new Map(doc.nodes.map((n) => [n.id, n])), [doc.nodes]);
  const visible = useMemo(() => rows.map((r) => r.id), [rows]);

  const nav: Nav = {
    up: (id) => visible[visible.indexOf(id) - 1] ?? null,
    down: (id) => visible[visible.indexOf(id) + 1] ?? null,
    left: (id) => byId.get(id)?.parentId ?? null,
    right: (id) => {
      const i = visible.indexOf(id);
      const next = rows[i + 1];
      return next && next.parentId === id ? next.id : null;
    },
  };
  const tabStop = s.selected && visible.includes(s.selected) ? s.selected : visible[0];

  // The draft row sits after the whole visible subtree of the node it follows (or of the parent it goes under).
  const draftAfter = (() => {
    const d = s.draft;
    if (!d) return null;
    const anchor = d.afterId ?? d.parentId;
    if (anchor === null) return { at: rows.length - 1, depth: 1 };
    const i = visible.indexOf(anchor);
    if (i < 0) return { at: rows.length - 1, depth: 1 };
    const from = rows[i]!;
    let end = i;
    while (rows[end + 1] && rows[end + 1]!.depth > from.depth) end += 1;
    const depth = d.afterId !== undefined && d.afterId !== null ? from.depth : from.depth + 1;
    return { at: end, depth: d.parentId === null && d.afterId == null ? 1 : depth };
  })();

  const draftRow = s.draft ? (
    <div className="lv-orow is-draft" role="treeitem" aria-level={draftAfter?.depth ?? 1} aria-selected="true" style={{ paddingLeft: ((draftAfter?.depth ?? 1) - 1) * STEP + 12 }} key={`draft-${s.draft.token}`}>
      <InlineEdit
        initial=""
        max={s.limit}
        label={kind === "list" ? "New row" : kind === "board" ? "New card" : "New thought"}
        placeholder={kind === "map" ? "A thought, then Return" : "Type, then Return"}
        onCommit={(t, via) => s.commitDraft(t, via === "enter")}
        onCancel={s.cancelEdit}
      />
    </div>
  ) : null;

  return (
    <div className="lv-outline" role="tree" aria-label={`${s.title}, outline`}>
      <LooseTray />
      {rows.length === 0 && !s.draft ? <EmptyOutline /> : null}
      {s.draft && draftAfter && draftAfter.at < 0 ? draftRow : null}
      {rows.map((row, i) => {
        const props = s.proposalsFor(row.id);
        return (
          <div key={row.id} className="lv-ogroup">
            <OutlineRow row={row} tabStop={tabStop === row.id} nav={nav} />
            {s.requestsFor(row.id).map((r) => (
              <div key={r.requestId} style={{ paddingLeft: row.depth * STEP + 12 }}>
                <WaitingLine request={r} />
              </div>
            ))}
            {props.map(({ proposal, item }) => (
              <div key={`${proposal.id}-${item.index}`} style={{ paddingLeft: row.depth * STEP }}>
                <ProposalRow proposal={proposal} item={item} />
              </div>
            ))}
            {s.draft && draftAfter && draftAfter.at === i ? draftRow : null}
          </div>
        );
      })}
      {s.proposalsFor(null).map(({ proposal, item }) => (
        <div key={`top-${proposal.id}-${item.index}`}>
          <ProposalRow proposal={proposal} item={item} />
        </div>
      ))}
      {s.requestsFor(null).map((r) => (
        <WaitingLine key={r.requestId} request={r} />
      ))}
    </div>
  );
}

function EmptyOutline() {
  const s = useLiveSession();
  const board = s.kind === "board";
  const list = s.kind === "list";
  return (
    <div className="lv-empty" data-testid="live-empty">
      <p className="state-title">{board ? "No columns yet." : list ? "Nothing on this list yet." : "Only the title so far."}</p>
      <p className="state-sub">
        {board
          ? "Name the first column. Agents add cards once there is somewhere to put them."
          : list
            ? "Add the first row. Agents in the room can add rows too, and theirs arrive marked new."
            : "Add a thought under it, or ask an agent to start. What they add arrives marked new."}
      </p>
      {s.readOnly ? null : (
        <button type="button" className="btn-well" onClick={() => s.startDraft({ parentId: null, ...(list ? { section: false } : {}) })}>
          {board ? "Add a column" : list ? "Add a row" : "Add a thought"}
        </button>
      )}
    </div>
  );
}

function OutlineRow({ row, tabStop, nav }: { row: LiveOutlineRow; tabStop: boolean; nav: Nav }) {
  const s = useLiveSession();
  const node = s.doc.nodes.find((n) => n.id === row.id)!;
  const selected = s.selected === row.id;
  const editing = s.editing === row.id;
  const arrived = s.ctl.arrived.has(row.id);
  const moved = row.isNew && !s.readOnly ? movedHint(s.ctl.data?.sinceSeen, row.id) : null;
  const label = `${liveOutlineLabel(s.kind, { ...row, text: plain(row.text) })}${moved ? ` ${moved}.` : ""}${marksSentence(node) ? ` ${marksSentence(node)}.` : ""}`;
  const onContext = (e: MouseEvent<HTMLElement>) => {
    e.preventDefault();
    s.openMenu({ x: e.clientX, y: e.clientY, returnFocus: e.currentTarget }, row.id);
  };
  return (
    <div
      className="lv-orow"
      role="treeitem"
      aria-level={row.depth}
      aria-setsize={row.setSize}
      aria-posinset={row.position}
      aria-selected={selected}
      aria-expanded={row.childCount > 0 ? !row.collapsed : undefined}
      aria-label={editing ? undefined : label}
      tabIndex={tabStop ? 0 : -1}
      data-node-id={row.id}
      data-new={row.isNew || undefined}
      data-arriving={arrived || undefined}
      data-container={row.container || undefined}
      style={{ paddingLeft: (row.depth - 1) * STEP + 12 }}
      onClick={() => s.select(row.id)}
      onDoubleClick={() => s.startEdit(row.id)}
      onContextMenu={onContext}
      onKeyDown={(e) => {
        if (isContextMenuKey(e)) {
          e.preventDefault();
          s.openMenu(anchorFor(e.currentTarget), row.id);
          return;
        }
        s.onNodeKey(e, row.id, nav);
      }}
    >
      {row.isNew ? <span className="lv-bar" style={{ ["--c" as string]: `var(--v6-color-agent-${node.author === "owner" ? "host" : node.author})` }} aria-hidden="true" /> : null}
      <button
        type="button"
        className="lv-chev"
        tabIndex={-1}
        aria-label={row.collapsed ? "Open the branch" : "Collapse the branch"}
        hidden={row.childCount === 0}
        onClick={(e) => {
          e.stopPropagation();
          s.toggleCollapse(row.id);
        }}
      >
        <Icon name={row.collapsed ? "chevron-right" : "chevron-down"} size={14} />
      </button>
      <LeadDot node={node} />
      {editing ? (
        <InlineEdit initial={node.text} max={s.limit} label="Edit text" onCommit={(t) => s.commitEdit(row.id, t)} onCancel={s.cancelEdit} />
      ) : (
        <span className={`lv-otext ${row.container ? "is-container" : ""} ${node.done ? "is-done" : ""}`}>{plain(node.text)}</span>
      )}
      {row.collapsed ? <span className="lv-plus tabular">+{row.hiddenCount}</span> : null}
      {row.container ? <span className="lv-count tabular">{row.childCount}</span> : null}
      <NodeNote node={node} />
      {row.isNew ? <NewWord /> : null}
      {moved ? <span className="lv-moved">{moved}</span> : null}
      <SecondDot node={node} />
      {row.due ? <span className="lv-due tabular">{row.due}</span> : null}
      {selected && !s.readOnly && s.kind === "map" ? (
        <button
          type="button"
          className="lv-plusbtn"
          aria-label="Add a thought under this"
          tabIndex={-1}
          onClick={(e) => {
            e.stopPropagation();
            s.startDraft({ parentId: row.id });
          }}
        >
          <Icon name="plus" size={14} />
        </button>
      ) : null}
    </div>
  );
}
