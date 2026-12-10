// Ownership: New room sheet — Name, Purpose (280 max, quiet counter near limit), member rows (Host on by default).
import { Dialog } from "@base-ui/react/dialog";
import {
  AGENT_HANDLES,
  MAX_ROOM_NAME_CHARS,
  MAX_ROOM_PURPOSE_CHARS,
  type RoomMemberHandle,
} from "@parley/core";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { uiActions, useUi } from "../../app/uiStore";
import { useBackend } from "../../data/RoomContext";
import { MemberPickerRows } from "./MemberPickerRows";

export const PURPOSE_COUNTER_THRESHOLD = 220;

export function canCreateRoom(name: string, purpose: string, members: readonly RoomMemberHandle[]): boolean {
  const cleanName = name.trim();
  const cleanPurpose = purpose.trim();
  if (cleanName.length === 0 || cleanName.length > MAX_ROOM_NAME_CHARS) return false;
  if (cleanPurpose.length > MAX_ROOM_PURPOSE_CHARS) return false;
  return AGENT_HANDLES.some((h) => members.includes(h));
}

export function NewRoomSheet() {
  const open = useUi((u) => u.newRoomOpen);
  return (
    <Dialog.Root open={open} onOpenChange={(o) => uiActions.setNewRoom(o)}>
      <Dialog.Portal>
        <Dialog.Backdrop className="sheet-scrim" />
        <Dialog.Popup className="sheet room-sheet">{open ? <NewRoomBody /> : null}</Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function NewRoomBody() {
  const backend = useBackend();
  const [name, setName] = useState("");
  const [purpose, setPurpose] = useState("");
  const [members, setMembers] = useState<RoomMemberHandle[]>(["host"]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setName("");
    setPurpose("");
    setMembers(["host"]);
    setBusy(false);
  }, []);

  const toggle = (handle: RoomMemberHandle) => {
    setMembers((prev) => (prev.includes(handle) ? prev.filter((m) => m !== handle) : [...prev, handle]));
  };

  const valid = canCreateRoom(name, purpose, members);
  const showCounter = purpose.length >= PURPOSE_COUNTER_THRESHOLD;

  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    try {
      await backend.createRoom({
        name: name.trim(),
        ...(purpose.trim() ? { purpose: purpose.trim() } : {}),
        members,
      });
      uiActions.openArtifact(null);
      uiActions.setNewRoom(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't create the room");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="sheet-form"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="sheet-in">
        <div className="sheet-head">
          <div className="sheet-head-text">
            <Dialog.Title className="sheet-title">New room</Dialog.Title>
            <Dialog.Description className="sheet-sub">Give it a name and pick who's in it.</Dialog.Description>
          </div>
        </div>
        <label className="field-block">
          <span className="field-label">Name</span>
          <input
            className="text-field"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Health"
            maxLength={MAX_ROOM_NAME_CHARS}
            autoFocus
          />
        </label>

        <div className="field-block">
          <div className="field-label-row">
            <label htmlFor="new-room-purpose" className="field-label">
              Purpose
            </label>
            {showCounter ? (
              <span className="field-counter" aria-live="polite">
                {purpose.length}/{MAX_ROOM_PURPOSE_CHARS}
              </span>
            ) : null}
          </div>
          <textarea
            id="new-room-purpose"
            className="text-field"
            rows={2}
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
            placeholder="Sleep, training, food. Keep it practical."
            maxLength={MAX_ROOM_PURPOSE_CHARS}
          />
          <p className="fine">Host and your agents see this.</p>
        </div>

        <div className="field-block">
          <span className="field-label">Members</span>
          <MemberPickerRows selected={members} onToggle={toggle} />
        </div>
      </div>
      <div className="sheet-foot">
        <button type="button" className="btn-well" onClick={() => uiActions.setNewRoom(false)}>
          Cancel
        </button>
        <button type="submit" className="btn-primary" disabled={!valid || busy}>
          Create room
        </button>
      </div>
    </form>
  );
}
