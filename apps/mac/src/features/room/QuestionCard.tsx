// Ownership: the question card — header-less: the question in body strong, option rows
// over hairlines with a key cap number (keys 1 to 4 pick), an own-words row, then the footer. Answered: the chosen cap turns primary
// and the other rows go ink 3. Closed: rows ink 3, not pressable, and why. Drawn from the `question` the feed carries, never from
// the message text, and it cannot pass for an approval: no primary button and no Run, Approve or Allow verb.
import { COPY, PARTICIPANT_DEFAULTS, inspectUntrustedText } from "@parley/core";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { useUi } from "../../app/uiStore";
import { useBackend, useRoom } from "../../data/RoomContext";
import { OFFLINE_SENTENCE } from "../../data/offline";
import type { QuestionView } from "../../data/types";
import { Icon } from "../../ui/icons";
import { formatClock } from "../../ui/time";

export const QUESTION_COPY = {
  asks: "{name} asks",
  asked: "{name} asked",
  say: "Or say it in your own words",
  send: "Send",
  youReplied: "You replied",
  footOpen: "Question, open until {day}",
  footAnswered: "Question, answered",
  footClosed: "Question, closed",
  expired: "Nobody answered in three days, so this closed. Reply to {name} if it still matters.",
  withdrawn: "Closed when {name} left the room.",
} as const;

const plain = (s: string): string => inspectUntrustedText(s).displayPlainText;

/** The client's clock decides "closed": the server's cron is hourly, so a card must not sit open past its 72 hours. */
export function effectiveStatus(q: QuestionView, now: number): QuestionView["status"] {
  return q.status === "open" && now >= q.expiresAt ? "expired" : q.status;
}

function useNow(until: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const wait = until - Date.now();
    if (wait <= 0) return undefined;
    const t = window.setTimeout(() => setNow(Date.now()), Math.min(wait + 50, 2 ** 31 - 1));
    return () => window.clearTimeout(t);
  }, [until]);
  return now;
}

export function QuestionCard({ messageId }: { messageId: string }) {
  const q = useRoom((s) => s.questions[messageId]);
  if (!q) return null;
  return <Card messageId={messageId} q={q} />;
}

function Card({ messageId, q }: { messageId: string; q: QuestionView }) {
  const backend = useBackend();
  const offline = useRoom((s) => s.conn !== "online");
  const archived = useRoom((s) => s.currentRoomArchived);
  const members = useRoom((s) => s.currentRoomMembers);
  const flashing = useUi((s) => s.flashId === messageId);
  const now = useNow(q.expiresAt);
  const status = effectiveStatus(q, now);
  const name = PARTICIPANT_DEFAULTS[q.agent].displayName;
  const [busy, setBusy] = useState<number | "text" | null>(null);
  const lock = useRef(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const focusInside = useRef(false);
  const field = useRef<HTMLInputElement>(null);
  const [words, setWords] = useState("");
  const [focused, setFocused] = useState(false);
  const open = status === "open";
  const prevOpen = useRef(open);
  const question = plain(q.text);
  const options = q.options.map(plain);

  useLayoutEffect(() => {
    const wasOpen = prevOpen.current;
    prevOpen.current = open;
    if (wasOpen && !open && (focusInside.current || cardRef.current?.contains(document.activeElement))) {
      cardRef.current?.focus();
    }
  }, [open]);

  const answer = (payload: { option: number } | { text: string }, mark: number | "text") => {
    // One answer per card: the lock holds across the round trip, and the server returns the first answer for a repeat anyway.
    if (!open || offline || lock.current) return;
    lock.current = true;
    setBusy(mark);
    backend
      .answerQuestion(q.id, payload)
      .catch((err: unknown) => toast.error(err instanceof Error ? err.message : "Couldn't send that."))
      .finally(() => {
        lock.current = false;
        setBusy(null);
      });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!open || e.metaKey || e.ctrlKey || e.altKey) return;
    if ((e.target as HTMLElement).tagName === "INPUT") return;
    const n = /^[1-4]$/.test(e.key) ? Number(e.key) : 0;
    if (n > 0 && n <= options.length) {
      e.preventDefault();
      answer({ option: n - 1 }, n - 1);
    } else if ((e.key === "t" || e.key === "T") && q.allowText) {
      e.preventDefault();
      field.current?.focus();
    }
  };

  const chosen = q.answerIndex !== null ? options[q.answerIndex] : undefined;
  const asker = (tpl: string) => tpl.replace("{name}", name);
  const day = new Date(q.expiresAt).toLocaleDateString(undefined, { weekday: "long" });
  const label =
    status === "answered"
      ? `Answered: ${chosen ?? QUESTION_COPY.youReplied}, by you${q.answeredAt ? `, ${formatClock(q.answeredAt)}` : ""}.`
      : `Question from ${name}. ${question}${open ? ` ${options.length} options.` : ""}`;
  const foot =
    status === "open" ? QUESTION_COPY.footOpen.replace("{day}", day) : status === "answered" ? QUESTION_COPY.footAnswered : QUESTION_COPY.footClosed;

  const closedNote =
    status === "expired"
      ? asker(QUESTION_COPY.expired)
      : status === "withdrawn"
        ? archived
          ? COPY.questions.roomArchived
          : !members.includes(q.agent)
            ? asker(COPY.questions.askerLeftTemplate)
            : COPY.questions.withdrawn
        : COPY.questions.withdrawn;

  return (
    <div
      ref={cardRef}
      className={`c-card question-card is-${status} ${flashing ? "is-flash" : ""}`}
      role="group"
      aria-label={label}
      tabIndex={open ? 0 : -1}
      data-message-id={messageId}
      data-question-status={status}
      onFocusCapture={() => {
        focusInside.current = true;
      }}
      onBlurCapture={(e) => {
        if (!cardRef.current?.contains(e.relatedTarget as Node | null)) focusInside.current = false;
      }}
      onKeyDown={onKeyDown}
    >
      {/* The thread row above already names the asker; the card itself starts with the question (6.10). */}
      <span className="qc-label sr-only">{asker(open ? QUESTION_COPY.asks : QUESTION_COPY.asked)}</span>
      <p className="qc-question">{question}</p>

      {open ? (
        <div className="qc-options" role="group" aria-label="Options">
          {options.map((text, i) => (
            <button
              key={i}
              type="button"
              className={`qc-option ${busy === i ? "is-pressed" : busy !== null ? "is-dimmed" : ""}`}
              data-key={i + 1}
              disabled={offline || busy !== null}
              onClick={() => answer({ option: i }, i)}
            >
              {text}
            </button>
          ))}
          {q.allowText ? (
            <form
              className={`qc-say ${busy === "text" ? "is-pressed" : busy !== null ? "is-dimmed" : ""}`}
              onSubmit={(e) => {
                e.preventDefault();
                const t = words.trim();
                if (t) answer({ text: t }, "text");
              }}
            >
              <span className="keycap is-outline" aria-hidden="true">
                <Icon name="plus" size={12} />
              </span>
              <input
                ref={field}
                type="text"
                className="qc-say-input"
                value={words}
                maxLength={1000}
                placeholder={QUESTION_COPY.say}
                aria-label={QUESTION_COPY.say}
                disabled={offline || busy !== null}
                onChange={(e) => setWords(e.target.value)}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
              />
              {focused || words.trim() ? (
                <button type="submit" className="qc-send" aria-label={QUESTION_COPY.send} disabled={!words.trim() || offline || busy !== null}>
                  <Icon name="arrow-up" size={14} />
                </button>
              ) : null}
            </form>
          ) : null}
        </div>
      ) : (
        <div className="qc-options is-static">
          {options.map((text, i) =>
            status === "answered" && q.answerIndex === i ? (
              <div key={i} className="qc-row qc-answer">
                <span className="keycap is-chosen" aria-hidden="true">
                  <Icon name="check" size={12} />
                </span>
                <span className="qc-answer-text">{text}</span>
                <span className="meta tabular">{q.answeredAt ? `you, ${formatClock(q.answeredAt)}` : "you"}</span>
              </div>
            ) : (
              <div key={i} className="qc-row">
                <span className="keycap" aria-hidden="true">
                  {i + 1}
                </span>
                <span>{text}</span>
              </div>
            ),
          )}
          {status === "answered" && (q.answerIndex === null || q.answerIndex < 0 || q.answerIndex >= options.length) ? (
            <div className="qc-row qc-answer">
              <span className="keycap is-chosen" aria-hidden="true">
                <Icon name="check" size={12} />
              </span>
              <span className="qc-answer-text">{chosen ?? QUESTION_COPY.youReplied}</span>
              <span className="meta tabular">{q.answeredAt ? `you, ${formatClock(q.answeredAt)}` : "you"}</span>
            </div>
          ) : null}
        </div>
      )}

      {open && offline ? <p className="qc-note">{OFFLINE_SENTENCE}</p> : null}
      {!open && status !== "answered" ? <p className="qc-note">{closedNote}</p> : null}
      <div className="c-foot qc-foot">{foot}</div>
    </div>
  );
}
