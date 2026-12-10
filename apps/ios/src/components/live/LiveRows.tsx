// Ownership: The three bodies of a live object on iPhone and web:
// the outline (the map, and a board's Outline segment), the board (one column at a time, columns as segments) and the list (rows with round
// boxes). Rows are 44 or taller; an agent's work is a dot and a name, new is a 2 px line and the word "New". Every way of moving is one owner op
// (see `model.ts`): the long-press menu, the keys and the swipe all reach it, so nothing here needs a drag. Text is plain text.
import { liveOutline, liveOutlineLabel, liveName, indexLiveDoc, liveChildren, type LiveNode, type LiveOutlineRow } from "@parley/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { Platform, TextInput, View, type LayoutChangeEvent } from "react-native";
import type { LiveObjectView, LiveProposalRow, LiveRequestRow } from "../../data/live/types";
import { opIndent, opOutdent, opShift, opShiftColumn, nodeById, canHaveChildren, dropTarget, opDrop, type DropTarget } from "../../live/model";
import { isHisWords, movedHint, proposalItems } from "../../live/words";
import type { LiveController } from "../../live/useLiveController";
import { useTheme } from "../../theme/ThemeProvider";
import { radius, type } from "../../theme/theme";
import { Icon } from "../icons/Icon";
import { AppMenu } from "../ui/AppMenu";
import { PressableScale } from "../ui/PressableScale";
import { Segments } from "../ui/Segment";
import { Txt } from "../ui/Txt";
import type { MenuItem } from "../ui/UiProvider";
import { DragGrip, DropMark, Mark, NewLine, OwnerDot, ProposalInline, SwipeRow, WaitingLine } from "./LiveParts";

const web = Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {};
/** What the screen offers on top of the controller: the two pickers and the question field. */
export type LiveUi = { pickMoveUnder: (id: string) => void; pickMoveTo: (id: string) => void; askAbout: (nodeId: string | null) => void };

// ---------------------------------------------------------------------------------------------- menus

const AGENT_ASKS = ["muse", "instinct", "duet"] as const;

/** The long-press menu of a node, a card or a row: one entry for each thing a drag or a key could do. */
export function nodeMenu(c: LiveController, node: LiveNode): MenuItem[] {
  const doc = c.doc!;
  const kind = doc.kind;
  const items: MenuItem[] = [{ id: "edit", title: kind === "list" || kind === "board" ? "Edit" : "Reword", icon: "pencil" }];
  const container = kind === "board" ? node.parentId === null : kind === "list" ? node.done === undefined : false;
  if (kind === "map" && canHaveChildren(doc, node)) items.push({ id: "child", title: "Add a thought under this", icon: "plus" });
  if (container) items.push({ id: "child", title: kind === "board" ? "Add a card" : "Add a row", icon: "plus" });
  if (kind === "list" && node.done !== undefined) items.push({ id: "tick", title: node.done ? "Untick" : "Tick", icon: "check" });
  if (kind === "map") items.push({ id: "move-under", title: "Move under…", icon: "arrow-up-right" });
  if (kind === "board" && node.parentId !== null) items.push({ id: "move-to", title: "Move to…", icon: "arrow-up-right" });
  if (kind === "list" && node.done !== undefined) items.push({ id: "move-to", title: "Move to…", icon: "arrow-up-right" });
  if (opShift(doc, node.id, -1)) items.push({ id: "up", title: "Move up", icon: "arrow-up" });
  if (opShift(doc, node.id, 1)) items.push({ id: "down", title: "Move down", icon: "arrow-down" });
  if (kind === "map" && opIndent(doc, node.id)) items.push({ id: "indent", title: "Indent", icon: "chevron-right" });
  if (kind === "map" && opOutdent(doc, node.id)) items.push({ id: "outdent", title: "Outdent", icon: "chevron-left" });
  if (!container || kind === "map") {
    items.push({ id: "ask-about", title: "Ask about it", icon: "chat" });
    items.push({
      id: "ask",
      title: "Ask an agent…",
      icon: "at",
      children: AGENT_ASKS.flatMap((a) => [
        { id: `ask:${a}:expand`, title: `Ask ${liveName(a)} to expand` },
        { id: `ask:${a}:critique`, title: `Ask ${liveName(a)} for a critique` },
      ]),
    });
  }
  items.push({ id: "remove", title: "Remove", icon: "trash", destructive: true, separatorBefore: true });
  return items;
}

/** Runs a menu choice (or the key or swipe that shares its id). */
export function runNodeAction(c: LiveController, ui: LiveUi, node: LiveNode, id: string): void {
  const doc = c.doc!;
  if (c.readOnly) return;
  switch (id) {
    case "edit":
      c.select(node.id);
      c.setEditing(node.id);
      return;
    case "child":
      c.select(node.id);
      c.setDraft({ parentId: node.id });
      return;
    case "sibling":
      c.setDraft({ parentId: node.parentId, afterId: node.id });
      return;
    case "tick":
      if (node.done !== undefined) void c.tick(node.id, !node.done);
      return;
    case "move-under":
      ui.pickMoveUnder(node.id);
      return;
    case "move-to":
      ui.pickMoveTo(node.id);
      return;
    case "up":
    case "down": {
      const op = opShift(doc, node.id, id === "up" ? -1 : 1);
      if (op) void c.move(op);
      return;
    }
    case "indent": {
      const op = opIndent(doc, node.id);
      if (op) void c.move(op);
      return;
    }
    case "outdent": {
      const op = opOutdent(doc, node.id);
      if (op) void c.move(op);
      return;
    }
    case "col-left":
    case "col-right": {
      const op = opShiftColumn(doc, node.id, id === "col-left" ? -1 : 1);
      if (op) void c.move(op);
      return;
    }
    case "ask-about":
      ui.askAbout(node.id);
      return;
    case "remove":
      void c.remove(node.id);
      return;
    case "collapse":
      c.toggleCollapse(node.id);
      return;
    default:
      if (id.startsWith("ask:")) {
        const [, who, kind] = id.split(":") as [string, string, "expand" | "critique"];
        void c.ask(node.id, who, kind);
      }
  }
}

// ---------------------------------------------------------------------------------------------- drag

type Drag = { id: string; dy: number; target: DropTarget | null };
type Box = { y: number; h: number };

/**
 * A lifted row, by its grip: each row reports where it sits in its container, the grip reports how far the finger has moved, and a drop is
 * the one move op `opDrop` makes (so it is the same op the keys and the menu send). `scope` lists the rows that may be dropped on.
 */
function useRowDrag(c: LiveController, allowInto: boolean, scope: () => readonly string[]) {
  const boxes = useRef(new Map<string, Box>());
  const [drag, setDrag] = useState<Drag | null>(null);
  const targets = (id: string, dy: number): DropTarget | null => {
    const mine = boxes.current.get(id);
    if (!mine) return null;
    const ok = new Set(scope());
    const list = [...boxes.current].filter(([k]) => ok.has(k)).map(([k, v]) => ({ id: k, ...v }));
    return dropTarget(list, id, mine.y + mine.h / 2 + dy, allowInto);
  };
  return {
    drag,
    box: (id: string) => boxes.current.get(id) ?? null,
    onLayout: (id: string) => (e: LayoutChangeEvent) => void boxes.current.set(id, { y: e.nativeEvent.layout.y, h: e.nativeEvent.layout.height }),
    move: (id: string, dy: number) => setDrag({ id, dy, target: targets(id, dy) }),
    end: (id: string, dy: number | null) => {
      setDrag(null);
      if (dy === null || !c.doc) return;
      const t = targets(id, dy);
      if (!t) return;
      const op = opDrop(c.doc, id, t);
      if (op) void c.move(op);
    },
    lift: (id: string) => (drag?.id === id ? ({ transform: [{ translateY: drag.dy }, { scale: 1.02 }], zIndex: 5, opacity: 0.96, boxShadow: "0 6px 18px rgba(0,0,0,0.28)" } as never) : null),
  };
}

function DropIndicator({ drag, box, left = 16 }: { drag: Drag | null; box: (id: string) => Box | null; left?: number }) {
  const t = drag?.target;
  const b = t ? box(t.id) : null;
  if (!drag || !t || !b) return null;
  return <DropMark top={t.where === "after" ? b.y + b.h : b.y} left={left} height={b.h} into={t.where === "into"} />;
}

// ---------------------------------------------------------------------------------------------- shared row parts

export function InlineField({ initial = "", placeholder, label, onCommit, onCancel, onLost, size = "body" }: { initial?: string; placeholder: string; label: string; onCommit: (text: string, initial: string) => void; onCancel: () => void; /** The field went away with unsent words (its row was removed under the owner): keep them. */ onLost?: (text: string) => void; size?: "body" | "card" }) {
  const t = useTheme();
  const [text, setText] = useState(initial);
  // What the field opened with: an agent may reword the node while it is open, and an untouched field must not send its stale text back.
  const start = useRef(initial);
  const done = useRef(false);
  const latest = useRef({ text, onLost });
  latest.current = { text, onLost };
  useEffect(
    () => () => {
      const { text: x, onLost: lost } = latest.current;
      if (!done.current && lost && x.trim().length > 0 && x.trim() !== start.current.trim()) lost(x);
    },
    [],
  );
  const finish = (ok: boolean) => {
    if (done.current) return;
    done.current = true;
    if (ok) onCommit(text, start.current);
    else onCancel();
  };
  return (
    <TextInput
      testID="inline-field"
      autoFocus
      value={text}
      onChangeText={setText}
      placeholder={placeholder}
      placeholderTextColor={t.c.ink3}
      accessibilityLabel={label}
      multiline={false}
      returnKeyType="done"
      blurOnSubmit
      onSubmitEditing={() => finish(true)}
      onBlur={() => finish(text.trim().length > 0)}
      selectionColor={t.c.selection}
      keyboardAppearance={t.isDark ? "dark" : "light"}
      {...({ onKeyDown: (e: { key: string; stopPropagation?: () => void }) => e.key === "Escape" && (e.stopPropagation?.(), finish(false)) } as object)}
      style={{ flex: 1, ...type[size === "card" ? "body" : "body"], color: t.c.ink1, paddingVertical: 8, ...web }}
    />
  );
}

function proposalsAbout(view: LiveObjectView, nodeId: string): { p: LiveProposalRow; index: number; line: string }[] {
  const out: { p: LiveProposalRow; index: number; line: string }[] = [];
  for (const p of view.proposals) {
    const items = proposalItems(p.ops, view.doc);
    // Inline only when it is the whole proposal: a part of a many-part proposal is answered in the review, so no pick is lost.
    if (items.length === 1 && items[0]!.targetId === nodeId) out.push({ p, index: 0, line: items[0]!.line });
  }
  return out;
}

/** Proposals that are more than one change, or about something not on the page: answered in the review sheet. */
export function reviewProposals(view: LiveObjectView, visibleIds: ReadonlySet<string>): LiveProposalRow[] {
  return view.proposals.filter((p) => {
    const items = proposalItems(p.ops, view.doc);
    return !(items.length === 1 && items[0]!.targetId !== null && visibleIds.has(items[0]!.targetId));
  });
}

function RowProposals({ c, nodeId, indent }: { c: LiveController; nodeId: string; indent: number }) {
  const view = c.view!;
  if (c.readOnly) return null;
  const node = nodeById(view.doc, nodeId);
  return (
    <>
      {proposalsAbout(view, nodeId).map(({ p, line }) => {
        const his = isHisWords(node);
        return (
          <ProposalInline
            key={p.id}
            proposer={p.author}
            line={line}
            note={p.note}
            hisWords={his}
            indent={indent}
            busy={c.busy("resolve", p.id)}
            onAccept={() => void c.resolve(p, "accept", [0])}
            onReject={() => void c.resolve(p, "reject")}
          />
        );
      })}
    </>
  );
}

function RowRequests({ c, nodeId, indent }: { c: LiveController; nodeId: string; indent: number }) {
  if (c.readOnly) return null;
  const rows = c.requests.filter((r: LiveRequestRow) => r.nodeId === nodeId && (r.status === "open" || r.status === "expired"));
  return (
    <>
      {rows.map((r) => (
        <WaitingLine key={r.requestId} req={r} nodeText={null} indent={indent} busy={c.busy("cancel", r.requestId)} onCancel={() => void c.cancelRequest(r)} />
      ))}
    </>
  );
}

/** A row may take focus and keys on the web; it answers a double tap with Edit. */
function useDoubleTap(onSingle: () => void, onDouble: () => void) {
  const last = useRef(0);
  return () => {
    const now = Date.now();
    if (now - last.current < 320) {
      last.current = 0;
      onDouble();
    } else {
      last.current = now;
      onSingle();
    }
  };
}

export function VoiceActions(c: LiveController, ui: LiveUi, node: LiveNode, row: LiveOutlineRow | null) {
  const doc = c.doc!;
  const actions: { name: string; label: string }[] = [];
  if (c.readOnly) return { actions, onAction: () => undefined };
  actions.push({ name: "edit", label: "Edit" });
  if (opShift(doc, node.id, -1)) actions.push({ name: "up", label: "Move up" });
  if (opShift(doc, node.id, 1)) actions.push({ name: "down", label: "Move down" });
  if (doc.kind === "map") actions.push({ name: "move-under", label: "Move under…" });
  else if (node.parentId !== null) actions.push({ name: "move-to", label: "Move to…" });
  if (row && row.childCount > 0 && doc.kind === "map") actions.push({ name: "collapse", label: row.collapsed ? "Expand" : "Collapse" });
  actions.push({ name: "ask-about", label: "Ask about it" }, { name: "remove", label: "Remove" });
  return { actions, onAction: (name: string) => runNodeAction(c, ui, node, name) };
}

// ---------------------------------------------------------------------------------------------- outline (map; a board's Outline segment)

export function OutlineView({ c, ui }: { c: LiveController; ui: LiveUi }) {
  const t = useTheme();
  const doc = c.doc!;
  const out = useMemo(() => liveOutline(doc, { collapsed: c.collapsed }), [doc, c.collapsed]);
  const rows = out.rows;
  const empty = rows.length === 0 && !c.draft;
  const dnd = useRowDrag(c, doc.kind === "map", () => rows.map((r) => r.id));
  return (
    <View testID="outline" accessibilityRole="list" style={{ paddingBottom: 8 }}>
      {rows.map((row) => {
        const node = nodeById(doc, row.id)!;
        const showDraftChild = c.draft && c.draft.parentId === row.id && c.draft.afterId === undefined;
        const showDraftSibling = c.draft && c.draft.afterId === row.id;
        return (
          <View key={row.id} testID={`slot-${row.id}`} onLayout={dnd.onLayout(row.id)} style={dnd.lift(row.id)}>
            <OutlineRowView c={c} ui={ui} row={row} node={node} selected={c.selected === row.id} grip={{ onMove: (dy) => dnd.move(row.id, dy), onEnd: (dy) => dnd.end(row.id, dy) }} />
            {c.readOnly ? null : <RowProposals c={c} nodeId={row.id} indent={16 + row.depth * 22} />}
            {c.readOnly ? null : <RowRequests c={c} nodeId={row.id} indent={16 + row.depth * 22} />}
            {showDraftChild ? <DraftRow c={c} depth={row.depth + 1} /> : null}
            {showDraftSibling ? <DraftRow c={c} depth={row.depth} /> : null}
          </View>
        );
      })}
      {c.draft && c.draft.parentId === null && c.draft.afterId === undefined ? <DraftRow c={c} depth={1} /> : null}
      <DropIndicator drag={dnd.drag} box={dnd.box} />
      {empty ? (
        <View testID="outline-empty" style={{ paddingHorizontal: 16, paddingTop: 8, gap: 4 }}>
          <Txt variant="bodyStrong">{doc.kind === "board" ? "No columns yet." : "Only the title so far."}</Txt>
          <Txt variant="callout" tone="ink3" style={{ maxWidth: 320 }}>
            {doc.kind === "board" ? "Name the first column. Agents add cards once there is somewhere to put them." : "Add a thought under it, or ask an agent to start. What they add arrives marked New."}
          </Txt>
        </View>
      ) : null}
      <View style={{ height: 1, backgroundColor: t.c.hairline, marginTop: 8, opacity: 0 }} />
    </View>
  );
}

function DraftRow({ c, depth }: { c: LiveController; depth: number }) {
  const draft = c.draft!;
  return (
    <View testID="draft-row" style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44, paddingLeft: 16 + (depth - 1) * 22, paddingRight: 16 }}>
      <Mark author="owner" />
      <InlineField
        placeholder={c.doc!.kind === "board" && draft.parentId === null ? "A column" : draft.parentId === null ? "A thought" : "A thought under this"}
        label={c.doc!.kind === "board" && draft.parentId === null ? "New column" : "New thought"}
        onCommit={async (text) => {
          c.setDraft(null);
          const id = await c.add(draft.parentId, text, draft.afterId, draft.section, true);
          if (id) {
            c.select(id);
            c.focusRow(id);
          }
        }}
        onCancel={() => c.setDraft(null)}
        onLost={(text) => c.keepWords(text, { parentId: draft.parentId, ...(draft.afterId !== undefined ? { afterId: draft.afterId } : {}), ...(draft.section ? { section: true } : {}), ...(draft.parentId ? { nodeId: draft.parentId } : {}) })}
      />
    </View>
  );
}

function OutlineRowView({ c, ui, row, node, selected, grip }: { c: LiveController; ui: LiveUi; row: LiveOutlineRow; node: LiveNode; selected: boolean; grip: { onMove: (dy: number) => void; onEnd: (dy: number | null) => void } }) {
  const t = useTheme();
  const doc = c.doc!;
  const showNew = row.isNew && !c.readOnly;
  const editing = c.editing === row.id && !c.readOnly;
  const tap = useDoubleTap(
    () => c.select(row.id),
    () => runNodeAction(c, ui, node, "edit"),
  );
  const menu = nodeMenu(c, node);
  const { actions, onAction } = VoiceActions(c, ui, node, row);
  const branch = row.childCount > 0;
  const body = (
    <View
      testID={`row-${row.text}`}
      style={{ minHeight: 44, flexDirection: "row", alignItems: "center", paddingLeft: 16 + (row.depth - 1) * 22, paddingRight: 8, backgroundColor: selected ? t.c.selected : t.c.ground }}
    >
      {showNew ? <NewLine author={node.author} /> : null}
      {branch ? (
        <PressableScale testID={`toggle-${row.text}`} accessibilityRole="button" accessibilityLabel={row.collapsed ? `Expand ${row.text}` : `Collapse ${row.text}`} accessibilityState={{ expanded: !row.collapsed }} onPress={() => c.toggleCollapse(row.id)} visualSize={{ width: 24, height: 44 }} style={{ width: 24, height: 44, alignItems: "center", justifyContent: "center" }}>
          <Icon name={row.collapsed ? "chevron-right" : "chevron-down"} size={14} color={t.c.ink3} />
        </PressableScale>
      ) : (
        <View style={{ width: 24 }} />
      )}
      <View style={{ width: 18, alignItems: "flex-start" }}>
        <Mark author={node.author} />
      </View>
      {editing ? (
        <InlineField initial={row.text} placeholder="Reword it" label={`Reword ${row.text}`} onCommit={(text, initial) => { c.setEditing(null); void c.reword(row.id, text, initial); }} onCancel={() => c.setEditing(null)} onLost={(text) => c.keepWords(text, { parentId: node.parentId, nodeId: row.id })} />
      ) : (
        <PressableScale
          elRef={(el) => c.regRow(row.id, el)}
          testID={`select-${row.text}`}
          accessible
          accessibilityRole="button"
          accessibilityLabel={liveOutlineLabel(doc.kind, row)}
          accessibilityState={{ selected }}
          accessibilityActions={actions}
          onAccessibilityAction={(e) => onAction(e.nativeEvent.actionName)}
          onPress={tap}
          pressedStyle={{ backgroundColor: t.c.pressed }}
          visualSize={{ height: 44 }}
          style={{ flex: 1, minHeight: 44, justifyContent: "center", paddingVertical: 8 }}
        >
          <Txt variant="body" weight={row.depth === 1 && branch ? 600 : undefined} numberOfLines={selected ? undefined : 3}>
            {row.text}
          </Txt>
          {showNew || row.collapsed ? (
            <Txt variant="caption" tone="ink3">
              {[showNew ? "New" : null, showNew && c.view ? movedHint(c.view, row.id) : null, row.collapsed ? `+${row.hiddenCount}` : null].filter(Boolean).join(". ")}
            </Txt>
          ) : null}
        </PressableScale>
      )}
      {row.ownerDot ? <OwnerDot /> : null}
      {selected && !editing && !c.readOnly ? (
        <>
          <DragGrip label={`Move ${row.text}`} onMove={grip.onMove} onEnd={grip.onEnd} />
          <AppMenu accessibilityLabel={`Actions for ${row.text}`} items={menu} onSelect={(id) => runNodeAction(c, ui, node, id)} hitSlop={4}>
            <View testID="row-more" style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
              <Icon name="more" size={18} color={t.c.ink2} />
            </View>
          </AppMenu>
        </>
      ) : (
        <View style={{ width: 8 }} />
      )}
    </View>
  );
  const row2 = c.readOnly ? (
    body
  ) : (
    <AppMenu longPress items={menu} onSelect={(id) => runNodeAction(c, ui, node, id)} accessibilityLabel={`Actions for ${row.text}`}>
      {body}
    </AppMenu>
  );
  return (
    <SwipeRow disabled={c.readOnly || editing} rightLabel="Add below" leftLabel="Remove" onSwipeRight={() => runNodeAction(c, ui, node, row.container ? "child" : "sibling")} onSwipeLeft={() => runNodeAction(c, ui, node, "remove")}>
      {row2}
    </SwipeRow>
  );
}

// ---------------------------------------------------------------------------------------------- board

function dueWords(due: string): string {
  const d = new Date(`${due}T12:00:00`);
  if (Number.isNaN(d.getTime())) return due;
  const days = Math.round((d.getTime() - Date.now()) / 86_400_000);
  if (days >= 0 && days < 7) return d.toLocaleDateString("en-US", { weekday: "long" });
  return d.toLocaleDateString("en-US", { day: "numeric", month: "short" });
}

function cardMeta(node: LiveNode, isNew: boolean, moved: string | null = null): string {
  const parts: string[] = [];
  if (isNew) parts.push("New");
  if (moved) parts.push(moved);
  if (node.author === "owner") parts.push("You");
  if (node.due) parts.push(`Due ${dueWords(node.due)}`);
  return parts.length ? `${parts.join(". ")}.` : "";
}

export function BoardView({ c, ui, columnId, setColumnId }: { c: LiveController; ui: LiveUi; columnId: string | null; setColumnId: (id: string) => void }) {
  const t = useTheme();
  const doc = c.doc!;
  const index = useMemo(() => indexLiveDoc(doc), [doc]);
  const cols = liveChildren(index, null);
  const unseen = new Set(c.readOnly ? [] : doc.unseen);
  const dnd = useRowDrag(c, false, () => (doc.nodes.find((n) => n.id === c.selected)?.parentId ? liveChildren(index, doc.nodes.find((n) => n.id === c.selected)!.parentId).map((n) => n.id) : []));
  if (cols.length === 0) return <OutlineView c={c} ui={ui} />;
  const current = cols.find((x) => x.id === columnId) ?? cols[0]!;
  const at = cols.findIndex((x) => x.id === current.id);
  const next = cols[at + 1] ?? null;
  const col = (column: LiveNode, peek: boolean) => {
    const cards = liveChildren(index, column.id);
    return (
      <View key={column.id} testID={peek ? "column-peek" : "column"} pointerEvents={peek ? "none" : "auto"} accessibilityElementsHidden={peek} importantForAccessibility={peek ? "no-hide-descendants" : "auto"} style={{ width: peek ? 321 : 321, marginRight: 12, opacity: peek ? 0.7 : 1 }}>
        {cards.map((card, i) => {
          const isNew = unseen.has(card.id);
          const selected = c.selected === card.id;
          const editing = c.editing === card.id && !c.readOnly;
          const menu = nodeMenu(c, card);
          const { actions, onAction } = VoiceActions(c, ui, card, null);
          const moved = isNew && !c.readOnly && c.view ? movedHint(c.view, card.id) : null;
          const meta = cardMeta(card, isNew, moved);
          const label = `${card.text}. ${card.author === "owner" ? "By you" : `By ${liveName(card.author)}`}.${isNew ? " New." : ""}${moved ? ` ${moved}.` : ""} ${i + 1} of ${cards.length} in ${column.text}.`;
          const inner = (
            <View style={{ marginBottom: 6 }}>
              <View testID={`card-${card.text}`} style={{ backgroundColor: card.author === "owner" ? t.c.s2 : t.c.s1, borderRadius: radius.card, borderWidth: 1, borderColor: selected ? t.c.ink3 : t.c.hairline, overflow: "hidden", minHeight: 44 }}>
                {isNew ? <NewLine author={card.author} /> : null}
                {editing ? (
                  <View style={{ paddingHorizontal: 12, paddingVertical: 4 }}>
                    <InlineField initial={card.text} placeholder="Edit the card" label={`Edit ${card.text}`} onCommit={(text, initial) => { c.setEditing(null); void c.reword(card.id, text, initial); }} onCancel={() => c.setEditing(null)} onLost={(text) => c.keepWords(text, { parentId: card.parentId, nodeId: card.id })} />
                  </View>
                ) : (
                  <PressableScale
                    elRef={(el) => c.regRow(card.id, el)}
                    testID={`select-${card.text}`}
                    accessible
                    accessibilityRole="button"
                    accessibilityLabel={label}
                    accessibilityState={{ selected }}
                    accessibilityActions={actions}
                    onAccessibilityAction={(e) => onAction(e.nativeEvent.actionName)}
                    onPress={() => c.select(selected ? null : card.id)}
                    pressedStyle={{ backgroundColor: t.c.pressed }}
                    visualSize={{ height: 44 }}
                    style={{ paddingHorizontal: 12, paddingVertical: 10, gap: 4 }}
                  >
                    <View style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
                      {card.author !== "owner" ? (
                        <View style={{ paddingTop: 7 }}>
                          <Mark author={card.author} />
                        </View>
                      ) : null}
                      <Txt variant="body" style={{ flex: 1 }} numberOfLines={selected ? undefined : 3}>
                        {card.text}
                      </Txt>
                      {card.editedBy === "owner" && card.author !== "owner" ? <OwnerDot /> : null}
                    </View>
                    {meta ? (
                      <Txt variant="caption" tone="ink3" style={{ paddingLeft: card.author !== "owner" ? 17 : 0 }}>
                        {meta}
                      </Txt>
                    ) : null}
                  </PressableScale>
                )}
              </View>
              {selected && !editing && !c.readOnly ? (
                <View style={{ alignItems: "flex-end", flexDirection: "row", justifyContent: "flex-end", marginTop: -2 }}>
                  <DragGrip label={`Move ${card.text}`} onMove={(dy) => dnd.move(card.id, dy)} onEnd={(dy) => dnd.end(card.id, dy)} />
                  <AppMenu accessibilityLabel={`Actions for ${card.text}`} items={menu} onSelect={(id) => runNodeAction(c, ui, card, id)} hitSlop={4}>
                    <View testID="row-more" style={{ minWidth: 44, height: 44, paddingHorizontal: 10, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 6 }}>
                      <Icon name="more" size={18} color={t.c.ink2} />
                    </View>
                  </AppMenu>
                </View>
              ) : null}
              {peek || c.readOnly ? null : <RowProposals c={c} nodeId={card.id} indent={14} />}
              {peek || c.readOnly ? null : <RowRequests c={c} nodeId={card.id} indent={14} />}
              {!peek && c.draft && c.draft.afterId === card.id ? <CardDraft c={c} /> : null}
            </View>
          );
          return peek || c.readOnly ? (
            <View key={card.id}>{inner}</View>
          ) : (
            <View key={card.id} testID={`slot-${card.id}`} onLayout={dnd.onLayout(card.id)} style={dnd.lift(card.id)}>
            <AppMenu longPress items={menu} onSelect={(id) => runNodeAction(c, ui, card, id)} accessibilityLabel={`Actions for ${card.text}`}>
              <SwipeRow disabled={editing} leftLabel="Move" onSwipeLeft={() => runNodeAction(c, ui, card, "move-to")}>
                {inner}
              </SwipeRow>
            </AppMenu>
            </View>
          );
        })}
        {!peek ? <DropIndicator drag={dnd.drag} box={dnd.box} left={0} /> : null}
        {!peek && c.draft && c.draft.parentId === column.id && c.draft.afterId === undefined ? <CardDraft c={c} /> : null}
        {!peek && !c.readOnly && !(c.draft && c.draft.parentId === column.id) ? (
          <PressableScale testID="add-card" accessibilityRole="button" accessibilityLabel={`Add a card to ${column.text}`} onPress={() => c.setDraft({ parentId: column.id })} visualSize={{ height: 44 }} style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44, paddingHorizontal: 4 }}>
            <Icon name="plus" size={18} color={t.c.ink3} />
            <Txt variant="body" tone="ink3">
              Add a card
            </Txt>
          </PressableScale>
        ) : null}
        {cards.length === 0 && !c.draft ? (
          <Txt variant="callout" tone="ink3" style={{ paddingHorizontal: 4, paddingBottom: 6 }}>
            No cards in {column.text}.
          </Txt>
        ) : null}
      </View>
    );
  };
  return (
    <View testID="board">
      {c.draft && c.draft.parentId === null && c.draft.afterId === undefined ? (
        <View style={{ paddingHorizontal: 16, paddingTop: 6 }}>
          <DraftRow c={c} depth={1} />
        </View>
      ) : null}
      <View style={{ paddingHorizontal: 12, paddingTop: 6, paddingBottom: 6 }}>
        <Segments testID="board-columns" items={cols.map((x) => ({ key: x.id, label: x.text, count: liveChildren(index, x.id).length }))} value={current.id} onChange={(id) => setColumnId(id)} />
      </View>
      <View style={{ flexDirection: "row", overflow: "hidden", paddingLeft: 16, paddingTop: 8 }}>
        {col(current, false)}
        {next ? col(next, true) : null}
      </View>
    </View>
  );
}

function CardDraft({ c }: { c: LiveController }) {
  const t = useTheme();
  const draft = c.draft!;
  return (
    <View testID="draft-row" style={{ backgroundColor: t.c.s1, borderRadius: radius.card, borderWidth: 1, borderColor: t.c.ink3, paddingHorizontal: 12, marginBottom: 6 }}>
      <InlineField
        placeholder="A card"
        label="New card"
        onCommit={async (text) => {
          c.setDraft(null);
          const id = await c.add(draft.parentId, text, draft.afterId, undefined, true);
          if (id) {
            c.select(id);
            c.focusRow(id);
          }
        }}
        onCancel={() => c.setDraft(null)}
        onLost={(text) => c.keepWords(text, { parentId: draft.parentId, ...(draft.afterId !== undefined ? { afterId: draft.afterId } : {}), ...(draft.parentId ? { nodeId: draft.parentId } : {}) })}
      />
    </View>
  );
}

// ---------------------------------------------------------------------------------------------- list

export function ListView({ c, ui }: { c: LiveController; ui: LiveUi }) {
  const t = useTheme();
  const doc = c.doc!;
  const index = useMemo(() => indexLiveDoc(doc), [doc]);
  const unseen = new Set(c.readOnly ? [] : doc.unseen);
  const top = liveChildren(index, null);
  const dnd = useRowDrag(c, false, () => {
    const sel = doc.nodes.find((n) => n.id === c.selected);
    return sel ? liveChildren(index, sel.parentId).map((n) => n.id) : [];
  });
  const rowsOf = (parent: string | null, container: LiveNode | null) =>
    liveChildren(index, parent).map((n, i, all) => {
      const isNew = unseen.has(n.id);
      const selected = c.selected === n.id;
      const editing = c.editing === n.id && !c.readOnly;
      const menu = nodeMenu(c, n);
      const { actions, onAction } = VoiceActions(c, ui, n, null);
      const label = `${n.text}. ${n.done ? "Done" : "Not done"}. ${n.author === "owner" ? "Added by you" : `Added by ${liveName(n.author)}`}.${isNew ? " New." : ""} ${i + 1} of ${all.length}${container ? ` in ${container.text}` : ""}.`;
      const body = (
        <View testID={`row-${n.text}`} style={{ minHeight: 48, flexDirection: "row", alignItems: "center", paddingLeft: 16, paddingRight: 8, backgroundColor: selected ? t.c.selected : t.c.ground, borderBottomWidth: 1, borderBottomColor: t.c.hairline }}>
          {isNew ? <NewLine author={n.author} /> : null}
          <PressableScale
            testID={`box-${n.text}`}
            accessibilityRole="checkbox"
            accessibilityLabel={`${n.text}, ${n.done ? "done" : "not done"}`}
            accessibilityState={{ checked: Boolean(n.done), busy: c.busy("tick", `${n.id}|${!n.done}`) }}
            disabled={c.readOnly}
            dimWhenDisabled={false}
            onPress={() => void c.tick(n.id, !n.done)}
            visualSize={{ width: 44, height: 44 }}
            style={{ width: 44, height: 44, alignItems: "flex-start", justifyContent: "center" }}
          >
            <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: n.done ? t.c.ink1 : t.c.line2, backgroundColor: n.done ? t.c.ink1 : "transparent", alignItems: "center", justifyContent: "center" }}>
              {n.done ? <Icon name="check" size={14} color={t.c.ground} /> : null}
            </View>
          </PressableScale>
          {editing ? (
            <InlineField initial={n.text} placeholder="Edit the row" label={`Edit ${n.text}`} onCommit={(text, initial) => { c.setEditing(null); void c.reword(n.id, text, initial); }} onCancel={() => c.setEditing(null)} onLost={(text) => c.keepWords(text, { parentId: n.parentId, nodeId: n.id })} />
          ) : (
            <PressableScale elRef={(el) => c.regRow(n.id, el)} testID={`select-${n.text}`} accessible accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected }} accessibilityActions={actions} onAccessibilityAction={(e) => onAction(e.nativeEvent.actionName)} onPress={() => c.select(selected ? null : n.id)} pressedStyle={{ backgroundColor: t.c.pressed }} visualSize={{ height: 44 }} style={{ flex: 1, minHeight: 44, justifyContent: "center", paddingVertical: 8 }}>
              <Txt variant="body" tone={n.done ? "ink3" : "ink1"} numberOfLines={selected ? undefined : 2}>
                {n.text}
              </Txt>
              {isNew || n.due ? (
                <Txt variant="caption" tone="ink3">
                  {[isNew ? "New" : null, isNew && !c.readOnly && c.view ? movedHint(c.view, n.id) : null, n.due ? `Due ${dueWords(n.due)}` : null].filter(Boolean).join(". ")}
                </Txt>
              ) : null}
            </PressableScale>
          )}
          <View style={{ paddingHorizontal: 8 }}>
            <Mark author={n.author} px={8} />
          </View>
          {selected && !editing && !c.readOnly ? (
            <>
              <DragGrip label={`Move ${n.text}`} onMove={(dy) => dnd.move(n.id, dy)} onEnd={(dy) => dnd.end(n.id, dy)} />
              <AppMenu accessibilityLabel={`Actions for ${n.text}`} items={menu} onSelect={(id) => runNodeAction(c, ui, n, id)} hitSlop={4}>
                <View testID="row-more" style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
                  <Icon name="more" size={18} color={t.c.ink2} />
                </View>
              </AppMenu>
            </>
          ) : null}
        </View>
      );
      return (
        <View key={n.id} testID={`slot-${n.id}`} onLayout={dnd.onLayout(n.id)} style={dnd.lift(n.id)}>
          {c.readOnly ? (
            body
          ) : (
            <AppMenu longPress items={menu} onSelect={(id) => runNodeAction(c, ui, n, id)} accessibilityLabel={`Actions for ${n.text}`}>
              <SwipeRow disabled={editing} leftLabel="Move" onSwipeLeft={() => runNodeAction(c, ui, n, "move-to")}>
                {body}
              </SwipeRow>
            </AppMenu>
          )}
          {c.readOnly ? null : <RowProposals c={c} nodeId={n.id} indent={30} />}
          {c.readOnly ? null : <RowRequests c={c} nodeId={n.id} indent={30} />}
          {c.draft && c.draft.afterId === n.id ? <ListDraft c={c} /> : null}
        </View>
      );
    });
  const sections = top.filter((n) => n.done === undefined);
  const looseRows = top.filter((n) => n.done !== undefined);
  if (top.length === 0 && !c.draft) {
    return (
      <View testID="list-empty" style={{ paddingHorizontal: 16, paddingTop: 8, gap: 4 }}>
        <Txt variant="bodyStrong">Nothing on this list yet.</Txt>
        <Txt variant="callout" tone="ink3" style={{ maxWidth: 320 }}>
          Add the first row below. Agents in this room can add rows too, and theirs arrive marked New.
        </Txt>
      </View>
    );
  }
  return (
    <View testID="list" accessibilityRole="list">
      {looseRows.length ? rowsOf(null, null) : null}
      {sections.map((s) => {
        const kids = liveChildren(index, s.id);
        const done = kids.filter((k) => k.done).length;
        return (
          <View key={s.id} style={{ marginTop: 18 }}>
            <View accessibilityRole="header" style={{ flexDirection: "row", alignItems: "baseline", gap: 8, paddingHorizontal: 16, paddingBottom: 6, borderBottomWidth: 1, borderBottomColor: t.c.hairline }}>
              <Txt variant="label" tone="ink3" weight={500}>
                {s.text}
              </Txt>
              <Txt variant="caption" tone="ink3" tabularNums>
                {done} of {kids.length}
              </Txt>
            </View>
            {rowsOf(s.id, s)}
            {c.draft && c.draft.parentId === s.id && c.draft.afterId === undefined ? <ListDraft c={c} /> : null}
            {dnd.drag?.target && kids.some((k) => k.id === dnd.drag!.target!.id) ? <DropIndicator drag={dnd.drag} box={dnd.box} left={0} /> : null}
          </View>
        );
      })}
      {c.draft && c.draft.parentId === null && c.draft.afterId === undefined ? <ListDraft c={c} /> : null}
    </View>
  );
}

function ListDraft({ c }: { c: LiveController }) {
  const draft = c.draft!;
  return (
    <View testID="draft-row" style={{ minHeight: 48, paddingLeft: 52, paddingRight: 16, justifyContent: "center" }}>
      <InlineField
        placeholder={draft.section ? "A section" : "A row"}
        label={draft.section ? "New section" : "New row"}
        onCommit={async (text) => {
          c.setDraft(null);
          const id = await c.add(draft.parentId, text, draft.afterId, draft.section, true);
          if (id) {
            c.select(id);
            c.focusRow(id);
          }
        }}
        onCancel={() => c.setDraft(null)}
        onLost={(text) => c.keepWords(text, { parentId: draft.parentId, ...(draft.afterId !== undefined ? { afterId: draft.afterId } : {}), ...(draft.section ? { section: true } : {}), ...(draft.parentId ? { nodeId: draft.parentId } : {}) })}
      />
    </View>
  );
}

