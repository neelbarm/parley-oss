// Ownership: suggested edits on a document. An agent never writes into the owner's document: it suggests a whole new
// text, the server diffs it block by block against the version the owner has now, and the owner answers each change here. Accept and Reject on a
// change are picks held on this device; "Write version N" sends them in one call, with the hash and the version the owner was shown.
// Accept all and Reject all answer in one tap. "Undo" after a write is `artifacts.revert`: a new version, history never rewritten.
// Everything the agent wrote (its note, its text) is plain text: no markdown, no links, never in a card that looks like Parley's own.
import { DOCUMENT_PROPOSAL_KINDS, PARTICIPANT_DEFAULTS, type ParticipantHandle } from "@parley/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useBackend } from "../../data/RoomContext";
import type { DocDiffItem, DocumentDiff, LiveProposalResult, ProposalListRow } from "../../data/objects/types";
import { Dot } from "../../ui/Dot";
import { Icon } from "../../ui/icons";
import { formatClock } from "../../ui/time";
import { plain } from "../live/liveModel";
import { useObjectsPort } from "../live/useLiveObject";

export type DocPick = "accept" | "reject";

/** What the owner just wrote: the version, who it is credited to, and what the owner took. */
export type Written = { artifactId: string; version: number; author: ParticipantHandle; accepted: number; rejected: number; proposalId: string; at: number };

export type Suggestions = {
  /** The oldest open suggestion on this document (one is answered at a time), or null. */
  proposal: ProposalListRow | null;
  /** How many other agents' suggestions wait behind it. */
  waiting: number;
  /** `undefined` while it loads; `null` when the server no longer has it (its text is gone, or it is not a document suggestion). */
  diff: DocumentDiff | null | undefined;
  /** The diff could not be read (network, or a shape the screen cannot draw). Never a reason to reject: `retry` reads it again. */
  failed: boolean;
  retry: () => void;
  /** The head moved under the owner's picks, so they were cleared (positions in the old diff would pick other changes). */
  picksDropped: boolean;
  /** Items the owner has rejected: Accept all then takes the rest. */
  rejectedCount: number;
  picks: Record<number, DocPick>;
  focus: number;
  busy: boolean;
  written: Written | null;
  setPick: (index: number, pick: DocPick | null) => void;
  setFocus: (position: number) => void;
  /** The button's act: the picked changes when some are accepted, else a reject of the lot. */
  write: () => Promise<void>;
  acceptAll: () => Promise<void>;
  rejectAll: () => Promise<void>;
  /** Dismiss a suggestion that no longer fits. */
  dismiss: () => Promise<void>;
  undo: () => Promise<void>;
  /** Whether Undo can still be offered: the version the owner wrote is still the newest. */
  canUndo: boolean;
  /** The version the owner wrote here, while this document is open: its byline says "accepted by you". */
  acceptedVersion: number | null;
};

const nameOf = (h: ParticipantHandle | string): string => (PARTICIPANT_DEFAULTS as Record<string, { displayName: string } | undefined>)[h]?.displayName ?? h.charAt(0).toUpperCase() + h.slice(1);

function codeOf(e: unknown): string | undefined {
  return (e as { cause?: { data?: { code?: string } } } | null)?.cause?.data?.code ?? (e as { code?: string } | null)?.code;
}

/** The kinds a suggested edit can be made on. */
export const isSuggestable = (kind: string | undefined): boolean => kind !== undefined && (DOCUMENT_PROPOSAL_KINDS as readonly string[]).includes(kind);

/**
 * One document's open suggestions and the picks on them. One subscription (`proposals.listForArtifact`, open only) and one action per
 * suggestion and head version (`getDocumentDiff`): the diff is read again only when the head moved or the suggestion changed.
 */
export function useSuggestions(artifactId: string, kind: string | undefined, headVersion: number, enabled: boolean): Suggestions {
  const backend = useBackend();
  const port = useObjectsPort();
  const on = enabled && port !== null && isSuggestable(kind);
  const [rows, setRows] = useState<{ id: string; list: ProposalListRow[] } | null>(null);
  const [diffState, setDiffState] = useState<{ key: string; diff: DocumentDiff | null; failed?: true } | null>(null);
  const [picks, setPicks] = useState<{ key: string; picks: Record<number, DocPick> }>({ key: "", picks: {} });
  const [focus, setFocusState] = useState(0);
  const [busy, setBusy] = useState(false);
  const [written, setWritten] = useState<Written | null>(null);
  const busyRef = useRef(false);

  useEffect(() => {
    if (!on || !port) return;
    return port.watchProposals(artifactId, "open", (list) => setRows({ id: artifactId, list }));
  }, [on, port, artifactId]);

  const open = useMemo(() => {
    if (!on || rows?.id !== artifactId) return [];
    return rows.list.filter((r) => r.kind === "content" && r.status === "open").sort((a, b) => a.createdAt - b.createdAt);
  }, [on, rows, artifactId]);
  const proposal = open[0] ?? null;
  // A retry reads again through the same effect (a new nonce), so an older read can never land over a newer one.
  const [nonce, setNonce] = useState(0);
  const key = proposal ? `${proposal.proposalId}:${proposal.contentHash}:${headVersion}#${nonce}` : "";

  useEffect(() => {
    if (!proposal || !port) return;
    let live = true;
    void port
      .documentDiff(proposal.proposalId)
      .then((d) => live && setDiffState({ key, diff: d }))
      .catch(() => live && setDiffState({ key, diff: null, failed: true }));
    return () => {
      live = false;
    };
    // `key` names the suggestion, its hash, the head it is read against and the retry.
  }, [key, port]);

  const failed = proposal !== null && diffState?.key === key && diffState.failed === true;
  const diff = proposal && !failed ? (diffState?.key === key ? diffState.diff : undefined) : undefined;
  // Picks are positions in one diff against one head: a different suggestion or a moved head clears them.
  const pickKey = diff ? `${diff.proposalId}:${diff.contentHash}:${diff.currentVersion}` : "";
  const current = picks.key === pickKey ? picks.picks : {};
  // Same suggestion, another head: the picks the owner made are gone, and the pane says so until the owner picks again.
  const picksDropped = diff !== undefined && diff !== null && picks.key !== "" && picks.key !== pickKey && picks.key.startsWith(`${diff.proposalId}:`) && Object.keys(picks.picks).length > 0;
  const items = diff?.items ?? [];

  const setPick = useCallback(
    (index: number, pick: DocPick | null) => {
      setPicks((p) => {
        const base = p.key === pickKey ? p.picks : {};
        const next = { ...base };
        if (pick === null) delete next[index];
        else next[index] = pick;
        return { key: pickKey, picks: next };
      });
    },
    [pickKey],
  );
  const setFocus = useCallback((position: number) => setFocusState(Math.max(0, position)), []);

  const refresh = useCallback(() => {
    setPicks({ key: "", picks: {} });
    setNonce((n) => n + 1);
  }, []);

  const answer = useCallback(
    async (decision: "accept" | "reject", pickedItems?: number[]) => {
      if (!port || !proposal || busyRef.current) return;
      // The hash and the version are the ones the owner was shown; without a diff only a reject (by the list's hash) is possible.
      if (decision === "accept" && !diff) return;
      busyRef.current = true;
      setBusy(true);
      try {
        const out: LiveProposalResult = await port.resolveProposal({
          proposalId: proposal.proposalId,
          contentHash: diff?.contentHash ?? proposal.contentHash,
          decision,
          ...(decision === "accept" && diff ? { expectedVersion: diff.currentVersion } : {}),
          ...(pickedItems ? { items: pickedItems } : {}),
        });
        const total = diff?.items.length ?? 0;
        if (out.version !== null && out.status !== "rejected" && out.status !== "stale") {
          setWritten({ artifactId, version: out.version, author: proposal.author, accepted: out.acceptedItems.length, rejected: Math.max(0, total - out.acceptedItems.length), proposalId: proposal.proposalId, at: Date.now() });
        } else if (out.status === "stale") toast("That no longer fits this version, so nothing was written.");
        else if (out.status === "expired") toast("That suggestion has expired.");
        else toast("Left it as it was.");
        setPicks({ key: "", picks: {} });
      } catch (e) {
        const code = codeOf(e);
        if (code === "VERSION_CHANGED" || code === "HASH_MISMATCH") {
          toast("The document changed. Here are the suggestions again, as they fit now.");
          refresh();
        } else toast.error(e instanceof Error && e.message ? e.message : "That didn't work. Try again.");
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [port, proposal, diff, refresh, artifactId],
  );

  const accepted = items.filter((i) => current[i.index] === "accept").map((i) => i.index);
  const rejected = items.filter((i) => current[i.index] === "reject").map((i) => i.index);
  const write = useCallback(async () => {
    if (accepted.length === 0) return answer("reject");
    // Every change taken is the same as accept all, which the server also takes without picks.
    return answer("accept", accepted.length === items.length ? undefined : [...accepted].sort((a, b) => a - b));
  }, [answer, accepted, items.length]);
  // Accept all takes every change the owner has not rejected: an explicit Reject is never overridden by a tap meant for the rest.
  const acceptAll = useCallback(
    () => (rejected.length === 0 ? answer("accept") : answer("accept", items.filter((i) => current[i.index] !== "reject").map((i) => i.index).sort((a, b) => a - b))),
    [answer, rejected.length, items, current],
  );
  const rejectAll = useCallback(() => answer("reject"), [answer]);
  const dismiss = useCallback(() => answer("reject"), [answer]);

  // What the owner wrote belongs to the document the owner wrote it on: the pane is reused when another document opens.
  const mine = written !== null && written.artifactId === artifactId ? written : null;
  const canUndo = mine !== null && headVersion === mine.version;
  const undo = useCallback(async () => {
    if (!written || written.artifactId !== artifactId || headVersion !== written.version || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const ok = await backend.revertArtifact(artifactId);
      if (ok) {
        toast(`Undone. Version ${written.version + 1} puts back version ${written.version - 1}.`);
        setWritten(null);
      } else toast.error("Couldn't undo that.");
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : "Couldn't undo that.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [backend, artifactId, written, headVersion]);

  return {
    proposal,
    waiting: Math.max(0, open.length - 1),
    diff,
    failed,
    retry: refresh,
    picksDropped,
    rejectedCount: rejected.length,
    picks: current,
    focus,
    busy,
    written: mine,
    setPick,
    setFocus,
    write,
    acceptAll,
    rejectAll,
    dismiss,
    undo,
    canUndo,
    acceptedVersion: mine?.version ?? null,
  };
}

// ---------------------------------------------------------------- words

const WOULD: Record<DocDiffItem["op"], string> = { replace: "would rewrite this", add: "would add this", remove: "would remove this" };

/** "Muse suggested 4 changes at 9:38." and, when it was made against an older version, where it was made and where it is shown. */
export function summarySentence(diff: DocumentDiff): string {
  const n = diff.items.length;
  const first = `${nameOf(diff.author)} suggested ${n} ${n === 1 ? "change" : "changes"} at ${formatClock(diff.createdAt)}.`;
  return diff.baseVersion !== diff.currentVersion ? `${first} Made against version ${diff.baseVersion}, shown against version ${diff.currentVersion}, the one you have.` : first;
}

/** The count line under the buttons, and what writing does. */
export function countsSentence(diff: DocumentDiff, picks: Record<number, DocPick>): string {
  const a = diff.items.filter((i) => picks[i.index] === "accept").length;
  const r = diff.items.filter((i) => picks[i.index] === "reject").length;
  const open = diff.items.length - a - r;
  return `${a} accepted, ${r} rejected, ${open} open. What you accept becomes version ${diff.currentVersion + 1}, credited to ${nameOf(diff.author)} and accepted by you. Anything still open is left out.`;
}

function conflictSentence(item: DocDiffItem, author: ParticipantHandle): string | null {
  if (!item.conflict) return null;
  switch (item.conflictReason) {
    case "deleted_in_current":
      return `You removed this since ${nameOf(author)} looked. Accepting puts ${nameOf(author)}'s version back.`;
    case "concurrent_insert":
      return `You added here too since ${nameOf(author)} looked. Accepting keeps both.`;
    default:
      return `You changed this too since ${nameOf(author)} looked. Accepting uses ${nameOf(author)}'s wording.`;
  }
}

// ---------------------------------------------------------------- the view

function ItemBox({ item, n, of, author, pick, focused, onPick, onFocus, busy }: { item: DocDiffItem; n: number; of: number; author: ParticipantHandle; pick: DocPick | undefined; focused: boolean; onPick: (p: DocPick | null) => void; onFocus: () => void; busy: boolean }) {
  const who = nameOf(author);
  const before = item.beforeText !== null ? plain(item.beforeText) : null;
  const after = item.afterText !== null ? plain(item.afterText) : null;
  const struck = item.op !== "add" && pick !== "reject";
  const conflict = conflictSentence(item, author);
  const label = `Suggestion ${n} of ${of} from ${who}. ${item.op === "replace" ? "Rewrite" : item.op === "add" ? "Add" : "Remove"}.${before ? ` Now: ${before}.` : ""}${after ? ` Suggested: ${after}.` : ""}${pick ? ` ${pick === "accept" ? "Accepted" : "Rejected"}, not written yet.` : ""}`;
  return (
    <li className={`sg-item hue-${author}`} data-op={item.op} data-pick={pick} data-focused={focused || undefined} data-index={item.index} data-testid="suggestion-item">
      <div role="group" aria-label={label} tabIndex={-1} onFocus={onFocus} onMouseDown={onFocus}>
        <p className="sg-head">
          <Dot handle={author} small />
          <span className="sg-who">
            <b>{who}</b> {WOULD[item.op]}
          </span>
          <span className="sg-of tabular">
            {n} of {of}
          </span>
          {pick ? (
            <span className="sg-state">
              <Icon name={pick === "accept" ? "check" : "x"} size={12} />
              {pick === "accept" ? "Accepted" : "Rejected"}
              <button type="button" className="link-btn" disabled={busy} onClick={() => onPick(null)} aria-label={`Undo the pick on suggestion ${n}`}>
                Undo
              </button>
            </span>
          ) : (
            <span className="sg-acts">
              <button type="button" className="btn-well btn-compact" disabled={busy} onClick={() => onPick("reject")} aria-label={`Reject suggestion ${n}`}>
                Reject
              </button>
              <button type="button" className="btn-primary btn-compact" disabled={busy} onClick={() => onPick("accept")} aria-label={`Accept suggestion ${n}`}>
                Accept
              </button>
            </span>
          )}
        </p>
        {/* The group's label reads both texts once, in words ("Now", "Suggested"); struck text is never read as plain text (13.11). */}
        {before !== null && item.op !== "add" ? (
          <p className={`sg-text sg-before ${struck ? "is-struck" : ""}`} aria-hidden="true">
            {before}
          </p>
        ) : null}
        {after !== null && item.op !== "remove" ? (
          <p className="sg-text sg-after" aria-hidden="true">
            {after}
          </p>
        ) : null}
        {conflict ? <p className="sg-conflict">{conflict}</p> : null}
      </div>
    </li>
  );
}

/** The Suggestions view, in the document's own column: the sentence, the proposer's note, the changes, and the bar that writes them. */
export function SuggestionsView({ s, headVersion }: { s: Suggestions; headVersion: number }) {
  const { proposal, diff } = s;
  const listRef = useRef<HTMLOListElement>(null);
  const items = diff?.items ?? [];
  const accepted = items.filter((i) => s.picks[i.index] === "accept").length;

  // J and K move between changes, A accepts and X rejects the one in focus, Cmd+Return writes.
  useEffect(() => {
    if (!diff || items.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (document.querySelector("[role=dialog],[role=menu]")) return;
      if (s.busy) return;
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        // Writes what the owner accepted. With nothing accepted the button is "Reject all", which is never a keystroke away.
        if (items.some((i) => s.picks[i.index] === "accept")) {
          e.preventDefault();
          void s.write();
        }
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const at = Math.min(s.focus, items.length - 1);
      if (e.key === "j" || e.key === "J") {
        e.preventDefault();
        s.setFocus(Math.min(items.length - 1, at + 1));
      } else if (e.key === "k" || e.key === "K") {
        e.preventDefault();
        s.setFocus(Math.max(0, at - 1));
      } else if (e.key === "a" || e.key === "A") {
        e.preventDefault();
        s.setPick(items[at]!.index, "accept");
      } else if (e.key === "x" || e.key === "X") {
        e.preventDefault();
        s.setPick(items[at]!.index, "reject");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [diff, items, s]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>("[data-focused]")?.scrollIntoView?.({ block: "nearest" });
  }, [s.focus]);

  if (!proposal) return null;
  if (s.failed)
    return (
      <div className="sg" data-testid="suggestions">
        <p className="sg-sub" role="status">
          Couldn't open {nameOf(proposal.author)}'s suggestions. Nothing was answered.
        </p>
        <button type="button" className="btn-well btn-compact" onClick={s.retry}>
          Try again
        </button>
      </div>
    );
  if (diff === undefined) return <p className="pane-note" role="status">Opening {nameOf(proposal.author)}'s suggestions…</p>;
  if (diff === null || diff.items.length === 0) {
    return (
      <div className="sg" data-testid="suggestions">
        <p className="sg-sub">
          {diff === null ? `${nameOf(proposal.author)}'s suggestion no longer fits this version.` : `${nameOf(proposal.author)}'s suggestion changes nothing in version ${headVersion}.`}
        </p>
        <button type="button" className="btn-well btn-compact" disabled={s.busy} onClick={() => void s.dismiss()}>
          Dismiss
        </button>
      </div>
    );
  }
  const n = items.length;
  const label = accepted === 0 ? `Reject all ${n}` : `Write version ${diff.currentVersion + 1}`;
  return (
    <div className="sg" data-testid="suggestions">
      <h2 className="sg-title">Suggestions</h2>
      <p className="sg-sub" data-testid="suggestions-sub">
        {summarySentence(diff)}
      </p>
      {diff.note ? (
        // The note is the agent's: Parley names whose it is in words (never the dot alone), and its box is outlined, never filled.
        <p className="sg-note">
          <span className="sg-note-by">
            <Dot handle={diff.author} small />
            {nameOf(diff.author)}'s note
          </span>
          <span className="sg-note-text">{plain(diff.note)}</span>
        </p>
      ) : null}
      {diff.coarse ? <p className="sg-fine">These changes were too large to line up one by one, so some items group several edits.</p> : null}
      {s.picksDropped ? (
        <p className="sg-fine" role="status">
          The document changed, so your picks were cleared. Here are the changes as they fit now.
        </p>
      ) : null}
      {s.waiting > 0 ? <p className="sg-fine">{s.waiting === 1 ? "One more suggestion waits behind this one." : `${s.waiting} more suggestions wait behind this one.`}</p> : null}
      <ol className="sg-list" ref={listRef} aria-label={`${n} suggested ${n === 1 ? "change" : "changes"}`}>
        {items.map((item, i) => (
          <ItemBox key={item.index} item={item} n={i + 1} of={n} author={diff.author} pick={s.picks[item.index]} focused={s.focus === i} busy={s.busy} onPick={(p) => s.setPick(item.index, p)} onFocus={() => s.setFocus(i)} />
        ))}
      </ol>
      <div className="sg-bar" role="group" aria-label="Write the suggestions">
        <div className="sg-bar-acts">
          <button type="button" className={accepted === 0 ? "btn-well" : "btn-primary"} disabled={s.busy} onClick={() => void s.write()} data-testid="write-version">
            {label}
          </button>
          <button type="button" className="link-btn" disabled={s.busy || s.rejectedCount === n} onClick={() => void s.acceptAll()}>
            {s.rejectedCount > 0 ? "Accept the rest" : "Accept all"}
          </button>
          {/* With nothing accepted the button above already reads "Reject all N" (13.5): one Reject all, never two. */}
          {accepted > 0 ? (
            <button type="button" className="link-btn quiet" disabled={s.busy} onClick={() => void s.rejectAll()}>
              Reject all
            </button>
          ) : null}
        </div>
        <p className="sg-fine" aria-live="polite">
          {countsSentence(diff, s.picks)}
        </p>
      </div>
    </div>
  );
}

/** After a write: "Version 5 written, credited to Muse" and Undo, while that version is still the newest. */
export function WrittenCapsule({ s }: { s: Suggestions }) {
  const w = s.written;
  if (!w) return null;
  return (
    <div className="sg-written" role="status" data-testid="written">
      <Icon name="check" size={14} />
      <span>
        Version {w.version} written, credited to {nameOf(w.author)}. You accepted {w.accepted} and rejected {w.rejected}.
      </span>
      {s.canUndo ? (
        <button type="button" className="btn-well btn-compact" disabled={s.busy} onClick={() => void s.undo()}>
          Undo
        </button>
      ) : null}
    </div>
  );
}
