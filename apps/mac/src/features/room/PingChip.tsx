// Ownership: Ping row in the thread — the agent's dot and the sentence at the text indent, the fixed line as a quote (a 2 px rule,
// ink 2), then text buttons Open and Paste a reply. Never sends by itself.
import { PARTICIPANT_DEFAULTS, type AgentHandle } from "@parley/core";
import { useState } from "react";
import { uiActions } from "../../app/uiStore";
import { Dot } from "../../ui/Dot";
import { useBackend } from "../../data/RoomContext";
import { roomKeyOf } from "../composer/makeCommand";
import { openPing, pingTarget } from "./pingOpen";

/** The clipboard is read only here, after the owner's tap; the text is shown for confirmation before anything posts. */
export async function startPasteReply(handle: AgentHandle, askId: string | null, roomKey: string): Promise<void> {
  let text: string;
  try {
    text = (await navigator.clipboard?.readText()) ?? "";
  } catch {
    text = ""; // permission refused or nothing readable: the sheet opens empty for a manual paste
  }
  uiActions.openPasteReply(handle, askId, text, roomKey);
}

export function PingChip({ handle, askId = null }: { handle: AgentHandle; askId?: string | null }) {
  const backend = useBackend();
  const [opened, setOpened] = useState(false);
  const [done, setDone] = useState(false);
  const target = pingTarget(handle);
  const name = PARTICIPANT_DEFAULTS[handle].displayName;
  if (done) return null;

  const open = () => {
    openPing(handle);
    setOpened(true);
  };

  return (
    <div className="row row-ping" data-ping-handle={handle}>
      <div className="ping-block">
        <p className="ping-prompt">
          <Dot handle={handle} small />
          <span>{name} isn't in the room. Ping it in {target.targetApp}?</span>
        </p>
        <p className="ping-quote">{target.fixedText}</p>
        <div className="ping-actions">
          <button type="button" className="link-btn" onClick={open}>
            {target.openLabel}
          </button>
          <button type="button" className="link-btn" onClick={() => void startPasteReply(handle, askId, roomKeyOf(backend))}>
            Paste a reply
          </button>
          {opened ? (
            <button type="button" className="link-btn quiet" onClick={() => setDone(true)}>
              Done
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
