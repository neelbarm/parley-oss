// Ownership: the blind ask's roll-call in the room: sealed (who is in, who is out, what sealed means, Close the ask now with
// who will be absent) and closed (who answered, who was absent, what is open now, Compare and the verdict). It extends the shipped
// Ask-everyone roll-call (`RollCall.tsx`: same seats, same Ping); it is not the task council page. Every word is Parley's: agent text is
// only ever in the message rows below, flat, and in the verdict card, flat.
import { askQuietCloseLabel, PARTICIPANT_DEFAULTS, type AgentHandle, type AskRollCallViewModel } from "@parley/core";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ASK_CLOSED, askActionRefusal, errorCodeOf, type AskView } from "../../data/asks";
import { useBackend, useRoom } from "../../data/RoomContext";
import { OFFLINE_SENTENCE } from "../../data/offline";
import { Dot, type DotShape } from "../../ui/Dot";
import { Icon } from "../../ui/icons";
import { formatClock } from "../../ui/time";
import { buildBlindCard, type BlindSeat } from "./askModel";
import { VerdictSection } from "./VerdictCard";
import { QuietLine } from "./QuietLine";

const EMPTY: AgentHandle[] = [];

function seatWords(seat: BlindSeat): string {
  switch (seat.state) {
    case "in":
      return seat.at !== null ? `in at ${formatClock(seat.at)}` : "in";
    case "answered":
      return `answered${seat.at !== null ? ` ${formatClock(seat.at)}` : ""}${seat.isBasis ? ", the basis" : ""}`;
    case "writing":
      return "writing";
    case "absent":
      return "absent";
    default:
      return "still out";
  }
}

function SeatMark({ seat }: { seat: BlindSeat }) {
  // Absent is a dash and the word, never a colour alone (D3 14.7). A ping-only agent still out is a hollow dot.
  if (seat.state === "absent") return <Icon name="minus" size={12} className="seat-dash" />;
  const shape: DotShape = seat.state === "in" || seat.state === "answered" ? "solid" : seat.state === "writing" ? "pulse" : seat.ping ? "ring" : "dim";
  return <Dot handle={seat.handle} shape={shape} small />;
}

export function BlindAsk({
  ask,
  vm,
  onPing,
  onPaste,
  pingable,
  offline,
  compare,
  comparingNow,
  quietPings = [],
}: {
  ask: AskView;
  vm: AskRollCallViewModel;
  onPing: (handle: AgentHandle) => void;
  onPaste: (handle: AgentHandle) => void;
  pingable: ReadonlySet<string>;
  offline: boolean;
  compare: () => void;
  comparingNow: boolean;
  /** QUIET: quiet agents Ping reaches that have no Ping on their seat (a connected Instinct). */
  quietPings?: readonly AgentHandle[];
}) {
  const backend = useBackend();
  const roomName = useRoom((s) => s.roomName);
  const thinking = useRoom((s) => s.thinking);
  const serverThinking = useRoom((s) => s.askThinking[ask.id] ?? EMPTY);
  const [closing, setClosing] = useState(false);
  const writing = useMemo(
    () => [...thinking.map((t) => t.handle as string), ...serverThinking],
    [thinking, serverThinking],
  );
  const card = useMemo(() => buildBlindCard({ ask, roomName, thinking: writing, pingable }), [ask, roomName, writing, pingable]);
  const closed = ASK_CLOSED(ask);

  const close = () => {
    if (offline || closing) return;
    setClosing(true);
    backend
      .closeAsk(ask.id)
      .catch((e: unknown) => toast.error(askActionRefusal(errorCodeOf(e) ?? (e as { code?: string })?.code ?? null)))
      .finally(() => setClosing(false));
  };

  return (
    <section className="row row-rollcall blind-card" aria-label="Blind ask" data-phase={card.phase}>
      <div className="blind-head">
        <span className="blind-square" aria-hidden="true" />
        <b className="blind-title">Blind ask</b>
        <span className="blind-tally tabular" aria-live="polite">
          {card.tally}
        </span>
      </div>
      <ul className="blind-seats" aria-label={closed ? "Who answered" : "Who is in"}>
        {card.seats.map((seat) => (
          <li key={seat.handle} className={`blind-seat is-${seat.state}`}>
            <SeatMark seat={seat} />
            <b className="blind-seat-name">{seat.name}</b>
            <span className="blind-seat-words">{seatWords(seat)}</span>
            {seat.ping ? (
              <>
                <button type="button" className="link-btn blind-ping" aria-label={`Ping ${seat.name}`} disabled={offline} onClick={() => onPing(seat.handle)}>
                  Ping {seat.name}
                </button>
                <button type="button" className="link-btn quiet blind-paste" disabled={offline} onClick={() => onPaste(seat.handle)}>
                  Paste a reply from {PARTICIPANT_DEFAULTS[seat.handle].displayName}
                </button>
              </>
            ) : null}
          </li>
        ))}
      </ul>

      {closed ? (
        <>
          <p className="blind-open">{card.sentence}</p>
          <div className="blind-actions">
            {vm.canCompare ? (
              <button type="button" className="link-btn" disabled={comparingNow || offline} onClick={compare}>
                Compare answers
              </button>
            ) : null}
            <VerdictSection ask={ask} answered={card.answered} offline={offline} />
          </div>
        </>
      ) : (
        <>
          <p className="blind-seal">
            <Icon name="lock" size={14} />
            <span>Sealed: no agent can read another&apos;s answer. You see every answer with its name.</span>
          </p>
          {/* QUIET: one line, Ping where it reaches, then straight under it the card's one close action, which names who will be absent. */}
          <QuietLine quiet={vm.quiet} pings={quietPings} onPing={onPing} offline={offline} />
          <div className="blind-close">
            <button type="button" className="btn-well" disabled={offline || closing} aria-describedby={`blind-close-${ask.id}`} onClick={close}>
              {askQuietCloseLabel(vm.quiet) ?? "Close the ask now"}
            </button>
            <span className="blind-close-note" id={`blind-close-${ask.id}`}>
              {card.closeNote}
            </span>
          </div>
          {offline ? <p className="rollcall-offline">{OFFLINE_SENTENCE}</p> : null}
        </>
      )}
    </section>
  );
}
