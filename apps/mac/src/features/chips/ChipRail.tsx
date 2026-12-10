// Ownership: the agent suggestion in the composer slot (web ruling) — one 32 px hairline capsule: the dot, the
// label, an X. At most one.
import { ALL_ARTIFACT_KINDS, buildPingLink, rankSuggestionChips, type AllArtifactKind, type ParticipantHandle, type RoomAsk, type SuggestionChip } from "@parley/core";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { useBackend, useRoom } from "../../data/RoomContext";
import { compareInFlight } from "../../data/live/hostActivity";
import { getRoomParticipants, type ArtifactKind, type RoomBackend } from "../../data/types";
import { applyMakeOutcome, roomKeyOf } from "../composer/makeCommand";
import { OFFLINE_SENTENCE } from "../../data/offline";
import { ASK_SEALED, type AskView } from "../../data/asks";
import { uiActions, useUi } from "../../app/uiStore";
import { openOrToast } from "../../platform/openLink";
import { Icon } from "../../ui/icons";
import { Dot } from "../../ui/Dot";
import { useSeats } from "../presence/usePresence";

const MAX_SUGGESTIONS = 1;

/** Only a Ping suggestion belongs to an agent; everything the app suggests carries the Host dot. */
function chipAuthor(chip: SuggestionChip): ParticipantHandle {
  return chip.action.type === "ping_agent" ? chip.action.handle : "host";
}

const KNOWN_KINDS = new Set<string>(ALL_ARTIFACT_KINDS);
function asCoreArtifactKind(kind: ArtifactKind): AllArtifactKind {
  return KNOWN_KINDS.has(kind) ? (kind as AllArtifactKind) : "office";
}

function sealedAsk(ask: AskView | undefined): boolean {
  return ask !== undefined && ASK_SEALED(ask);
}

/** The ask the chips talk about: the newest one without a comparison yet (never the first in object order). */
export function newestOpenAsk(asks: Record<string, RoomAsk>): RoomAsk | null {
  return Object.values(asks).filter((a) => !a.compareArtifactId).sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;
}

function runHostRequest(backend: RoomBackend, request: () => ReturnType<RoomBackend["compareAsk"]>): void {
  if (backend.getState().conn !== "online") {
    toast(OFFLINE_SENTENCE);
    return;
  }
  const roomKey = roomKeyOf(backend);
  void request()
    .then((outcome) => applyMakeOutcome(outcome, roomKey, roomKeyOf(backend)))
    .catch((e: Error) => toast.error(e.message));
}

export function runChip(chip: SuggestionChip, backend: RoomBackend): void {
  const a = chip.action;
  switch (a.type) {
    case "seed_prompt":
      uiActions.seedComposer(a.prompt.endsWith(" ") ? a.prompt : `${a.prompt} `);
      return;
    case "ask_everyone":
      uiActions.seedComposer("@everyone ");
      return;
    case "ping_agent":
      openOrToast(buildPingLink({ channel: "sms", handle: a.handle }).url);
      return;
    case "make_recipe":
      uiActions.seedComposer(`/make ${a.recipe.replace(/_/g, " ")} `);
      return;
    case "compare_ask": {
      // A blind ask still open is sealed: the server refuses to compare it (ASK_SEALED), so a stale chip does nothing.
      const ask = backend.getState().asks[a.askId];
      if (ask && ASK_SEALED(ask)) return;
      if (compareInFlight(backend.getState().messages, a.askId)) return;
      runHostRequest(backend, () => backend.compareAsk(a.askId));
      return;
    }
    case "refresh_today":
      if (backend.getState().currentRoomSlug !== "main") return;
      runHostRequest(backend, () => backend.refreshToday());
      return;
  }
}

/** Single suggestion line on the composer (never under messages; hidden when paused/offline/menu open). */
export function ComposerChips({ typing }: { typing: boolean }) {
  const backend = useBackend();
  const messages = useRoom((s) => s.messages);
  const allParticipants = useRoom((s) => s.participants);
  const currentRoomMembers = useRoom((s) => s.currentRoomMembers);
  const participants = useMemo(
    () => getRoomParticipants({ participants: allParticipants, currentRoomMembers }),
    [allParticipants, currentRoomMembers],
  );
  const artifacts = useRoom((s) => s.artifacts);
  const pins = useRoom((s) => s.pins);
  const asks = useRoom((s) => s.asks);
  const paused = useRoom((s) => s.roomPaused);
  const archived = useRoom((s) => s.currentRoomArchived);
  const offline = useRoom((s) => s.conn === "offline");
  const lastSeq = messages[messages.length - 1]?.seq ?? 0;
  const dismissedFor = useUi((u) => u.chipsDismissedForSeq);
  const ready = useRoom((s) => s.phase === "ready") && !archived;
  const [leaving, setLeaving] = useState(false);

  const chip = useMemo(() => {
    const activeAsk = newestOpenAsk(asks);
    const ranked = rankSuggestionChips({
      messages,
      participants: participants.map((p) => ({ handle: p.handle, kind: p.kind, displayName: p.displayName, accent: "", mode: p.mode, paused: p.paused })),
      artifacts: Object.values(artifacts).map((a) => ({ ...a, kind: asCoreArtifactKind(a.kind), roomId: "room", filedBy: a.filedBy, slug: a.slug })),
      pins: pins.map((id, order) => ({ artifactId: id, order })),
      activeAsk,
      roomPaused: paused,
      offline,
      nowTs: Date.now(),
      maxChips: MAX_SUGGESTIONS + 1,
    });
    // Never "Compare answers" on a blind ask still open: its answers are sealed and the server would refuse (ASK_SEALED).
    return ranked.filter((c) => !(c.action.type === "compare_ask" && sealedAsk(asks[c.action.askId])))[0] ?? null;
  }, [messages, participants, artifacts, pins, asks, paused, offline]);

  // DESIGN-QA M-B 9: no capsule in an empty room (its empty state already has its one action) or while no agent in it has a key.
  const seats = useSeats("room");
  const anyAgentIn = messages.length > 0 && seats.some((seat) => seat.handle !== "host" && seat.keyState === "filled");
  const comparing = chip?.action.type === "compare_ask" && compareInFlight(messages, chip.action.askId);
  if (!ready || !chip || !anyAgentIn || (dismissedFor === lastSeq && lastSeq > 0)) return null;

  return (
    <div className="chip-rail" role="group" aria-label="Suggested next actions" data-dim={typing ? "true" : "false"} data-dismissing={leaving}>
      <button type="button" className="suggestion-chip" disabled={comparing} onClick={() => runChip(chip, backend)}>
        <Dot handle={chipAuthor(chip)} />
        <span className="suggestion-chip-label">{chip.label}</span>
      </button>
      <button
        type="button"
        className="chip-dismiss"
        aria-label="Dismiss suggestions"
        onClick={() => {
          setLeaving(true);
          setTimeout(() => uiActions.dismissChip([], lastSeq), 140);
        }}
      >
        <Icon name="x" size={14} />
      </button>
    </div>
  );
}
