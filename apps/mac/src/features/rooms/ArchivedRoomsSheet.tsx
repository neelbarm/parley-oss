// Ownership: Archived rooms sheet — read-only rooms: name, member dots (6 px, "+N" as caption), last line, Unarchive.
import { Dialog } from "@base-ui/react/dialog";
import { stripMarkdownForPreview } from "@parley/core";
import { toast } from "sonner";
import { uiActions, useUi } from "../../app/uiStore";
import { useBackend, useRoom } from "../../data/RoomContext";
import { PARTICIPANT_DEFAULTS } from "@parley/core";
import { Count } from "../../ui/Count";
import { Dot, DotStack } from "../../ui/Dot";
import { Icon } from "../../ui/icons";

export function ArchivedRoomsSheet() {
  const open = useUi((u) => u.archivedOpen);
  return (
    <Dialog.Root open={open} onOpenChange={(o) => uiActions.setArchived(o)}>
      <Dialog.Portal>
        <Dialog.Backdrop className="sheet-scrim" />
        <Dialog.Popup className="sheet archived-sheet">{open ? <ArchivedBody /> : null}</Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function ArchivedBody() {
  const backend = useBackend();
  const archived = useRoom((s) => s.archivedRooms);

  return (
    <>
      <div className="sheet-in">
        <div className="sheet-head">
          <div className="sheet-head-text">
            <Dialog.Title className="sheet-title">Archived</Dialog.Title>
            <Dialog.Description className="sheet-sub">Read-only rooms. Unarchive any time to pick back up.</Dialog.Description>
          </div>
        </div>
        {archived.length === 0 ? (
          <p className="sheet-empty">No archived rooms.</p>
        ) : (
          <ul className="archived-list">
            {archived.map((r) => {
              const shown = r.members.slice(0, 4);
              const overflow = Math.max(0, r.members.length - 4);
              const preview = r.lastMessage ? stripMarkdownForPreview(r.lastMessage.preview) : r.purpose ?? "";
              const names = r.members.map((h) => PARTICIPANT_DEFAULTS[h]?.displayName ?? h).join(", ");
              return (
                <li key={r.id} className="archived-row">
                  <button
                    type="button"
                    className="archived-open"
                    onClick={() => {
                      uiActions.openArtifact(null);
                      backend.switchRoom(r.id);
                      uiActions.setArchived(false);
                    }}
                  >
                    <span className="archived-top">
                      <span className="archived-name">{r.name}</span>
                      <DotStack handles={shown} label={names} />
                      {overflow > 0 ? <Count value={overflow} prefix="+" className="archived-more" /> : null}
                    </span>
                    {preview ? (
                      <span className="archived-preview">
                        {r.lastMessage?.aside ? (
                          <span className="archived-aside" title="Your aside">
                            <Icon name="lock" size={12} />
                            <span className="sr-only">Your aside: </span>
                          </span>
                        ) : r.lastMessage && r.lastMessage.author !== "owner" ? (
                          <Dot handle={r.lastMessage.author} small />
                        ) : null}
                        <span className={`archived-preview-text ${r.lastMessage ? "" : "is-note"}`}>{preview}</span>
                      </span>
                    ) : null}
                  </button>
                  <button
                    type="button"
                    className="btn-well btn-compact"
                    onClick={() =>
                      void backend
                        .unarchiveRoom(r.id)
                        .then(() => toast(`${r.name} unarchived`))
                        .catch((e: Error) => toast.error(e.message))
                    }
                  >
                    Unarchive
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div className="sheet-foot">
        <Dialog.Close className="btn-well">Done</Dialog.Close>
      </div>
    </>
  );
}
