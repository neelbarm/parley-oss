// Ownership: Suggested edits on a document (in the V6 look and the reader's typography). An agent never writes into the owner's
// document: it suggests a whole version, and each changed paragraph or block is one box in the reader's column: a dashed outline in the proposer's
// hue, a head line that is Parley's own ("Muse would rewrite this"), the text it replaces struck through in ink 2, the suggested text with a rule in
// the proposer's hue (never a filled card), and Accept and Reject. Picks are held here; one action, "Write version N", sends them bound to the
// version the owner was shown. Every word an agent wrote (the changed text, the note) is drawn as plain text: no markdown, no links, nothing loaded.
import { liveName, type DiffItem, type ParticipantHandle } from "@parley/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "../icons/Icon";
import { Bar } from "../ui/Bar";
import { Button, TextButton } from "../ui/Buttons";
import { Dot } from "../ui/Dot";
import { PressableScale } from "../ui/PressableScale";
import { Txt } from "../ui/Txt";
import { useUi } from "../ui/UiProvider";
import type { DocDiff, DocProposalRow, SuggestBackend } from "../../data/suggest/types";
import { LiveError } from "../../data/live/types";
import { afterSentence, clampDiffText, isCutDiffText, itemVerb, itemWord, pickCounts, picksSentence, primaryLabel, resolvedSentence, setPick, subLine, writeIsReject, writeRequest, writtenSentence, type PickState, type Picks } from "../../suggest/model";
import { useTheme } from "../../theme/ThemeProvider";
import { hueFor, radius } from "../../theme/theme";
import { haptics } from "../../lib/haptics";

const DASH = 1.25;
/** Codes after which what the owner was shown is no longer what is stored: read it again and decide again; never send it again by itself. */
const RELOAD_CODES = new Set(["VERSION_CHANGED", "HASH_MISMATCH", "PROPOSAL_CLOSED"]);

export type Written = { version: number | null; author: ParticipantHandle; total: number; at: number; accepted: number; rejected: number; status: string };

export type Review = {
  status: "loading" | "ready" | "gone" | "error";
  diff: DocDiff | null;
  picks: Picks;
  counts: { accepted: number; rejected: number; open: number };
  busy: boolean;
  pick: (index: number, to: PickState) => void;
  all: (to: PickState) => void;
  write: () => Promise<void>;
  dismiss: () => Promise<void>;
  retry: () => void;
  /** The item the keys act on (J and K move it). */
  cursor: number;
  setCursor: (i: number) => void;
};

/**
 * One proposal's review: the diff is read once per proposal and head version (never per render), the picks live here, and the write is bound to the
 * hash and the version the owner was shown. A refusal that says the document or the suggestion moved reads the diff again and clears the picks.
 */
export function useSuggestionReview(i: { backend: SuggestBackend | null; proposal: DocProposalRow | null; headVersion: number; onWritten: (w: Written & { content?: string }) => void }): Review {
  const ui = useUi();
  const { backend, proposal, headVersion } = i;
  const [status, setStatus] = useState<Review["status"]>("loading");
  const [diff, setDiff] = useState<DocDiff | null>(null);
  const [picks, setPicks] = useState<Picks>(new Map());
  const [busy, setBusy] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [nonce, setNonce] = useState(0);
  const alive = useRef(true);
  const onWritten = useRef(i.onWritten);
  onWritten.current = i.onWritten;
  useEffect(() => () => void (alive.current = false), []);

  const proposalId = proposal?.id ?? null;
  useEffect(() => {
    setPicks(new Map());
    setCursor(0);
    setDiff(null);
    if (!backend || !proposalId) {
      setStatus("gone");
      return;
    }
    setStatus("loading");
    let live = true;
    backend
      .diff(proposalId)
      .then((d) => {
        if (!live) return;
        setDiff(d);
        // Nothing left to apply, or the text is gone: the suggestion no longer fits this version.
        setStatus(d === null || d.items.length === 0 ? "gone" : "ready");
      })
      .catch(() => live && setStatus("error"));
    return () => {
      live = false;
    };
  }, [backend, proposalId, headVersion, nonce]);

  const items = diff?.items ?? [];
  const counts = useMemo(() => pickCounts(items, picks), [items, picks]);
  const pick = useCallback((index: number, to: PickState) => setPicks((p) => setPick(p, index, to)), []);
  const all = useCallback((to: PickState) => setPicks(new Map((diff?.items ?? []).map((it) => [it.index, to] as const))), [diff]);

  const settle = async (decision: "accept" | "reject", req: { items?: number[]; expectedVersion?: number }): Promise<void> => {
    if (!backend || !proposal || busy) return;
    const hash = diff?.contentHash ?? proposal.contentHash;
    setBusy(true);
    try {
      const r = await backend.resolve({ proposalId: proposal.id, contentHash: hash, decision, ...req });
      if (!alive.current) return;
      haptics.success();
      if (r.status === "stale") ui.toast("That no longer fits this version.");
      onWritten.current({ version: r.version, author: proposal.author, total: items.length, at: proposal.createdAt, accepted: r.acceptedItems.length, rejected: Math.max(0, items.length - r.acceptedItems.length), status: r.status, ...(r.content !== undefined ? { content: r.content } : {}) });
    } catch (e) {
      if (!alive.current) return;
      ui.toast(e instanceof Error && e.message ? e.message : "That did not save. Check the connection and try again.");
      if (e instanceof LiveError && e.code && RELOAD_CODES.has(e.code)) setNonce((n) => n + 1);
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const write = async () => {
    if (!diff) return;
    const req = writeRequest(diff.items, picks, diff.currentVersion);
    await settle(req.decision, { ...(req.items ? { items: req.items } : {}), ...(req.expectedVersion !== undefined ? { expectedVersion: req.expectedVersion } : {}) });
  };
  const dismiss = async () => settle("reject", {});

  // Keys (13.10), web only: J and K move, A accepts, X rejects, Command or Control + Return writes. Never while typing in a field.
  const writeRef = useRef(write);
  writeRef.current = write;
  const picksRef = useRef(picks);
  picksRef.current = picks;
  useEffect(() => {
    if (Platform.OS !== "web" || status !== "ready" || typeof document === "undefined") return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      const list = diff?.items ?? [];
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        // A reject of the whole suggestion is never one keystroke: with nothing accepted, Command-Return does nothing (B10 UI review).
        if (!writeIsReject(list, picksRef.current)) void writeRef.current();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "j") setCursor((c) => Math.min(list.length - 1, c + 1));
      else if (k === "k") setCursor((c) => Math.max(0, c - 1));
      else if ((k === "a" || k === "x") && list[cursor]) setPicks((p) => setPick(p, list[cursor]!.index, k === "a" ? "accepted" : "rejected"));
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [status, diff, cursor]);
  return { status, diff, picks, counts, busy, pick, all, write, dismiss, retry: () => setNonce((n) => n + 1), cursor, setCursor };
}

// ---------------------------------------------------------------------------------------------- the banner

/** In the document: someone suggested an edit. One dashed row, the proposer's mark and name, and Review. Never the changed text itself. */
export function SuggestionBanner({ proposals, onReview }: { proposals: DocProposalRow[]; onReview: () => void }) {
  const t = useTheme();
  const first = proposals[0];
  if (!first) return null;
  const name = liveName(first.author);
  const then = proposals[1] ? ` Then ${liveName(proposals[1].author)}'s.` : "";
  return (
    <PressableScale
      testID="suggestion-banner"
      accessibilityRole="button"
      accessibilityLabel={`${name} suggested an edit to this document.${then} Review`}
      onPress={onReview}
      visualSize={{ height: 52 }}
      style={{ minHeight: 52, borderRadius: radius.card, borderWidth: DASH, borderStyle: "dashed", borderColor: hueFor(t, first.author), flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 8 }}
    >
      <Dot color={hueFor(t, first.author)} px={7} />
      <Txt variant="callout" style={{ flex: 1 }}>
        {`${name} suggested an edit.${then}`}
      </Txt>
      <Txt variant="labelStrong">Review</Txt>
    </PressableScale>
  );
}

// ---------------------------------------------------------------------------------------------- the list

function ItemBox({ it, n, total, author, state, current, onPick, onFocus }: { it: DiffItem; n: number; total: number; author: ParticipantHandle; state: PickState | undefined; current: boolean; onPick: (to: PickState) => void; onFocus: () => void }) {
  const t = useTheme();
  const hue = hueFor(t, author);
  const name = liveName(author);
  const accepted = state === "accepted";
  const rejected = state === "rejected";
  // A unit cut for length is drawn whole once the owner accepts it (or asks for all of it): nothing is written that the owner was not shown (B10 UI review).
  const [all, setAll] = useState(false);
  const cut = isCutDiffText(it.beforeText) || isCutDiffText(it.afterText);
  const whole = all || accepted;
  const before = clampDiffText(it.beforeText, whole ? Infinity : undefined);
  const after = clampDiffText(it.afterText, whole ? Infinity : undefined);
  // Accepted: the outline goes solid and the struck text goes. Rejected: a hairline, and the current text returns unstruck. Open: dashed.
  const border = accepted ? { borderStyle: "solid" as const, borderColor: t.c.ink1, borderWidth: 1.5 } : rejected ? { borderStyle: "solid" as const, borderColor: t.c.hairline, borderWidth: 1 } : { borderStyle: "dashed" as const, borderColor: hue, borderWidth: DASH };
  const strike = it.op !== "add" && !accepted && !rejected;
  const label = [
    `Suggestion ${n} of ${total} from ${name}.`,
    `${itemWord(it.op)}.`,
    before ? `Now: ${before}.` : "",
    after ? `Suggested: ${after}.` : "",
    accepted ? "Accepted." : rejected ? "Rejected." : "Not decided.",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <View testID={`suggestion-${it.index}`} onTouchStart={onFocus} style={{ borderRadius: radius.card, padding: 14, gap: 10, outlineStyle: current && Platform.OS === "web" ? "solid" : undefined, outlineColor: t.c.ink1, outlineWidth: current ? 2 : 0, outlineOffset: 2, ...border } as object}>
      <View accessible accessibilityLabel={label} accessibilityActions={[{ name: "accept", label: "Accept" }, { name: "reject", label: "Reject" }]} onAccessibilityAction={(e) => onPick(e.nativeEvent.actionName === "reject" ? "rejected" : "accepted")} style={{ gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Dot color={hue} px={7} />
          <Txt variant="label" weight={600} tone="ink1">
            {name}
          </Txt>
          <Txt variant="label" tone="ink2" style={{ flex: 1 }} numberOfLines={1}>
            {itemVerb(it.op)}
          </Txt>
          <Txt variant="caption" tone="ink3" tabularNums>{`${n} of ${total}`}</Txt>
        </View>
        {it.op !== "add" && before ? (
          <Txt testID={`suggestion-${it.index}-now`} variant="read" tone="ink2" style={strike ? { textDecorationLine: "line-through" } : undefined}>
            {before}
          </Txt>
        ) : null}
        {it.op !== "remove" && after ? (
          <View style={{ flexDirection: "row", gap: 10 }}>
            <View style={{ width: 2, borderRadius: 1, backgroundColor: hue }} />
            <Txt testID={`suggestion-${it.index}-after`} variant="read" style={{ flex: 1 }}>
              {after}
            </Txt>
          </View>
        ) : null}
        {cut && !whole ? (
          <TextButton testID={`suggestion-${it.index}-more`} label="Show all of it" accessibilityLabel={`Show all of suggestion ${n}`} onPress={() => setAll(true)} style={{ alignSelf: "flex-start", minHeight: 44, justifyContent: "center" }} />
        ) : null}
        {it.conflict ? (
          <Txt variant="caption" tone="ink2">
            You changed this too. Accepting takes the suggested text.
          </Txt>
        ) : null}
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        {state ? (
          <>
            <Icon name={accepted ? "check" : "x"} size={16} color={t.c.ink1} />
            <Txt testID={`suggestion-${it.index}-state`} variant="labelStrong" style={{ flex: 1 }}>
              {accepted ? "Accepted" : "Rejected"}
            </Txt>
            <PressableScale testID={`suggestion-${it.index}-undo`} accessibilityRole="button" accessibilityLabel={`Undo ${accepted ? "accept" : "reject"} for suggestion ${n}`} onPress={() => onPick(state)} visualSize={{ height: 44 }} style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 8 }}>
              <Txt variant="labelStrong">Undo</Txt>
            </PressableScale>
          </>
        ) : (
          <>
            <Button testID={`suggestion-${it.index}-accept`} small label="Accept" accessibilityLabel={`Accept suggestion ${n}`} onPress={() => onPick("accepted")} />
            <Button testID={`suggestion-${it.index}-reject`} small label="Reject" accessibilityLabel={`Reject suggestion ${n}`} onPress={() => onPick("rejected")} />
          </>
        )}
      </View>
    </View>
  );
}

/** The review: the proposer, their note as plain text, one box per change, and the sentence that says what writing does. */
export function SuggestionList({ review, proposal, more }: { review: Review; proposal: DocProposalRow; more: DocProposalRow[] }) {
  const t = useTheme();
  const { diff } = review;
  const name = liveName(proposal.author);
  if (review.status === "loading") {
    return (
      <Txt testID="suggestions-loading" variant="caption" tone="ink3" accessibilityLabel="Loading the suggestion">
        Reading the suggestion…
      </Txt>
    );
  }
  if (review.status === "error") {
    return (
      <View style={{ gap: 6 }}>
        <Txt variant="body" tone="ink2">
          This suggestion didn't load.
        </Txt>
        <TextButton label="Try again" onPress={review.retry} style={{ alignSelf: "flex-start" }} />
      </View>
    );
  }
  if (review.status === "gone" || !diff) {
    return (
      <View testID="suggestion-gone" style={{ gap: 8 }}>
        <Txt variant="body" tone="ink2">{`${name}'s suggestion no longer fits this version.`}</Txt>
        <TextButton testID="suggestion-dismiss" label="Dismiss" disabled={review.busy} onPress={() => void review.dismiss()} style={{ alignSelf: "flex-start" }} />
      </View>
    );
  }
  const sub = subLine({ author: proposal.author, count: diff.items.length, at: proposal.createdAt, baseVersion: diff.baseVersion, currentVersion: diff.currentVersion });
  const note = clampDiffText(diff.note ?? proposal.note);
  return (
    <View testID="suggestions" style={{ gap: 14 }}>
      <View style={{ gap: 8 }}>
        <View style={{ flexDirection: "row", gap: 8, alignItems: "flex-start" }}>
          <View style={{ paddingTop: 7 }}>
            <Dot color={hueFor(t, proposal.author)} px={7} />
          </View>
          <Txt testID="suggestions-sub" variant="callout" tone="ink2" style={{ flex: 1 }}>
            <Txt variant="callout" weight={600} tone="ink1">{`${sub.name} `}</Txt>
            {sub.rest}
          </Txt>
        </View>
        {note ? (
          <View testID="suggestions-note" accessibilityLabel={`${name}'s note: ${note}`} style={{ flexDirection: "row", gap: 10, paddingLeft: 15 }}>
            <View style={{ width: 2, borderRadius: 1, backgroundColor: hueFor(t, proposal.author) }} />
            <Txt variant="callout" tone="ink2" style={{ flex: 1 }}>
              {note}
            </Txt>
          </View>
        ) : null}
        {diff.coarse ? (
          <Txt variant="caption" tone="ink3">
            This change was too large to line up exactly, so it comes in larger pieces.
          </Txt>
        ) : null}
        {more[0] ? (
          <Txt variant="caption" tone="ink3">{`Then ${liveName(more[0].author)}'s.`}</Txt>
        ) : null}
      </View>
      {diff.items.map((it, k) => (
        <ItemBox key={it.index} it={it} n={k + 1} total={diff.items.length} author={proposal.author} state={review.picks.get(it.index)} current={review.cursor === k} onPick={(to) => review.pick(it.index, to)} onFocus={() => review.setCursor(k)} />
      ))}
      <Txt testID="suggestions-picks" variant="caption" tone="ink2" accessibilityLiveRegion="polite">
        {picksSentence(review.counts, diff.currentVersion + 1, proposal.author)}
      </Txt>
      <View style={{ flexDirection: "row", gap: 18 }}>
        <TextButton testID="accept-all" label="Accept all" disabled={review.busy} onPress={() => review.all("accepted")} />
        <TextButton testID="reject-all" label="Reject all" quiet disabled={review.busy} onPress={() => review.all("rejected")} />
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------------------------- the dock

/** The dock while reviewing: the proposer's mark and "1 of 4 answered", and the one write. 44 pt targets. */
export function SuggestionDock({ review, proposal }: { review: Review; proposal: DocProposalRow }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const diff = review.diff;
  const total = diff?.items.length ?? 0;
  const answered = review.counts.accepted + review.counts.rejected;
  const ready = review.status === "ready" && diff !== null;
  return (
    <Bar edge="bottom" testID="suggestion-dock" style={{ position: "absolute", left: 0, right: 0, bottom: 0, paddingBottom: Math.max(insets.bottom, 32) + 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingTop: 8 }}>
        <Dot color={hueFor(t, proposal.author)} px={7} />
        <Txt testID="dock-answered" variant="label" style={{ flex: 1 }} numberOfLines={1} accessibilityLiveRegion="polite">
          {ready ? `${answered} of ${total} answered` : "Reading the suggestion"}
        </Txt>
        {ready ? (
          // Nothing accepted: the button rejects the whole suggestion, so it takes the quiet well style, never the bright one (13.5).
          <Button testID="write-version" kind={writeIsReject(diff!.items, review.picks) ? "secondary" : "primary"} label={primaryLabel(diff!.items, review.picks, diff!.currentVersion + 1)} busy={review.busy} disabled={review.busy} onPress={() => void review.write()} />
        ) : null}
      </View>
    </Bar>
  );
}

// ---------------------------------------------------------------------------------------------- after writing

/** After a write: one sentence under the title, Undo while the head is still the version written, and what happened to each change. */
export function WrittenNotice({ w, canUndo, busy, onUndo, onClose }: { w: Written; canUndo: boolean; busy: boolean; onUndo: () => void; onClose: () => void }) {
  const t = useTheme();
  const rejectedAll = w.version === null;
  return (
    <View testID="written-notice" accessibilityLiveRegion="polite" style={{ gap: 4, paddingVertical: 10, paddingHorizontal: 12, borderRadius: radius.card, borderWidth: 1, borderColor: t.c.hairline }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Dot color={hueFor(t, w.author)} px={7} />
        <Txt testID="written-sentence" variant="callout" style={{ flex: 1 }}>
          {rejectedAll ? resolvedSentence(w.status, w.author) : writtenSentence(w.version!, w.author)}
        </Txt>
        {canUndo && !rejectedAll ? <TextButton testID="written-undo" label="Undo" disabled={busy} onPress={onUndo} /> : null}
        <PressableScale accessibilityRole="button" accessibilityLabel="Dismiss" onPress={onClose} visualSize={{ width: 44, height: 44 }} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center", marginRight: -8 }}>
          <Icon name="x" size={16} color={t.c.ink3} />
        </PressableScale>
      </View>
      {!rejectedAll ? (
        <Txt testID="written-after" variant="caption" tone="ink2">
          {afterSentence({ author: w.author, total: w.total, at: w.at, accepted: w.accepted, rejected: w.rejected })}
        </Txt>
      ) : null}
    </View>
  );
}
