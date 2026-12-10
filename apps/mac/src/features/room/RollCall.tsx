// Ownership: Ask-everyone roll-call line — one dot per asked agent in its state (answered solid, thinking pulsing,
// reached by Ping a ring, waiting dim), "2 of 4 answered" in tabular caption, then the text button Compare answers. QUIET: once an asked agent
// has not answered 15 minutes after the ask, one line says so, with Ping where Ping reaches it and, on a plain ask, Close without it.
import { askQuietPingReaches, buildAskRollCallViewModel, PARTICIPANT_DEFAULTS, type AgentHandle } from "@parley/core";
import { ASK_CLOSED, askActionRefusal, errorCodeOf, type AskView } from "../../data/asks";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { useBackend, useRoom } from "../../data/RoomContext";
import { Dot, type DotShape } from "../../ui/Dot";
import { Count } from "../../ui/Count";
import { compareInFlight } from "../../data/live/hostActivity";
import { applyMakeOutcome, roomKeyOf } from "../composer/makeCommand";
import { OFFLINE_SENTENCE } from "../../data/offline";
import { findAskPing } from "./pendingActions";
import { joinNames } from "./askModel";
import { BlindAsk } from "./BlindAsk";
import { startPasteReply } from "./PingChip";
import { copyPingText, openPingLink } from "./pingOpen";
import { VerdictSection } from "./VerdictCard";
import { QuietLine, useQuietClock } from "./QuietLine";

const EMPTY: AgentHandle[] = [];

export function RollCall({ ask }: { ask: AskView }) {
  const backend = useBackend();
  const messages = useRoom((s) => s.messages);
  const thinking = useRoom((s) => s.thinking);
  const serverThinking = useRoom((s) => s.askThinking[ask.id] ?? EMPTY);
  const pendingActions = useRoom((s) => s.pendingActions);
  const participants = useRoom((s) => s.participants);
  const offline = useRoom((s) => s.conn !== "online");
  const [comparing, setComparing] = useState(false);
  const [closing, setClosing] = useState(false);
  const closed = ASK_CLOSED(ask);
  // QUIET: the clock ticks (every 30 s) only while the ask is open and a seat is still out.
  const now = useQuietClock(!closed && ask.targets.some((h) => !ask.answers[h]) ? ask.createdAt : null);
  const vm = useMemo(
    () =>
      buildAskRollCallViewModel({
        ask,
        messages,
        thinkingAgents: [
          ...thinking.map((t) => t.handle).filter((h): h is AgentHandle => h !== "host" && h !== "owner"),
          ...serverThinking,
        ],
        now,
      }),
    [ask, messages, thinking, serverThinking, now],
  );

  // Only agents reached by Ping have a tappable seat; a waiting Duet or Muse is just waiting. A closed ask takes no answers, so no Ping.
  const pingable = new Set(closed ? [] : participants.filter((p) => p.mode === "ping" && !p.paused).map((p) => p.handle));
  // QUIET: Ping in the quiet line only where it lands where the agent lives (Instinct in Messages), the agent is not paused, and the card has
  // no Ping control for it already (a Ping-mode seat keeps its own).
  const paused = new Set(participants.filter((p) => p.paused).map((p) => p.handle));
  const quietPings = vm.quiet.map((q) => q.handle).filter((h) => askQuietPingReaches(h) && !pingable.has(h) && !paused.has(h));
  // Compare stays off while Host is still working on this ask's comparison: a second run would spend the budget twice.
  const comparingNow = comparing || compareInFlight(messages, ask.id);

  /** Tapping a waiting seat approves that agent's Ping card (hash-bound) and only then opens the prepared link. */
  const ping = (handle: AgentHandle) => {
    if (offline) return;
    const copied = copyPingText(handle); // inside the tap, before any await
    const action = findAskPing(pendingActions, ask.id, handle);
    if (!action) return openPingLink(handle, copied);
    void backend
      .resolvePendingAction(action, "approve")
      .then((status) => {
        if (status === "approved") openPingLink(handle, copied);
        else toast("That ping expired. Ask again to ping.");
      })
      .catch((e: Error) => toast.error(e.message));
  };

  /** QUIET, plain ask: Close without the quiet agents. The same `asks.close` as a blind ask's; it cannot be undone. */
  const closeAsk = () => {
    if (offline || closing) return;
    setClosing(true);
    backend
      .closeAsk(ask.id)
      .catch((e: unknown) => toast.error(askActionRefusal(errorCodeOf(e) ?? (e as { code?: string })?.code ?? null)))
      .finally(() => setClosing(false));
  };

  const compare = () => {
    if (offline || comparingNow) return;
    setComparing(true);
    const roomKey = roomKeyOf(backend);
    void backend
      .compareAsk(ask.id)
      .then((outcome) => applyMakeOutcome(outcome, roomKey, roomKeyOf(backend)))
      .catch((e: Error) => toast.error(e.message))
      .finally(() => setComparing(false));
  };

  // A blind ask draws its own roll-call (sealed seats, Close the ask now, the basis, the verdict); a plain ask keeps the dots below.
  if (ask.blind === true) {
    return (
      <BlindAsk
        ask={ask}
        vm={vm}
        onPing={ping}
        onPaste={(h) => void startPasteReply(h, ask.id, roomKeyOf(backend))}
        pingable={pingable}
        offline={offline}
        compare={compare}
        comparingNow={comparingNow}
        quietPings={quietPings}
      />
    );
  }

  return (
    <section className="row row-rollcall" aria-label="Ask everyone">
      <div className="rollcall-row">
        <div className="rollcall-seats">
          {vm.cells.map((c) => {
            const shape: DotShape =
              c.status === "answered" ? "solid" : c.status === "thinking" ? "pulse" : c.status === "pending_ping" ? "ring" : "dim";
            const seat = (
              <span className={`rollcall-seat is-${c.status}`}>
                <Dot handle={c.handle} shape={shape} small />
                <span className="rollcall-name">{c.displayName}</span>
              </span>
            );
            return c.status === "pending_ping" && pingable.has(c.handle) ? (
              <button
                key={c.handle}
                type="button"
                className="rollcall-seat-btn"
                title={`Ping ${c.displayName}`}
                aria-label={`Ping ${c.displayName}`}
                disabled={offline}
                onClick={() => ping(c.handle)}
              >
                {seat}
              </button>
            ) : (
              <span key={c.handle} title={`${c.displayName}: ${c.status}`}>
                {seat}
              </span>
            );
          })}
        </div>
        <span className="rollcall-tally" aria-live="polite">
          <Count value={vm.answeredCount} total={vm.cells.length} />
          <span className="rollcall-word">answered</span>
        </span>
        {vm.canCompare ? (
          <button type="button" className="link-btn rollcall-compare" disabled={comparingNow || offline} onClick={compare}>
            Compare answers
          </button>
        ) : null}
        {vm.answeredCount >= 2 || ask.chair != null || ask.verdictArtifactId ? (
          <VerdictSection ask={ask} answered={vm.answeredCount} offline={offline} />
        ) : null}
        {closed && (ask.absent ?? []).length > 0 ? (
          <span className="rollcall-closed">Closed without {joinNames((ask.absent ?? []).map((h) => PARTICIPANT_DEFAULTS[h].displayName))}.</span>
        ) : null}
        {vm.cells
          .filter((c) => c.status === "pending_ping" && pingable.has(c.handle))
          .map((c) => (
            <button key={c.handle} type="button" className="link-btn rollcall-paste" onClick={() => void startPasteReply(c.handle, ask.id, roomKeyOf(backend))}>
              Paste a reply from {c.displayName}
            </button>
          ))}
        {offline && (vm.canCompare || vm.cells.some((c) => c.status === "pending_ping" && pingable.has(c.handle))) ? (
          <span className="rollcall-offline">{OFFLINE_SENTENCE}</span>
        ) : null}
      </div>
      {/* With no answer in yet there is nothing to go on with, so the line offers Ping only. */}
      <QuietLine quiet={vm.quiet} pings={quietPings} onPing={ping} offline={offline} closing={closing} {...(vm.answeredCount > 0 ? { onClose: closeAsk } : {})} />
    </section>
  );
}
