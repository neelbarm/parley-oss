// Ownership: small parts every live view shares — the in-place text field, the author marks on a node (the paper's dot, and a second
// dot when someone else wrote the words as they stand: `textBy`, or the owner placed it for someone), the "New" word, and the dashed row an
// agent's proposal is drawn as. All text here is plain: no markdown, no links, control characters stripped.
import { liveNoteBy, liveTextBy, type LiveNode, type ParticipantHandle } from "@parley/core";
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { LiveProposalItem, LiveProposalView } from "../../data/objects/types";
import { Dot } from "../../ui/Dot";
import { itemSentence, useLiveSession } from "./LiveSession";
import { nameOf, plain } from "./liveModel";

/** Who made a node and who wrote its words now (B9 C1), as the marks a row draws. */
export function nodeMarks(n: LiveNode): { author: ParticipantHandle; textBy: ParticipantHandle; noteBy: ParticipantHandle; second: ParticipantHandle | null } {
  const textBy = liveTextBy(n);
  const noteBy = liveNoteBy(n);
  const second = textBy !== n.author ? textBy : n.via === "owner" ? "owner" : null;
  return { author: n.author, textBy, noteBy, second };
}

/** The sentence a screen reader gets for who is behind a node's words, beyond core's outline label. */
export function marksSentence(n: LiveNode): string {
  const m = nodeMarks(n);
  const parts: string[] = [];
  if (m.second === "owner") parts.push(n.via === "owner" && m.textBy === n.author ? "Placed by you" : "Reworded by you");
  else if (m.second) parts.push(`Reworded by ${nameOf(m.second)}`);
  if (n.note && m.noteBy !== m.textBy) parts.push(`Note by ${nameOf(m.noteBy)}`);
  return parts.join(". ");
}

/** The paper's own dot before the text (the owner's nodes carry none), and the second dot at the right end when the words are someone else's. */
export function LeadDot({ node }: { node: LiveNode }) {
  return node.author === "owner" ? null : <Dot handle={node.author} small />;
}

export function SecondDot({ node }: { node: LiveNode }) {
  const m = nodeMarks(node);
  return m.second ? <Dot handle={m.second} small className="lv-second" /> : null;
}

/** The node's note, plain, with its own dot when the note's writer is not the one behind the text. */
export function NodeNote({ node }: { node: LiveNode }) {
  if (!node.note) return null;
  const m = nodeMarks(node);
  return (
    <span className="lv-note">
      {m.noteBy !== m.textBy ? <Dot handle={m.noteBy} small /> : null}
      {plain(node.note)}
    </span>
  );
}

/** Text that is edited where it stands. Return commits (and, on a draft, may open the next), Escape cancels, leaving commits. */
export function InlineEdit({
  initial,
  max,
  label,
  placeholder,
  onCommit,
  onCancel,
  className,
  style,
}: {
  initial: string;
  max: number;
  label: string;
  placeholder?: string;
  onCommit: (text: string, via: "enter" | "blur") => void;
  onCancel: () => void;
  className?: string;
  style?: CSSProperties;
}) {
  // What the field opened with, frozen: the node's words can change under the owner (an agent's reword), this does not.
  const started = useRef(initial);
  const [v, setV] = useState(initial);
  const done = useRef(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const session = useLiveSession();
  // The session keeps the latest words so that, if the node is removed under the owner, the owner's typing is kept and said so.
  useEffect(() => {
    session.typed.current = { text: v, initial: started.current };
  }, [v, session.typed]);
  const finish = (commit: boolean, via: "enter" | "blur" = "enter") => {
    if (done.current) return;
    done.current = true;
    // Nothing changed from what the field opened with: a blur or Return sends nothing, so an agent's newer words are never put back.
    if (commit && v.replace(/\s+/gu, " ").trim() !== started.current.replace(/\s+/gu, " ").trim()) onCommit(v, via);
    else onCancel();
  };
  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    if (e.key === "Enter") {
      e.preventDefault();
      finish(true, "enter");
    } else if (e.key === "Escape") {
      e.preventDefault();
      finish(false);
    }
  };
  return (
    <input
      ref={ref}
      className={`lv-edit ${className ?? ""}`}
      style={style}
      value={v}
      maxLength={max}
      aria-label={label}
      placeholder={placeholder}
      spellCheck
      onChange={(e) => setV(e.target.value)}
      onKeyDown={onKeyDown}
      onBlur={() => finish(true, "blur")}
    />
  );
}

/** "New" in the meta, where a ring would have been: new is a line and a word. */
export function NewWord() {
  return <span className="lv-newword">New</span>;
}

/**
 * An agent's proposal about one place, drawn dashed in the proposer's line colour: who suggests it, what, and the picks. "Keep mine"
 * only where what is proposed against is the owner's own words; everywhere else the pair is Accept and Reject. A proposal of one item answers
 * at once; one of several holds the pick on this device until the pane writes them together.
 */
export function ProposalRow({ proposal, item, depth = 0, compact }: { proposal: LiveProposalView; item: LiveProposalItem; depth?: number; compact?: boolean }) {
  const s = useLiveSession();
  const target = item.targetId ? s.doc.nodes.find((n) => n.id === item.targetId) : null;
  const mine = target ? liveTextBy(target) === "owner" && target.author === "owner" : false;
  const pick = s.picks[proposal.id]?.[item.index];
  const sentence = itemSentence(s.doc, item);
  const busy = s.ctl.busy;
  const body =
    item.op === "edit" && item.text !== undefined
      ? plain(item.text)
      : item.op === "add"
        ? plain(item.text ?? "")
        : item.op === "remove"
          ? "Remove this"
          : item.op === "move"
            ? sentence
            : sentence;
  return (
    <div
      className={`lv-proposal hue-${proposal.author}`}
      data-pick={pick}
      data-testid="proposal-row"
      style={{ marginLeft: depth ? depth * 14 : undefined }}
      role="group"
      aria-label={`${nameOf(proposal.author)} suggests: ${body}`}
    >
      <p className="lv-proposal-who">
        <Dot handle={proposal.author} small />
        <span>{nameOf(proposal.author)} suggests</span>
        {pick ? <span className="lv-proposal-pick">{pick === "accept" ? "Accepted" : "Rejected"}, not written yet</span> : null}
      </p>
      <p className="lv-proposal-text">{body}</p>
      {!compact && proposal.note ? <p className="lv-proposal-note">{plain(proposal.note)}</p> : null}
      {s.readOnly ? null : (
        <div className="lv-proposal-acts">
          <button type="button" className="btn-well btn-compact" disabled={busy} onClick={() => void s.answer(proposal, { item: item.index, pick: "reject" })}>
            {mine ? "Keep mine" : "Reject"}
          </button>
          <button type="button" className="btn-primary btn-compact" disabled={busy} onClick={() => void s.answer(proposal, { item: item.index, pick: "accept" })}>
            Accept
          </button>
        </div>
      )}
    </div>
  );
}
