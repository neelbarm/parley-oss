// Ownership: Asking Host (or the agent Maker) for something from the room — a chip's Make, "Compare answers". One owner
// for the rules around it: nothing is requested offline (a queued request would run hours later), one Compare per Ask at
// a time, and an agent Maker's draft goes into the composer of the room that asked, never into another room's, and
// never over words the owner has typed since.
import { useCallback, useRef, useState, type RefObject } from "react";
import type { ComposerHandle } from "../components/composer/Composer";
import { useUi } from "../components/ui/UiProvider";
import { useRoom } from "../data/RoomContext";
import { useRoomsMaybe } from "../data/RoomsContext";
import { draftKeyOf, OFFLINE_TRY_AGAIN } from "../data/rooms";
import type { MakeOutcome, MakeRequest } from "../data/types";

export function useHostRequests(composer: RefObject<ComposerHandle | null>) {
  const ui = useUi();
  const { state, actions } = useRoom();
  const rooms = useRoomsMaybe();
  const offline = state.connection !== "online";
  const startKey = draftKeyOf(state);
  const inFlight = useRef(new Set<string>());
  const [comparing, setComparing] = useState<ReadonlySet<string>>(() => new Set());

  // The room that asked, not the room the owner is in when the answer comes back.
  const deliver = useCallback(
    (key: string, o: MakeOutcome) => {
      if (o.mode !== "agent_required") return;
      const here = composer.current !== null && (!rooms || rooms.actions.currentKey() === key);
      if (here) composer.current?.seedDraft(o);
      else {
        rooms?.actions.appendDraft(key, o.draftText, { topic: o.topic, target: o.target });
        ui.toast(`${o.displayName} makes this one. The message is waiting in that room's composer.`);
      }
    },
    [composer, rooms, ui],
  );
  const fail = useCallback((e: unknown) => ui.toast(e instanceof Error ? e.message : "Couldn't do that. Try again."), [ui]);

  const make = useCallback(
    (req: MakeRequest) => {
      if (offline) return void ui.toast(OFFLINE_TRY_AGAIN);
      const key = startKey;
      void actions.make(req).then((o) => deliver(key, o), fail);
    },
    [actions, deliver, fail, offline, startKey, ui],
  );

  const compare = useCallback(
    (askId: string) => {
      // Set synchronously: a second tap in the same frame sees it before any render.
      if (inFlight.current.has(askId)) return;
      if (offline) return void ui.toast(OFFLINE_TRY_AGAIN);
      const key = startKey;
      inFlight.current.add(askId);
      setComparing(new Set(inFlight.current));
      void actions
        .compareAsk(askId)
        .then((o) => deliver(key, o), fail)
        .finally(() => {
          inFlight.current.delete(askId);
          setComparing(new Set(inFlight.current));
        });
    },
    [actions, deliver, fail, offline, startKey, ui],
  );

  return { make, compare, comparing };
}
