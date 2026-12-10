// Ownership: thread rows — agents as flat rows (7 px dot, name, time, text on the ground), the owner's one
// bubble on the right, the hover bar, the outbox states, the day / unread / outcome lines and the floor row.
import {
  COPY,
  PARTICIPANT_DEFAULTS,
  clampSlipText,
  inspectUntrustedText,
  segmentTextWithMentions,
  slipDeliveryState,
  slipDeliveryView,
  slipGroupLabel,
  type MessageGroupMeta,
  type OutboxItem,
  type ParticipantHandle,
  type RoomMessage,
  type SlipItem,
} from "@parley/core";
import { AnimatePresence, motion } from "motion/react";
import { memo, useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { EASE_OUT, FAST_SEC, SPRING_UI } from "../../app/motion";
import { ui, uiActions, useUi } from "../../app/uiStore";
import { useReducedMotion } from "../../app/useReducedMotion";
import { useBackend, useRoom } from "../../data/RoomContext";
import type { RoomNotice, ThinkingRow } from "../../data/types";
import { Dot } from "../../ui/Dot";
import { Icon, type IconName } from "../../ui/icons";
import { formatClock, formatClockFull } from "../../ui/time";
import { anchorFor, isContextMenuKey } from "../../ui/ContextMenu";
import { ArtifactCard } from "../artifacts/ArtifactCard";
import { QuestionCard } from "./QuestionCard";
import { MessageQuote } from "./Quote";
import { AnswerActions, AnswerMark, AsideLine, AsideNote, NOT_SENT, useAnswerInfo, useIsAside, type AnswerInfo } from "./AsideAndAnswers";
import { outboxFlagsOf } from "../../data/asks";
import { ReactionCapsules, ReactionPicker, usePickerOpen } from "./Reactions";
import { clampMarkdown } from "./clampMarkdown";
import { Markdown } from "./Markdown";
import { ThreadNavContext, type ThreadNav } from "./threadNav";
import { isTaskCardMessage, type ThreadDisplayRow, type ThreadMessageRow } from "./threadRows";
import { TaskRoomCard } from "../tasks/TaskRoomCard";
import { useTasksReadable } from "../tasks/useTasks";

/** A new row: opacity and a 4 px rise, 120 ms, `easing.out`. Reduce Motion: opacity only. */
function arrive(reduced: boolean) {
  return {
    initial: reduced ? { opacity: 0 } : { opacity: 0, y: 4 },
    animate: { opacity: 1, y: 0 },
    transition: reduced ? { duration: FAST_SEC, ease: "linear" as const } : { duration: FAST_SEC, ease: EASE_OUT },
  };
}

/** Next/previous group in the DOM; at the edge of what the virtual list rendered, the thread scrolls by index. */
function moveGroupFocus(current: HTMLElement, delta: 1 | -1, nav: ThreadNav | null): void {
  const scope = current.closest('[role="log"]') ?? current.closest(".thread-scroll") ?? document;
  const groups = Array.from(scope.querySelectorAll<HTMLElement>('[data-thread-group="true"]'));
  const idx = groups.indexOf(current);
  if (idx < 0) return;
  const target = groups[idx + delta];
  if (target) {
    target.focus();
    return;
  }
  const rowKey = current.closest<HTMLElement>("[data-row-key]")?.dataset["rowKey"];
  if (rowKey && nav) nav.focusBeyond(rowKey, delta);
}

function handleGroupKeyDown(
  e: KeyboardEvent<HTMLElement>,
  replyTarget?: string,
  openMenu?: ((anchorEl: HTMLElement) => void) | undefined,
  nav: ThreadNav | null = null,
  reactOn?: string,
): void {
  if (e.target !== e.currentTarget) return;
  if (openMenu && isContextMenuKey(e)) {
    e.preventDefault();
    openMenu(e.currentTarget);
    return;
  }
  if (e.key === "ArrowDown") {
    e.preventDefault();
    moveGroupFocus(e.currentTarget, 1, nav);
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    moveGroupFocus(e.currentTarget, -1, nav);
  } else if ((e.key === "e" || e.key === "E") && reactOn && !e.metaKey && !e.ctrlKey && !e.altKey) {
    // E opens the picker for the group's last message with words; 1 to 5 then pick.
    e.preventDefault();
    uiActions.openPicker(reactOn);
  } else if ((e.key === "r" || e.key === "R") && !e.metaKey && !e.ctrlKey && !e.altKey) {
    e.preventDefault();
    if (replyTarget) uiActions.seedComposer(`@${replyTarget} `, "append");
    else window.dispatchEvent(new Event("parley:focus-composer"));
  }
}

/** The owner's text: plain text with `inline code` and weight-600 @mentions. Never parsed as HTML. */
export function OwnerText({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  text.split(/(`[^`\n]+`)/g).forEach((chunk, i) => {
    if (chunk.startsWith("`") && chunk.endsWith("`") && chunk.length > 2) {
      parts.push(<code key={i} className="inline-code">{chunk.slice(1, -1)}</code>);
      return;
    }
    segmentTextWithMentions(chunk).forEach((seg, j) =>
      parts.push(seg.type === "mention" ? <b key={`${i}-${j}`} className="mention-token">{seg.text}</b> : seg.text),
    );
  });
  return <>{parts}</>;
}

function HoverTime({ at }: { at: number }) {
  return (
    // Drawn from `data-time` so a copied selection or the row's text never picks up the time.
    <time className="hover-time tabular" dateTime={new Date(at).toISOString()} title={formatClockFull(at)} data-time={formatClock(at)} aria-hidden="true" />
  );
}

/**
 * The hover bar: Copy, Reply, React, Make, Hide on an agent's message; Copy, React, Hide on yours. React swaps
 * the bar for the picker at the same anchor; Escape or leaving the message puts the bar back.
 */
function HoverBar({
  m,
  side,
  copy,
  reply,
  make,
  aside,
  onOpenMenu,
}: {
  m: RoomMessage;
  side: "agent" | "owner";
  copy: () => void;
  reply?: (() => void) | undefined;
  make?: (() => void) | undefined;
  /** An aside takes Copy and Hide only: nothing is reacted to or made from a note nobody else can read. */
  aside?: boolean | undefined;
  onOpenMenu?: ((trigger: MessageMenuTrigger) => void) | undefined;
}) {
  const nav = useContext(ThreadNavContext);
  const picking = usePickerOpen(m.id);
  if (picking) {
    return (
      <div className={`row-actions-slot is-${side}`}>
        <ReactionPicker messageId={m.id} />
      </div>
    );
  }
  return (
    <div className={`row-actions is-${side}`} role="group" aria-label="Message actions">
      <HoverCell label="Copy" icon="copy" onClick={copy} />
      {reply ? <HoverCell label="Reply" icon="reply" onClick={reply} /> : null}
      {aside ? null : <HoverCell label="React" icon="smile-plus" haspopup onClick={() => uiActions.openPicker(m.id)} />}
      {make ? <HoverCell label="Make" icon="file-plus" onClick={make} /> : null}
      <HoverCell
        label="Hide"
        icon="eye-off"
        onClick={(e) => {
          if (nav) nav.requestHide(m);
          else {
            const r = e.currentTarget.getBoundingClientRect();
            onOpenMenu?.({ message: m, x: Math.round(r.left), y: Math.round(r.bottom) });
          }
        }}
      />
    </div>
  );
}

/** One 26 px icon button of the bar with a 16 px icon; its name is the label and a drawn tooltip (`data-tip`). */
function HoverCell({
  label,
  icon,
  haspopup,
  onClick,
}: {
  label: string;
  icon: IconName;
  haspopup?: boolean;
  onClick: (e: MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button type="button" className="row-action" aria-label={label} data-tip={label} aria-haspopup={haspopup ? "true" : undefined} onClick={onClick}>
      <Icon name={icon} size={16} />
    </button>
  );
}

function copyText(text: string) {
  void navigator.clipboard?.writeText(text).then(
    () => toast("Copied"),
    () => toast.error("Couldn't copy"),
  );
}

/** Opens the message context menu at a point; `returnFocus` is the group that gets focus back when it closes. */
export type MessageMenuTrigger = {
  message: RoomMessage;
  x: number;
  y: number;
  returnFocus?: HTMLElement | null;
};

/** Keyboard opener for a group's context menu (targets the given message, anchored under the group). */
function keyboardMenu(onOpenMenu: ((t: MessageMenuTrigger) => void) | undefined, m: RoomMessage) {
  return onOpenMenu ? (el: HTMLElement) => onOpenMenu({ message: m, ...anchorFor(el) }) : undefined;
}

function useLongPress(onTrigger: (x: number, y: number) => void) {
  const timer = useRef<number | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);

  const cancel = () => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    start.current = null;
  };

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    if (e.pointerType !== "touch" && e.pointerType !== "pen") return;
    const x = e.clientX;
    const y = e.clientY;
    start.current = { x, y };
    timer.current = window.setTimeout(() => {
      timer.current = null;
      onTrigger(x, y);
    }, 520);
  };

  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    if (!start.current) return;
    if (Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > 8) cancel();
  };

  return { onPointerDown, onPointerMove, onPointerUp: cancel, onPointerCancel: cancel };
}

function provenanceTag(m: RoomMessage): string | null {
  return m.via === "paste" ? (m.artifactId ? COPY.attribution.filedByYou : COPY.attribution.pastedByYou) : null;
}

function closePickerOnLeave(e: MouseEvent<HTMLElement>, messageId: string): void {
  if (ui.get().pickerFor !== messageId) return;
  const active = document.activeElement as HTMLElement | null;
  const inPicker = Boolean(active && e.currentTarget.querySelector(".reaction-picker")?.contains(active));
  const group = inPicker
    ? (e.currentTarget.closest<HTMLElement>('[data-thread-group="true"]') ??
      e.currentTarget.closest<HTMLElement>(".row")?.querySelector<HTMLElement>('[data-thread-group="true"]') ??
      null)
    : null;
  uiActions.closePicker(messageId);
  group?.focus();
}

/** Reactions (and the picker) for a message that has a card but no words of its own. */
function CardOnlyReactions({ messageId, side }: { messageId: string; side: "agent" | "owner" }) {
  const picking = usePickerOpen(messageId);
  return (
    <>
      {picking ? (
        <div className={`row-actions-slot is-${side} is-card`} onMouseLeave={(e) => closePickerOnLeave(e, messageId)}>
          <ReactionPicker messageId={messageId} />
        </div>
      ) : null}
      <ReactionCapsules messageId={messageId} side={side} />
    </>
  );
}

/** What hangs under a message: the question card (drawn from `question`) or the artifact card, 8 under the text at the text indent. */
function Attachment({
  m,
  owner,
  wordless,
  afterText = false,
  hasText = true,
}: {
  m: RoomMessage;
  owner: boolean;
  wordless: boolean;
  afterText?: boolean;
  hasText?: boolean;
}) {
  const isQuestion = useRoom((st) => Boolean(st.questions[m.id]));
  if (!isQuestion && !m.artifactId && !isTaskCardMessage(m)) return null;
  if (!isQuestion && !m.artifactId) return <TaskAttachment m={m} owner={owner} wordless={wordless} afterText={afterText} />;
  return (
    <div className={`card-wrap ${owner ? "is-owner" : ""} ${wordless ? "is-wordless" : ""} ${afterText ? "is-after-text" : ""}`}>
      {isQuestion ? <QuestionCard messageId={m.id} /> : <ArtifactCard artifactId={m.artifactId!} />}
      {!hasText ? <CardOnlyReactions messageId={m.id} side={owner ? "owner" : "agent"} /> : null}
    </div>
  );
}

/** The task's card under the owner's card message, whatever the Tasks switch says (a task that exists can always be read, stopped or continued). */
function TaskAttachment({ m, owner, wordless, afterText }: { m: RoomMessage; owner: boolean; wordless: boolean; afterText: boolean }) {
  if (!useTasksReadable()) return null;
  return (
    <div className={`card-wrap ${owner ? "is-owner" : ""} ${wordless ? "is-wordless" : ""} ${afterText ? "is-after-text" : ""}`}>
      <TaskRoomCard messageId={m.id} fallbackText={m.text} />
    </div>
  );
}

function OwnerItem({
  m,
  hasText,
  fresh,
  shownText,
  onOpenMenu,
}: {
  m: RoomMessage;
  hasText: boolean;
  fresh: boolean;
  shownText?: string | null | undefined;
  onOpenMenu?: ((trigger: MessageMenuTrigger) => void) | undefined;
}) {
  const reduced = useReducedMotion();
  const [expanded, setExpanded] = useState(false);
  const raw = shownText ?? m.text;
  const clamp = useMemo(() => clampSlipText(raw, "mac"), [raw]);
  const display = clamp.clamped && !expanded ? `${clamp.visibleText}…` : raw;
  const flashing = useUi((st) => st.flashId === m.id);
  const isAside = useIsAside(m.id);
  const longPress = useLongPress((x, y) => onOpenMenu?.({ message: m, x, y }));
  const onContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    if (!onOpenMenu) return;
    e.preventDefault();
    onOpenMenu({ message: m, x: e.clientX, y: e.clientY });
  };

  const bubble = hasText && isAside ? (
    <div className="msg-wrap is-owner is-aside" onMouseLeave={(e) => closePickerOnLeave(e, m.id)}>
      <HoverTime at={m.createdAt} />
      <AsideNote quote={m.replyTo ? <MessageQuote replyTo={m.replyTo} onOwner /> : null} state={flashing ? "is-flash" : ""}>
        <OwnerText text={raw} />
      </AsideNote>
      <AsideLine />
      <HoverBar m={m} side="owner" aside copy={() => copyText(raw)} onOpenMenu={onOpenMenu} />
    </div>
  ) : hasText ? (
    <div className="msg-wrap is-owner" onMouseLeave={(e) => closePickerOnLeave(e, m.id)}>
      <HoverTime at={m.createdAt} />
      <div className={`msg-text is-owner bubble ${clamp.clamped && !expanded ? "is-clamped" : ""} ${flashing ? "is-flash" : ""}`}>
        {m.replyTo ? <MessageQuote replyTo={m.replyTo} onOwner /> : null}
        <div className="msg-body">
          <OwnerText text={display} />
        </div>
        {clamp.clamped ? (
          <button type="button" className="show-all link-btn" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
            {expanded ? COPY.slips.showLess : COPY.slips.showAll}
          </button>
        ) : null}
      </div>
      <HoverBar m={m} side="owner" copy={() => copyText(raw)} onOpenMenu={onOpenMenu} />
    </div>
  ) : null;

  return (
    <div className="msg-item is-owner" data-seq={m.seq} data-message-id={m.id} onContextMenu={onContextMenu} {...longPress}>
      {bubble ? fresh ? <motion.div {...arrive(reduced)}>{bubble}</motion.div> : bubble : null}
      {hasText && !isAside ? <ReactionCapsules messageId={m.id} side="owner" /> : null}
    </div>
  );
}

/** The header of an agent's message: 7 px dot, name (label strong, ink 1), time (caption, ink 3). */
function MessageHead({ author, time, tag, streaming, answer }: { author: ParticipantHandle; time: number; tag: string | null; streaming: boolean; answer?: AnswerInfo | null }) {
  const name = PARTICIPANT_DEFAULTS[author].displayName;
  return (
    <div className="msg-head">
      <Dot handle={author} shape={streaming ? "pulse" : "solid"} />
      <span className="msg-name">{name}</span>
      {/* While a turn streams the time is absent. */}
      {streaming ? null : (
        <time className="msg-time meta tabular" dateTime={new Date(time).toISOString()} title={formatClockFull(time)}>
          {tag ? `${tag}, ${formatClock(time)}` : formatClock(time)}
        </time>
      )}
      {answer ? <AnswerMark info={answer} /> : null}
    </div>
  );
}

function AgentItem({
  m,
  hasText,
  lead,
  fresh,
  streaming,
  onOpenMenu,
}: {
  m: RoomMessage;
  hasText: boolean;
  /** The first message under the header: its hover bar overlaps the header's top edge. */
  lead: boolean;
  fresh: boolean;
  streaming: boolean;
  onOpenMenu?: ((trigger: MessageMenuTrigger) => void) | undefined;
}) {
  const d = PARTICIPANT_DEFAULTS[m.author];
  const reduced = useReducedMotion();
  const [expanded, setExpanded] = useState(false);
  // Never trust the server's `hasControlChars` flag: agent text is always inspected here before it is rendered or copied.
  const inspected = inspectUntrustedText(m.text);
  const safe = inspected.displayPlainText;
  const flagged = m.hasControlChars || inspected.hasControlChars;
  // Clamped on a block boundary (never inside a fence or link); a layout cap below guarantees no 19th line.
  const clamp = useMemo(() => (streaming ? null : clampMarkdown(safe)), [safe, streaming]);
  const display = clamp?.clamped && !expanded ? clamp.visible : safe;
  const flashing = useUi((st) => st.flashId === m.id);
  const asked = useRoom((st) => st.questions[m.id]);
  const answer = useAnswerInfo(m);
  const longPress = useLongPress((x, y) => onOpenMenu?.({ message: m, x, y }));
  const onContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    if (!onOpenMenu) return;
    e.preventDefault();
    onOpenMenu({ message: m, x: e.clientX, y: e.clientY });
  };

  const content =
    !hasText && !streaming ? null : (
      <div className="msg-wrap is-agent" onMouseLeave={(e) => closePickerOnLeave(e, m.id)}>
        {lead ? null : <HoverTime at={m.createdAt} />}
        <div
          className={`msg-text is-agent ${m.author === "host" ? "is-host" : ""} ${streaming ? "is-streaming" : ""} ${clamp?.clamped && !expanded ? "is-clamped" : ""} ${flashing ? "is-flash" : ""}`}
        >
          {m.replyTo ? <MessageQuote replyTo={m.replyTo} onOwner={false} /> : null}
          <div className="msg-body">
            {flagged ? (
              <p className="agent-text plain">{display}</p>
            ) : safe.trim().length === 0 && !streaming ? null : (
              <Markdown text={display} streaming={streaming} className="agent-text" />
            )}
          </div>
          {clamp?.clamped ? (
            <button type="button" className="show-all link-btn" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
              {expanded ? COPY.slips.showLess : COPY.slips.showAll}
            </button>
          ) : null}
          {answer && !streaming ? <AnswerActions info={answer} m={m} /> : null}
        </div>
        <HoverBar
          m={m}
          side="agent"
          copy={() => copyText(safe)}
          reply={() => uiActions.seedComposer(`@${d.displayName} `, "append")}
          make={() => {
            uiActions.setMakeSource(m.id);
            uiActions.seedComposer("/make ", "prepend");
          }}
          onOpenMenu={onOpenMenu}
        />
      </div>
    );

  return (
    <div className={`msg-item is-agent ${lead ? "is-lead" : ""}`} data-seq={m.seq} data-message-id={m.id} onContextMenu={onContextMenu} {...longPress}>
      {content ? fresh && !streaming ? <motion.div {...arrive(reduced)}>{content}</motion.div> : content : null}
      {hasText ? <ReactionCapsules messageId={m.id} side="agent" /> : null}
      {!streaming && fresh ? (
        <span className="sr-only" aria-live="polite">
          {asked ? `${d.displayName} asks: ${inspectUntrustedText(asked.text).displayPlainText.slice(0, 200)}` : `${d.displayName}: ${safe.slice(0, 200)}`}
        </span>
      ) : null}
    </div>
  );
}

/** Standalone owner message row (kept for direct row tests and unmerged rows). */
export const OwnerMessage = memo(function OwnerMessage({
  m,
  meta,
  fresh,
  shownText,
  onOpenMenu,
}: {
  m: RoomMessage;
  group?: Partial<MessageGroupMeta>;
  meta?: SlipItem;
  fresh: boolean;
  shownText?: string | null | undefined;
  onOpenMenu?: ((trigger: MessageMenuTrigger) => void) | undefined;
}) {
  const nav = useContext(ThreadNavContext);
  const hasText = meta ? meta.hasSlip : m.text.trim().length > 0;
  const text = (shownText ?? m.text).trim();
  const isAside = useIsAside(m.id);
  const label = isAside && text ? `Your aside, ${formatClock(m.createdAt)}: ${text} ${NOT_SENT}` : text ? `${COPY.slips.youName}. ${text}` : COPY.slips.youName;
  const longPress = useLongPress((x, y) => onOpenMenu?.({ message: m, x, y }));
  const onContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    if (!onOpenMenu) return;
    e.preventDefault();
    onOpenMenu({ message: m, x: e.clientX, y: e.clientY });
  };

  return (
    <div className="row row-owner" onContextMenu={onContextMenu} {...longPress}>
      <div
        className="msg-group is-owner"
        role="group"
        aria-label={label}
        tabIndex={0}
        data-thread-group="true"
        onKeyDown={(e) => handleGroupKeyDown(e, undefined, keyboardMenu(onOpenMenu, m), nav, isAside ? undefined : m.id)}
      >
        <OwnerItem m={m} hasText={hasText} fresh={fresh} shownText={shownText} onOpenMenu={onOpenMenu} />
      </div>
      <Attachment m={m} owner wordless={!hasText} hasText={hasText} />
    </div>
  );
});

/** Standalone agent/Host message row (kept for direct row tests and unmerged rows). */
export const AgentMessage = memo(function AgentMessage({
  m,
  group,
  meta,
  showNameLine,
  groupTime,
  fresh,
  streaming,
  onOpenMenu,
}: {
  m: RoomMessage;
  group?: Partial<MessageGroupMeta>;
  meta?: SlipItem;
  showNameLine?: boolean;
  groupTime?: number;
  fresh: boolean;
  streaming: boolean;
  onOpenMenu?: ((trigger: MessageMenuTrigger) => void) | undefined;
}) {
  const d = PARTICIPANT_DEFAULTS[m.author];
  const nav = useContext(ThreadNavContext);
  const hasHeader = showNameLine ?? Boolean(group?.showHeader);
  const answer = useAnswerInfo(m);
  const hasText = meta ? meta.hasSlip : m.text.trim().length > 0;
  const t = groupTime ?? m.createdAt;
  const safe = inspectUntrustedText(m.text).displayPlainText.trim();
  const label = `${slipGroupLabel(d.displayName, formatClock(t))}${safe ? `. ${safe}` : ""}`;
  const longPress = useLongPress((x, y) => onOpenMenu?.({ message: m, x, y }));
  const onContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    if (!onOpenMenu) return;
    e.preventDefault();
    onOpenMenu({ message: m, x: e.clientX, y: e.clientY });
  };

  return (
    <div className={`row row-agent hue-${m.author} ${m.author === "host" ? "is-host" : ""}`} onContextMenu={onContextMenu} {...longPress}>
      <div
        className="msg-group is-agent"
        role="group"
        aria-label={label}
        tabIndex={0}
        data-thread-group="true"
        onKeyDown={(e) => handleGroupKeyDown(e, d.displayName, keyboardMenu(onOpenMenu, m), nav, m.id)}
      >
        {hasHeader ? <MessageHead author={m.author} time={t} tag={provenanceTag(m)} streaming={streaming} answer={answer} /> : null}
        <AgentItem m={m} hasText={hasText} lead={hasHeader} fresh={fresh} streaming={streaming} onOpenMenu={onOpenMenu} />
      </div>
      <Attachment m={m} owner={false} wordless={!hasText} hasText={hasText} />
    </div>
  );
});

/** A full speaker group (1+ consecutive messages within the group window) as one VoiceOver element, cards next. */
export const MessageGroupRow = memo(function MessageGroupRow({
  group,
  onOpenMenu,
}: {
  group: Extract<ThreadDisplayRow, { kind: "message_group" }>;
  onOpenMenu?: ((trigger: MessageMenuTrigger) => void) | undefined;
}) {
  const { items, isOwner, author, showNameLine, groupTime, ariaLabel } = group;
  const nav = useContext(ThreadNavContext);
  const firstAnswer = useAnswerInfo(items[0]!.message);
  const hasMidGroupAttachment = useRoom(
    (st) => items.length > 1 && items.slice(0, -1).some((it) => Boolean(it.message.artifactId || st.questions[it.message.id])),
  );
  if (items.length === 1) {
    const only = items[0]!;
    return isOwner ? (
      <OwnerMessage m={only.message} meta={only.slip} fresh={only.fresh} shownText={only.shownText} onOpenMenu={onOpenMenu} />
    ) : (
      <AgentMessage
        m={only.message}
        meta={only.slip}
        showNameLine={only.showNameLine}
        groupTime={only.groupTime}
        fresh={only.fresh}
        streaming={only.streaming}
        onOpenMenu={onOpenMenu}
      />
    );
  }

  // A trailing card (on the last item only) sits outside `role="group"` so VoiceOver reads it as the next element.
  const lastItem = items[items.length - 1]!;
  const trailing = !hasMidGroupAttachment ? lastItem.message : undefined;
  const trailingWordless = !lastItem.slip.hasSlip;
  const priorText = (idx: number) => items.slice(0, idx).some((x) => x.slip.hasSlip);
  // The last message that has words is the one E reacts to (falling back to the last item for card-only groups).
  const reactOn = [...items].reverse().find((it) => it.slip.hasSlip && !it.aside)?.message.id ?? (lastItem.aside ? undefined : lastItem.message.id);

  if (isOwner) {
    return (
      <div className="row row-owner">
        <div
          className="msg-group is-owner"
          role="group"
          aria-label={ariaLabel}
          tabIndex={0}
          data-thread-group="true"
          onKeyDown={(e) => handleGroupKeyDown(e, undefined, keyboardMenu(onOpenMenu, lastItem.message), nav, reactOn)}
        >
          {items.map((it: ThreadMessageRow, idx: number) => (
            <div key={it.key} className="msg-block">
              <OwnerItem m={it.message} hasText={it.slip.hasSlip} fresh={it.fresh} shownText={it.shownText} onOpenMenu={onOpenMenu} />
              {hasMidGroupAttachment ? (
                <Attachment m={it.message} owner wordless={!it.slip.hasSlip && !priorText(idx)} afterText={!it.slip.hasSlip && priorText(idx)} hasText={it.slip.hasSlip} />
              ) : null}
            </div>
          ))}
        </div>
        {trailing ? (
          <Attachment
            m={trailing}
            owner
            wordless={trailingWordless && !priorText(items.length - 1)}
            afterText={trailingWordless && priorText(items.length - 1)}
            hasText={lastItem.slip.hasSlip}
          />
        ) : null}
      </div>
    );
  }

  const streamingNow = items.some((it) => it.streaming);
  return (
    <div className={`row row-agent hue-${author} ${author === "host" ? "is-host" : ""}`}>
      <div
        className="msg-group is-agent"
        role="group"
        aria-label={ariaLabel}
        tabIndex={0}
        data-thread-group="true"
        onKeyDown={(e) => handleGroupKeyDown(e, PARTICIPANT_DEFAULTS[author].displayName, keyboardMenu(onOpenMenu, lastItem.message), nav, reactOn)}
      >
        {showNameLine ? <MessageHead author={author} time={groupTime} tag={provenanceTag(items[0]!.message)} streaming={streamingNow} answer={firstAnswer} /> : null}
        {items.map((it: ThreadMessageRow, idx: number) => (
          <div key={it.key} className="msg-block">
            <AgentItem
              m={it.message}
              hasText={it.slip.hasSlip}
              lead={showNameLine && idx === 0}
              fresh={it.fresh}
              streaming={it.streaming}
              onOpenMenu={onOpenMenu}
            />
            {hasMidGroupAttachment ? (
              <Attachment m={it.message} owner={false} wordless={!it.slip.hasSlip && !priorText(idx)} afterText={!it.slip.hasSlip && priorText(idx)} hasText={it.slip.hasSlip} />
            ) : null}
          </div>
        ))}
      </div>
      {trailing ? (
        <Attachment
          m={trailing}
          owner={false}
          wordless={trailingWordless && !priorText(items.length - 1)}
          afterText={trailingWordless && priorText(items.length - 1)}
          hasText={lastItem.slip.hasSlip}
        />
      ) : null}
    </div>
  );
});

/** The owner's message on its way: sending (0.6), queued offline (0.6 and a line), failed (an alert line with Try again and Discard). */
export function OutboxMessage({ item }: { item: OutboxItem; stackedTop: boolean; corners?: unknown }) {
  const backend = useBackend();
  const offline = useRoom((s) => s.conn !== "online");
  const outboxStatus = item.status === "failed" || item.status === "pending" || item.status === "sent" ? item.status : undefined;
  const delivery = slipDeliveryState(outboxStatus, !offline);
  const view = slipDeliveryView(delivery);
  // 750 ms outlasts the press spring's settle so the rise never snaps at the end.
  const [rising, setRising] = useState(() => item.status === "pending" && item.attempts === 1 && Date.now() - item.createdAt < 1000);
  useEffect(() => {
    if (!rising) return;
    const t = window.setTimeout(() => setRising(false), 750);
    return () => window.clearTimeout(t);
  }, [rising]);

  const stateClasses = Array.from(new Set([`is-${item.status}`, `is-${delivery}`, view.dashedOutline ? "is-unsent" : ""]))
    .filter(Boolean)
    .join(" ");
  const failed = delivery === "failed";
  const queuedAside = outboxFlagsOf(item).aside === true;

  return (
    <div className="row row-owner row-outbox">
      <motion.div className="msg-wrap is-owner" {...(rising ? { layoutId: `send-${item.clientId}` } : {})} transition={SPRING_UI}>
        {/* The state classes sit on an inner div: motion writes inline opacity on the layout node and would hide them. */}
        {queuedAside ? (
          <AsideNote state={stateClasses}>
            <OwnerText text={item.text} />
          </AsideNote>
        ) : (
          <div className={`msg-text is-owner bubble ${stateClasses}`}>
            <div className="msg-body">
              <OwnerText text={item.text} />
            </div>
          </div>
        )}
      </motion.div>
      {view.sentence ? (
        <div className={`send-state ${failed ? "is-failed" : ""}`} aria-live="polite">
          {failed ? (
            <span className="send-state-alert">
              <Icon name="alert-circle" size={14} />
              <span>{view.sentence}</span>
            </span>
          ) : (
            <span>{view.sentence}</span>
          )}
          {view.actions.includes("retry") ? (
            <button type="button" className="link-btn send-state-retry" onClick={() => backend.retry(item.clientId)}>
              {COPY.slips.delivery.retry}
            </button>
          ) : null}
          {view.actions.includes("discard") ? (
            <button type="button" className="link-btn quiet send-state-discard" onClick={() => backend.dismissOutbox(item.clientId)}>
              {COPY.slips.delivery.discard}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Centred caption 500 in ink 3, no lines. */
export function DayDivider({ label }: { label: string }) {
  return (
    <div className="day-divider" role="separator" aria-label={label}>
      <span>{label}</span>
    </div>
  );
}

/** The one full-width line in a thread: strong hairline with "New since <time>" centred (time of the last message read). */
export function UnreadDivider() {
  const since = useRoom((s) => {
    let at = 0;
    for (const m of s.messages) if (m.seq <= s.unreadAnchorSeq) at = m.createdAt;
    return at;
  });
  return (
    <div className="unread-divider" role="separator" aria-label="New messages below">
      <span className="tabular">{since > 0 ? `New since ${formatClock(since)}` : "New"}</span>
    </div>
  );
}

/** The agent a Parley-written sentence is about: the participant whose name opens it, if any. */
function actorOf(text: string): ParticipantHandle | null {
  for (const [handle, d] of Object.entries(PARTICIPANT_DEFAULTS)) {
    if (handle !== "owner" && text.startsWith(`${d.displayName} `)) return handle as ParticipantHandle;
  }
  return null;
}

/** An outcome line under a message: caption ink 3 at the text indent, the actor's dot first. */
export function NoticeRow({ notice }: { notice: RoomNotice }) {
  const backend = useBackend();
  const actor = actorOf(notice.text);
  // Danger ink only for a failure ("Instinct's reply didn't arrive.", 6.2); a cooldown or a limit is an ordinary outcome line.
  const error = notice.tone === "error" && /\b(didn't|couldn't|failed|did not|could not)\b/i.test(notice.text);
  return (
    <div className={`row row-notice ${error ? "is-error" : ""}`} role="status">
      <p className="outcome-line">
        {error ? <Icon name="alert-circle" size={14} /> : actor ? <Dot handle={actor} small /> : null}
        <span className="outcome-text">{notice.text}</span>
        <button type="button" className="link-btn quiet" onClick={() => backend.dismissNotice(notice.id)}>
          {notice.action?.label ?? "Dismiss"}
        </button>
      </p>
    </div>
  );
}

/** Has the floor, no text yet: the header alone, "has the floor" where the time goes, the dot pulsing. */
export function ThinkingRowView({ row }: { row: ThinkingRow }) {
  const name = PARTICIPANT_DEFAULTS[row.handle].displayName;
  const reduced = useReducedMotion();
  return (
    <AnimatePresence>
      <motion.div className={`row row-agent row-floor hue-${row.handle}`} {...arrive(reduced)} exit={{ opacity: 0 }} role="status" aria-label={`${name} has the floor`}>
        <div className="msg-head">
          <Dot handle={row.handle} shape="pulse" />
          <span className="msg-name">{name}</span>
          <span className="floor-note">has the floor</span>
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
