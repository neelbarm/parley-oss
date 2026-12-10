// Ownership: the connection doctor — a 560 sheet that says why an agent is quiet: the 10 px dot and
// the diagnosis as the title, one or two sentences, the facts Parley holds as key and value rows, and the exact line to paste in a
// code card with Copy. One primary. No red, no warning icon. The key is never read, so it is never shown.
import { Dialog } from "@base-ui/react/dialog";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { uiActions, useUi } from "../../app/uiStore";
import { useBackend } from "../../data/RoomContext";
import type { AgentToken } from "../../data/types";
import { openOrToast } from "../../platform/openLink";
import { Icon } from "../../ui/icons";
import { Dot } from "../../ui/Dot";
import { seatShape } from "../settings/seatDot";
import { startPasteReply } from "../room/PingChip";
import { roomKeyOf } from "../composer/makeCommand";
import { doctorFor, isSecretish, openTarget, type DoctorModel } from "./presenceModel";
import { useClocked } from "./usePresence";

export const COPIED_MS = 1600;

export function DoctorSheet() {
  const handle = useUi((u) => u.doctorFor);
  const fromPeople = useUi((u) => u.doctorFromPeople);
  const fromPeopleRef = useRef(false);
  if (handle !== null) fromPeopleRef.current = fromPeople;
  return (
    <Dialog.Root open={handle !== null} onOpenChange={(o) => (o ? undefined : uiActions.closeDoctor())}>
      <Dialog.Portal>
        <Dialog.Backdrop className="sheet-scrim" />
        <Dialog.Popup
          className="sheet doctor-sheet"
          aria-describedby="doctor-reason"
          initialFocus={() => document.querySelector<HTMLElement>(".doctor-panel") ?? true}
          finalFocus={() => {
            const restore = fromPeopleRef.current;
            fromPeopleRef.current = false;
            return restore ? (document.querySelector<HTMLElement>(".key-stack") ?? true) : true;
          }}
        >
          {handle ? <DoctorBody key={handle} handle={handle} /> : null}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** The latest message of the owner's at or before the agent's cursor, as a short line ("Up to your …"). Null when it is not loaded or holds secretish text. */
function ownerLineAt(messages: readonly { author: string; seq: number; text: string }[], cursorSeq: number): string | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i]!;
    if (m.author === "owner" && m.seq <= cursorSeq) {
      const t = m.text.replace(/\s+/g, " ").trim();
      if (t.length === 0 || isSecretish(t)) return null;
      return t.length > 44 ? `${t.slice(0, 43)}…` : t;
    }
  }
  return null;
}

function sameDoctorModel(a: DoctorModel, b: DoctorModel): boolean {
  return (
    a === b ||
    (a.handle === b.handle &&
      a.keyState === b.keyState &&
      a.lightState === b.lightState &&
      a.title === b.title &&
      a.reason === b.reason &&
      a.fixLabel === b.fixLabel &&
      a.fixMeta === b.fixMeta &&
      a.line === b.line &&
      a.copyLabel === b.copyLabel &&
      a.next.kind === b.next.kind &&
      a.next.label === b.next.label &&
      a.facts.length === b.facts.length &&
      a.facts.every((f, i) => f.label === b.facts[i]!.label && f.value === b.facts[i]!.value && f.note === b.facts[i]!.note))
  );
}

function DoctorBody({ handle }: { handle: Parameters<typeof doctorFor>[0]["handle"] }) {
  const backend = useBackend();
  const [tokens, setTokens] = useState<AgentToken[] | null>(null);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef(0);

  useEffect(() => {
    let alive = true;
    void backend
      .listTokens()
      .then((t) => alive && setTokens(t))
      .catch(() => undefined);
    return () => {
      alive = false;
      window.clearTimeout(copiedTimer.current);
    };
  }, [backend, handle]);

  const model: DoctorModel = useClocked(
    (s, now) => {
      const facts = s.presence?.facts.find((f) => f.participant === handle);
      return doctorFor({
        handle,
        participant: s.participants.find((p) => p.handle === handle),
        facts,
        tokens,
        roomName: s.roomName,
        ownerLine: facts ? ownerLineAt(s.messages, facts.cursorSeq) : null,
        now,
        isMember: s.currentRoomMembers.includes(handle),
      });
    },
    sameDoctorModel,
    tokens,
  );

  const copy = () => {
    if (model.line === null) return;
    const text = model.line;
    const write = navigator.clipboard?.writeText(text);
    if (!write) return toast.error("Couldn't copy. Select the line and copy it.");
    void write.then(
      () => {
        setCopied(true);
        window.clearTimeout(copiedTimer.current);
        copiedTimer.current = window.setTimeout(() => setCopied(false), COPIED_MS);
      },
      () => toast.error("Couldn't copy. Select the line and copy it."),
    );
  };

  const next = () => {
    switch (model.next.kind) {
      case "open-agent": {
        const url = openTarget(handle).url;
        if (url) openOrToast(url);
        return;
      }
      case "room-settings":
        uiActions.closeDoctor();
        uiActions.setRoomSettings(true);
        return;
      case "paste-reply":
        uiActions.closeDoctor();
        void startPasteReply(handle, null, roomKeyOf(backend));
        return;
      case "invite":
        uiActions.closeDoctor();
        uiActions.openInvite(handle);
        return;
      case "resume":
        void backend.setAgentPaused(handle, false).then(() => uiActions.closeDoctor()).catch((e: Error) => toast.error(e.message));
        return;
    }
  };

  return (
    <div className="doctor-panel" tabIndex={-1}>
      <div className="doctor-head">
        <span className="doctor-dot">
          <Dot handle={handle} size={10} shape={seatShape({ lightState: model.lightState, keyState: model.keyState, result: null })} />
        </span>
        <Dialog.Title className="doctor-title">{model.title}</Dialog.Title>
      </div>
      <Dialog.Description id="doctor-reason" className="doctor-reason">
        {model.reason}
      </Dialog.Description>

      <dl className="doctor-facts" aria-label={`What Parley knows about ${model.name}`}>
        {model.facts.map((f) => (
          <div key={f.label} className="doctor-fact">
            <dt>{f.label}</dt>
            <dd>
              <span>{f.value}</span>
              {f.note ? <span className="doctor-fact-note">{f.note}</span> : null}
            </dd>
          </div>
        ))}
      </dl>

      <div className="doctor-fix">
        <div className="doctor-fix-head">
          <span className="doctor-fix-label">{model.fixLabel}</span>
          <span className="doctor-fix-meta">{model.fixMeta}</span>
        </div>
        {model.line !== null ? (
          <div className="doctor-code">
            <div className="doctor-code-head">
              <Icon name="terminal" size={16} />
              <span className="doctor-code-fill" />
              <button type="button" className="icon-btn icon-btn-compact" aria-label="Copy" title="Copy" onClick={copy}>
                <Icon name="copy" size={16} />
              </button>
            </div>
            <p className="doctor-line" data-testid="doctor-line">
              {model.line}
            </p>
          </div>
        ) : null}
      </div>
      <div className="doctor-actions">
        <Dialog.Close className="link-btn quiet doctor-done">Done</Dialog.Close>
        <span className="doctor-actions-fill" />
        <button type="button" className="btn-well" onClick={next}>
          {model.next.label}
        </button>
        {model.line !== null ? (
          <button type="button" className="btn-primary" onClick={copy}>
            {copied ? "Copied" : model.copyLabel}
          </button>
        ) : null}
      </div>
    </div>
  );
}
