// Ownership: reactions under a message — 22 px hairline chips with a 12 px Lucide icon and 6 px reactor dots, the
// note popover (9.1), and the picker (one overlay row of five cells) that takes the hover bar's place. No emoji, no counts.
// A Pass never draws a chip: `passesOn` is the hook the read line uses.
import {
  COPY,
  OWNER_REACTION_GLYPHS,
  REACTION_LABELS,
  inspectUntrustedText,
  isCapsuleGlyph,
  passSentence,
  PARTICIPANT_DEFAULTS,
  readAndPassedSentence,
  type ParticipantHandle,
  type ReactionGlyph,
} from "@parley/core";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { uiActions, useUi } from "../../app/uiStore";
import { useBackend, useRoom } from "../../data/RoomContext";
import { OFFLINE_SENTENCE } from "../../data/offline";
import type { ReactionGroupView } from "../../data/types";
import { Icon, type IconName } from "../../ui/icons";
import { Dot } from "../../ui/Dot";
import { useOverlay } from "./threadNav";

/** The Lucide icon for each reaction (check, x, bookmark, circle-help, clock). Pass has none. */
const GLYPH_ICON: Partial<Record<ReactionGlyph, IconName>> = {
  yes: "check",
  no: "x",
  keep: "bookmark",
  unclear: "question",
  later: "clock",
};

const nameOf = (h: ParticipantHandle): string => (h === "owner" ? COPY.slips.youName : PARTICIPANT_DEFAULTS[h].displayName);

/** Plain text from an agent: control and deceptive characters shown, never executed. */
const plain = (s: string): string => inspectUntrustedText(s).displayPlainText;

/** Who passed on a message, with their one-line note: the read line's input (MAC4). Draws nothing. */
export function passesOn(groups: readonly ReactionGroupView[] | undefined): Array<{ participant: ParticipantHandle; note: string | null }> {
  const pass = groups?.find((g) => g.glyph === "pass");
  if (!pass) return [];
  return pass.participants.map((participant) => ({ participant, note: pass.notes.find((n) => n.participant === participant)?.note ?? null }));
}

/** The read line's Pass clause: "Duet read this and passed." when Duet is the only reader, else "Duet passed." */
export function passClause(passed: ParticipantHandle, onlyReader: boolean): string {
  const name = nameOf(passed);
  return onlyReader ? readAndPassedSentence(name) : passSentence(name);
}

/** Every capsule's accessible name: "Later, from Muse. Has a note." */
export function capsuleLabel(g: ReactionGroupView): string {
  const who = g.participants.map((p) => (p === "owner" ? "you" : PARTICIPANT_DEFAULTS[p].displayName)).join(", ");
  return `${REACTION_LABELS[g.glyph]}, from ${who}.${g.notes.length > 0 ? " Has a note." : ""}`;
}

/** A reactor as a 6 px dot: the agent's colour, or ink 1 for the owner (the one place the owner has a dot). */
function Who({ handle, small = true }: { handle: ParticipantHandle; small?: boolean }) {
  return handle === "owner" ? <Dot handle="owner" small={small} className="reaction-you" /> : <Dot handle={handle} small={small} className="reaction-who" />;
}

/** True when the popover, opened below its chip, overlaps a message header further down the thread. */
function coversANameLine(pop: HTMLElement): boolean {
  const r = pop.getBoundingClientRect();
  if (r.height === 0) return false;
  return [...document.querySelectorAll<HTMLElement>(".msg-head")].some((who) => {
    const w = who.getBoundingClientRect();
    return w.bottom > r.top && w.top < r.bottom && w.right > r.left && w.left < r.right;
  });
}

function NotePopover({ id, group, onClose }: { id: string; group: ReactionGroupView; onClose: (restoreFocus?: boolean) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    ref.current?.focus();
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node) && !(e.target as HTMLElement | null)?.closest?.(".reaction-cap")) closeRef.current(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeRef.current(true);
      }
    };
    window.addEventListener("pointerdown", down);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", down);
      window.removeEventListener("keydown", key);
    };
  }, []);
  // Below the chip unless that would cover the next header; then above, but only if above covers none.
  // Measured before paint, so it never jumps.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof el.getBoundingClientRect !== "function" || !coversANameLine(el)) return;
    el.classList.add("is-above");
    if (coversANameLine(el)) el.classList.remove("is-above");
  }, []);
  return (
    <div
      ref={ref}
      id={id}
      tabIndex={-1}
      className="reaction-pop"
      role="dialog"
      aria-label={`${REACTION_LABELS[group.glyph]} reactions`}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          e.nativeEvent.stopPropagation();
          closeRef.current(true);
        }
      }}
    >
      {group.participants.map((p) => {
        const note = group.notes.find((n) => n.participant === p)?.note;
        return (
          <div key={p} className="reaction-pop-row">
            <div className="reaction-pop-who">
              <Who handle={p} small={false} />
              <span className="reaction-pop-name">{nameOf(p)}</span>
              <span className="reaction-pop-word">{REACTION_LABELS[group.glyph]}</span>
            </div>
            {note ? <p className="reaction-pop-note">{plain(note)}</p> : null}
          </div>
        );
      })}
    </div>
  );
}

/** The chips under a message: icon, then who, in glyph order. Clicking one opens its notes; it never toggles. */
export function ReactionCapsules({ messageId, side }: { messageId: string; side: "agent" | "owner" }) {
  const groups = useRoom((s) => s.reactions[messageId]);
  const [open, setOpen] = useState<ReactionGlyph | null>(null);
  const popId = useId();
  const capRefs = useRef<Partial<Record<ReactionGlyph, HTMLButtonElement | null>>>({});
  const shown = groups?.filter((g) => isCapsuleGlyph(g.glyph) && GLYPH_ICON[g.glyph]);
  const openGroup = shown?.find((g) => g.glyph === open) ?? null;
  useOverlay(`note:${messageId}`, openGroup !== null);
  if (!shown || shown.length === 0) return null;
  return (
    <div className={`reaction-row is-${side}`} data-reactions-for={messageId}>
      {shown.map((g) => (
        <button
          key={g.glyph}
          ref={(el) => {
            capRefs.current[g.glyph] = el;
          }}
          type="button"
          className={`reaction-cap ${g.participants.includes("owner") ? "is-mine" : ""} ${open === g.glyph ? "is-open" : ""}`}
          data-glyph={g.glyph}
          aria-label={capsuleLabel(g)}
          aria-expanded={open === g.glyph}
          aria-controls={open === g.glyph ? popId : undefined}
          onClick={() => setOpen((cur) => (cur === g.glyph ? null : g.glyph))}
        >
          <Icon name={GLYPH_ICON[g.glyph]!} size={12} />
          {g.participants.map((p) => (
            <Who key={p} handle={p} />
          ))}
        </button>
      ))}
      {openGroup ? (
        <NotePopover
          key={openGroup.glyph}
          id={popId}
          group={openGroup}
          onClose={(restore) => {
            const g = openGroup.glyph;
            setOpen(null);
            if (restore) capRefs.current[g]?.focus();
          }}
        />
      ) : null}
    </div>
  );
}

/** Five cells, icon over word. It takes the hover bar's place; Escape or leaving the message closes it. */
export function ReactionPicker({ messageId }: { messageId: string }) {
  const backend = useBackend();
  // A string, so the selector's result is stable (a fresh Set each call would loop).
  const mineKey = useRoom((s) => (s.reactions[messageId] ?? []).filter((g) => g.participants.includes("owner")).map((g) => g.glyph).join("|"));
  const mine = new Set(mineKey ? mineKey.split("|") : []);
  const offline = useRoom((s) => s.conn !== "online");
  const ref = useRef<HTMLDivElement>(null);
  useOverlay(`picker:${messageId}`, true);

  useEffect(() => {
    const firstEnabled = ref.current?.querySelector<HTMLElement>("button:not(:disabled)");
    if (firstEnabled) firstEnabled.focus();
    else ref.current?.focus();
  }, []);

  const close = (restore: boolean) => {
    // The bar is not mounted while the picker is open, so the group is found from the picker itself (or its enclosing row for card-only messages).
    const group = restore
      ? (ref.current?.closest<HTMLElement>('[data-thread-group="true"]') ??
        ref.current?.closest<HTMLElement>(".row")?.querySelector<HTMLElement>('[data-thread-group="true"]') ??
        null)
      : null;
    uiActions.closePicker(messageId);
    group?.focus();
  };
  const pick = (glyph: ReactionGlyph) => {
    if (offline) return;
    close(true);
    backend.toggleReaction(messageId, glyph).catch((err: unknown) => toast.error(err instanceof Error ? err.message : "Couldn't react."));
  };

  return (
    <div
      ref={ref}
      tabIndex={-1}
      className="reaction-picker"
      role="group"
      aria-label="React"
      data-mine={mineKey}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          close(true);
          return;
        }
        // 1 to 5 pick while the picker is open (1 to 4 belong to a focused question card otherwise).
        const n = /^[1-5]$/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey ? Number(e.key) : 0;
        if (n > 0) {
          e.preventDefault();
          e.stopPropagation();
          pick(OWNER_REACTION_GLYPHS[n - 1]!);
        }
      }}
    >
      {OWNER_REACTION_GLYPHS.map((g) => (
        <button
          key={g}
          type="button"
          className={`reaction-cell ${mine.has(g) ? "is-on" : ""}`}
          data-glyph={g}
          aria-pressed={mine.has(g)}
          disabled={offline}
          title={offline ? OFFLINE_SENTENCE : undefined}
          onClick={() => pick(g)}
        >
          <Icon name={GLYPH_ICON[g]!} size={18} />
          <span className="reaction-cell-word">{REACTION_LABELS[g]}</span>
        </button>
      ))}
    </div>
  );
}

/** Whether this message's picker is open. */
export function usePickerOpen(messageId: string): boolean {
  return useUi((s) => s.pickerFor === messageId);
}
