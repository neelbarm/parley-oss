// Ownership: the v7 status bar: 28 px across the bottom of the window, on the window ground. It says, in
// one quiet line, whether the app is connected, what Host has spent today (the Settings budget sentence, formatHostBudget) and how
// many agents are at work (seats whose light is the floor pulse). It replaces the sidebar's Host budget card. Read-only: no controls.
import { useEffect, useState } from "react";
import { useRoom } from "../../data/RoomContext";
import { msUntilNyMidnight } from "../../data/hostStatus";
import { formatHostBudget } from "../settings/hostBudget";
import { useSeats } from "../presence/usePresence";
import { seatShape } from "./seatDot";

const CONN_WORD = { online: "connected", reconnecting: "reconnecting", offline: "offline" } as const;

export function StatusBar() {
  const conn = useRoom((s) => s.conn);
  const status = useRoom((s) => s.hostStatus);
  const settings = useRoom((s) => s.settings);
  const seats = useSeats("agent");
  // The budget is a cached answer: re-render at New York midnight so a new day reads $0 without new data (as Settings does).
  const [day, setDay] = useState(0);
  useEffect(() => {
    const id = setTimeout(() => setDay((n) => n + 1), Math.min(msUntilNyMidnight(), 2 ** 31 - 1));
    return () => clearTimeout(id);
  }, [day]);
  const budget = formatHostBudget(status, settings);
  // Sentences that already name the Host stand alone; the rest ("$1.20 of $2.00 today", "Up to $2.00 a day") get "Host " in front,
  // with the first letter lowered so it reads as one sentence ("Host up to $2.00 a day").
  const host = /^Host\b/.test(budget.sentence)
    ? budget.sentence
    : `Host ${budget.sentence.charAt(0).toLowerCase()}${budget.sentence.slice(1)}`;
  const working = seats.filter((s) => seatShape(s) === "pulse").length;
  return (
    <footer className="status-bar" data-conn={conn} aria-label="Status">
      <span className="status-item status-conn">
        <i className="status-dot" aria-hidden="true" />
        {CONN_WORD[conn]}
      </span>
      <span className="status-sep" aria-hidden="true">
        ·
      </span>
      <span className="status-item tabular">{host}</span>
      {working > 0 ? (
        <>
          <span className="status-sep" aria-hidden="true">
            ·
          </span>
          <span className="status-item tabular">{working} working</span>
        </>
      ) : null}
    </footer>
  );
}
