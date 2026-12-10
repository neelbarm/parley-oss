// Ownership: QUIET on the Mac — the one line a roll-call shows when an asked agent has not answered 15 minutes after the ask
// ("Instinct hasn't answered in 18 min."), with Ping where Ping reaches that agent and, on a plain ask, Close without it. Every word is
// core's (`askQuietSentence`, `askQuietCloseLabel`), built from roster names; agent text never reaches it. No alarm colour: ink 2.
// An ask a week old says no line and offers no Ping; a plain one keeps its Close without.
import { ASK_QUIET_AFTER_MS, ASK_QUIET_STALE_MS, askQuietCloseLabel, askQuietSentence, PARTICIPANT_DEFAULTS, type AgentHandle, type AskQuietSeat } from "@parley/core";
import { useEffect, useState } from "react";

/** How often the roll-call re-reads the clock while a seat is quiet. Minutes are all the line shows. */
export const QUIET_TICK_MS = 30_000;

/**
 * The clock for the quiet line, for an open ask with a seat still out (`askedAt` is its creation; null otherwise). It waits, with one
 * timeout, until the ask can be quiet, then ticks every 30 s; a tick inside the same minute keeps the old value, so nothing renders
 * again. It stops a week after the ask (the line is gone by then) and on unmount.
 */
export function useQuietClock(askedAt: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (askedAt === null) return;
    const minute = (t: number) => Math.floor((t - askedAt) / 60_000);
    const read = () => setNow((prev) => (minute(Date.now()) === minute(prev) ? prev : Date.now()));
    let interval: number | undefined;
    const start = () => {
      read();
      if (Date.now() - askedAt >= ASK_QUIET_STALE_MS) return;
      interval = window.setInterval(() => {
        read();
        if (Date.now() - askedAt >= ASK_QUIET_STALE_MS) window.clearInterval(interval);
      }, QUIET_TICK_MS);
    };
    const wait = askedAt + ASK_QUIET_AFTER_MS - Date.now();
    const timer = wait > 0 ? window.setTimeout(start, wait) : undefined;
    if (wait <= 0) start();
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      if (interval !== undefined) window.clearInterval(interval);
    };
  }, [askedAt]);
  return now;
}

export function QuietLine({
  quiet,
  pings,
  onPing,
  onClose,
  closing = false,
  offline,
}: {
  quiet: readonly AskQuietSeat[];
  /** Quiet agents Ping reaches that have no Ping control on the card already. */
  pings: readonly AgentHandle[];
  onPing: (handle: AgentHandle) => void;
  /** Plain asks only: a blind ask's one close action stays its own button, relabelled, right under this line. */
  onClose?: () => void;
  closing?: boolean;
  offline: boolean;
}) {
  const sentence = askQuietSentence(quiet);
  const closeLabel = askQuietCloseLabel(quiet);
  // A week-old ask: no line and no Ping, but a plain ask keeps its close (it still names who will be absent).
  const shownPings = sentence ? pings : [];
  const close = onClose && closeLabel ? onClose : null;
  if (!sentence && !close) return null;
  return (
    <div className="rollcall-quiet">
      {sentence ? <span className="rollcall-quiet-line">{sentence}</span> : null}
      {shownPings.length > 0 || close ? (
        <span className="rollcall-quiet-actions">
          {shownPings.map((h) => (
            <button key={h} type="button" className="link-btn" disabled={offline} onClick={() => onPing(h)}>
              Ping {PARTICIPANT_DEFAULTS[h].displayName}
            </button>
          ))}
          {close ? (
            <button type="button" className="link-btn quiet" disabled={offline || closing} onClick={close}>
              {closeLabel}
            </button>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}
