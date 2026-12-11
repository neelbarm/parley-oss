// Ownership: Ask everyone roll-call (DESIGN-V4 §9.12) and Ping (§9.10) in v6: one line under the question, the agents'
// dots (pulsing while thinking, solid once answered) and "2 of 4 answered" in `caption` with tabular figures. At 2 of 4 "Compare
// answers" appears as a text button. Ping-only agents get one sentence with their dot, the exact line you would send, and text
// buttons. It never sends by itself. QUIET: once an asked agent has not answered 15 minutes after the ask, one line says so, with Ping where
// Ping reaches it and, on a plain ask, Close without it.
import { askQuietPingReaches, buildAskRollCallViewModel, COPY, PARTICIPANT_DEFAULTS, type AgentHandle, type AskRollCallCell, type ParticipantMode } from "@parley/core";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { useRoom } from "../../data/RoomContext";
import type { AskView } from "../../data/types";
import { BlindAskCard, useAskDetail, VerdictAsk, VerdictCard, verdictTarget } from "./BlindAskCard";
import { QuietLine, useQuietClock } from "./QuietLine";
import { nameList } from "../../room/councilWords";
import { OFFLINE_TRY_AGAIN } from "../../data/rooms";
import { haptics } from "../../lib/haptics";
import { openPing } from "../../lib/ping";
import { possessive, usePasteReply } from "../../room/usePasteReply";
import { useTheme } from "../../theme/ThemeProvider";
import { hueFor, space } from "../../theme/theme";
import type { LightState } from "../../room/agentStatus";
import { Dot } from "../ui/Dot";
import { Button, TextButton } from "../ui/Buttons";
import { Enter } from "../ui/Enter";
import { Txt } from "../ui/Txt";
import { Avatar } from "../ui/Avatar";

/** Only an agent that cannot hear the room gets the ping-only ring; a connected agent that has not answered is simply waiting. */
export function lightFor(cell: AskRollCallCell, mode: ParticipantMode | undefined): LightState {
  if (cell.status === "answered") return "connected";
  if (cell.status === "thinking") return "thinking";
  return mode && mode !== "connected" ? "ping" : "waiting";
}

/** What VoiceOver says for one agent in the roll call (no message numbers; a connected agent is waiting, not "pending a ping"). */
export function cellLabel(cell: AskRollCallCell, mode: ParticipantMode | undefined): string {
  if (cell.status === "answered") return `${cell.displayName}: answered`;
  if (cell.status === "thinking") return `${cell.displayName}: thinking`;
  return `${cell.displayName}: ${mode && mode !== "connected" ? "waiting for a ping" : "waiting for its answer"}`;
}

function CellSeat({ cell, mode }: { cell: AskRollCallCell; mode: ParticipantMode | undefined }) {
  const t = useTheme();
  const prev = useRef(cell.status);
  useEffect(() => {
    if (cell.status === "answered" && prev.current !== "answered") haptics.selection();
    prev.current = cell.status;
  }, [cell.status]);
  const light = lightFor(cell, mode);
  const shape = light === "thinking" ? "pulse" : light === "connected" ? "solid" : light === "ping" ? "ring" : "dim";
  return (
    <View accessible accessibilityLabel={cellLabel(cell, mode)}>
      <Dot color={hueFor(t, cell.handle)} shape={shape} />
    </View>
  );
}

/** Ping for one agent that is not in the room (§9.10). */
export function PingLine({ handle, askId }: { handle: AgentHandle; askId?: string }) {
  const [phase, setPhase] = useState<"pending" | "opened" | "done">("pending");
  const name = PARTICIPANT_DEFAULTS[handle].displayName;
  const pasteReply = usePasteReply(handle, askId);
  if (phase === "done") {
    return (
      <Enter kind="fade" style={{ gap: 6 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Avatar handle={handle} />
          <Txt variant="callout" tone="ink2" style={{ flex: 1 }}>{`You pinged ${name}. Paste its reply here when it answers.`}</Txt>
        </View>
        <View style={{ paddingLeft: space.textIndent }}>
          <TextButton label="Paste a reply" accessibilityLabel={`Paste ${possessive(name)} reply`} onPress={() => void pasteReply()} />
        </View>
      </Enter>
    );
  }
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Avatar handle={handle} />
        <Txt variant="callout" tone="ink2" style={{ flex: 1 }}>
          {phase === "opened" ? "Messages is open. Tap Done once you've sent it." : `${name} isn't in the room. Send it a ping from Messages?`}
        </Txt>
      </View>
      <Txt variant="callout" tone="ink1" style={{ paddingLeft: space.textIndent }} accessibilityLabel={`The message: ${COPY.ping.fixedText}`}>
        {COPY.ping.fixedText}
      </Txt>
      <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 8, rowGap: 16, paddingLeft: space.textIndent, marginTop: 4 }}>
        {phase === "opened" ? (
          <Button small label="Done" accessibilityLabel="Done, I sent it" onPress={() => setPhase("done")} />
        ) : (
          <Button small label="Open Messages" accessibilityLabel={`Ping ${name} via Messages`} onPress={() => void openPing(handle).then((ok) => ok && setPhase("opened"))} />
        )}
        <Button small label="Paste a reply" accessibilityLabel={`Paste ${possessive(name)} reply`} onPress={() => void pasteReply()} />
      </View>
    </View>
  );
}

/**
 * QUIET: the quiet agents that get Ping in the quiet line. Ping must land where the agent lives (core `askQuietPingReaches`: Instinct in
 * Messages), the agent is not paused, and the card has no Ping line for it already (an agent not connected keeps its own `PingLine`).
 */
export function quietPingsOf(quiet: readonly { handle: AgentHandle }[], agents: readonly { handle: string; mode: ParticipantMode; paused?: boolean }[]): AgentHandle[] {
  return quiet
    .map((q) => q.handle)
    .filter((h) => {
      const agent = agents.find((a) => a.handle === h);
      return askQuietPingReaches(h) && agent?.mode === "connected" && !agent.paused;
    });
}

export function RollCallCard({ ask, onCompare, comparing = false }: { ask: AskView; onCompare?: (askId: string) => void; comparing?: boolean }) {
  if (ask.blind) return <BlindAskCard ask={ask} {...(onCompare ? { onCompare } : {})} comparing={comparing} />;
  return <PlainRollCall ask={ask} {...(onCompare ? { onCompare } : {})} comparing={comparing} />;
}

function PlainRollCall({ ask, onCompare, comparing = false }: { ask: AskView; onCompare?: (askId: string) => void; comparing?: boolean }) {
  const { state, actions } = useRoom();
  // The verdict (ARCH 6.6) is Ask everyone's, not only a blind ask's: B12 takes it on a plain ask once two answers are in. `asks.get` is
  // followed only once the owner asked for it (the waiting and expired states, and the card's positions).
  const verdictAsked = ask.chair != null || ask.verdictArtifactId != null;
  const detail = useAskDetail(ask.id, verdictAsked);
  const [closing, setClosing] = useState(false);
  const [closeError, setCloseError] = useState<string | null>(null);
  const closed = ask.closedAt != null;
  // QUIET: the clock ticks (every 30 s) only while the ask is open and a seat is still out.
  const now = useQuietClock(!closed && ask.targets.some((h) => !ask.answers[h]) ? ask.createdAt : null);
  const thinking = state.live.map((l) => l.author).filter((a): a is AgentHandle => a !== "owner" && a !== "host");
  const vm = buildAskRollCallViewModel({ ask, messages: state.messages, thinkingAgents: thinking, now });
  // A closed ask takes no answers, so it offers no Ping.
  const pingAgents = closed
    ? []
    : vm.cells.filter((c) => c.status === "pending_ping" && state.agents.find((a) => a.handle === c.handle)?.mode !== "connected");
  const quietPings = quietPingsOf(vm.quiet, state.agents);
  const offline = state.connection !== "online";
  const doClose = async () => {
    if (closing || offline) return;
    setClosing(true);
    setCloseError(null);
    haptics.light();
    try {
      await actions.closeAsk(ask.id);
    } catch (e) {
      setCloseError(e instanceof Error ? e.message : "Couldn't do that. Try again.");
    } finally {
      setClosing(false);
    }
  };
  const done = vm.answeredCount === vm.cells.length;
  // Answered and compared, the card steps aside, unless the owner asked for the verdict: then it stays to carry it.
  if (done && vm.compareArtifactId && !verdictAsked) return null;
  const offerVerdict = vm.answeredCount >= 2 && !ask.verdictArtifactId;
  const total = vm.cells.length;
  // One Compare per Ask: hidden while Host is already comparing it (a live row) or the tap is still being answered.
  const busyComparing = comparing || state.live.some((l) => l.topic === `compare:${ask.id}`);
  return (
    <View style={{ marginTop: 8, paddingLeft: space.textIndent, gap: 10 }} accessibilityLabel={`Ask everyone, ${vm.answeredCount} of ${total} answered`}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <View style={{ flexDirection: "row", gap: 6 }}>
          {vm.cells.map((c) => (
            <CellSeat key={c.handle} cell={c} mode={state.agents.find((a) => a.handle === c.handle)?.mode} />
          ))}
        </View>
        <Txt variant="caption" tone="ink3" tabularNums accessibilityLabel={`${vm.answeredCount} of ${total} answered`}>
          {`${vm.answeredCount} of ${total} answered`}
        </Txt>
      </View>
      {vm.canCompare && state.supports.make && !busyComparing ? (
        <Enter kind="fade" style={{ alignSelf: "flex-start", gap: 4 }}>
          <TextButton
            label="Compare answers"
            disabled={offline}
            onPress={() => {
              if (offline) return;
              haptics.light();
              if (onCompare) onCompare(ask.id);
              else actions.runChip({ id: `ask:compare:${ask.id}`, label: "Compare answers", chipType: "action", icon: "git-compare", score: 100, action: { type: "compare_ask", askId: ask.id } });
            }}
          />
          {offline ? (
            <Txt variant="caption" tone="ink3">
              {OFFLINE_TRY_AGAIN}
            </Txt>
          ) : null}
        </Enter>
      ) : null}
      {/* With no answer in yet there is nothing to go on with, so the line offers Ping only. */}
      <QuietLine quiet={vm.quiet} pings={quietPings} offline={offline} closing={closing} {...(vm.answeredCount > 0 ? { onClose: () => void doClose() } : {})} />
      {closeError ? (
        <Txt variant="callout" tone="ink2" accessibilityRole="alert">
          {closeError}
        </Txt>
      ) : null}
      {closed && (ask.absent ?? []).length > 0 ? (
        <Txt variant="caption" tone="ink3">
          {`Closed without ${nameList(ask.absent ?? [])}.`}
        </Txt>
      ) : null}
      {pingAgents.map((c) => (
        <View key={c.handle} style={{ marginLeft: -space.textIndent }}>
          <PingLine handle={c.handle} askId={ask.id} />
        </View>
      ))}
      {ask.verdictArtifactId ? <VerdictCard ask={ask} detail={detail} /> : null}
      {offerVerdict ? (
        <VerdictAsk ask={ask} detail={detail} name={PARTICIPANT_DEFAULTS[verdictTarget(state.maker)].displayName} target={verdictTarget(state.maker)} />
      ) : null}
    </View>
  );
}
