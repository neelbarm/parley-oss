// Ownership: Room settings sheet (opened from the room's name) — rename, purpose, members, room rules,
// Pause this room, and Archive last in danger ink behind a confirm (absent for Main).
import { Dialog } from "@base-ui/react/dialog";
import { MAX_ROOM_NAME_CHARS, MAX_ROOM_PURPOSE_CHARS, type RoomMemberHandle } from "@parley/core";
import { useState } from "react";
import { toast } from "sonner";
import { uiActions, useUi } from "../../app/uiStore";
import { useBackend, useRoom } from "../../data/RoomContext";
import { useConfirm } from "../../ui/ConfirmDialog";
import { Switch } from "../../ui/controls";
import { Group, Row } from "../settings/rows";
import { rememberLedger } from "../live/openKind";
import { RoomRules } from "../presence/RoomRules";
import { MemberPickerRows } from "./MemberPickerRows";
import { PURPOSE_COUNTER_THRESHOLD, canCreateRoom } from "./NewRoomSheet";

export function RoomSettingsSheet() {
  const open = useUi((u) => u.roomSettingsOpen);
  const roomId = useRoom((s) => s.currentRoomId);
  return (
    <Dialog.Root open={open} onOpenChange={(o) => uiActions.setRoomSettings(o)}>
      <Dialog.Portal>
        <Dialog.Backdrop className="sheet-scrim" />
        <Dialog.Popup className="sheet room-sheet room-settings">{open ? <RoomSettingsBody key={roomId ?? "none"} /> : null}</Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function sameMembers(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const setB = new Set(b);
  return a.every((x) => setB.has(x));
}

function RoomSettingsBody() {
  const backend = useBackend();
  const roomId = useRoom((s) => s.currentRoomId);
  const roomSlug = useRoom((s) => s.currentRoomSlug);
  const roomName = useRoom((s) => s.roomName);
  const roomPurpose = useRoom((s) => s.currentRoomPurpose);
  const roomMembers = useRoom((s) => s.currentRoomMembers);
  const roomPaused = useRoom((s) => s.roomPaused);
  const roomArchived = useRoom((s) => s.currentRoomArchived);
  const ledgerId = useRoom((s) => s.rooms.find((r) => r.id === s.currentRoomId)?.ledgerArtifactId ?? null);

  const [name, setName] = useState(roomName);
  const [purpose, setPurpose] = useState(roomPurpose ?? "");
  const [members, setMembers] = useState<RoomMemberHandle[]>(roomMembers);
  const [busy, setBusy] = useState(false);
  const { ask, node: confirmNode } = useConfirm();

  const isMain = roomSlug === "main";
  const cleanName = name.trim();
  const cleanPurpose = purpose.trim();
  const dirty =
    cleanName !== roomName ||
    cleanPurpose !== (roomPurpose ?? "") ||
    !sameMembers(members, roomMembers);
  const valid = canCreateRoom(name, purpose, members);
  const showCounter = purpose.length >= PURPOSE_COUNTER_THRESHOLD;

  const toggle = (handle: RoomMemberHandle) => {
    setMembers((prev) => (prev.includes(handle) ? prev.filter((m) => m !== handle) : [...prev, handle]));
  };

  const save = async () => {
    if (!roomId || !dirty || !valid || busy || roomArchived) return;
    setBusy(true);
    try {
      await backend.updateRoom(roomId, {
        name: cleanName,
        purpose: cleanPurpose.length > 0 ? cleanPurpose : null,
        members,
      });
      toast("Room updated");
      uiActions.setRoomSettings(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't update the room");
    } finally {
      setBusy(false);
    }
  };

  const openLedger = (id: string) => {
    rememberLedger(id);
    uiActions.setRoomSettings(false);
    uiActions.openArtifact(id);
  };
  const startLedger = () => {
    if (!roomId || !backend.objects || busy) return;
    setBusy(true);
    backend.objects
      .setLedger(roomId, true)
      .then((out) => {
        toast("Ledger started");
        if (out.artifactId) openLedger(out.artifactId);
      })
      .catch((e: Error) => toast.error(e.message || "Couldn't start the ledger"))
      .finally(() => setBusy(false));
  };

  const confirmArchive = () => {
    if (!roomId || isMain) return;
    ask({
      title: `Archive ${roomName}?`,
      description: "This room moves to Archived as read-only. You can unarchive it anytime.",
      confirmLabel: "Archive",
      success: `${roomName} archived`,
      failure: "Couldn't archive the room.",
      run: async () => {
        await backend.archiveRoom(roomId);
        uiActions.openArtifact(null);
        uiActions.setRoomSettings(false);
      },
    });
  };

  return (
    <>
      <div className="sheet-in">
        <div className="sheet-head">
          <Dialog.Title className="sheet-title">{roomName}</Dialog.Title>
        </div>
        <label className="field-block">
          <span className="field-label">Name</span>
          <input
            className="text-field"
            value={name}
            disabled={roomArchived}
            onChange={(e) => setName(e.target.value)}
            maxLength={MAX_ROOM_NAME_CHARS}
          />
        </label>

        <div className="field-block">
          <div className="field-label-row">
            <label htmlFor="room-settings-purpose" className="field-label">
              Purpose
            </label>
            {showCounter ? (
              <span className="field-counter" aria-live="polite">
                {purpose.length}/{MAX_ROOM_PURPOSE_CHARS}
              </span>
            ) : null}
          </div>
          <textarea
            id="room-settings-purpose"
            className="text-field"
            rows={2}
            value={purpose}
            disabled={roomArchived}
            onChange={(e) => setPurpose(e.target.value)}
            placeholder="Optional — what this room is for."
            maxLength={MAX_ROOM_PURPOSE_CHARS}
          />
          <p className="fine">Host and your agents see this.</p>
        </div>

        <div className="field-block">
          <span className="field-label">Members</span>
          <MemberPickerRows selected={members} onToggle={toggle} disabled={roomArchived} />
        </div>

        {roomId ? <RoomRules roomId={roomId} /> : null}

        {roomArchived ? (
          <Group>
            <Row label="Archived" detail="This room is read-only until you unarchive it.">
              <button
                type="button"
                className="btn-well btn-compact"
                onClick={() => {
                  if (!roomId) return;
                  void backend
                    .unarchiveRoom(roomId)
                    .then(() => {
                      toast(`${roomName} unarchived`);
                      uiActions.setRoomSettings(false);
                    })
                    .catch((e: Error) => toast.error(e.message));
                }}
              >
                Unarchive
              </button>
            </Row>
          </Group>
        ) : (
          <>
          {backend.objects ? (
            <Group label="Ledger">
              <Row
                label="Room ledger"
                detail={ledgerId ? "What this room has agreed: purpose, decisions, who is doing what. Agents can propose rows; nothing of theirs is kept until you accept it." : "Not started. A ledger is a short list of what this room has agreed. Agents can propose rows, and you decide."}
              >
                {ledgerId ? (
                  <button type="button" className="btn-well btn-compact" onClick={() => openLedger(ledgerId)}>
                    Open ledger
                  </button>
                ) : (
                  <button type="button" className="btn-well btn-compact" disabled={busy || !roomId} onClick={startLedger}>
                    Start the ledger
                  </button>
                )}
              </Row>
            </Group>
          ) : null}
          <Group label="This room">
            <Row label="Pause this room" detail="Agents can read but won't reply until you resume.">
              <Switch
                checked={roomPaused}
                label="Pause this room"
                onChange={(v) => void backend.setRoomPaused(v).catch((e: Error) => toast.error(e.message))}
              />
            </Row>
            {!isMain ? (
              <Row label="Archive room" detail={`Moves ${roomName} to Archived. Messages stay readable.`} danger>
                <button type="button" className="btn-well btn-compact is-danger" onClick={confirmArchive}>
                  Archive
                </button>
              </Row>
            ) : null}
          </Group>
          </>
        )}
      </div>

      <div className="sheet-foot">
        <button type="button" className="btn-well" onClick={() => uiActions.setRoomSettings(false)}>
          Close
        </button>
        {!roomArchived ? (
          <button
            type="button"
            className="btn-primary"
            disabled={!dirty || !valid || busy || !roomId}
            onClick={() => void save()}
          >
            Save
          </button>
        ) : null}
      </div>
      {confirmNode}
    </>
  );
}
