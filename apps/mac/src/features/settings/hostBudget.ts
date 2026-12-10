// Ownership: the Settings Host budget sentence (DESIGN-V4 §9.15) — "$1.42 of $2.00 today" plus a plain meter, or who makes after Host is off.
import type { MakerOption } from "@parley/core";
import { currentHostStatus } from "../../data/hostStatus";
import type { HostStatusView, RoomSettingsView } from "../../data/types";

export type HostBudgetView = {
  /** The figure line, sans tabular ("$1.42 of $2.00 today") or "Host is off." */
  sentence: string;
  /** One plain sentence under it. */
  detail: string;
  /** 0..1 for the meter; null when there is no meter (Host off or spend not loaded yet). */
  fraction: number | null;
};

// The Host day and the optional cutoff are New York days on the server; show the cutoff date the same way.
const dayFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });

export function dollars(cents: number): string {
  return `$${(Math.max(0, cents) / 100).toFixed(2)}`;
}

function agentMaker(maker: MakerOption): string {
  return maker === "muse" ? "Muse" : "Duet";
}

export function formatHostBudget(received: HostStatusView | null, settings: RoomSettingsView, now = Date.now()): HostBudgetView {
  // The server's answer is for the moment it was asked: after the cutoff or at a new New York day, correct it by the clock.
  const status = received ? currentHostStatus(received, now) : null;
  if (!status) {
    if (!settings.hostEnabled || (settings.hostEndsAt !== null && now >= settings.hostEndsAt)) {
      return { sentence: "Host is off.", detail: `${agentMaker(settings.maker)} makes documents when asked.`, fraction: null };
    }
    return { sentence: `Up to ${dollars(settings.hostDailyCapCents)} a day`, detail: "Checking today's spend…", fraction: null };
  }
  if (status.reason === "ended" || status.reason === "disabled") {
    return { sentence: "Host is off.", detail: `${agentMaker(status.maker)} makes documents when asked.`, fraction: null };
  }
  const cap = status.dailyCapCents;
  // The headline is what has settled; a run still in flight is reserved against the cap and shown beside it.
  const running = status.reservedTodayCents > 0 ? ` (+${dollars(status.reservedTodayCents)} running)` : "";
  const sentence = `${dollars(status.spentTodayCents)} of ${dollars(cap)} today${running}`;
  const fraction = cap > 0 ? Math.min(1, Math.max(0, status.spentTodayCents / cap)) : 1;
  const detail =
    status.reason === "cap_reached"
      ? `Host has spent today's ${dollars(cap)}. ${agentMaker(status.maker)} makes documents until tomorrow.`
      : status.reason === "missing_key"
        ? "Host is resting until its Anthropic key is added in Convex."
        : status.reason === "room_paused"
          ? "Host rests while this room is paused."
          : status.hostEndsAt !== null
            ? `Resets at midnight New York time. Host is off after ${dayFmt.format(status.hostEndsAt)}.`
            : "Resets at midnight New York time.";
  return { sentence, detail, fraction };
}
