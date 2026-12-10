// Ownership: the Loose tray — an agent's add whose parent the owner removed in the meantime is kept here, not dropped. A solid
// sheet, never glass: it carries the server's sentence. Each item is drawn as itself, marked new, with Re-attach (a menu of places) and
// Discard (no confirm: Undo for six seconds). With two or more, a footer discards them all. R re-attaches the focused item, Delete
// discards it.
import { LIVE_CAPS, indexLiveDoc, liveChildren, liveDepth, liveDescendants, liveSubtreeHeight, type LiveDoc, type LiveNode } from "@parley/core";
import { useMemo, useState } from "react";
import { ContextMenu, type ContextMenuAnchor, type ContextMenuItem } from "../../ui/ContextMenu";
import { LeadDot, NewWord, SecondDot } from "./parts";
import { useLiveSession } from "./LiveSession";
import { plain } from "./liveModel";

/** Places a loose item can go: the top level (maps and lists) and every branch, column or section it fits under. */
export function reattachTargets(doc: LiveDoc, id: string): Array<{ id: string | null; label: string; depth: number }> {
  const index = indexLiveDoc(doc);
  const banned = new Set([id, ...liveDescendants(doc, id).map((n) => n.id)]);
  const height = liveSubtreeHeight(doc, id);
  const max = LIVE_CAPS[doc.kind].maxDepth;
  const out: Array<{ id: string | null; label: string; depth: number }> = doc.kind === "board" ? [] : [{ id: null, label: "the top level", depth: 0 }];
  const walk = (parent: string | null, depth: number) => {
    for (const n of liveChildren(index, parent)) {
      if (banned.has(n.id)) continue;
      const container = doc.kind !== "map" && (doc.kind === "board" ? n.parentId === null : n.done === undefined);
      const fits = depth + 1 + (height - 1) <= max;
      const allowed = doc.kind === "map" ? fits : container && fits;
      if (allowed) out.push({ id: n.id, label: plain(n.text), depth });
      if (doc.kind === "map" || (doc.kind === "list" && container)) walk(n.id, depth + 1);
    }
  };
  walk(null, 1);
  void liveDepth;
  return out;
}

export function LooseTray({ variant = "tray" }: { variant?: "tray" | "column" }) {
  const s = useLiveSession();
  const { doc, ctl } = s;
  const index = useMemo(() => indexLiveDoc(doc), [doc]);
  const items = index.loose;
  const [menu, setMenu] = useState<{ anchor: ContextMenuAnchor; id: string } | null>(null);
  if (items.length === 0) return null;
  const sentences = ctl.data?.looseSentences ?? [];
  const busy = ctl.busy;

  const openAttach = (node: LiveNode, anchor: ContextMenuAnchor) => setMenu({ anchor, id: node.id });
  const attachItems = (id: string): ContextMenuItem[] => [
    { label: "Re-attach under", heading: true, onSelect: () => undefined },
    ...reattachTargets(doc, id).map<ContextMenuItem>((t) => ({
      label: t.label,
      indent: t.depth,
      onSelect: () => void ctl.reattach([id], t.id),
    })),
  ];

  return (
    <section className={`lv-loose is-${variant}`} aria-label={`Loose, ${items.length} ${items.length === 1 ? "item" : "items"}`} data-testid="loose-tray">
      <h3 className="lv-loose-head">
        Loose <span className="tabular">{items.length}</span>
      </h3>
      {sentences.map((t) => (
        <p key={t} className="lv-loose-sentence">
          {plain(t)}
        </p>
      ))}
      <ul className="lv-loose-list">
        {items.map((n) => {
          const below = liveDescendants(doc, n.id).length;
          return (
            <li key={n.id}>
              <div
                className="lv-loose-item"
                role="group"
                tabIndex={0}
                data-node-id={n.id}
                data-new={doc.unseen.includes(n.id) || undefined}
                aria-label={`${plain(n.text)}, loose. R re-attaches, Delete discards.`}
                onKeyDown={(e) => {
                  if (s.readOnly) return;
                  if (e.key === "r" || e.key === "R") {
                    e.preventDefault();
                    const r = e.currentTarget.getBoundingClientRect();
                    openAttach(n, { x: Math.round(r.left + 12), y: Math.round(r.bottom), returnFocus: e.currentTarget });
                  } else if (e.key === "Delete" || e.key === "Backspace") {
                    e.preventDefault();
                    void ctl.discard([n.id]);
                  }
                }}
              >
                <LeadDot node={n} />
                <span className="lv-loose-text">{plain(n.text)}</span>
                <SecondDot node={n} />
                {doc.unseen.includes(n.id) ? <NewWord /> : null}
              </div>
              {below > 0 ? <p className="lv-loose-below">and {below} inside it</p> : null}
              {s.readOnly ? null : (
                <div className="lv-loose-acts">
                  <button
                    type="button"
                    className="link-btn"
                    disabled={busy}
                    aria-haspopup="menu"
                    onClick={(e) => {
                      const r = e.currentTarget.getBoundingClientRect();
                      openAttach(n, { x: Math.round(r.left), y: Math.round(r.bottom + 4), returnFocus: e.currentTarget });
                    }}
                  >
                    Re-attach
                  </button>
                  <button type="button" className="link-btn quiet" disabled={busy} onClick={() => void ctl.discard([n.id])}>
                    Discard
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {items.length > 1 && !s.readOnly ? (
        <button type="button" className="link-btn quiet lv-loose-all" disabled={busy} onClick={() => void ctl.discard()}>
          {items.length === 2 ? "Discard both" : `Discard all ${items.length}`}
        </button>
      ) : null}
      {menu ? <ContextMenu anchor={menu.anchor} label="Re-attach under" width={212} items={attachItems(menu.id)} onClose={() => setMenu(null)} /> : null}
    </section>
  );
}
