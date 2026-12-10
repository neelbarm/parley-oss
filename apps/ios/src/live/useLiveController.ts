// Ownership: Everything a live-object screen does, in one hook: what the owner is looking at (head or a version in the past), the selection, the
// draft row, collapse, and each act (add, reword, tick, move, remove, Mark seen, re-attach, discard, restore, proposals, requests, Ask
// about it). Each act goes through `useLiveActs`: one clientId per press, kept until it settles, one lock, a busy state, one calm sentence
// on refusal. Every way of moving (keys, menu, swipe, drag) ends in the same owner op, built in `model.ts`.
import { liveScrubTo, stripControlAndBidiChars, type LiveChange, type LiveDoc, type LiveOwnerOp } from "@parley/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useUi } from "../components/ui/UiProvider";
import { useLiveObject, useLiveRequests } from "../data/live/LiveContext";
import type { LiveBatch, LiveHistoryPage, LiveObjectView, LiveProposalRow, LiveRequestRow } from "../data/live/types";
import { snippet as snippetOf } from "../lib/format";
import { useLiveActs } from "./useLiveActs";

export type Draft = { parentId: string | null; afterId?: string | null; /** A list section (or a board column) rather than a row (or a card). */ section?: boolean } | null;
export type UndoState = { text: string; toVersion: number; headAfter: number };
export type Past = { version: number; doc: LiveDoc; author: string; at: number } | null;

const REFUSED = "That does not fit here.";
export const GONE_WORDS = "That was removed while you were typing. Your words are kept here.";
export const KEPT_WORDS = "Your words are kept here.";

/** The owner's words that did not land (refused, or the row went away under them): kept on screen with a sentence, never dropped. */
export type KeptWords = { text: string; parentId: string | null; afterId?: string | null; section?: boolean; reason: string };
export type KeepContext = { parentId: string | null; afterId?: string | null; section?: boolean; /** The node the owner was editing: if it is gone, say so. */ nodeId?: string };

/** One calm sentence: the server's reason with a capital and a full stop. */
function sentence(x: string): string {
  const t = x.trim();
  if (!t) return t;
  const s = t[0]!.toUpperCase() + t.slice(1);
  return /[.!?…]$/.test(s) ? s : `${s}.`;
}

function firstRefusal(b: LiveBatch): string {
  const reason = b.results.find((r) => r.route === "refused")?.reason;
  return reason ? sentence(reason) : REFUSED;
}

function codeOf(b: LiveBatch): string | null {
  return b.results.find((r) => r.route === "refused")?.code ?? null;
}

export function useLiveController(artifactId: string) {
  const view = useLiveObject(artifactId);
  const requests = useLiveRequests(artifactId);
  const { backend, run, busy } = useLiveActs(artifactId);
  const ui = useUi();

  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [undo, setUndo] = useState<UndoState | null>(null);
  const [pastVersion, setPastVersion] = useState<number | null>(null);
  const [hist, setHist] = useState<LiveHistoryPage | null>(null);
  const lastOwn = useRef<{ toVersion: number; headAfter: number } | null>(null);
  const [kept, setKept] = useState<KeptWords | null>(null);
  // The newest view, read when a row unmounts (its cleanup runs after the render that dropped the node).
  const viewRef = useRef(view);
  viewRef.current = view;
  const rowEls = useRef(new Map<string, { focus?: () => void } | null>());
  /** Rows register their element so keys can move focus with the selection (the web drops focus when a row unmounts). */
  const regRow = useCallback((id: string, el: { focus?: () => void } | null) => {
    if (el) rowEls.current.set(id, el);
    else rowEls.current.delete(id);
  }, []);
  const focusRow = useCallback((id: string) => {
    let tries = 0;
    const go = () => {
      const el = rowEls.current.get(id);
      if (el?.focus) el.focus();
      else if (tries++ < 5) setTimeout(go, 40);
    };
    setTimeout(go, 0);
  }, []);

  // The owner is looking: the capsule's "since" is when the owner last looked *before* now; then the table forgets it (and again for each version
  // that lands while the object is open, so it does not return to the table behind the owner).
  const [since, setSince] = useState<{ at: number | null } | null>(null);
  const head = view?.doc ?? null;
  const version = view?.artifact.currentVersion ?? null;
  useEffect(() => {
    if (!view || !backend) return;
    setSince((s) => s ?? { at: view.artifact.ownerSeenAt });
    void backend.markOpened(artifactId);
    // Only a new version re-stamps; the view object itself changes on every ring.
  }, [backend, artifactId, version, view !== null && view !== undefined]);

  const loadHistory = useCallback(async (): Promise<LiveHistoryPage | null> => {
    if (!backend) return null;
    try {
      const page = await backend.history(artifactId);
      setHist(page);
      return page;
    } catch (e) {
      ui.toast(e instanceof Error && e.message ? e.message : "That did not work. Check the connection and try again.");
      return null;
    }
  }, [backend, artifactId, ui]);

  // In the past a new head needs the log again: the scrub steps back from the head.
  useEffect(() => {
    if (pastVersion !== null && version !== null) void loadHistory();
  }, [pastVersion, version, loadHistory]);

  const past: Past = useMemo(() => {
    if (pastVersion === null || !head || !hist) return null;
    const changes = hist.changes.flatMap((c) => {
      if (!c.ops) return [];
      try {
        return [JSON.parse(c.ops) as LiveChange];
      } catch {
        return [];
      }
    });
    const doc = liveScrubTo(head, changes, pastVersion);
    const row = hist.changes.find((c) => c.version === pastVersion);
    if (!doc || !row) return null;
    return { version: pastVersion, doc: { ...doc, kind: head.kind }, author: row.author, at: row.createdAt };
  }, [pastVersion, head, hist]);

  const readOnly = pastVersion !== null;
  const doc: LiveDoc | null = past ? past.doc : head;
  const oldest = Math.max(1, view?.oldestScrubVersion ?? 1);

  const enterPast = useCallback(
    async (v: number) => {
      if (!view) return;
      const target = Math.min(view.artifact.currentVersion, Math.max(oldest, v));
      if (target === view.artifact.currentVersion) {
        setPastVersion(null);
        return;
      }
      if (!hist || hist.changes[0]?.version !== view.artifact.currentVersion) {
        const page = await loadHistory();
        if (!page) return;
      }
      setSelected(null);
      setEditing(null);
      setDraft(null);
      setUndo(null);
      setPastVersion(target);
    },
    [view, hist, oldest, loadHistory],
  );
  const backToNow = useCallback(() => setPastVersion(null), []);

  /** One owner batch. `refusal` is the server's sentence when it refused the whole batch; `batch` is null when it did not run or nothing changed. */
  const sendRaw = useCallback(
    async (ops: LiveOwnerOp[], o: { op: string; target: string; undo?: string | null; say?: boolean }): Promise<{ batch: LiveBatch | null; refusal: string | null; code: string | null; ran: boolean }> => {
      if (!view || readOnly) return { batch: null, refusal: null, code: null, ran: false };
      const base = view.doc.version;
      const r = await run(o.op, (b, clientId) => b.edit(artifactId, base, ops, clientId), { target: o.target, quiet: true });
      if (!r.ok) return { batch: null, refusal: null, code: null, ran: false };
      const batch = r.value;
      if (!batch.changed) {
        const refusal = firstRefusal(batch);
        if (o.say !== false) ui.toast(refusal);
        return { batch: null, refusal, code: codeOf(batch), ran: true };
      }
      // Undo goes to the version before the owner's act, not to the version the owner was looking at: an agent's batch that landed in between stays.
      lastOwn.current = { toVersion: batch.version - 1, headAfter: batch.version };
      if (o.undo) setUndo({ text: o.undo, toVersion: batch.version - 1, headAfter: batch.version });
      const refused = batch.results.filter((x) => x.route === "refused").length;
      if (refused > 0 && o.say !== false) ui.toast(firstRefusal(batch));
      return { batch, refusal: refused > 0 ? firstRefusal(batch) : null, code: refused > 0 ? codeOf(batch) : null, ran: true };
    },
    [view, readOnly, run, artifactId, ui],
  );
  const send = useCallback(async (ops: LiveOwnerOp[], o: { op: string; target: string; undo?: string | null }): Promise<LiveBatch | null> => (await sendRaw(ops, o)).batch, [sendRaw]);

  const doUndo = useCallback(
    async (from?: { toVersion: number; headAfter: number }) => {
      const u = from ?? lastOwn.current;
      if (!u || !view || readOnly) return;
      if (view.doc.version !== u.headAfter) {
        ui.toast("It has changed since. Use Changes to go back to an earlier version.");
        setUndo(null);
        return;
      }
      const r = await run("undo", (b, c) => b.restore(artifactId, u.toVersion, c), { target: String(u.headAfter) });
      if (r.ok) {
        lastOwn.current = null;
        setUndo(null);
      }
    },
    [view, readOnly, run, artifactId, ui],
  );

  const keepWords = useCallback((text: string, ctx: KeepContext, reason?: string) => {
    const t = text.trim();
    if (!t) return;
    const gone = ctx.nodeId !== undefined && !viewRef.current?.doc.nodes.some((n) => n.id === ctx.nodeId);
    setKept({ text: t, parentId: ctx.parentId, ...(ctx.afterId !== undefined ? { afterId: ctx.afterId } : {}), ...(ctx.section ? { section: true } : {}), reason: reason ?? (gone ? GONE_WORDS : KEPT_WORDS) });
  }, []);

  const add = useCallback(
    async (parentId: string | null, text: string, afterId?: string | null, section?: boolean, keep = false) => {
      const t = stripControlAndBidiChars(text).trim();
      if (!t) return null;
      const r = await sendRaw([{ op: "add", temp_id: "n1", parent_id: parentId, text: t, ...(afterId !== undefined ? { after_id: afterId } : {}), ...(section ? { section: true } : {}) }], { op: "add", target: `${parentId ?? ""}|${t}${section ? "|s" : ""}`, say: !keep });
      const id = r.batch?.idMap.find((m) => m.tempId === "n1")?.id ?? null;
      if (keep && !id) keepWords(t, { parentId, ...(afterId !== undefined ? { afterId } : {}), ...(section ? { section } : {}) }, r.refusal ? `${r.refusal} ${KEPT_WORDS}` : `That did not go through. ${KEPT_WORDS}`);
      return id;
    },
    [sendRaw, keepWords],
  );

  /**
   * Sends the owner's words for a node. `initial` is what the field opened with: leaving the field untouched sends nothing (so an agent's reword
   * is never reverted by a blur). A refusal, or a node that has gone, keeps the owner's words on screen instead.
   */
  const reword = useCallback(
    async (id: string, text: string, initial?: string) => {
      const t = stripControlAndBidiChars(text).trim();
      const node = view?.doc.nodes.find((n) => n.id === id);
      if (!t) return true;
      if (initial !== undefined && t === stripControlAndBidiChars(initial).trim()) return true;
      if (!node) {
        keepWords(t, { parentId: null, nodeId: id });
        return false;
      }
      if (t === node.text) return true;
      const r = await sendRaw([{ op: "edit", id, text: t }], { op: "edit", target: `${id}|${t}`, say: false });
      if (r.batch) return true;
      if (r.ran) keepWords(t, { parentId: node.parentId, nodeId: id }, r.code === "GONE" ? GONE_WORDS : `${r.refusal ?? REFUSED} ${KEPT_WORDS}`);
      else keepWords(t, { parentId: node.parentId, nodeId: id }, `That did not go through. ${KEPT_WORDS}`);
      return false;
    },
    [sendRaw, view, keepWords],
  );

  /** "Add as new": the kept words, as a new node where they were being written (or at the top if that place has gone). */
  const addKept = useCallback(async () => {
    if (!kept || !view) return null;
    const parent = kept.parentId !== null && view.doc.nodes.some((n) => n.id === kept.parentId) ? kept.parentId : view.doc.kind === "board" ? (view.doc.nodes.find((n) => n.parentId === null)?.id ?? null) : null;
    const id = await add(parent, kept.text, undefined, kept.section && parent === kept.parentId, false);
    if (id) setKept(null);
    return id;
  }, [kept, view, add]);

  const tick = useCallback((id: string, done: boolean) => send([{ op: "edit", id, done }], { op: "tick", target: `${id}|${done}` }), [send]);
  const move = useCallback((op: LiveOwnerOp, label?: string) => send([op], { op: "move", target: `${"id" in op ? op.id : ""}|${JSON.stringify(op)}`, undo: label ?? null }), [send]);
  const remove = useCallback(
    (id: string) => {
      const node = view?.doc.nodes.find((n) => n.id === id);
      void node;
      setSelected((s) => (s === id ? null : s));
      return send([{ op: "remove", id }], { op: "remove", target: id, undo: "Removed." });
    },
    [send, view],
  );

  const select = useCallback(
    (id: string | null) => {
      setSelected(id);
      // Selecting a new node clears its ring only; Mark seen is the only full touch.
      if (id && !readOnly && view?.doc.unseen.includes(id) && backend) void backend.markSeen(artifactId, [id]).catch(() => undefined);
    },
    [readOnly, view, backend, artifactId],
  );

  const markSeenAll = useCallback(() => run("seen", (b) => b.markSeen(artifactId), { target: "all", quiet: true }), [run, artifactId]);

  const reattach = useCallback(
    async (nodeIds: string[], parentId: string | null) => {
      const r = await run("reattach", (b, c) => b.reattach(artifactId, nodeIds, parentId, c), { target: `${nodeIds.join(",")}|${parentId ?? ""}`, quiet: true });
      // A refused move is a sentence, never a node that quietly stays in the tray.
      if (r.ok && (!r.value.changed || r.value.results.some((x) => x.route === "refused"))) ui.toast(firstRefusal(r.value));
      return r;
    },
    [run, artifactId, ui],
  );
  const discard = useCallback(
    async (nodeIds: string[] | undefined) => {
      const r = await run("discard", (b, c) => b.discardLoose(artifactId, nodeIds, c), { target: nodeIds ? nodeIds.join(",") : "all", quiet: true });
      if (r.ok && r.value.changed) {
        lastOwn.current = { toVersion: r.value.version - 1, headAfter: r.value.version };
        setUndo({ text: "Discarded.", toVersion: r.value.version - 1, headAfter: r.value.version });
      }
      return r;
    },
    [run, artifactId],
  );

  const restore = useCallback(
    async (v: number) => {
      const r = await run("restore", (b, c) => b.restore(artifactId, v, c), { target: String(v), quiet: true });
      if (r.ok) {
        setPastVersion(null);
        lastOwn.current = { toVersion: r.value.version - 1, headAfter: r.value.version };
        setUndo({ text: "Restored.", toVersion: r.value.version - 1, headAfter: r.value.version });
      }
      return r.ok;
    },
    [run, artifactId],
  );

  const resolve = useCallback(
    async (p: LiveProposalRow, decision: "accept" | "reject", items?: number[]) => {
      const r = await run("resolve", (b) => b.resolveProposal(p.id, p.contentHash, decision, items), { target: p.id, quiet: true });
      if (!r.ok) {
        // A transport failure may have settled it; the server says "already closed" on the retry. That is settled, not a failure.
        return null;
      }
      const v = r.value;
      if (v.status === "stale") ui.toast("That no longer fits: what it is about has changed.");
      else if (v.status === "expired") ui.toast("That proposal has expired.");
      else if (v.status === "partly") ui.toast("Some of it no longer fit. The rest is written.");
      return v;
    },
    [run, ui],
  );

  const ask = useCallback(
    (nodeId: string | null, target: string, kind: "expand" | "critique") =>
      run("ask", (b) => b.createRequest({ artifactId, target, kind, ...(nodeId ? { nodeId } : {}) }), { target: `${nodeId ?? ""}|${target}|${kind}`, quiet: true }),
    [run, artifactId],
  );
  const cancelRequest = useCallback((r: LiveRequestRow) => run("cancel", (b) => b.cancelRequest(r.requestId), { target: r.requestId, quiet: true }), [run]);

  const askAbout = useCallback(
    (nodeId: string | null, text: string) => {
      if (!view) return Promise.resolve({ ok: false } as const);
      const t = text.trim();
      if (!t) return Promise.resolve({ ok: false } as const);
      const intro = nodeId ? `About a node on “${view.artifact.title}”: ` : `About “${view.artifact.title}”: `;
      return run("about", (b, c) => b.askAbout({ roomId: view.artifact.roomId, artifactId, nodeId, text: `${intro}${t}`.slice(0, 2000), clientId: c }), { target: `${nodeId ?? ""}|${snippetOf(t)}`, done: "Asked in the room" });
    },
    [view, run, artifactId],
  );

  const toggleCollapse = useCallback((id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  return {
    view: view as LiveObjectView | null | undefined,
    doc,
    head,
    readOnly,
    past,
    pastVersion,
    oldest,
    since: since?.at ?? null,
    hist,
    loadHistory,
    enterPast,
    backToNow,
    selected,
    select,
    editing,
    setEditing,
    draft,
    setDraft,
    collapsed,
    toggleCollapse,
    undo,
    setUndo,
    doUndo,
    send,
    add,
    reword,
    kept,
    setKept,
    keepWords,
    addKept,
    regRow,
    focusRow,
    tick,
    move,
    remove,
    markSeenAll,
    reattach,
    discard,
    restore,
    resolve,
    requests,
    ask,
    cancelRequest,
    askAbout,
    busy,
  };
}

export type LiveController = ReturnType<typeof useLiveController>;
