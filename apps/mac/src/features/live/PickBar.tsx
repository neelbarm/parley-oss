// Ownership: "Start a map from these" — ⌘-click picks messages in the thread (a quiet tint, nothing sent); the bar says how many and
// starts a map from them: each message's first words become a thought on the speaker's paper, placed by the owner (`via: "owner"`).
// The thread's text is agent text and goes in plain, cut at a word to the map's 80 characters.
import { LIVE_CAPS } from "@parley/core";
import { useEffect } from "react";
import { uiActions, useUi } from "../../app/uiStore";
import { useRoom } from "../../data/RoomContext";
import { cleanTyped, cutUnits, plain } from "./liveModel";
import { useKindsEnabled } from "./useLiveObject";

/** The first words of a message, plain, cut at a word to `max` characters. */
export function seedText(text: string, max: number = LIVE_CAPS.map.textChars): string {
  // Hidden characters go (the server refuses them); the count is the server's (UTF-16 units) and a character is never split.
  const t = cleanTyped(plain(text));
  if (t.length <= max) return t;
  const cut = cutUnits(t, max - 1);
  const at = cut.lastIndexOf(" ");
  return `${(at > 20 ? cut.slice(0, at) : cut).trimEnd()}…`;
}

export function PickBar() {
  const picked = useUi((u) => u.pickedMessages);
  const messages = useRoom((s) => s.messages);
  const on = useKindsEnabled();
  const current = useRoom((s) => s.currentRoomId);
  // Picked rows carry a quiet tint; the list is virtual, so the mark is set on whichever rows are drawn now.
  useEffect(() => {
    const mark = () => {
      document.querySelectorAll<HTMLElement>("[data-message-id]").forEach((el) => {
        if (picked.includes(el.dataset.messageId ?? "")) el.setAttribute("data-picked", "");
        else el.removeAttribute("data-picked");
      });
    };
    mark();
    const mo = new MutationObserver(mark);
    const host = document.querySelector(".thread-wrap");
    if (host && picked.length > 0) mo.observe(host, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, [picked]);
  if (!on || picked.length === 0) return null;
  const chosen = messages.filter((m) => picked.includes(m.id) && m.text.trim().length > 0);
  if (chosen.length === 0) return null;
  const start = () => {
    uiActions.openNewLive("map", {
      seed: chosen.map((m) => ({ text: seedText(m.text), author: m.author })),
      originMessageId: chosen[0]!.id,
      roomId: current,
      title: seedText(chosen[0]!.text, 40),
    });
  };
  return (
    <div className="pick-bar" role="region" aria-label="Picked messages" data-testid="pick-bar">
      <span>{chosen.length === 1 ? "1 message picked" : `${chosen.length} messages picked`}</span>
      <button type="button" className="btn-primary btn-compact" onClick={start}>
        Start a map from {chosen.length === 1 ? "this" : "these"}
      </button>
      <button type="button" className="link-btn quiet" onClick={() => uiActions.clearPickedMessages()}>
        Clear
      </button>
    </div>
  );
}

/** ⌘-click (Ctrl-click) on a message row toggles it, while maps are on. Returns true when it took the click. */
export function togglePick(e: { metaKey: boolean; ctrlKey: boolean; target: EventTarget | null; preventDefault: () => void }, on: boolean): boolean {
  if (!on || !(e.metaKey || e.ctrlKey)) return false;
  const row = (e.target as HTMLElement | null)?.closest<HTMLElement>("[data-message-id]");
  const id = row?.dataset.messageId;
  if (!id) return false;
  e.preventDefault();
  uiActions.togglePickedMessage(id);
  return true;
}
