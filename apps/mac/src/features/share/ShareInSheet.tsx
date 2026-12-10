// Ownership: share-in sheet — the file as a file row, "From" as segments with each agent's dot, the honest
// attribution line, an optional note; Cancel and File into room at the bottom right.
import { Dialog } from "@base-ui/react/dialog";
import { AGENT_HANDLES, COPY, PARTICIPANT_DEFAULTS, type AgentHandle } from "@parley/core";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useBackend } from "../../data/RoomContext";
import { roomKeyOf } from "../composer/makeCommand";
import { uiActions, useUi } from "../../app/uiStore";
import { checkUploadSize } from "../../data/uploadCheck";
import { Dot } from "../../ui/Dot";
import { Icon } from "../../ui/icons";

function size(n: number): string {
  if (n <= 0) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function ShareInSheet() {
  const draft = useUi((u) => u.shareDraft);
  const backend = useBackend();
  const [from, setFrom] = useState<AgentHandle>("dots");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  // The room the sheet was opened in: a late confirm files there, whatever room is on screen by then.
  const openedIn = useRef("main");
  useEffect(() => {
    if (draft) openedIn.current = roomKeyOf(backend);
  }, [draft, backend]);
  // The size is checked before anything is read; the type is checked when the owner taps File.
  const refusal = draft && !draft.isLink ? checkUploadSize(draft.size, draft.name, draft.mime) : null;
  const close = () => {
    uiActions.share(null);
    setNote("");
  };
  return (
    <Dialog.Root open={draft !== null} onOpenChange={(o) => !o && close()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="sheet-scrim" />
        <Dialog.Popup className="sheet share-sheet" aria-describedby={undefined}>
          <div className="sheet-in">
            <div className="sheet-head">
              <Dialog.Title className="sheet-title">File into Parley</Dialog.Title>
            </div>
            {draft ? (
              <div className="file-row">
                <Icon name={draft.isLink ? "globe" : "file"} size={16} />
                <span className="file-row-name">{draft.name}</span>
                <span className="file-row-meta">{draft.isLink ? "Link" : draft.mime} {size(draft.size)}</span>
              </div>
            ) : null}
            {refusal ? (
              <p className="share-refusal" role="alert">
                {refusal}
              </p>
            ) : null}
            <fieldset className="share-from">
              <legend className="field-label">From</legend>
              <div className="seg-group share-agents" role="radiogroup" aria-label="File from">
                {AGENT_HANDLES.map((h) => (
                  <button key={h} type="button" role="radio" aria-checked={from === h} className="seg-btn share-agent" onClick={() => setFrom(h)}>
                    <Dot handle={h} small />
                    <span>{PARTICIPANT_DEFAULTS[h].displayName}</span>
                  </button>
                ))}
              </div>
            </fieldset>
            <p className="sheet-say share-as">
              Will appear as <strong>{PARTICIPANT_DEFAULTS[from].displayName} ({COPY.attribution.filedByYou})</strong>
            </p>
            <input
              className="text-field share-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Paste reply or add a note"
              aria-label="Note"
              maxLength={280}
            />
          </div>
          <div className="sheet-foot">
            <button type="button" className="btn-well" onClick={close}>Cancel</button>
            <button
              type="button"
              className="btn-primary"
              disabled={busy || !draft || refusal !== null}
              onClick={() => {
                if (!draft) return;
                setBusy(true);
                backend
                  .fileIn(draft, from, note.trim(), { roomKey: openedIn.current })
                  .then(() => {
                    if (draft.isLink) toast("Filed into the room");
                    close();
                  })
                  .catch((e: Error) => toast.error(e.message))
                  .finally(() => setBusy(false));
              }}
            >
              File into room
            </button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
