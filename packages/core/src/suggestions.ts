/**
 * Ownership: Deterministic suggestion-chip types and ranking rules (`packages/core/src/suggestions.ts`).
 * Pure functions mapping room state to up to 3 (or 4) chips per DESIGN.md §8.4 and §8.15.
 */

import {
  PARTICIPANT_DEFAULTS,
  type AgentHandle,
  type MakerOption,
} from "./constants";
import { COPY } from "./copy";
import type {
  ParticipantInfo,
  RoomArtifact,
  RoomAsk,
  RoomMessage,
  RoomPin,
} from "./schemas";

export type SuggestionChipType = "action" | "prompt";

export type SuggestionChipIcon =
  | "git-compare"
  | "send"
  | "file-text"
  | "check-square"
  | "calendar"
  | "corner-down-right"
  | "sparkles"
  | "users";

export type SuggestionChipAction =
  | { type: "compare_ask"; askId: string }
  | { type: "ping_agent"; handle: AgentHandle }
  | {
      type: "make_recipe";
      recipe: "decision_memo" | "todo_list" | "catch_up" | "draft_reply";
    }
  | { type: "refresh_today" }
  | { type: "ask_everyone" }
  | { type: "seed_prompt"; prompt: string };

export type SuggestionChip = {
  id: string;
  label: string;
  chipType: SuggestionChipType;
  icon: SuggestionChipIcon;
  score: number;
  action: SuggestionChipAction;
};

export type RoomSuggestionInput = {
  messages: readonly RoomMessage[];
  participants: readonly ParticipantInfo[];
  artifacts: readonly RoomArtifact[];
  pins: readonly RoomPin[];
  activeAsk?: RoomAsk | null;
  roomPaused: boolean;
  offline: boolean;
  nowTs: number;
  localHour?: number;
  dismissedIds?: readonly string[];
  maxChips?: number;
  hostStatus?: "active" | "resting";
  hostThinking?: boolean;
  maker?: MakerOption;
};

const MAX_LABEL_CHARS = 28;
const IDLE_OR_BRIEF_STALE_MS = 4 * 60 * 60 * 1000;

function clampLabel(label: string): string {
  if (label.length <= MAX_LABEL_CHARS) return label;
  return `${label.slice(0, MAX_LABEL_CHARS - 1)}…`;
}

function findLastArtifactSeq(
  messages: readonly RoomMessage[],
): number {
  let maxSeq = 0;
  for (const m of messages) {
    if (m.artifactId && m.seq > maxSeq) {
      maxSeq = m.seq;
    }
  }
  return maxSeq;
}

function findPendingPingAgent(
  messages: readonly RoomMessage[],
  participants: readonly ParticipantInfo[],
  activeAsk?: RoomAsk | null,
): AgentHandle | null {
  const pingAgents = participants.filter(
    (p) => p.kind === "agent" && p.mode === "ping" && !p.paused,
  );
  if (pingAgents.length === 0) return null;

  for (const agent of pingAgents) {
    const handle = agent.handle as AgentHandle;
    if (activeAsk && activeAsk.targets.includes(handle) && !activeAsk.answers[handle]) {
      return handle;
    }
    let lastMentionSeq = 0;
    let lastReplySeq = 0;
    for (const m of messages) {
      if (m.author === handle && m.seq > lastReplySeq) {
        lastReplySeq = m.seq;
      }
      if (m.mentions.includes(handle) && m.seq > lastMentionSeq) {
        lastMentionSeq = m.seq;
      }
    }
    if (lastMentionSeq > lastReplySeq) {
      return handle;
    }
  }
  return null;
}

/**
 * Computes up to `maxChips` (default 3, max 4) ranked suggestion chips for the composer rail.
 * Suppressed completely when `roomPaused` or `offline`.
 */
export function rankSuggestionChips(
  input: RoomSuggestionInput,
): SuggestionChip[] {
  if (input.roomPaused || input.offline) {
    return [];
  }

  // The design caps visible suggestion chips at 2 by default (callers may override up to 4).
  const maxChips = Math.min(Math.max(input.maxChips ?? 2, 1), 4);
  const dismissed = new Set(input.dismissedIds ?? []);
  const hostBusy = Boolean(input.hostThinking);

  // Empty room starter chips (DESIGN.md §8.15)
  if (input.messages.length === 0) {
    const starters: SuggestionChip[] = [
      {
        id: "starter:ping_duet",
        label: clampLabel(COPY.emptyRoom.starters.pingDuet),
        chipType: "prompt",
        icon: "corner-down-right",
        score: 100,
        action: { type: "seed_prompt", prompt: "@Duet hello" },
      },
      {
        id: "starter:build_today",
        label: "Refresh Today",
        chipType: "action",
        icon: "calendar",
        score: 90,
        action: { type: "refresh_today" },
      },
      {
        id: "starter:ask_everyone",
        label: "Ask everyone",
        chipType: "action",
        icon: "users",
        score: 80,
        action: { type: "ask_everyone" },
      },
    ];
    return starters
      .filter((c) => !dismissed.has(c.id))
      .filter((c) => !(hostBusy && c.action.type === "refresh_today"))
      .slice(0, maxChips);
  }

  const byId = new Map<string, SuggestionChip>();
  const addCandidate = (chip: SuggestionChip) => {
    if (dismissed.has(chip.id)) return;
    if (
      hostBusy &&
      (chip.action.type === "make_recipe" ||
        chip.action.type === "refresh_today" ||
        chip.action.type === "compare_ask")
    ) {
      return;
    }
    const prev = byId.get(chip.id);
    if (!prev || chip.score > prev.score) {
      byId.set(chip.id, chip);
    }
  };

  // Rule 1: Active ask has >= 2 answers & no Compare card yet
  if (
    input.activeAsk &&
    !input.activeAsk.compareArtifactId &&
    Object.keys(input.activeAsk.answers).length >= 2
  ) {
    addCandidate({
      id: `ask:compare:${input.activeAsk.id}`,
      label: "Compare answers",
      chipType: "action",
      icon: "git-compare",
      score: 100,
      action: { type: "compare_ask", askId: input.activeAsk.id },
    });
  }

  // Rule 2: Agent in ping mode was asked or needs follow-up
  const pingHandle = findPendingPingAgent(
    input.messages,
    input.participants,
    input.activeAsk,
  );
  if (pingHandle) {
    const displayName = PARTICIPANT_DEFAULTS[pingHandle].displayName;
    addCandidate({
      id: `ping:${pingHandle}`,
      label: clampLabel(`Ping @${displayName}`),
      chipType: "action",
      icon: "send",
      score: 90,
      action: { type: "ping_agent", handle: pingHandle },
    });
  }

  // Host-aware rule: Host just completed a turn -> offer contextual follow-ups
  const latestMsg = input.messages.reduce<RoomMessage | null>(
    (latest, m) => (!latest || m.seq > latest.seq ? m : latest),
    null,
  );
  if (
    latestMsg &&
    latestMsg.author === "host" &&
    (latestMsg.status === "done" || latestMsg.status === "sent" || latestMsg.status === undefined)
  ) {
    addCandidate({
      id: "make:todo_list",
      label: "Make a to-do list",
      chipType: "action",
      icon: "check-square",
      score: 88,
      action: { type: "make_recipe", recipe: "todo_list" },
    });
    if (!input.activeAsk) {
      addCandidate({
        id: "ask:everyone",
        label: "Ask everyone",
        chipType: "action",
        icon: "users",
        score: 72,
        action: { type: "ask_everyone" },
      });
    }
  }

  // Rule 3: >= 3 un-synthesized messages since last artifact
  const lastArtifactSeq = findLastArtifactSeq(input.messages);
  const unsynthesizedCount = input.messages.filter(
    (m) => m.seq > lastArtifactSeq,
  ).length;
  if (unsynthesizedCount >= 3) {
    addCandidate({
      id: "make:decision_memo",
      label: "Make decision memo",
      chipType: "action",
      icon: "file-text",
      score: 80,
      action: { type: "make_recipe", recipe: "decision_memo" },
    });
    addCandidate({
      id: "make:todo_list",
      label: "Make a to-do list",
      chipType: "action",
      icon: "check-square",
      score: 75,
      action: { type: "make_recipe", recipe: "todo_list" },
    });
  }

  // Rule 4: Morning or idle > 4h (deduped against already pinned Today brief if fresh)
  const todayBrief = input.artifacts.find((a) => a.slug === "today");
  const todayPinned = todayBrief
    ? input.pins.some((p) => p.artifactId === todayBrief.id)
    : false;
  const lastMsgTs = input.messages.reduce(
    (max, m) => (m.createdAt > max ? m.createdAt : max),
    0,
  );
  const idleLong = lastMsgTs > 0 && input.nowTs - lastMsgTs > IDLE_OR_BRIEF_STALE_MS;
  const localHour = input.localHour ?? new Date(input.nowTs).getHours();
  const isMorning = localHour >= 5 && localHour <= 11;
  const briefStale =
    !todayBrief || input.nowTs - todayBrief.updatedAt > IDLE_OR_BRIEF_STALE_MS;

  if ((isMorning || idleLong) && briefStale && !todayPinned) {
    addCandidate({
      id: "brief:refresh_today",
      label: "Refresh Today",
      chipType: "action",
      icon: "calendar",
      score: 65,
      action: { type: "refresh_today" },
    });
  }
  if (idleLong) {
    addCandidate({
      id: "make:catch_up",
      label: "Catch me up",
      chipType: "action",
      icon: "sparkles",
      score: 60,
      action: { type: "make_recipe", recipe: "catch_up" },
    });
  }
  if (!input.activeAsk && unsynthesizedCount >= 2) {
    addCandidate({
      id: "ask:everyone",
      label: "Ask everyone",
      chipType: "action",
      icon: "users",
      score: 55,
      action: { type: "ask_everyone" },
    });
  }

  return Array.from(byId.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, maxChips);
}

/**
 * Computes up to `maxChips` (default 2, max 3) post-answer footer chips shown ONLY beneath the latest turn.
 */
export function rankPostAnswerChips(input: {
  isLatestTurn: boolean;
  roomPaused: boolean;
  offline: boolean;
  hasChecklistArtifact?: boolean;
  dismissedIds?: readonly string[];
  hostStatus?: "active" | "resting";
  maxChips?: number;
}): SuggestionChip[] {
  if (!input.isLatestTurn || input.roomPaused || input.offline) {
    return [];
  }
  const maxChips = Math.min(Math.max(input.maxChips ?? 2, 1), 3);
  const dismissed = new Set(input.dismissedIds ?? []);
  const chips: SuggestionChip[] = [];

  if (!input.hasChecklistArtifact) {
    chips.push({
      id: "post:turn_into_checklist",
      label: "Turn into checklist",
      chipType: "action",
      icon: "check-square",
      score: 90,
      action: { type: "make_recipe", recipe: "todo_list" },
    });
  }
  chips.push({
    id: "post:compare_muse",
    label: "Compare with Muse",
    chipType: "prompt",
    icon: "corner-down-right",
    score: 80,
    action: { type: "seed_prompt", prompt: "@Muse compare this" },
  });
  chips.push({
    id: "post:draft_reply",
    label: "Draft reply",
    chipType: "action",
    icon: "file-text",
    score: 70,
    action: { type: "make_recipe", recipe: "draft_reply" },
  });

  return chips.filter((c) => !dismissed.has(c.id)).slice(0, maxChips);
}
