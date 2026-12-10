// Ownership: the read line — caption ink 3, right-aligned 6 under the owner's latest
// message, at most 440 wide: who has read it, who passed, who has not and why.
// Built from `presence:forRoom` facts, the glyphs on that message and the client's clock. It never animates and is never coloured. While nobody has read it, the line says so and offers Withdraw, which is the existing Hide.
import { useContext, useEffect, useId, useRef, useState } from "react";
import { clockNow } from "../../app/clock";
import { useBackend, useRoom } from "../../data/RoomContext";
import { ThreadNavContext, useOverlay } from "../room/threadNav";
import { readLineFor, splitPassNames, type ReadLineModel } from "./presenceModel";
import { useClocked } from "./usePresence";
import { inspectUntrustedText } from "@parley/core";

export const POLITE_MS = 60_000;

const sameModel = (a: ReadLineModel | null, b: ReadLineModel | null): boolean =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.text === b.text &&
    a.anyRead === b.anyRead &&
    a.passes.length === b.passes.length &&
    a.passes.every((p, i) => p.handle === b.passes[i]!.handle && p.note === b.passes[i]!.note));

/** Announces a changed line politely, at most once a minute (the first reading is not an announcement). */
function usePoliteText(text: string): string {
  const [said, setSaid] = useState("");
  const lastAt = useRef(0);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      lastAt.current = Date.now();
      return undefined;
    }
    const wait = Math.max(0, POLITE_MS - (Date.now() - lastAt.current));
    const t = window.setTimeout(() => {
      lastAt.current = Date.now();
      setSaid(text);
    }, wait);
    return () => window.clearTimeout(t);
  }, [text]);
  return said;
}

function PassNotePopover({
  id,
  name,
  noteText,
  onClose,
}: {
  id: string;
  name: string;
  noteText: string;
  onClose: (restoreFocus?: boolean) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    ref.current?.focus();
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node) && !(e.target as HTMLElement | null)?.closest?.(".read-line-name")) closeRef.current(false);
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
  return (
    <div
      ref={ref}
      id={id}
      tabIndex={-1}
      className="read-line-note reaction-pop"
      role="dialog"
      aria-label={`${name} passed`}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          e.nativeEvent.stopPropagation();
          closeRef.current(true);
        }
      }}
    >
      <div className="reaction-pop-row">
        <div className="reaction-pop-who">
          <span className="reaction-pop-name">{name}</span>
          <span className="reaction-pop-word">Pass</span>
        </div>
        <p className="reaction-pop-note">{inspectUntrustedText(noteText).displayPlainText}</p>
      </div>
    </div>
  );
}

export function ReadLine({ messageId, seq, createdAt }: { messageId: string; seq: number; createdAt: number }) {
  const backend = useBackend();
  const nav = useContext(ThreadNavContext);
  const model = useClocked(
    (s, now) => readLineFor({ facts: s.presence?.facts ?? null, members: s.currentRoomMembers, message: { seq, createdAt }, groups: s.reactions[messageId], now }),
    sameModel,
  );
  const message = useRoom((s) => s.messages.find((m) => m.id === messageId) ?? null);
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const noteId = useId();
  const nameRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const said = usePoliteText(model?.text ?? "");
  const note = noteFor ? model?.passes.find((p) => p.handle === noteFor && p.note) : null;
  useOverlay(`pass-note:${messageId}`, Boolean(note));
  if (!model) return null;
  const segments = splitPassNames(model.text, model.passes);
  const requestWithdraw = () => {
    if (!message || !nav) return;
    nav.requestHide(message, {
      beforeHide: () => {
        const s = backend.getState();
        const latest = readLineFor({
          facts: s.presence?.facts ?? null,
          members: s.currentRoomMembers,
          message: { seq, createdAt },
          groups: s.reactions[messageId],
          now: clockNow(),
        });
        if (latest?.anyRead) throw new Error("Someone already read this.");
      },
    });
  };
  return (
    <div className="row readline-row" data-readline-for={messageId}>
      <p className="read-line" data-testid="read-line" data-any-read={model.anyRead ? "true" : "false"}>
        {segments.map((seg, i) => {
          const pass = seg.name ? model.passes.find((p) => p.name === seg.name) : null;
          return pass?.note ? (
            <button
              key={i}
              ref={(el) => {
                nameRefs.current[pass.handle] = el;
              }}
              type="button"
              className="read-line-name"
              aria-expanded={noteFor === pass.handle}
              aria-controls={noteFor === pass.handle ? noteId : undefined}
              onClick={() => setNoteFor((cur) => (cur === pass.handle ? null : pass.handle))}
            >
              {seg.text}
            </button>
          ) : (
            <span key={i}>{seg.text}</span>
          );
        })}
        {!model.anyRead && message && nav ? (
          <>
            {" "}
            <button type="button" className="read-line-withdraw link-btn" onClick={requestWithdraw}>
              Withdraw
            </button>
          </>
        ) : null}
      </p>
      {note ? (
        <PassNotePopover
          key={note.handle}
          id={noteId}
          name={note.name}
          noteText={note.note ?? ""}
          onClose={(restore) => {
            const h = note.handle;
            setNoteFor(null);
            if (restore) nameRefs.current[h]?.focus();
          }}
        />
      ) : null}
      <span className="sr-only" role="status" aria-live="polite">
        {said}
      </span>
    </div>
  );
}
