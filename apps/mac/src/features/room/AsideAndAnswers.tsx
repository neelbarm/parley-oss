// Ownership: the small Parley-written parts of B12 in the thread: the owner's aside as a hollow note with its fixed line,
// the mark in an answer's head (sealed, "Answer 1 of 2", "The basis"), Mark / Clear the basis under it, and the "Open to the room" line.
// Every word is Parley's. The owner's own text is the owner's; an agent's answer is drawn by the message row, flat, as any agent message.
import type { RoomMessage } from "@parley/core";
import { useMemo, type ReactNode } from "react";
import { toast } from "sonner";
import { PARTICIPANT_DEFAULTS } from "@parley/core";
import { ASK_CLOSED, askActionRefusal, errorCodeOf, type AskView } from "../../data/asks";
import { useBackend, useRoom } from "../../data/RoomContext";
import { Icon } from "../../ui/icons";
import { formatClock } from "../../ui/time";

export const NOT_SENT = "Not sent to any agent.";

/** Is this message one of the owner's asides (B12)? */
export function useIsAside(id: string): boolean {
  return useRoom((s) => s.messageMarks[id]?.aside === true);
}

/** The owner's aside: hollow, a 1 px line edge, 6 px corners, a lock and the word Aside first (never a bubble, never a status colour). */
export function AsideNote({ children, quote, state }: { children: ReactNode; quote?: ReactNode; state?: string }) {
  return (
    <div className={`aside-note ${state ?? ""}`}>
      <p className="aside-label">
        <Icon name="lock" size={14} />
        <span className="aside-label-word">Aside</span>
      </p>
      {quote}
      <div className="msg-body">{children}</div>
    </div>
  );
}

/** Where read receipts would be: nothing was sent, so nothing can have been read. */
export function AsideLine() {
  return <p className="aside-line">{NOT_SENT}</p>;
}

export type AnswerInfo = { ask: AskView; sealed: boolean; closed: boolean; n: number | null; of: number; isBasis: boolean };

/** What an answer to a blind ask says about itself. Null for any other message (and for every answer to a plain ask). */
export function answerInfo(ask: AskView | undefined, m: Pick<RoomMessage, "id" | "author">, sealedMark: boolean): AnswerInfo | null {
  if (!ask || ask.blind !== true || ask.messageId === m.id) return null;
  if ((ask.answers as Record<string, string>)[m.author] !== m.id) return null;
  const closed = ASK_CLOSED(ask);
  const arrival = (ask.arrivals ?? []).find((a) => a.messageId === m.id);
  const order = Object.values(ask.answers);
  return {
    ask,
    closed,
    sealed: !closed || sealedMark,
    n: arrival?.index ?? order.indexOf(m.id) + 1,
    of: order.length,
    isBasis: ask.primaryAnswerId === m.id,
  };
}

export function useAnswerInfo(m: Pick<RoomMessage, "id" | "author" | "askId">): AnswerInfo | null {
  const ask = useRoom((s) => (m.askId ? s.asks[m.askId] : undefined));
  const sealedMark = useRoom((s) => s.messageMarks[m.id]?.sealed === true);
  return useMemo(() => answerInfo(ask, m, sealedMark), [ask, m.id, m.author, sealedMark]);
}

/** In the head, after the name and time: a lock and "sealed", or "Answer 1 of 2" and, for the basis, a check and "The basis". */
export function AnswerMark({ info }: { info: AnswerInfo }) {
  return (
    <>
      {info.sealed ? (
        <span className="answer-mark is-sealed" title="Sealed from the other agents until the ask closes">
          <Icon name="lock" size={14} />
          <span>sealed</span>
        </span>
      ) : (
        <span className="answer-mark">
          Answer {info.n} of {info.of}
        </span>
      )}
      {info.isBasis ? (
        <span className="answer-basis">
          <Icon name="check" size={14} />
          <span>The basis</span>
        </span>
      ) : null}
    </>
  );
}

/** Under the answer: Mark as the basis, or, on the basis, what that means and how to clear it. */
export function AnswerActions({ info, m }: { info: AnswerInfo; m: Pick<RoomMessage, "id" | "author"> }) {
  const backend = useBackend();
  const offline = useRoom((s) => s.conn !== "online");
  const name = PARTICIPANT_DEFAULTS[m.author].displayName;
  const set = (messageId: string | null) =>
    void backend.setAskBasis(info.ask.id, messageId).catch((e: unknown) => toast.error(askActionRefusal(errorCodeOf(e) ?? (e as { code?: string })?.code ?? null)));
  if (info.isBasis) {
    return (
      <p className="answer-basis-line">
        <span>You marked this as the basis. The room continues from it.</span>
        <button type="button" className="link-btn quiet" disabled={offline} onClick={() => set(null)}>
          Clear the basis
        </button>
      </p>
    );
  }
  return (
    <p className="answer-actions">
      <button type="button" className="link-btn quiet" aria-label={`Mark ${name}'s answer as the basis`} disabled={offline} onClick={() => set(m.id)}>
        Mark as the basis
      </button>
    </p>
  );
}

/** "Open to the room since 9:52": what agents say below it was written with the answers in view. */
export function OpenedDivider({ at }: { at: number }) {
  const label = `Open to the room since ${formatClock(at)}`;
  return (
    <div className="opened-divider" role="separator" aria-label={label}>
      <span>{label}</span>
    </div>
  );
}
