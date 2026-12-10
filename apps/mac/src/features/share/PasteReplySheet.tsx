// Ownership: "Paste a reply" sheet — the pasted text and who it will appear as; posts only on the owner's tap.
import { Dialog } from "@base-ui/react/dialog";
import { COPY, MAX_MESSAGE_CHARS, PARTICIPANT_DEFAULTS, inspectUntrustedText } from "@parley/core";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { uiActions, useUi } from "../../app/uiStore";
import { useBackend } from "../../data/RoomContext";
import { Dot } from "../../ui/Dot";

export function PasteReplySheet() {
  const paste = useUi((u) => u.pasteReply);
  const backend = useBackend();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setText(paste?.text ?? "");
  }, [paste]);
  const name = paste ? PARTICIPANT_DEFAULTS[paste.handle].displayName : "";
  const clean = text.trim();
  const over = clean.length > MAX_MESSAGE_CHARS;
  // The text box can't show control or direction-changing characters, so say they are there.
  const hidden = clean.length > 0 && inspectUntrustedText(clean).hasControlChars;

  const post = () => {
    if (!paste || !clean || over) return;
    setBusy(true);
    backend
      .postAsAgent(paste.handle, clean, { ...(paste.askId ? { askId: paste.askId } : {}), clientId: paste.clientId, roomKey: paste.roomKey })
      .then(() => {
        toast(`Posted as ${name}, ${COPY.attribution.pastedByYou}`);
        uiActions.closePasteReply();
      })
      .catch((e: Error) => toast.error(e.message))
      .finally(() => setBusy(false));
  };

  return (
    <Dialog.Root open={paste !== null} onOpenChange={(o) => !o && uiActions.closePasteReply()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="sheet-scrim" />
        <Dialog.Popup className="sheet paste-sheet" aria-describedby={undefined}>
          <div className="sheet-in">
            <div className="sheet-head">
              <Dialog.Title className="sheet-title">Paste a reply from {name}</Dialog.Title>
            </div>
            <p className="sheet-say paste-who">
              {paste ? <Dot handle={paste.handle} /> : null}
              <span>
                Will appear as <strong>{name} ({COPY.attribution.pastedByYou})</strong>. Check it says what {name} said.
              </span>
            </p>
            <textarea
              className="text-field paste-text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={`Paste the reply from ${name} here`}
              aria-label={`Reply from ${name}`}
              rows={6}
              aria-invalid={over}
            />
            {hidden ? (
              <p className="fine" role="status">
                This text has hidden control or direction characters. Parley takes them out when it shows the reply.
              </p>
            ) : null}
            {over ? <p className="sheet-error">{clean.length - MAX_MESSAGE_CHARS} characters over the limit.</p> : null}
          </div>
          <div className="sheet-foot">
            <button type="button" className="btn-well" onClick={() => uiActions.closePasteReply()}>
              Cancel
            </button>
            <button type="button" className="btn-primary" disabled={busy || !clean || over} onClick={post}>
              Post as {name}
            </button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
