// Ownership: the New map / board / list sheet — a name, the room it goes in, one primary. With a seed (a map started from
// messages) the lines become the first thoughts on the speaker's paper, placed by the owner (`via: "owner"`), and the first message is the
// origin. Creation is one act with one `clientId` for the life of the sheet: Return plus a click, or a retry, is one object.
import { Dialog } from "@base-ui/react/dialog";
import { generateClientId, type LiveOp } from "@parley/core";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { uiActions, useUi, type UiState } from "../../app/uiStore";
import { useRoom } from "../../data/RoomContext";
import { PickMenu } from "../../ui/PickMenu";
import { Icon } from "../../ui/icons";
import { IconButton } from "../../ui/controls";
import { useKindsEnabled, useObjectsPort } from "./useLiveObject";
import { KIND_TITLE, cleanTyped, plain } from "./liveModel";
import { rememberMade } from "./openKind";

const KIND_LINE = {
  map: "A map you and your agents build together. Agents add thoughts under yours; what they add arrives marked new.",
  board: "Named columns of cards that you and your agents fill together. Columns are yours alone.",
  list: "Rows with boxes, in sections if you like. Agents can add rows and tick their own.",
} as const;

export function NewLiveSheet() {
  const seed = useUi((u) => u.newLive);
  const on = useKindsEnabled();
  const open = seed !== null && on;
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && uiActions.closeNewLive()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="sheet-scrim" />
        <Dialog.Popup className="sheet live-sheet">{open && seed ? <Body key={seed.nonce} seed={seed} /> : null}</Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Body({ seed }: { seed: NonNullable<UiState["newLive"]> }) {
  const port = useObjectsPort();
  const rooms = useRoom((s) => s.rooms);
  const current = useRoom((s) => s.currentRoomId);
  const [title, setTitle] = useState(seed.title);
  const [roomId, setRoomId] = useState<string>(seed.roomId ?? current ?? rooms[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clientId = useRef(generateClientId());
  const flight = useRef(false);
  const name = KIND_TITLE[seed.kind].toLowerCase();
  const clean = cleanTyped(title);
  // A map started from messages has to live in the room those messages are in: the origin must be in the target room.
  const locked = seed.originMessageId !== null;
  const valid = clean.length > 0 && clean.length <= 120;

  const submit = async () => {
    if (!valid || !port || flight.current) return;
    flight.current = true;
    setBusy(true);
    setError(null);
    try {
      const ops: LiveOp[] | undefined =
        seed.seed && seed.seed.length > 0
          ? seed.seed.map((l, i) => ({ op: "add", temp_id: `s${i + 1}`, parent_id: null, text: cleanTyped(l.text), author: l.author as never }))
          : undefined;
      const out = await port.create({
        ...(roomId ? { roomId } : {}),
        kind: seed.kind,
        title: clean,
        ...(ops ? { ops } : {}),
        ...(seed.originMessageId ? { originMessageId: seed.originMessageId } : {}),
        clientId: clientId.current,
      });
      rememberMade(out.artifactId);
      uiActions.closeNewLive();
      uiActions.clearPickedMessages();
      uiActions.openArtifact(out.artifactId);
      // The object is made even when some of its first thoughts were refused: say which, so none go missing quietly.
      const refused = out.results.filter((r) => r.route === "refused");
      if (ops && refused.length > 0) {
        const why = refused.find((r) => r.reason)?.reason;
        toast(`${refused.length} of ${ops.length} ${ops.length === 1 ? "message" : "messages"} couldn't be added${why ? `: ${plain(why)}` : ""}.`);
      }
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "That didn't work. Try again.");
    } finally {
      flight.current = false;
      setBusy(false);
    }
  };

  return (
    <form
      className="live-sheet-body"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="sheet-head">
        <div className="sheet-head-text">
          <Dialog.Title className="sheet-title">New {name}</Dialog.Title>
          <Dialog.Description className="sheet-sub">{KIND_LINE[seed.kind]}</Dialog.Description>
        </div>
        <Dialog.Close render={<IconButton icon="x" label="Close" />} />
      </div>
      <label className="live-field">
        <span className="live-field-label">Name</span>
        <input
          className="text-field"
          autoFocus
          value={title}
          maxLength={120}
          placeholder={seed.kind === "map" ? "Kyoto, five days" : seed.kind === "board" ? "Flat move" : "This week"}
          onChange={(e) => setTitle(e.target.value)}
          aria-label="Name"
        />
      </label>
      {rooms.length > 1 ? (
        <div className="live-field">
          <span className="live-field-label">In</span>
          {locked ? (
            <span className="live-room-fixed" data-testid="room-locked">
              {rooms.find((r) => r.id === roomId)?.name ?? "This room"}
            </span>
          ) : (
            <PickMenu value={roomId} options={rooms.map((r) => ({ value: r.id, label: r.name }))} onChange={setRoomId} label="Room" />
          )}
        </div>
      ) : null}
      {seed.seed && seed.seed.length > 0 ? (
        <ul className="live-seed" aria-label="First thoughts">
          {seed.seed.slice(0, 6).map((l, i) => (
            <li key={i}>{plain(l.text)}</li>
          ))}
          {seed.seed.length > 6 ? <li className="live-seed-more">and {seed.seed.length - 6} more</li> : null}
        </ul>
      ) : null}
      {error ? (
        <p className="field-error" role="alert">
          <Icon name="alert-circle" size={14} /> {error}
        </p>
      ) : null}
      <div className="sheet-foot">
        <Dialog.Close className="btn-well">Cancel</Dialog.Close>
        <button type="submit" className="btn-primary" disabled={!valid || busy}>
          Make the {name}
        </button>
      </div>
    </form>
  );
}
