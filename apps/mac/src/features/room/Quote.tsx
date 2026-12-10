// Ownership: the quote at the top of a reply (web ruling): a 2 px rule in the quoted speaker's colour, the name in
// caption ink 3, one line in ink 2, no box. Inside the owner's bubble the rule is the strong hairline (no colour inside the bubble).
// One per message (a message has one `replyTo`). Tapping it scrolls to the original and washes it. A quote of a question card
// reads "Muse asked" and the question, not the card's fallback text.
import { COPY, PARTICIPANT_DEFAULTS, inspectUntrustedText, stripMarkdownForPreview } from "@parley/core";
import { useContext } from "react";
import { useRoom } from "../../data/RoomContext";
import { Icon } from "../../ui/icons";
import { ThreadNavContext } from "./threadNav";

export const QUOTE_COPY = { asked: "{name} asked" } as const;

export function MessageQuote({ replyTo, onOwner }: { replyTo: string; onOwner: boolean }) {
  const nav = useContext(ThreadNavContext);
  const original = useRoom((s) => s.messages.find((m) => m.id === replyTo));
  const question = useRoom((s) => s.questions[replyTo]);
  const artifact = useRoom((s) => (original?.artifactId ? s.artifacts[original.artifactId] : undefined));
  const asideOriginal = useRoom((s) => s.messageMarks[replyTo]?.aside === true);
  // The original is not in the loaded window (or was hidden): no quote, rather than a quote of nothing.
  if (!original) return null;
  if (asideOriginal) {
    // An aside is quoted for the owner only, inside the owner's own bubble. Anywhere else (an agent's message) it is never quoted at all.
    if (!onOwner) return null;
    const text = stripMarkdownForPreview(inspectUntrustedText(original.text).displayPlainText);
    return (
      <button
        type="button"
        className="msg-quote is-on-owner is-aside-quote"
        data-quote-of={original.id}
        aria-label={`Quoting your aside: ${text}. Only you see this quote. Show the original.`}
        onClick={(e) => {
          e.stopPropagation();
          nav?.scrollToMessage(original.id, { focus: e.detail === 0 });
        }}
      >
        <span className="msg-quote-name">
          <Icon name="lock" size={14} />
          <span>Your aside. Only you see this quote.</span>
        </span>
        <span className="msg-quote-line">{text}</span>
      </button>
    );
  }
  const who = original.author === "owner" ? COPY.slips.youName : PARTICIPANT_DEFAULTS[original.author].displayName;
  const label = question ? QUOTE_COPY.asked.replace("{name}", who) : who;
  const body = stripMarkdownForPreview(inspectUntrustedText(original.text).displayPlainText);
  const line = question
    ? inspectUntrustedText(question.text).displayPlainText
    : body.trim().length > 0
      ? body
      : artifact
        ? inspectUntrustedText(artifact.title).displayPlainText
        : body;
  const coloured = !onOwner && original.author !== "owner";
  return (
    <button
      type="button"
      className={`msg-quote ${onOwner ? "is-on-owner" : ""} ${coloured ? `hue-${original.author} is-coloured` : ""}`}
      data-quote-of={original.id}
      aria-label={`Quoting ${label}: ${line}. Show the original.`}
      onClick={(e) => {
        e.stopPropagation();
        nav?.scrollToMessage(original.id, { focus: e.detail === 0 });
      }}
    >
      <span className="msg-quote-name">{label}</span>
      <span className="msg-quote-line">{line}</span>
    </button>
  );
}
