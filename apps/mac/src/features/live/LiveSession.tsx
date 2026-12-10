// Ownership: the one open map, board or list — selection, in-place edit, drafts for new nodes, collapse, menus, proposal picks, and the
// key map. Every view (outline, tree, board, list) reads this and draws; none of them sends anything of its own.
// A key or menu choice becomes one plan from `liveModel`, the controller sends it once. New nodes start as a local draft row, so no empty
// node is ever written. All node text on screen is plain agent text.
import { AGENT_HANDLES, PARTICIPANT_DEFAULTS, indexLiveDoc, liveChildren, medianGapMs, type AgentHandle, type LiveDoc, type LiveNode, type ParticipantHandle } from "@parley/core";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { uiActions } from "../../app/uiStore";
import type { LiveProposalItem, LiveProposalView, LiveProposalResult, LiveRequestRow } from "../../data/objects/types";
import { useBackend, useRoom } from "../../data/RoomContext";
import type { ContextMenuAnchor, ContextMenuItem } from "../../ui/ContextMenu";
import {
  addChild,
  addSibling,
  cleanTyped,
  cutUnits,
  indent,
  moveToEnd,
  moveUnder,
  moveWithin,
  moveTargets,
  nameOf,
  outdent,
  plain,
  remove,
  reword,
  selectionAfterRemove,
  siblingsOf,
  textLimit,
  tick,
  type OpPlan,
} from "./liveModel";
import type { LiveController } from "./useLiveObject";

export type Draft = { parentId: string | null; afterId?: string | null; section?: boolean; token: number };

/** Where the view lets focus go from a node: the next and previous visible node, and, on a tree or board, its parent and first child. */
export type Nav = {
  up: (id: string) => string | null;
  down: (id: string) => string | null;
  left?: (id: string) => string | null;
  right?: (id: string) => string | null;
};

export type Pick = "accept" | "reject";

/** Words the owner typed that the server did not take, or whose node went away under the owner: held in the open until the owner adds or copies them. */
export type KeptWords = { id: number; text: string; why: string; parentId: string | null; afterId: string | null; section: boolean };

export type LiveSessionValue = {
  ctl: LiveController;
  doc: LiveDoc;
  kind: LiveDoc["kind"];
  roomId: string;
  title: string;
  readOnly: boolean;
  limit: number;
  selected: string | null;
  editing: string | null;
  draft: Draft | null;
  collapsed: ReadonlySet<string>;
  /** The nodes with a proposal attached, by target id, for the dashed rows. */
  proposalsFor: (nodeId: string | null) => Array<{ proposal: LiveProposalView; item: LiveProposalItem }>;
  picks: Record<string, Record<number, Pick>>;
  /** Requests still waiting (and ones that ran out) about one node, or about the whole object when `nodeId` is null. */
  requestsFor: (nodeId: string | null) => LiveRequestRow[];
  agents: AgentHandle[];
  select: (id: string | null) => void;
  startEdit: (id: string) => void;
  commitEdit: (id: string, text: string) => void;
  /** The words in the open field, and what it opened with. */
  typed: React.MutableRefObject<{ text: string; initial: string }>;
  kept: KeptWords[];
  keepAddAsNew: (id: number) => void;
  keepCopy: (id: number) => void;
  keepDismiss: (id: number) => void;
  startDraft: (spec: Omit<Draft, "token">) => void;
  commitDraft: (text: string, chain: boolean) => void;
  cancelEdit: () => void;
  toggleCollapse: (id: string, force?: boolean) => void;
  tickNode: (id: string) => void;
  removeNode: (id: string) => void;
  applyPlan: (plan: OpPlan, opts?: { select?: string | null; done?: string }) => void;
  onNodeKey: (e: ReactKeyboardEvent, id: string, nav: Nav) => void;
  openMenu: (anchor: ContextMenuAnchor, id: string | null) => void;
  menu: { anchor: ContextMenuAnchor; label: string; items: ContextMenuItem[] } | null;
  closeMenu: () => void;
  askAbout: (id: string) => void;
  ask: (target: AgentHandle, kind: "expand" | "critique", nodeId?: string) => void;
  setPick: (proposalId: string, index: number, pick: Pick | null) => void;
  answer: (p: LiveProposalView, how: "all" | "reject" | "picked" | { item: number; pick: Pick }) => Promise<void>;
  focusSoon: (id: string | null) => void;
  rootRef: React.RefObject<HTMLDivElement | null>;
};

const Ctx = createContext<LiveSessionValue | null>(null);

export function useLiveSession(): LiveSessionValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useLiveSession outside LiveSessionProvider");
  return v;
}

/** True when a draft's anchor sibling is gone, so the engine could not place it. */
const plan0Refuses = (doc: LiveDoc, d: { afterId?: string | null }): boolean => d.afterId !== undefined && d.afterId !== null && !doc.nodes.some((n) => n.id === d.afterId);

const isEditable = (t: EventTarget | null): boolean => {
  const el = t as HTMLElement | null;
  return Boolean(el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable));
};

/** What an accepted proposal answer says, in words (the server's `summary` is the sentence for a landed one). */
export function answerSentence(out: LiveProposalResult): string {
  switch (out.status) {
    case "accepted":
      return out.summary ? plain(out.summary) : "Accepted.";
    case "partly":
      return "Part of it went in. The rest no longer fits.";
    case "stale":
      return "That no longer fits this version, so nothing was written.";
    case "expired":
      return "That suggestion has expired.";
    case "rejected":
      return "Left it as it was.";
    default:
      return "Done.";
  }
}

export function itemSentence(doc: LiveDoc, item: LiveProposalItem): string {
  const index = indexLiveDoc(doc);
  const name = (id: string | null) => (id === null ? "the top level" : plain(index.byId.get(id)?.text ?? "something that is gone"));
  switch (item.op) {
    case "edit": {
      const bits: string[] = [];
      if (item.text !== undefined) bits.push(`reword ${name(item.targetId)} as “${plain(item.text)}”`);
      if (item.note !== undefined) bits.push(item.note === null ? `clear the note on ${name(item.targetId)}` : `note on ${name(item.targetId)}: “${plain(item.note)}”`);
      if (item.done !== undefined) bits.push(`${item.done ? "tick" : "untick"} ${name(item.targetId)}`);
      return bits.length > 0 ? bits.join("; ") : `change ${name(item.targetId)}`;
    }
    case "add":
      return `add “${plain(item.text ?? "")}” under ${name(item.parentId ?? null)}`;
    case "move":
      return `move ${name(item.targetId)} under ${name(item.parentId ?? null)}`;
    default:
      return `remove ${name(item.targetId)}`;
  }
}

export function LiveSessionProvider({ ctl, children }: { ctl: LiveController; children: ReactNode }) {
  const data = ctl.data;
  const doc = ctl.doc;
  const rootRef = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [menu, setMenu] = useState<LiveSessionValue["menu"]>(null);
  const [picks, setPicks] = useState<Record<string, Record<number, Pick>>>({});
  const [kept, setKept] = useState<KeptWords[]>([]);
  const typed = useRef({ text: "", initial: "" });
  const editFrom = useRef<string | null>(null);
  const keptN = useRef(0);
  const focusFor = useRef<string | null>(null);
  const [focusTick, setFocusTick] = useState(0);
  const token = useRef(0);

  const participants = useRoom((s) => s.participants);
  const rooms = useRoom((s) => s.rooms);
  const facts = useRoom((s) => s.presence?.facts);
  const roomId = data?.artifact.roomId ?? "";
  const artifactId = data?.artifact.id ?? "";
  const kind = data?.artifact.kind ?? "map";
  const readOnly = ctl.readOnly;
  const headDoc = data?.doc ?? null;

  const agents = useMemo<AgentHandle[]>(() => {
    const members = rooms.find((r) => r.id === roomId)?.members;
    return AGENT_HANDLES.filter((h) => {
      if (members && !members.includes(h)) return false;
      const mode = participants.find((p) => p.handle === h)?.mode ?? facts?.find((f) => f.participant === h)?.mode;
      return mode === "connected";
    });
  }, [rooms, roomId, participants, facts]);

  const focusSoon = useCallback((id: string | null) => {
    focusFor.current = id;
    setFocusTick((n) => n + 1);
  }, []);

  // Focus follows selection after an act: the element appears once the new head arrives, so look again on every doc change.
  useEffect(() => {
    const id = focusFor.current;
    if (!id) return;
    const el = rootRef.current?.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(id)}"]`);
    if (el) {
      el.focus({ preventScroll: false });
      focusFor.current = null;
    }
  }, [focusTick, doc]);

  const select = useCallback((id: string | null) => {
    setSelected(id);
    // Selecting a ringed node clears its ring only; nothing is sent for a node that was not new.
    if (id !== null && docRef.current?.unseen.includes(id) && !ctlRef.current.readOnly) void ctlRef.current.markSeen([id]);
  }, []);
  const ctlRef = useRef(ctl);
  ctlRef.current = ctl;
  const docRef = useRef<LiveDoc | null>(headDoc);
  docRef.current = doc;


  const applyPlan = useCallback(
    (plan: OpPlan, opts: { select?: string | null; done?: string } = {}) => {
      void ctlRef.current.send(plan, {
        ...(opts.done ? { done: opts.done } : {}),
        onDone: (res) => {
          if (opts.select !== undefined) {
            setSelected(opts.select);
            focusSoon(opts.select);
          } else {
            // A new node: the first id the server made.
            const made = Object.values(res.idMap)[0];
            if (made) {
              setSelected(made);
              focusSoon(made);
            }
          }
        },
      });
    },
    [focusSoon],
  );

  const keep = useCallback((text: string, why: string, at: { parentId: string | null; afterId?: string | null; section?: boolean }) => {
    keptN.current += 1;
    setKept((all) => all.some((x) => x.text === text) ? all : [...all, { id: keptN.current, text, why, parentId: at.parentId, afterId: at.afterId ?? null, section: at.section === true }]);
  }, []);

  const startEdit = useCallback((id: string) => {
    if (ctlRef.current.readOnly) return;
    editFrom.current = docRef.current?.nodes.find((n) => n.id === id)?.parentId ?? null;
    setDraft(null);
    setEditing(id);
    setSelected(id);
  }, []);

  const cancelEdit = useCallback(() => {
    const back = editing ?? (draft ? (draft.afterId ?? draft.parentId) : null) ?? selected;
    setEditing(null);
    setDraft(null);
    focusSoon(back);
  }, [editing, draft, selected, focusSoon]);

  /** Why a send did not land, in a sentence: the server's reason when it gave one, the node's absence when that is the cause. */
  const whyNot = (res: { results: Array<{ route: string; reason?: string | undefined }> } | null, goneId: string | null): string => {
    if (goneId !== null && !docRef.current?.nodes.some((n) => n.id === goneId)) return "That was removed while you were typing. Your words are kept here.";
    const reason = res?.results.find((r) => r.route === "refused")?.reason;
    return reason ? `That didn't go through: ${plain(reason)}. Your words are kept here.` : "That didn't go through. Your words are kept here.";
  };

  const commitEdit = useCallback(
    (id: string, text: string) => {
      setEditing(null);
      const node = docRef.current?.nodes.find((n) => n.id === id);
      const t = cleanTyped(text);
      if (t.length === 0) return focusSoon(id);
      if (!node) return keep(t, "That was removed while you were typing. Your words are kept here.", { parentId: editFrom.current });
      if (t === node.text) return focusSoon(id);
      const at = { parentId: node.parentId, afterId: id };
      void ctlRef.current.send(reword(id, t)).then((res) => {
        if (res?.changed) {
          setSelected(id);
          focusSoon(id);
        } else keep(t, whyNot(res, id), at);
      });
    },
    [focusSoon, keep],
  );

  const startDraft = useCallback((spec: Omit<Draft, "token">) => {
    if (ctlRef.current.readOnly) return;
    setEditing(null);
    token.current += 1;
    setDraft({ ...spec, token: token.current });
    if (spec.parentId) setCollapsed((c) => (c.has(spec.parentId!) ? new Set([...c].filter((x) => x !== spec.parentId)) : c));
  }, []);

  const sendNew = useCallback(
    (d: { parentId: string | null; afterId?: string | null; section?: boolean }, t: string, chain: boolean, cur: LiveDoc) => {
      const plan: OpPlan =
        d.afterId !== undefined && d.afterId !== null
          ? addSibling(cur, d.afterId, t, d.section ? { section: true } : {})
          : addChild(d.parentId, t, d.section ? { section: true } : {});
      const section = d.section === true;
      return ctlRef.current.send(plan, {
        onDone: (res) => {
          const made = Object.values(res.idMap)[0];
          if (!made) return;
          setSelected(made);
          // Return commits and opens the next one under the same parent, after the one just made.
          if (chain && !section) {
            token.current += 1;
            setDraft({ parentId: d.parentId, afterId: made, token: token.current });
          } else focusSoon(made);
        },
      });
    },
    [focusSoon],
  );

  const commitDraft = useCallback(
    (text: string, chain: boolean) => {
      const d = draft;
      setDraft(null);
      const t = cleanTyped(text);
      const cur = docRef.current;
      if (!d || !cur) return;
      if (t.length === 0) return focusSoon(d.afterId ?? d.parentId);
      const at = { parentId: d.parentId, afterId: d.afterId ?? null, section: d.section === true };
      if (plan0Refuses(cur, d)) return keep(t, "The place for this is gone. Your words are kept here.", at);
      void sendNew(d, t, chain, cur).then((res) => {
        if (!res?.changed) keep(t, whyNot(res, null), at);
      });
    },
    [draft, focusSoon, keep, sendNew],
  );

  const keepAddAsNew = useCallback(
    (id: number) => {
      const k = kept.find((x) => x.id === id);
      const cur = docRef.current;
      if (!k || !cur || ctlRef.current.readOnly) return;
      const has = (x: string | null) => x === null || cur.nodes.some((n) => n.id === x);
      if (!has(k.parentId)) {
        setKept((all) => all.map((x) => (x.id === id ? { ...x, why: "The place for this is gone too. Copy your words to keep them." } : x)));
        return;
      }
      const after = k.afterId !== null && cur.nodes.some((n) => n.id === k.afterId) ? k.afterId : null;
      void sendNew({ parentId: k.parentId, afterId: after, section: k.section }, k.text, false, cur).then((res) => {
        if (res?.changed) setKept((all) => all.filter((x) => x.id !== id));
        else setKept((all) => all.map((x) => (x.id === id ? { ...x, why: whyNot(res, null) } : x)));
      });
    },
    [kept, sendNew],
  );

  const keepCopy = useCallback(
    (id: number) => {
      const k = kept.find((x) => x.id === id);
      if (!k) return;
      void Promise.resolve(navigator.clipboard?.writeText(k.text)).then(
        () => toast("Copied."),
        () => toast("Couldn't copy. Select the words and copy them."),
      );
    },
    [kept],
  );

  const keepDismiss = useCallback((id: number) => setKept((all) => all.filter((x) => x.id !== id)), []);

  // A node removed while the owner typed in it (or the place a new one was going under): the row unmounts, the owner's words are not lost.
  useEffect(() => {
    if (!headDoc) return;
    const has = (x: string) => headDoc.nodes.some((n) => n.id === x);
    const { text, initial } = typed.current;
    const mine = cleanTyped(text);
    if (editing !== null && !has(editing)) {
      setEditing(null);
      if (mine.length > 0 && mine !== cleanTyped(initial)) keep(mine, "That was removed while you were typing. Your words are kept here.", { parentId: editFrom.current });
    } else if (draft !== null && draft.parentId !== null && !has(draft.parentId)) {
      setDraft(null);
      if (mine.length > 0) keep(mine, "The place for this was removed while you were typing. Your words are kept here.", { parentId: draft.parentId, section: draft.section === true });
    }
  }, [headDoc, editing, draft, keep]);

  const toggleCollapse = useCallback((id: string, force?: boolean) => {
    setCollapsed((c) => {
      const shut = force ?? !c.has(id);
      if (shut === c.has(id)) return c;
      const next = new Set(c);
      if (shut) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const tickNode = useCallback(
    (id: string) => {
      const n = docRef.current?.nodes.find((x) => x.id === id);
      if (!n || n.done === undefined) return;
      applyPlan(tick(id, !n.done), { select: id });
    },
    [applyPlan],
  );

  const removeNode = useCallback(
    (id: string) => {
      const cur = docRef.current;
      if (!cur) return;
      const after = selectionAfterRemove(cur, id);
      void ctlRef.current.send(remove(id), {
        done: "Removed",
        withUndo: true,
        onDone: () => {
          setSelected(after);
          focusSoon(after);
        },
      });
    },
    [focusSoon],
  );

  const ask = useCallback((target: AgentHandle, k: "expand" | "critique", nodeId?: string) => {
    void ctlRef.current.ask({ target, kind: k, ...(nodeId ? { nodeId } : {}) }).then((ok) => {
      if (ok) toast(`Asked ${nameOf(target)}.`);
    });
  }, []);

  const backend = useBackend();
  const askAbout = useCallback(
    (id: string) => {
      const n = docRef.current?.nodes.find((x) => x.id === id);
      if (!n) return;
      // Posts nothing by itself. The question belongs in the object's own room, so go there; it is added after whatever the owner had
      // typed, never over it. The node's words are quoted as plain text with the characters markdown reads taken out.
      const quote = cutUnits(plain(n.text).replace(/[`*_~<>[\]\\]/gu, "").replace(/\s+/gu, " ").trim(), 80);
      uiActions.openPlace("chats");
      if (roomId && roomId !== backend.getState().currentRoomId) backend.switchRoom(roomId);
      const seed = `About “${quote}”: `;
      // The send carries the object (`messages.send` `aboutArtifactId`), so the room's agents read the question as about it.
      uiActions.seedComposer(seed, "append", artifactId ? { artifactId, roomId, quote: seed.trim() } : undefined);
    },
    [backend, roomId, artifactId],
  );

  // ---- proposals

  const setPick = useCallback((proposalId: string, index: number, pick: Pick | null) => {
    setPicks((all) => {
      const mine = { ...(all[proposalId] ?? {}) };
      if (pick === null) delete mine[index];
      else mine[index] = pick;
      return { ...all, [proposalId]: mine };
    });
  }, []);

  const answer = useCallback<LiveSessionValue["answer"]>(
    async (p, how) => {
      let items: number[] | undefined;
      let decision: "accept" | "reject" = "accept";
      if (how === "reject") decision = "reject";
      else if (how === "picked") {
        items = Object.entries(picks[p.id] ?? {})
          .filter(([, v]) => v === "accept")
          .map(([k]) => Number(k))
          .sort((a, b) => a - b);
        if (items.length === 0) decision = "reject";
      } else if (how !== "all") {
        if (how.pick === "reject") {
          // A reject of the only item is a reject of the proposal; with several, it is a pick held on this device.
          if (p.items.length > 1) return setPick(p.id, how.item, "reject");
          decision = "reject";
        } else if (p.items.length > 1) return setPick(p.id, how.item, "accept");
        else items = [how.item];
      }
      const out = await ctlRef.current.resolve({ proposalId: p.id, contentHash: p.contentHash, decision, ...(items ? { items } : {}) });
      if (out) {
        toast(answerSentence(out));
        setPicks(({ [p.id]: _gone, ...rest }) => rest);
      }
    },
    [picks, setPick],
  );

  const proposalsFor = useCallback(
    (nodeId: string | null) => {
      const out: Array<{ proposal: LiveProposalView; item: LiveProposalItem }> = [];
      for (const proposal of data?.proposals ?? []) {
        for (const item of proposal.items) {
          if (nodeId === null ? item.targetId === null && item.op === "add" : item.targetId === nodeId) out.push({ proposal, item });
        }
      }
      return out;
    },
    [data?.proposals],
  );

  // ---- menus

  const moveMenu = useCallback(
    (anchor: ContextMenuAnchor, id: string) => {
      const cur = docRef.current;
      const node = cur?.nodes.find((n) => n.id === id);
      if (!cur || !node) return;
      const items: ContextMenuItem[] = [];
      const here = node.parentId;
      if (cur.kind === "board" && node.parentId !== null) {
        items.push({ label: "Move to", heading: true, onSelect: () => undefined });
        for (const t of moveTargets(cur, id).filter((t) => t.id !== null && t.depth === 1)) {
          items.push({ label: t.label, checked: t.id === here, onSelect: () => applyPlan(moveUnder(cur, id, t.id), { select: id, done: "Moved" }) });
        }
        items.push({ label: "Top of its column", onSelect: () => applyPlan(moveToEnd(cur, id, "top"), { select: id }) });
        items.push({ label: "Bottom of its column", onSelect: () => applyPlan(moveToEnd(cur, id, "bottom"), { select: id }) });
      } else {
        items.push({ label: cur.kind === "map" ? "Move under" : "Move to", heading: true, onSelect: () => undefined });
        for (const t of moveTargets(cur, id)) {
          if (cur.kind !== "map" && t.id !== null && t.depth > 1) continue;
          items.push({ label: t.label, indent: t.depth, checked: t.id === here, onSelect: () => applyPlan(moveUnder(cur, id, t.id), { select: id, done: "Moved" }) });
        }
      }
      setMenu({ anchor, label: cur.kind === "map" ? "Move under" : "Move to", items });
    },
    [applyPlan],
  );

  const openMenu = useCallback(
    (anchor: ContextMenuAnchor, id: string | null) => {
      const cur = docRef.current;
      if (!cur) return;
      const node = id ? cur.nodes.find((n) => n.id === id) : null;
      const items: ContextMenuItem[] = [];
      const ro = ctlRef.current.readOnly;
      const kindNow = cur.kind;
      if (node && !ro) {
        const isColumn = kindNow !== "map" && node.parentId === null && node.done === undefined;
        items.push({ label: "Edit", icon: "pencil", shortcut: kindNow === "list" ? "E" : "Space", onSelect: () => startEdit(node.id) });
        if (kindNow === "list" && node.done !== undefined) items.push({ label: node.done ? "Untick" : "Tick", icon: "check", shortcut: "Space", onSelect: () => tickNode(node.id) });
        if (kindNow === "map") {
          items.push({ label: "Add a child", icon: "plus", shortcut: "Tab", onSelect: () => startDraft({ parentId: node.id }) });
          items.push({ label: "Add a sibling", shortcut: "Return", onSelect: () => startDraft({ parentId: node.parentId, afterId: node.id }) });
        } else if (isColumn) {
          items.push({ label: kindNow === "board" ? "Add a card" : "Add a row", icon: "plus", shortcut: "Return", onSelect: () => startDraft({ parentId: node.id }) });
        } else {
          items.push({ label: kindNow === "board" ? "Add a card below" : "Add a row below", icon: "plus", shortcut: "Return", onSelect: () => startDraft({ parentId: node.parentId, afterId: node.id }) });
        }
        if (!isColumn || kindNow === "board") items.push({ label: isColumn ? "Move left" : kindNow === "map" ? "Move under…" : "Move to…", shortcut: isColumn ? "⌥⇧←" : "M", onSelect: () => (isColumn ? applyPlan(moveWithin(cur, node.id, -1), { select: node.id }) : moveMenu(anchor, node.id)) });
        if (isColumn && kindNow === "board") items.push({ label: "Move right", shortcut: "⌥⇧→", onSelect: () => applyPlan(moveWithin(cur, node.id, 1), { select: node.id }) });
        if (kindNow === "map" && liveChildren(indexLiveDoc(cur), node.id).length > 0) {
          const shut = collapsed.has(node.id);
          items.push({ label: shut ? "Open the branch" : "Collapse the branch", shortcut: shut ? "→" : "←", onSelect: () => toggleCollapse(node.id) });
        }
      }
      if (node && !data?.artifact.ownerOnly) {
        items.push({ label: "Ask about it", icon: "reply", shortcut: "⌘Return", onSelect: () => askAbout(node.id) });
      }
      if (!ro && !data?.artifact.ownerOnly) {
        for (const a of agents) {
          items.push({ label: `Ask ${nameOf(a)} to expand${node ? " this" : ""}`, onSelect: () => ask(a, "expand", node?.id) });
          items.push({ label: `Ask ${nameOf(a)} for a critique`, onSelect: () => ask(a, "critique", node?.id) });
        }
      }
      if (node && !ro) items.push({ label: "Remove", icon: "trash", shortcut: "⌫", destructive: true, onSelect: () => removeNode(node.id) });
      if (items.length === 0) return;
      setMenu({ anchor, label: node ? "Node options" : "Object options", items });
    },
    [agents, ask, askAbout, applyPlan, collapsed, data?.artifact.ownerOnly, moveMenu, removeNode, startDraft, startEdit, tickNode, toggleCollapse],
  );

  // ---- keys

  const onNodeKey = useCallback(
    (e: ReactKeyboardEvent, id: string, nav: Nav) => {
      if (isEditable(e.target) || e.defaultPrevented) return;
      const cur = docRef.current;
      const node = cur?.nodes.find((n) => n.id === id);
      if (!cur || !node) return;
      const mod = e.metaKey || e.ctrlKey;
      const go = (to: string | null | undefined) => {
        if (to) {
          e.preventDefault();
          setSelected(to);
          focusSoon(to);
        }
      };
      const eat = () => e.preventDefault();
      const ro = ctlRef.current.readOnly;
      const k = e.key;

      if (mod && k === "Enter") {
        eat();
        if (!data?.artifact.ownerOnly) askAbout(id);
        return;
      }
      if (mod || (e.altKey && !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(k))) return;

      // Reading keys work in the past too.
      if (!e.altKey && (k === "ArrowUp" || k === "ArrowDown")) return go(k === "ArrowUp" ? nav.up(id) : nav.down(id));

      const index = indexLiveDoc(cur);
      const kids = liveChildren(index, id);
      const isColumn = cur.kind !== "map" && node.parentId === null && node.done === undefined && !index.looseIds.has(id);

      if (cur.kind === "map" && !e.altKey && (k === "ArrowLeft" || k === "ArrowRight")) {
        eat();
        const shut = collapsed.has(id);
        if (k === "ArrowLeft") {
          if (kids.length > 0 && !shut) toggleCollapse(id, true);
          else go(nav.left?.(id));
        } else if (shut) toggleCollapse(id, false);
        else go(nav.right?.(id));
        return;
      }
      if (cur.kind !== "map" && !e.altKey && (k === "ArrowLeft" || k === "ArrowRight")) return go(k === "ArrowLeft" ? nav.left?.(id) : nav.right?.(id));
      if (ro) return;

      if (e.altKey) {
        const keep = (plan: OpPlan) => (eat(), applyPlan(plan, { select: id }));
        if (k === "ArrowUp" || k === "ArrowDown") {
          const dir = k === "ArrowUp" ? -1 : 1;
          if (cur.kind === "list" && !isColumn) return keep(moveListRow(cur, id, dir));
          return keep(moveWithin(cur, id, dir));
        }
        if (k === "ArrowLeft" || k === "ArrowRight") {
          const dir = k === "ArrowLeft" ? -1 : 1;
          if (cur.kind === "map") return keep(dir === 1 ? indent(cur, id) : outdent(cur, id));
          if (cur.kind === "board" && isColumn) {
            if (e.shiftKey) return keep(moveWithin(cur, id, dir));
            return;
          }
          if (cur.kind === "board") return keep(moveToNeighbourColumn(cur, id, dir));
        }
        return;
      }

      switch (k) {
        case "Tab":
          if (cur.kind === "map" && !e.shiftKey) {
            eat();
            startDraft({ parentId: id });
          }
          return;
        case "Enter":
          eat();
          if (cur.kind === "map") startDraft({ parentId: node.parentId, afterId: id });
          else if (isColumn) startDraft({ parentId: id });
          else startDraft({ parentId: node.parentId, afterId: id });
          return;
        case " ":
          eat();
          if (cur.kind === "list" && node.done !== undefined) tickNode(id);
          else startEdit(id);
          return;
        case "e":
        case "E":
          if (cur.kind === "list") {
            eat();
            startEdit(id);
          }
          return;
        case "Delete":
        case "Backspace":
          eat();
          removeNode(id);
          return;
        case "m":
        case "M": {
          if (isColumn && cur.kind !== "map") return;
          eat();
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          moveMenu({ x: Math.round(r.left + 12), y: Math.round(r.bottom), returnFocus: e.currentTarget as HTMLElement }, id);
          return;
        }
        default:
      }
    },
    [applyPlan, askAbout, collapsed, data?.artifact.ownerOnly, focusSoon, moveMenu, removeNode, startDraft, startEdit, tickNode, toggleCollapse],
  );

  const value = useMemo<LiveSessionValue | null>(() => {
    if (!data || !doc) return null;
    return {
      ctl,
      doc,
      kind,
      roomId,
      title: data.artifact.title,
      readOnly,
      limit: textLimit(kind),
      selected,
      editing,
      draft,
      collapsed,
      proposalsFor,
      picks,
      requestsFor: (nodeId) => ctl.requests.filter((r) => (r.status === "open" || r.status === "expired") && r.nodeId === nodeId),
      agents,
      select,
      startEdit,
      commitEdit,
      typed,
      kept,
      keepAddAsNew,
      keepCopy,
      keepDismiss,
      startDraft,
      commitDraft,
      cancelEdit,
      toggleCollapse,
      tickNode,
      removeNode,
      applyPlan,
      onNodeKey,
      openMenu,
      menu,
      closeMenu: () => setMenu(null),
      askAbout,
      ask,
      setPick,
      answer,
      focusSoon,
      rootRef,
    };
  }, [ctl, data, doc, kind, roomId, readOnly, selected, editing, draft, collapsed, proposalsFor, picks, agents, select, startEdit, commitEdit, kept, keepAddAsNew, keepCopy, keepDismiss, startDraft, commitDraft, cancelEdit, toggleCollapse, tickNode, removeNode, applyPlan, onNodeKey, openMenu, menu, askAbout, ask, setPick, answer, focusSoon]);

  if (!value) return null;
  return (
    <Ctx.Provider value={value}>
      <div ref={rootRef} className="lv-root" data-kind={kind} data-readonly={readOnly || undefined}>
        {children}
      </div>
    </Ctx.Provider>
  );
}

// ---------------------------------------------------------------- plans that need more than the doc's siblings

/** ⌥← ⌥→ on a card: the neighbouring column, at the same place or last. */
export function moveToNeighbourColumn(doc: LiveDoc, id: string, dir: -1 | 1): OpPlan {
  const index = indexLiveDoc(doc);
  const node = index.byId.get(id);
  if (!node || node.parentId === null) return { ops: [] };
  const cols = liveChildren(index, null);
  const at = cols.findIndex((c) => c.id === node.parentId);
  const to = cols[at + dir];
  if (!to) return { ops: [] };
  const here = siblingsOf(doc, id)?.at ?? 0;
  const target = liveChildren(index, to.id);
  const after = here === 0 ? null : (target[Math.min(here, target.length) - 1]?.id ?? null);
  return { ops: [{ op: "move", id, parent_id: to.id, after_id: after }] };
}

/** ⌥↑ ⌥↓ on a list row: past the end of its section it crosses into the next one (the first or last place there). */
export function moveListRow(doc: LiveDoc, id: string, dir: -1 | 1): OpPlan {
  const index = indexLiveDoc(doc);
  const node = index.byId.get(id);
  if (!node) return { ops: [] };
  const sibs = liveChildren(index, node.parentId);
  const at = sibs.findIndex((n) => n.id === id);
  const inside = at + dir;
  if (inside >= 0 && inside < sibs.length) return moveWithin(doc, id, dir);
  // The ends of a section: look for the neighbouring section among the top level.
  const top = liveChildren(index, null);
  const secAt = node.parentId === null ? at : top.findIndex((n) => n.id === node.parentId);
  const next = top[secAt + dir];
  if (node.parentId === null) {
    // A top-level row at the edge of the top level stays; one next to a section drops into it.
    const sec = top[at + dir];
    if (!sec || sec.done !== undefined) return { ops: [] };
    const kids = liveChildren(index, sec.id);
    return { ops: [{ op: "move", id, parent_id: sec.id, after_id: dir === -1 ? (kids[kids.length - 1]?.id ?? null) : null }] };
  }
  if (!next || next.done !== undefined) {
    // No section beyond: leave the section for the top level, before or after it.
    const sec = top[secAt];
    return { ops: [{ op: "move", id, parent_id: null, after_id: dir === -1 ? (top[secAt - 1]?.id ?? null) : sec!.id }] };
  }
  const kids = liveChildren(index, next.id);
  return { ops: [{ op: "move", id, parent_id: next.id, after_id: dir === -1 ? (kids[kids.length - 1]?.id ?? null) : null }] };
}

export const handleName = (h: ParticipantHandle): string => (PARTICIPANT_DEFAULTS as Record<string, { displayName: string }>)[h]?.displayName ?? h;

/** How long an agent usually takes between check-ins, as the presence facts say (null: not enough to say). */
export function usualGapFor(facts: ReadonlyArray<{ participant: string; readGapsMs: number[] }> | undefined, agent: string): number | null {
  const f = facts?.find((x) => x.participant === agent);
  return f && f.readGapsMs.length > 0 ? medianGapMs(f.readGapsMs) : null;
}

export type { LiveNode, LiveRequestRow };
