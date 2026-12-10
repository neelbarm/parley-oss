// Ownership: React bindings for maps, boards and lists. `useKindsEnabled` is the Labs switch; `useLiveShelf` is the shared shape feed
// the Playground and the room cards draw from; `useLiveObject` is one open object: the head, the past the owner is scrubbing, requests, and
// every act the owner can make. One press makes one `clientId`; it is held until the call settles, the same act is refused while it is in
// flight, and each object sends one batch at a time, so a key held down becomes a queue and not a race.
import { liveCapsuleSentence, liveScrubTo, type LiveChange, type LiveDoc, type LiveOp, type ParticipantHandle } from "@parley/core";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { useBackend } from "../../data/RoomContext";
import { Store } from "../../data/store";
import type {
  LiveBatchResult,
  LiveHistoryChange,
  LiveObjectData,
  LiveProposalAnswer,
  LiveProposalResult,
  LiveRequestInput,
  LiveRequestRow,
  LiveShelfEntry,
  ObjectsPort,
} from "../../data/objects/types";
import { newClientId, plain, pressKey, sinceLabel, sinceSeenSentence, type OpPlan } from "./liveModel";

export function useObjectsPort(): ObjectsPort | null {
  return useBackend().objects ?? null;
}

/** Watches `subscribe(cb)` while `key` stays the same. `undefined` until the first answer. */
function useWatched<T>(subscribe: ((cb: (v: T) => void) => () => void) | null, key: string): T | undefined {
  const [value, setValue] = useState<{ key: string; v: T } | undefined>(undefined);
  useEffect(() => {
    if (!subscribe) return;
    return subscribe((v) => setValue({ key, v }));
    // `subscribe` is rebuilt each render; `key` names what it watches.
  }, [key, subscribe === null]);
  return subscribe && value?.key === key ? value.v : undefined;
}

/** The Labs switch's own value: `undefined` until known, and also when the backend has no objects port. */
export function useKindsSwitch(): boolean | undefined {
  const port = useObjectsPort();
  return useWatched<boolean>(port ? (cb) => port.watchEnabled(cb) : null, "kinds");
}

/** True only when the server says maps, boards and lists may be made. Off, unknown and no port all read false: no create entry point. */
export function useKindsEnabled(): boolean {
  return useKindsSwitch() === true;
}

// ---------------------------------------------------------------- the shelf feed

const shelfStore = new Store<{ byId: Record<string, LiveShelfEntry>; ready: boolean }>({ byId: {}, ready: false });
let shelfRefs = 0;
let shelfOff: (() => void) | null = null;
let shelfPort: ObjectsPort | null = null;

function retainShelf(port: ObjectsPort): () => void {
  if (shelfPort !== port && shelfOff) {
    shelfOff();
    shelfOff = null;
    shelfStore.update(() => ({ byId: {}, ready: false }));
  }
  shelfPort = port;
  shelfRefs += 1;
  if (!shelfOff) {
    shelfOff = port.watchShelf((entries) => shelfStore.update(() => ({ byId: Object.fromEntries(entries.map((e) => [e.id, e])), ready: true })));
  }
  return () => {
    shelfRefs -= 1;
    if (shelfRefs <= 0) {
      shelfRefs = 0;
      shelfOff?.();
      shelfOff = null;
    }
  };
}

/** Stored shapes of every live object, by artifact id. One subscription, shared by every card and the shelf. */
export function useLiveShelf(): Record<string, LiveShelfEntry> {
  const port = useObjectsPort();
  useEffect(() => (port ? retainShelf(port) : undefined), [port]);
  return useSyncExternalStore(shelfStore.subscribe, () => shelfStore.get().byId, () => shelfStore.get().byId);
}

/** Test helper. */
export function resetLiveShelf(): void {
  shelfOff?.();
  shelfOff = null;
  shelfRefs = 0;
  shelfPort = null;
  shelfStore.update(() => ({ byId: {}, ready: false }));
}

// ---------------------------------------------------------------- one open object

export type PastView = { version: number; author: ParticipantHandle; at: number; summary: string; doc: LiveDoc };

export type LiveController = {
  /** `undefined` while the first answer is on its way; `null` when the object is gone. */
  data: LiveObjectData | null | undefined;
  /** What is drawn: the past while the owner scrubs, else the head. */
  doc: LiveDoc | null;
  past: PastView | null;
  /** True while a past version is in view: nothing can be changed. */
  readOnly: boolean;
  busy: boolean;
  /** When the owner last looked, kept from before this open marked it. */
  since: number | null;
  requests: LiveRequestRow[];
  /** The capsule's one clause ("Muse added 3 and Duet added 2 since 9:10"), or null when there is nothing new. */
  capsule: string | null;
  /** Ids of nodes that arrived in a batch while the owner was watching, for the one-time entrance. */
  arrived: ReadonlySet<string>;
  /** A polite live-region sentence for the batch that just landed. */
  announce: string;
  /** The versions the owner can scrub to, and the change rows (newest last). */
  versions: { oldest: number; head: number };
  history: LiveHistoryChange[] | null;
  send: (plan: OpPlan, opts?: SendOptions) => Promise<LiveBatchResult | null>;
  undo: () => Promise<boolean>;
  canUndo: () => boolean;
  markSeen: (ids?: string[]) => Promise<void>;
  reattach: (ids: string[], parentId: string | null) => Promise<boolean>;
  discard: (ids?: string[]) => Promise<boolean>;
  resolve: (answer: LiveProposalAnswer) => Promise<LiveProposalResult | null>;
  scrubTo: (version: number | null) => void;
  stepScrub: (delta: 1 | -1) => void;
  restoreThis: () => Promise<boolean>;
  ask: (input: Omit<LiveRequestInput, "artifactId">) => Promise<boolean>;
  cancelAsk: (requestId: string) => Promise<void>;
};

export type SendOptions = {
  /** What to say after it lands; a removal says "Removed" with Undo for six seconds. */
  done?: string;
  withUndo?: boolean;
  /** Called with the server's answer (the ids of new nodes, for focus). */
  onDone?: (res: LiveBatchResult) => void;
  /** Not an undoable act of the owner's own (rare). */
  noUndo?: boolean;
};

const FAILED = "That didn't work. Try again.";
const UNDO_MS = 6000;

function sayError(e: unknown): void {
  toast.error(e instanceof Error && e.message ? e.message : FAILED);
}

function parseChanges(rows: readonly LiveHistoryChange[]): LiveChange[] {
  const out: LiveChange[] = [];
  for (const r of rows) {
    if (r.ops === null) continue;
    try {
      const c = JSON.parse(r.ops) as LiveChange;
      if (c && typeof c.version === "number" && Array.isArray(c.patches)) out.push(c);
    } catch {
      /* a row that does not parse is as good as one past the window */
    }
  }
  return out;
}

export function useLiveObject(artifactId: string): LiveController {
  const port = useObjectsPort();
  const [data, setData] = useState<LiveObjectData | null | undefined>(undefined);
  const [requests, setRequests] = useState<LiveRequestRow[]>([]);
  const [busyN, setBusyN] = useState(0);
  const [scrub, setScrub] = useState<number | null>(null);
  const [hist, setHist] = useState<{ head: number; rows: LiveHistoryChange[] } | null>(null);
  const [arrived, setArrived] = useState<ReadonlySet<string>>(new Set());
  const [announce, setAnnounce] = useState("");
  const [since, setSince] = useState<number | null>(null);

  const headRef = useRef<LiveObjectData | null>(null);
  const prevRef = useRef<LiveObjectData | null>(null);
  const lastVersion = useRef(0);
  const inflight = useRef(new Map<string, string>());
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const mine = useRef(new Set<number>());
  const stack = useRef<number[]>([]);
  const sinceCaptured = useRef(false);
  const openedAtVersion = useRef(-1);
  const clear = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setData(undefined);
    setScrub(null);
    setHist(null);
    setSince(null);
    headRef.current = null;
    prevRef.current = null;
    lastVersion.current = 0;
    mine.current = new Set();
    stack.current = [];
    sinceCaptured.current = false;
    openedAtVersion.current = -1;
    if (!port) return;
    const off = port.watchObject(artifactId, (next) => {
      const prev = prevRef.current;
      if (next && !sinceCaptured.current) {
        sinceCaptured.current = true;
        setSince(next.artifact.ownerSeenAt);
      }
      if (next && prev && next.doc.version > prev.doc.version && !mine.current.has(next.doc.version)) {
        const known = new Set(prev.doc.nodes.map((n) => n.id));
        const fresh = next.doc.nodes.filter((n) => !known.has(n.id)).map((n) => n.id);
        const latest = next.changes[next.changes.length - 1];
        setAnnounce(latest ? plain(latest.summary) : "");
        if (fresh.length > 0) {
          setArrived(new Set(fresh));
          if (clear.current) clearTimeout(clear.current);
          clear.current = setTimeout(() => setArrived(new Set()), 900);
        }
      }
      prevRef.current = next;
      headRef.current = next;
      if (next) lastVersion.current = Math.max(lastVersion.current, next.doc.version);
      setData(next);
    });
    const offReq = port.watchRequests(artifactId, setRequests);
    return () => {
      off();
      offReq();
      if (clear.current) clearTimeout(clear.current);
    };
  }, [port, artifactId]);

  // The owner is looking at it: it leaves the table now and again with each new version while it is open (B8).
  const head = data?.doc.version ?? -1;
  useEffect(() => {
    if (!port || head < 0 || openedAtVersion.current === head) return;
    openedAtVersion.current = head;
    void port.markOpened(artifactId).catch(() => undefined);
  }, [port, artifactId, head]);

  // The change log with its ops: for the capsule's sentence and for scrubbing.
  const needHistory = scrub !== null || (data ? data.doc.unseen.length > 0 || data.doc.loose.length > 0 : false);
  useEffect(() => {
    if (!port || !needHistory || head < 0) return;
    if (hist && hist.head === head) return;
    let live = true;
    void port
      .history(artifactId)
      .then((h) => live && setHist({ head, rows: h.changes }))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [port, artifactId, needHistory, head, hist]);

  const versions = useMemo(() => ({ oldest: Math.max(1, data?.oldestScrubVersion ?? 1), head: Math.max(1, data?.doc.version ?? 1) }), [data]);

  const past = useMemo<PastView | null>(() => {
    if (scrub === null || !data || !hist || hist.head !== data.doc.version) return null;
    const doc = liveScrubTo(data.doc, parseChanges(hist.rows), scrub);
    if (!doc) return null;
    const row = hist.rows.find((r) => r.version === scrub) ?? data.changes.find((r) => r.version === scrub);
    return { version: scrub, author: row?.author ?? "owner", at: row?.createdAt ?? 0, summary: plain(row?.summary), doc };
  }, [scrub, data, hist]);

  const capsule = useMemo(() => {
    if (!data || scrub !== null) return null;
    const unseen = data.doc.unseen.length;
    const loose = data.doc.loose.length;
    if (unseen === 0) return null;
    // The server's per-author tally says who did what since the rings began; an older server sends none and the old reading stays.
    if (data.sinceSeen) {
      const said = sinceSeenSentence(data.doc.kind, data.sinceSeen, loose);
      if (said) return plain(said.text);
    }
    const label = since !== null ? sinceLabel(since) : "you last looked";
    if (hist && hist.head === data.doc.version) {
      const rows = hist.rows.filter((r) => since === null || r.createdAt > since);
      const changes = parseChanges(rows);
      if (changes.length > 0) {
        const s = liveCapsuleSentence(data.doc.kind, changes, { sinceLabel: label, looseCount: loose });
        if (s) return plain(s);
      }
    }
    return `${unseen} new since ${label}`;
  }, [data, hist, since, scrub]);

  // ---- acts

  const run = useCallback(
    async <T,>(key: string, fn: (clientId: string) => Promise<T>): Promise<T | null> => {
      if (inflight.current.has(key)) return null;
      const clientId = newClientId();
      inflight.current.set(key, clientId);
      setBusyN((n) => n + 1);
      const task = async (): Promise<T | null> => {
        try {
          return await fn(clientId);
        } catch (e) {
          sayError(e);
          return null;
        } finally {
          inflight.current.delete(key);
          setBusyN((n) => n - 1);
        }
      };
      const next = chain.current.then(task, task);
      chain.current = next.catch(() => undefined);
      return await next;
    },
    [],
  );

  const wrote = useCallback((version: number, undoable: boolean) => {
    lastVersion.current = Math.max(lastVersion.current, version);
    mine.current.add(version);
    if (undoable) stack.current.push(version);
  }, []);

  const undoNow = useCallback(async (): Promise<boolean> => {
    if (!port) return false;
    const w = stack.current[stack.current.length - 1];
    const cur = headRef.current;
    if (w === undefined || !cur) {
      toast("Nothing of yours to undo here.");
      return false;
    }
    // The only server path is Restore, so it must not wipe anyone else's work: every version since must be the owner's.
    const headNow = Math.max(cur.doc.version, lastVersion.current);
    for (let v = w; v <= headNow; v += 1) {
      if (!mine.current.has(v)) {
        toast("Something changed since, so undo would lose it. Use the history to go back.");
        return false;
      }
    }
    const out = await run(`undo|${artifactId}|${w}`, async (clientId) => await port.restore({ artifactId, version: w - 1, clientId }));
    if (!out) return false;
    stack.current.pop();
    wrote(out.version, false);
    return true;
  }, [port, artifactId, run, wrote]);

  const send = useCallback(
    async (plan: OpPlan, opts: SendOptions = {}): Promise<LiveBatchResult | null> => {
      if (plan.refuse) {
        toast(plan.refuse);
        return null;
      }
      const cur = headRef.current;
      if (!port || !cur || plan.ops.length === 0) return null;
      const res = await run(pressKey(artifactId, plan.ops), async (clientId) => {
        const baseVersion = Math.max(headRef.current?.doc.version ?? cur.doc.version, lastVersion.current);
        return await port.edit({ artifactId, baseVersion, ops: plan.ops as LiveOp[], clientId });
      });
      if (!res) return null;
      const refused = res.results.find((r) => r.route === "refused");
      if (!res.changed) {
        toast(refused?.reason ? `Couldn't do that: ${refused.reason}.` : "Nothing changed.");
        return res;
      }
      wrote(res.version, !opts.noUndo);
      if (refused?.reason) toast(`Part of that didn't go through: ${refused.reason}.`);
      else if (opts.done) {
        toast(opts.done, opts.withUndo ? { duration: UNDO_MS, action: { label: "Undo", onClick: () => void undoNow() } } : undefined);
      }
      opts.onDone?.(res);
      return res;
    },
    [port, artifactId, run, wrote, undoNow],
  );

  const canUndo = useCallback((): boolean => {
    const w = stack.current[stack.current.length - 1];
    if (w === undefined) return false;
    const headNow = Math.max(headRef.current?.doc.version ?? 0, lastVersion.current);
    for (let v = w; v <= headNow; v += 1) if (!mine.current.has(v)) return false;
    return true;
  }, []);

  const markSeen = useCallback(
    async (ids?: string[]) => {
      if (!port) return;
      await run(`seen|${artifactId}|${(ids ?? []).join(",")}`, async () => await port.markSeen(artifactId, ids));
    },
    [port, artifactId, run],
  );

  const reattach = useCallback(
    async (ids: string[], parentId: string | null): Promise<boolean> => {
      if (!port || ids.length === 0) return false;
      const out = await run(`reattach|${artifactId}|${ids.join(",")}|${parentId ?? ""}`, async (clientId) => await port.reattach({ artifactId, nodeIds: ids, parentId, clientId }));
      if (!out) return false;
      const refused = out.results.find((r) => r.route === "refused");
      if (out.changed) wrote(out.version, true);
      // A refused move (too deep, too many, the place is gone) is said, not left as an item that quietly stays in the tray.
      if (!out.changed) {
        toast(refused?.reason ? `Couldn't re-attach that: ${plain(refused.reason)}.` : "Couldn't re-attach that. Nothing changed.");
        return false;
      }
      if (refused?.reason) toast(`Part of that didn't go through: ${plain(refused.reason)}.`);
      return true;
    },
    [port, artifactId, run, wrote],
  );

  const discard = useCallback(
    async (ids?: string[]): Promise<boolean> => {
      if (!port) return false;
      const out = await run(`discard|${artifactId}|${(ids ?? ["*"]).join(",")}`, async (clientId) => await port.discardLoose({ artifactId, ...(ids ? { nodeIds: ids } : {}), clientId }));
      if (!out) return false;
      if (!out.changed) {
        const refused = out.results.find((r) => r.route === "refused");
        toast(refused?.reason ? `Couldn't discard that: ${plain(refused.reason)}.` : "Couldn't discard that. Nothing changed.");
        return false;
      }
      if (out.changed) {
        wrote(out.version, true);
        toast("Discarded", { duration: UNDO_MS, action: { label: "Undo", onClick: () => void undoNow() } });
      }
      return true;
    },
    [port, artifactId, run, wrote, undoNow],
  );

  const resolve = useCallback(
    async (answer: LiveProposalAnswer): Promise<LiveProposalResult | null> => {
      if (!port) return null;
      // No clientId on this call: a retry after it landed reads PROPOSAL_CLOSED, which is settled, not a failure to show.
      const key = `resolve|${answer.proposalId}`;
      if (inflight.current.has(key)) return null;
      inflight.current.set(key, "x");
      setBusyN((n) => n + 1);
      try {
        const out = await port.resolveProposal(answer);
        if (out.version !== null) wrote(out.version, false);
        return out;
      } catch (e) {
        const code = (e as { cause?: { data?: { code?: string } } } | null)?.cause?.data?.code ?? (e as { code?: string } | null)?.code;
        if (code !== "PROPOSAL_CLOSED") sayError(e);
        return null;
      } finally {
        inflight.current.delete(key);
        setBusyN((n) => n - 1);
      }
    },
    [port, wrote],
  );

  const scrubTo = useCallback(
    (version: number | null) => {
      if (version === null) return setScrub(null);
      const cur = headRef.current;
      if (!cur) return;
      const lo = Math.max(1, cur.oldestScrubVersion);
      const v = Math.min(Math.max(version, lo), cur.doc.version);
      setScrub(v >= cur.doc.version ? null : v);
    },
    [],
  );

  const stepScrub = useCallback(
    (delta: 1 | -1) => {
      const cur = headRef.current;
      if (!cur) return;
      setScrub((s) => {
        const at = s ?? cur.doc.version;
        const next = at + delta;
        const lo = Math.max(1, cur.oldestScrubVersion);
        if (next >= cur.doc.version) return null;
        return Math.max(lo, next);
      });
    },
    [],
  );

  const restoreThis = useCallback(async (): Promise<boolean> => {
    if (!port || scrub === null) return false;
    const version = scrub;
    const out = await run(`restore|${artifactId}|${version}`, async (clientId) => await port.restore({ artifactId, version, clientId }));
    if (!out) return false;
    wrote(out.version, true);
    setScrub(null);
    toast("Restored", { duration: UNDO_MS, action: { label: "Undo", onClick: () => void undoNow() } });
    return true;
  }, [port, artifactId, scrub, run, wrote, undoNow]);

  const ask = useCallback(
    async (input: Omit<LiveRequestInput, "artifactId">): Promise<boolean> => {
      if (!port) return false;
      const out = await run(`ask|${artifactId}|${input.target}|${input.kind}|${input.nodeId ?? ""}`, async () => await port.createRequest({ artifactId, ...input }));
      return out !== null;
    },
    [port, artifactId, run],
  );

  const cancelAsk = useCallback(
    async (requestId: string) => {
      if (!port) return;
      await run(`cancel|${requestId}`, async () => await port.cancelRequest(requestId));
    },
    [port, run],
  );

  const doc = past ? past.doc : (data?.doc ?? null);
  return {
    data,
    doc,
    past,
    readOnly: scrub !== null,
    busy: busyN > 0,
    since,
    requests,
    capsule,
    arrived,
    announce,
    versions,
    history: hist?.rows ?? null,
    send,
    undo: undoNow,
    canUndo,
    markSeen,
    reattach,
    discard,
    resolve,
    scrubTo,
    stepScrub,
    restoreThis,
    ask,
    cancelAsk,
  };
}
