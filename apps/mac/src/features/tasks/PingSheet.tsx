// Ownership: the Ping sheet for a member reached by Ping (Dots): the text to carry, shown in mono, "Copy the ping",
// and "Paste a reply" (`tasks.paste`: the owner's copy of its answer, logged as its turn, pasted by the owner). A Ping copies; it never sends.
// What the owner copies and what the owner files is exactly what is on screen: the text is shown whole (it scrolls), hidden characters are named
// in a sentence (in the text to carry they are removed before it is shown; in a reply they stop it being filed), never changed in silence.
import { Dialog } from "@base-ui/react/dialog";
import { TASK_COPY, TASK_LIMITS, inspectUntrustedText, taskFill, taskTextOk } from "@parley/core";
import { useEffect, useRef, useState, type RefObject } from "react";
import { toast } from "sonner";
import { uiActions, useUi } from "../../app/uiStore";
import { nameOf } from "./taskWords";
import { guardedAct } from "./useTaskActions";
import { useTasksEnabled, useTasksPort } from "./useTasks";

export function PingSheet() {
  const target = useUi((u) => u.pingFor);
  // The sheet opens on its main button (Copy the ping), not on Done.
  const copyRef = useRef<HTMLButtonElement>(null);
  return (
    <Dialog.Root open={target !== null} onOpenChange={(o) => !o && uiActions.closePing()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="sheet-scrim" />
        <Dialog.Popup className="sheet ping-sheet" initialFocus={copyRef}>
          {target ? <PingBody key={`${target.taskId}:${target.participant}`} taskId={target.taskId} participant={target.participant} copyRef={copyRef} /> : null}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function PingBody({ taskId, participant, copyRef }: { taskId: string; participant: string; copyRef: RefObject<HTMLButtonElement | null> }) {
  const port = useTasksPort();
  const tasksOn = useTasksEnabled();
  const name = nameOf(participant);
  const [text, setText] = useState<string | null | undefined>(undefined);
  const [removed, setRemoved] = useState(false);
  const [hasTurn, setHasTurn] = useState(true);
  const [pasting, setPasting] = useState(false);
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    port
      ?.pingText(taskId, participant)
      .then((r) => {
        if (!alive) return;
        const seen = r ? inspectUntrustedText(r.text) : null;
        setText(seen ? seen.displayPlainText : null);
        setRemoved(seen?.hasControlChars === true);
        setHasTurn(r?.hasTurn ?? false);
      })
      .catch((e: Error) => alive && (setText(null), setError(e.message)));
    return () => {
      alive = false;
    };
  }, [port, taskId, participant]);

  useEffect(() => {
    if (text) copyRef.current?.focus();
  }, [copyRef, text]);

  const copy = () =>
    void navigator.clipboard?.writeText(text ?? "").then(
      () => toast("Copied. Give it to " + name + "."),
      () => toast.error("Couldn't copy"),
    );

  const hidden = inspectUntrustedText(reply).hasControlChars;
  const tooLong = reply.length > TASK_LIMITS.messageChars;
  const replyOk = reply.trim().length > 0 && !tooLong && !hidden && taskTextOk(reply);
  const send = async () => {
    if (!port || !replyOk || busy) return;
    setBusy(true);
    setError(null);
    try {
      // The reply filed is the reply in the box (its edges trimmed); a press is one act.
      const out = await guardedAct(port, taskId, { op: "paste", participant, text: reply.trim() });
      if (out === null) return;
      toast(`${name}'s reply added`);
      uiActions.closePing();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sheet-form">
      <div className="sheet-in">
        <div className="sheet-head">
          <div className="sheet-head-text">
            <Dialog.Title className="sheet-title">{taskFill(TASK_COPY.actions.pingName, { name })}</Dialog.Title>
            <Dialog.Description className="sheet-sub">{taskFill(TASK_COPY.waiting.pingSheet, { name })}</Dialog.Description>
          </div>
        </div>
        {text === undefined ? <p className="fine">Getting the text…</p> : null}
        {text === null ? <p className="fine">There is nothing to carry for {name} right now.</p> : null}
        {text && removed ? (
          <p className="fine" role="status" data-testid="ping-removed">
            Hidden characters were taken out of this text. What you copy is what you see here.
          </p>
        ) : null}
        {text ? <pre className="ping-text" tabIndex={0} aria-label={`The text to give ${name}`}>{text}</pre> : null}
        {text && !tasksOn ? <p className="fine">Pasting a reply is off while tasks are switched off. You can still copy the ping.</p> : null}
        {text && tasksOn && !hasTurn ? <p className="fine">{name} holds no turn right now, so a reply can't be added.</p> : null}
        {pasting ? (
          <div className="field-block ping-paste">
            <label className="field-label" htmlFor="ping-reply">
              {name}'s reply
            </label>
            <textarea id="ping-reply" className="text-field" rows={4} value={reply} onChange={(e) => setReply(e.target.value)} maxLength={TASK_LIMITS.messageChars} autoFocus placeholder={`Paste what ${name} said`} />
            {hidden ? (
              <p className="field-error" role="status" data-testid="reply-hidden">
                This has hidden characters. Paste it as plain text.
              </p>
            ) : tooLong ? (
              <p className="field-error" role="status">
                {reply.length - TASK_LIMITS.messageChars} characters over the limit.
              </p>
            ) : null}
            <p className="fine">{taskFill(TASK_COPY.waiting.pastedByYou, { name })}</p>
          </div>
        ) : null}
        {error ? (
          <p className="sheet-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      <div className="sheet-foot">
        <button type="button" className="btn-well" onClick={() => uiActions.closePing()}>
          Done
        </button>
        {pasting ? (
          <button type="button" className="btn-primary" disabled={!replyOk || busy} onClick={() => void send()}>
            Add the reply
          </button>
        ) : (
          <>
            {tasksOn ? (
              <button type="button" className="btn-well" disabled={!text || !hasTurn} onClick={() => setPasting(true)}>
                {TASK_COPY.actions.pasteReply}
              </button>
            ) : null}
            <button type="button" ref={copyRef} className="btn-primary" disabled={!text} onClick={copy}>
              {TASK_COPY.actions.copyPing}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
