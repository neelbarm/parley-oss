// Ownership: "Paste a reply" for a ping-only agent — the clipboard is read only after the owner taps, the text is shown for
// confirmation, and only then posted as that agent (the backend labels it "pasted by you").
import { inspectUntrustedText, MAX_MESSAGE_CHARS, PARTICIPANT_DEFAULTS, type AgentHandle } from "@parley/core";
import * as Clipboard from "expo-clipboard";
import { useCallback } from "react";
import { useUi } from "../components/ui/UiProvider";
import { useRoom } from "../data/RoomContext";
import { haptics } from "../lib/haptics";

export const PASTE_PREVIEW_CHARS = 600;

export const possessive = (name: string) => (name.endsWith("s") ? `${name}'` : `${name}'s`);

/** Same flow for an agent chosen at tap time (the + menu's "Paste Dots' reply…"; the live room has no roll-call card). */
export function usePasteReplyFor(): (handle: AgentHandle, askId?: string) => Promise<void> {
  const ui = useUi();
  const { actions } = useRoom();
  return useCallback(async (handle: AgentHandle, askId?: string) => {
    const name = PARTICIPANT_DEFAULTS[handle].displayName;
    // What the owner confirms is exactly what is posted: control and bidi characters are removed before either.
    const seen = inspectUntrustedText(
      await Clipboard.getStringAsync().then(
        (v) => v,
        () => "",
      ),
    );
    const text = seen.displayPlainText.trim();
    if (!text) {
      ui.toast(`Copy ${possessive(name)} reply first, then tap Paste a reply.`);
      return;
    }
    if (text.length > MAX_MESSAGE_CHARS) {
      ui.toast("That reply is too long to post. Trim it and try again.");
      return;
    }
    const ok = await ui.confirm({
      title: `Post this as ${possessive(name)} reply?`,
      message: seen.hasControlChars ? "It will show as pasted by you. Hidden characters were removed from it." : "It will show as pasted by you.",
      detail: text.length > PASTE_PREVIEW_CHARS ? `${text.slice(0, PASTE_PREVIEW_CHARS)}…` : text,
      confirmLabel: "Post reply",
    });
    if (!ok) return;
    // From a roll-call, the reply answers that Ask (not whichever open Ask is newest).
    const posted = await actions.postAsAgent(handle, text, askId ? { askId } : undefined);
    if (posted) haptics.success();
    ui.toast(posted ? "Posted, shown as pasted by you." : "Couldn't post it. Check the connection and try again.");
  }, [actions, ui]);
}

export function usePasteReply(handle: AgentHandle, askId?: string): () => Promise<void> {
  const paste = usePasteReplyFor();
  return useCallback(() => paste(handle, askId), [paste, handle, askId]);
}
