// Ownership: the This Mac panel's words. One state sentence per runner row, from the server's status, what
// Rust says about the program, and what only this Mac knows (a run in progress, its last run). No sentence says "online": the
// server knows only when the runner Mac was last seen. Nothing here shows a path's contents, an environment value or a token.
import { PARTICIPANT_DEFAULTS, RUNNER_COPY } from "@parley/core";
import type { NativeRunnerEntry, NativeRunnerStop, RunnerStatusView } from "../../data/runner/types";
import { formatClock } from "../../ui/time";
import type { LastRun } from "./runnerLocal";

export function nameOfSeat(participant: string): string {
  return (PARTICIPANT_DEFAULTS as Record<string, { displayName: string } | undefined>)[participant]?.displayName ?? participant;
}

export const THIS_MAC_WORDS = {
  title: "This Mac",
  sub: "Agents that answer from this Mac, on your own plan, when you @mention them or a task hands them a turn.",
  fine: "Each run is one turn with no tools: it can read the task or message it was handed and answer, nothing else. Parley never reads how these programs sign in.",
  noNative: "Runners run only in the Parley app on your Mac. From here you can see them and pause them.",
  program: "Claude Code on your Claude plan.",
  setup: "Set up",
  pickAgain: "Pick again",
  change: "Change…",
  setupTitle: "Pick the Claude Code program",
  setupBody:
    "Parley starts it for each of Duet's turns, with no tools, in an empty folder, with only HOME, PATH, LANG, TMPDIR and USER set, and file attachments switched off. You confirm the exact file once; if Claude Code updates to a new file, Parley stops and asks again.",
  choose: "Choose the program…",
  mark: "Mark this Mac as the runner",
  markOther: "Make this Mac the runner",
  markWhy: "Only one Mac runs turns. Jobs wait for it while it sleeps or the app is quit.",
  markOtherConfirm: "This moves Duet's runner to this Mac. A turn running on the other Mac now is lost and runs again here.",
  markOtherYes: "Move it here",
  cancel: "Cancel",
  resume: "Resume runner",
  pauseLabel: "Pause runners",
  pauseDetail: "For when a build is using your Claude plan. Waiting turns stay queued until you resume; a turn already running finishes.",
  awakeLabel: "Keep this Mac awake while a turn runs",
  awakeDetail: "Only while a turn is running, at most four minutes each. Closing the lid still sleeps it.",
  capLabel: "Runs a day",
  capDetail: "Counted per New York day. A turn already waiting for midnight stays there if you raise this.",
  testedVersion: (v: string) => `Tested with Claude Code ${v}.`,
  otherVersion: (seen: string, tested: string) => `This Mac last ran Claude Code ${seen}; Parley was tested with ${tested}.`,
  versionChanged: (v: string | null | undefined) =>
    v ? `Claude Code changed to ${v}. Parley needs to re-check it before Duet can run.` : "Claude Code changed. Parley needs to re-check it before Duet can run.",
} as const;

/** Why the runner stopped itself, in the owner's words (Rust's stop record). */
export function stopReason(stop: NativeRunnerStop | null): string {
  switch (stop?.code) {
    case "INIT_CHECK":
      return "Claude Code started with tools or settings it should not have.";
    case "TOOL_USE":
      return "Claude Code tried to use a tool.";
    case "NOT_SIGNED_IN":
      return "Claude Code is not signed in. Sign in to Claude Code, then resume.";
    case "SPAWN":
      return "Claude Code could not be started.";
    case "VERSION":
      return THIS_MAC_WORDS.versionChanged(stop.version);
    default:
      return "A run failed in a way Parley does not expect.";
  }
}

export type RowFacts = {
  participant: string;
  status: RunnerStatusView;
  entry: NativeRunnerEntry | null;
  /** There is a native runner here (the Mac app, or the demo's fake). */
  native: boolean;
  running: boolean;
  lastRun: LastRun | null;
  now: number;
  /** The runner stopped itself (Rust's record, or this Mac's supervisor saw the failure): it waits for the owner's Resume. */
  stopped?: NativeRunnerStop | null;
  heldStopped?: boolean;
};

export type RowState = "setup" | "moved" | "version" | "stopped" | "nodevice" | "othermac" | "off" | "paused" | "cap" | "running" | "unseen" | "on";

export function rowState(f: RowFacts): RowState {
  const s = f.status;
  if (f.native && (f.entry === null || f.entry.program === "unset")) return "setup";
  if (f.native && f.entry?.program === "version") return "version";
  if (f.native && f.entry && f.entry.program !== "ok") return "moved";
  if (f.native && (f.stopped || f.heldStopped)) return "stopped";
  if (!s.deviceMarked) return "nodevice";
  if (f.native && !s.thisDevice) return "othermac";
  if (!s.enabled) return "off";
  if (s.paused) return "paused";
  const seat = s.seats.find((x) => x.participant === f.participant);
  if (seat && seat.runsToday >= s.dailyCap) return "cap";
  if (f.running) return "running";
  if (s.runnerSeenAt === null || f.now - s.runnerSeenAt > s.seenRecentlyMs) return "unseen";
  return "on";
}

function lastWords(f: RowFacts): string {
  const s = f.status;
  if (f.lastRun && f.lastRun.participant === f.participant) return ` Last ran here at ${formatClock(f.lastRun.at)}.`;
  if (s.runnerSeenAt !== null) return ` Your runner Mac was last seen at ${formatClock(s.runnerSeenAt)}.`;
  return " It has not run yet.";
}

export function rowSentence(f: RowFacts): string {
  const name = nameOfSeat(f.participant);
  const s = f.status;
  const waiting = s.queued > 0 ? ` ${s.queued} waiting.` : "";
  switch (rowState(f)) {
    case "setup":
      return `${THIS_MAC_WORDS.program} Pick the program to set it up.`;
    case "moved":
      return "The Claude Code program Parley was set to start has moved, maybe after an update. Pick it again.";
    case "version":
      return THIS_MAC_WORDS.versionChanged(f.entry?.version);
    case "stopped":
      return `Runner stopped: ${stopReason(f.stopped ?? null)}`;
    case "nodevice":
      return f.native ? `No Mac runs ${name}'s turns yet. Mark this one to start.` : RUNNER_COPY.queue.noDevice;
    case "othermac":
      return `Another Mac runs ${name}'s turns.${lastWords({ ...f, lastRun: null })}`;
    case "off":
      return `Off. ${name} answers only when it checks in from its own app.`;
    case "paused":
      return `Paused. Turns wait until you resume runners.${waiting}`;
    case "cap":
      return RUNNER_COPY.queue.cap.replace("{name}", name).replace("{cap}", String(s.dailyCap));
    case "unseen":
      return s.runnerSeenAt === null
        ? `${THIS_MAC_WORDS.program} Parley has not seen this Mac check in yet.${waiting}`
        : `${THIS_MAC_WORDS.program} Parley last saw this Mac at ${formatClock(s.runnerSeenAt)}; waiting turns run when it checks in.${waiting}`;
    case "running":
      return `Taking a turn now. ${THIS_MAC_WORDS.program}`;
    case "on":
      return `${THIS_MAC_WORDS.program}${lastWords(f)}${waiting}`;
  }
}
