// Ownership: Demo room bridge — one fully local room (fixtures + simulated thinking/streaming/replies, Make, a proposed
// card) behind the RoomContext contract. DemoRoomsProvider renders it keyed per room and keeps each room's snapshot.
import { demoConnections, demoToolCard } from "./connections/demo";
import {
  enqueueOutboxMessage,
  extractMentions,
  formatQuestionAnswerText,
  generateClientId,
  IPHONE_SETUP_TOKEN_LABEL,
  markOutboxFailed,
  parseSlashCommand,
  reconcileOutboxWithFeed,
  retryOutboxMessage,
  dismissOutboxMessage,
  createOutboxState,
  MAX_PINS,
  MAKE_RECIPE_LABELS,
  hasEveryoneMention,
  PARTICIPANT_DEFAULTS,
  type AgentHandle,
  type MakeRecipe,
  type ParticipantHandle,
} from "@parley/core";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SHARE_ERRORS, ShareError } from "../lib/upload";
import { getDemoTasks } from "./tasks/demo";
import { readLaunchParams } from "../lib/launchParams";
import { buildDemoRoom, buildDemoSideArtifacts, buildDemoSideRoom, DEMO_LONG_TEXT, DEMO_PENDING_PAYLOAD, DEMO_ROOM_IDS } from "./demoFixtures";
import { blindDemo, isBlindDemo, VERDICT_TEXT } from "./demoBlind";
import { demoFileUrl } from "./demoMedia";
import { reactionsDemoMessages } from "./demoReactions";
import { payloadHashOf } from "./LiveRoomProvider";
import { MAKE_KIND_LABEL, makeKindFor } from "../room/make";
import { QUESTION_OFFLINE_SENTENCE } from "../room/questionCopy";
import { cleanMembers, type RoomSummary } from "./rooms";
import { askRefusalWords } from "../room/blindWords";
import type { ArtifactSummary, AskDetail, AskView, FeedMessage, HiddenMessageView, MakeOutcome, PendingActionView, RoomActions, RoomContextValue, RoomState, TokenRow, VerdictRequestView, VersionMeta } from "./types";

/** `make` holds Host's floor line ("Host is making a plan…") for screenshots; the rest are the room states. */
type Ctl = { offline: boolean; empty: boolean; loading: boolean; paused: boolean; holdMake: boolean };

const CANNED: Record<string, string> = {
  duet: "On it. I'll keep the script under 40 lines and post v3 when the retry is in.",
  muse: "Agreed with the plan. I'll write the restore drill checklist next.",
  instinct: "Noted — I'll watch the next nightly run and report the timing.",
  host: "Here is what I made from the last few messages.",
};

const ALL = cleanMembers(["muse", "instinct", "duet", "dots", "host"]);

function devices(now: number): RoomState["devices"] {
  return [
    { id: "d1", name: "This iPhone", platform: "ios", lastSeenAt: now, revokedAt: null, isCurrent: true },
    { id: "d2", name: "Mac", platform: "mac", lastSeenAt: now - 3_600_000, revokedAt: null, isCurrent: false },
    { id: "d3", name: "Parley CLI", platform: "cli", lastSeenAt: now - 86_400_000, revokedAt: null, isCurrent: false },
  ];
}

export function demoPendingCard(now: number): PendingActionView {
  return {
    id: "demo-card-1",
    type: "ping_agent",
    payload: DEMO_PENDING_PAYLOAD,
    // The demo hashes the payload on approve like the live room; this is its SHA-256.
    payloadHash: "",
    expiresAt: now + 24 * 3_600_000,
    proposedBy: "host",
    messageId: `${DEMO_ROOM_IDS.wealth}-m5`,
    createdAt: now - 30 * 60_000,
  };
}

export function initialState(now: number, roomKey: string = DEMO_ROOM_IDS.main, summary: RoomSummary | null = null): RoomState {
  const isMain = roomKey === DEMO_ROOM_IDS.main;
  const seed = buildDemoRoom(now);
  const base = {
    mode: "demo" as const,
    roomKey,
    roomId: roomKey,
    isMain,
    purpose: summary?.purpose ?? null,
    members: summary?.members ?? ALL,
    status: "ready" as const,
    errorText: null,
    connection: "online" as const,
    roomName: summary?.name ?? "Main",
    roomPaused: false,
    maker: "host" as const,
    hostEnabled: true,
    agents: seed.agents,
    live: [],
    devices: devices(now),
    siteUrl: "https://demo.convex.site",
    hostSpend: { spentCents: 142, reservedCents: 0, capCents: 200 },
    supports: { undoVersion: true, make: true, asks: true, tokensList: true },
  };
  if (!isMain) {
    const side = buildDemoSideRoom(roomKey, now);
    const own = buildDemoSideArtifacts(roomKey, now);
    return {
      ...base,
      pendingActions: side.pending ? [demoPendingCard(now)] : [],
      messages: side.messages,
      hasMoreOlder: false,
      loadingOlder: false,
      artifacts: Object.fromEntries(own.map((a) => [a.summary.id, a.summary])),
      versions: Object.fromEntries(own.map((a) => [a.summary.id, a.versions])),
      content: Object.assign({}, ...own.map((a) => a.content)),
      contentFailed: {},
      cursors: [],
      ownerLastReadSeq: Math.max(0, side.messages.length - (summary?.unreadCount ?? 0)),
      asks: [],
      notices: [],
      outbox: createOutboxState(),
    };
  }
  const artifacts: Record<string, ArtifactSummary> = {};
  const versions: Record<string, VersionMeta[]> = {};
  const content: Record<string, string> = {};
  for (const a of seed.artifacts) {
    artifacts[a.summary.id] = a.summary;
    versions[a.summary.id] = a.versions;
    Object.assign(content, a.content);
  }
  const demoState = readLaunchParams().demoState;
  if (isBlindDemo(demoState)) {
    const d = blindDemo(demoState, now, roomKey);
    return {
      ...base,
      maker: demoState === "verdict" || demoState === "verdictasked" || demoState === "verdictexpired" ? "muse" : base.maker,
      pendingActions: [],
      messages: d.messages,
      hasMoreOlder: false,
      loadingOlder: false,
      artifacts: d.artifacts,
      versions: d.versions,
      content: d.content,
      contentFailed: {},
      cursors: [],
      ownerLastReadSeq: d.messages.length,
      asks: d.asks,
      notices: [],
      outbox: createOutboxState(),
    };
  }
  if (demoState === "slips" || demoState === "react" || demoState === "ask" || demoState === "nas") return slipsDemo(base, now, artifacts, versions, content, demoState);
  let outbox = createOutboxState();
  const failed = enqueueOutboxMessage(outbox, { text: seed.failedText, clientId: "demo-failed", nowTs: now - 60_000 });
  outbox = markOutboxFailed(failed.state, "demo-failed", "Network lost", now - 55_000);
  return {
    ...base,
    // Duet's request to run a connection tool (Notes, Ask mode) waits for the owner's tap in Main.
    pendingActions: [demoToolCard(now)],
    // Yesterday's messages arrive as the "older" page when the owner scrolls up (prepend without a jump).
    messages: withTaskCards(withLongDemo(seed.messages.filter((m) => m.seq > 2), now)),
    hasMoreOlder: true,
    loadingOlder: false,
    artifacts,
    versions,
    content,
    contentFailed: {},
    cursors: seed.cursors,
    ownerLastReadSeq: seed.ownerLastReadSeq,
    asks: [seed.ask],
    notices: seed.notices,
    outbox,
  };
}

/**
 * `?state=slips` (web preview): the v5 iPhone mock's conversation, so a shot can be laid beside it — Host,
 * Instinct, Muse quoting Instinct, Dots pasted, Duet with an audio sheet, your sent slip and one that didn't send, and
 * Muse holding the floor (started by the bridge).
 */
function slipsDemo(
  base: Omit<RoomState, "messages" | "pendingActions" | "hasMoreOlder" | "loadingOlder" | "artifacts" | "versions" | "content" | "contentFailed" | "cursors" | "ownerLastReadSeq" | "asks" | "notices" | "outbox">,
  now: number,
  artifacts: Record<string, ArtifactSummary>,
  versions: Record<string, VersionMeta[]>,
  content: Record<string, string>,
  variant: "slips" | "react" | "ask" | "nas" = "slips",
): RoomState {
  const t0 = now - 40 * 60_000;
  const m = (seq: number, min: number, d: Pick<FeedMessage, "author" | "text"> & Partial<FeedMessage>): FeedMessage => ({
    id: `s${seq}`, roomId: DEMO_ROOM_IDS.main, seq, authorType: d.author === "owner" ? "human" : "agent", mentions: [], via: d.author === "owner" ? "app" : "mcp", hop: 0, createdAt: t0 + min * 60_000, glyphs: [], question: null, answerToQuestionId: null, ...d,
  });
  const nas = (): FeedMessage[] => {
    const q = reactionsDemoMessages("ask", t0, DEMO_ROOM_IDS.main).slice(-2);
    return [
      m(1, 0, { author: "owner", text: "@Instinct can you check how the NAS behaves after sleep?" }),
      m(2, 1, { author: "instinct", text: "Checked it: after sleep the NAS takes **40 s** to answer SFTP. I added a `sleep 45` guard before the first restic call and a retry, so the 02:00 run no longer fails on a cold NAS." }),
      m(3, 1.1, { author: "instinct", text: "", artifactId: "script", artifactVersion: 2 }),
      m(4, 6, { author: "muse", text: "A chime for when the nightly run finishes." }),
      m(5, 6.1, { author: "muse", text: "", artifactId: "chime", artifactVersion: 1 }),
      { ...q[0]!, id: "s6", seq: 6, createdAt: t0 + 9 * 60_000 },
      { ...q[1]!, id: "s7", seq: 7, createdAt: t0 + 9.1 * 60_000 },
      m(8, 10, { author: "instinct", topic: "today", text: "Two things carry today. The lease reply is the only one with a clock on it: send it by 5. Your long run moved to tomorrow because of the rain. Nothing in Jobs needs you." }),
    ];
  };
  const messages: FeedMessage[] = variant === "nas" ? nas() : variant !== "slips" ? reactionsDemoMessages(variant, t0, DEMO_ROOM_IDS.main) : [
    m(1, 0, { author: "host", text: "Morning. Two things are due today.", via: "host" }),
    m(2, 12, { author: "instinct", text: "Fly Tuesday, come back Monday. About **€180** less than the weekend pair." }),
    m(3, 14, { author: "muse", text: "Then spend the saving on one long dinner in Alfama and walk home.", replyTo: "s2" }),
    m(4, 19, { author: "dots", text: "Tram 28 is closed until April. Take the 12E.", via: "paste" }),
    m(5, 22, { author: "duet", text: "I read the plan aloud so you can hear it on the walk in." }),
    m(6, 22.2, { author: "duet", text: "", artifactId: "chime", artifactVersion: 1 }),
    m(7, 30, { author: "owner", text: "Good. Book the Tuesday flight." }),
  ];
  let outbox = createOutboxState();
  if (variant === "slips") {
    outbox = enqueueOutboxMessage(outbox, { text: "And hold two rooms until Friday.", clientId: "demo-unsent", nowTs: t0 + 30.5 * 60_000 }).state;
    outbox = markOutboxFailed(outbox, "demo-unsent", "Network lost", t0 + 31 * 60_000);
  }
  return {
    ...base,
    pendingActions: variant === "nas" ? [{ ...demoToolCard(now), messageId: "s3" }] : [],
    messages,
    hasMoreOlder: false,
    loadingOlder: false,
    artifacts,
    versions,
    content,
    contentFailed: {},
    cursors: [],
    ownerLastReadSeq: messages.length,
    asks: [],
    notices: [],
    outbox,
  };
}

/** The seeded tasks' cards, after the last message of Main (`?state=tasks…`): each one a card of the owner's, drawn from its task. */
function withTaskCards(messages: FeedMessage[]): FeedMessage[] {
  const cards = [...(getDemoTasks().demo?.seededCards() ?? [])].sort((a, b) => a.createdAt - b.createdAt);
  const last = messages[messages.length - 1];
  if (!cards.length || !last) return messages;
  return [
    ...messages,
    ...cards.map(
      (c, i): FeedMessage => ({ id: c.messageId, roomId: last.roomId, seq: last.seq + 1 + i, author: "owner", authorType: "human", text: c.text, topic: "task", mentions: [], via: "app", hop: 0, createdAt: last.createdAt + (i + 1) * 20_000, glyphs: [], question: null, answerToQuestionId: null }),
    ),
  ];
}

/** `?state=long`: one long Instinct answer at the end of Main (the clamp's shot). */
function withLongDemo(messages: FeedMessage[], now: number): FeedMessage[] {
  if (readLaunchParams().demoState !== "long") return messages;
  const last = messages[messages.length - 1]!;
  return [
    ...messages,
    { id: "m-long", roomId: last.roomId, seq: last.seq + 1, author: "instinct", authorType: "agent", text: DEMO_LONG_TEXT, mentions: [], via: "mcp", hop: 0, createdAt: Math.min(now - 30_000, last.createdAt + 4 * 60_000), glyphs: [], question: null, answerToQuestionId: null },
  ];
}

export type DemoBridgeProps = {
  roomKey: string;
  summary: RoomSummary | null;
  getSnapshot: (key: string) => RoomState | null;
  onSnapshot: (key: string, s: RoomState) => void;
  onRead: (key: string) => void;
  onPause: (key: string, paused: boolean) => void;
  onValue: (v: RoomContextValue) => void;
  onExit: () => void;
  ctl: Ctl;
  setCtl: (fn: (c: Ctl) => Ctl) => void;
};

export function initialCtl(): Ctl {
  const s = readLaunchParams().demoState;
  return { offline: s === "offline", empty: s === "empty", loading: s === "loading", paused: s === "paused", holdMake: s === "make" };
}

export const DemoRoomBridge = memo(function DemoRoomBridge({ roomKey, summary, getSnapshot, onSnapshot, onRead, onPause, onValue, onExit, ctl, setCtl }: DemoBridgeProps) {
  const isMain = roomKey === DEMO_ROOM_IDS.main;
  const [snapshot] = useState(() => getSnapshot(roomKey));
  const [state, setState] = useState<RoomState>(() => snapshot ?? initialState(Date.now(), roomKey, summary));
  useEffect(() => {
    onSnapshot(roomKey, state);
  }, [onSnapshot, roomKey, state]);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const tokens = useRef<TokenRow[]>([]);
  const stateRef = useRef(state);
  stateRef.current = state;
  // Messages hidden in this demo visit, with when (Settings → Advanced → Hidden messages restores them).
  const hidden = useRef(new Map<string, { message: FeedMessage; hiddenAt: number }>());
  const pausedRef = useRef(false);
  pausedRef.current = ctl.paused || Boolean(summary?.paused);

  const later = useCallback((ms: number, fn: () => void) => {
    timers.current.push(setTimeout(fn, ms));
  }, []);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const appendMessage = useCallback((m: Omit<FeedMessage, "seq" | "roomId" | "glyphs" | "question" | "answerToQuestionId" | "mentions" | "hop"> & Partial<Pick<FeedMessage, "question" | "answerToQuestionId">>) => {
    setState((s) => {
      const seq = (s.messages[s.messages.length - 1]?.seq ?? 0) + 1;
      const full: FeedMessage = { ...m, seq, roomId: roomKey, glyphs: [], question: m.question ?? null, answerToQuestionId: m.answerToQuestionId ?? null, mentions: extractMentions(m.text), hop: 0 };
      const messages = [...s.messages, full];
      const agents = s.agents.map((a) => (a.handle === m.author ? { ...a, lastPostAt: m.createdAt } : a));
      let asks = s.asks;
      if (m.askId && m.author !== "owner") {
        asks = s.asks.map((a) => {
          if (a.id !== m.askId) return a;
          const answers = { ...a.answers, [m.author]: m.id };
          if (!a.blind || a.answers[m.author as AgentHandle]) return { ...a, answers };
          // A blind ask: this answer arrives numbered, and sealed until the ask closes (the owner reads it; the other agents do not).
          const arrival = Object.keys(a.answers).length + 1;
          const seats = (a.seats ?? []).map((x) => (x.handle === m.author ? { ...x, answeredAt: m.createdAt, arrivalIndex: arrival } : x));
          return { ...a, answers, seats };
        });
        const ask = asks.find((a) => a.id === m.askId);
        if (ask?.blind && ask.closedAt == null) full.sealed = true;
      }
      return { ...s, messages, agents, asks, outbox: reconcileOutboxWithFeed(s.outbox, messages) };
    });
  }, [roomKey]);

  // A task the owner starts in the demo writes its card into Main, as the server does at Start.
  useEffect(() => {
    if (!isMain) return;
    return getDemoTasks().demo?.onCard((c) => appendMessage({ id: c.messageId, author: "owner", authorType: "human", text: c.text, topic: "task", via: "app", createdAt: c.createdAt }));
  }, [isMain, appendMessage]);

  /** Thinking ring → per-word streaming → final message, all on one row id (moment 3 + 4 + 2). */
  const simulateReply = useCallback(
    (author: ParticipantHandle, text: string, opts: { askId?: string; label?: string; topic?: string; artifact?: () => string; hold?: boolean } = {}) => {
      const id = `live-${author}-${Date.now()}`;
      setState((s) => ({
        ...s,
        live: [...s.live.filter((l) => l.author !== author), { id, author, phase: "thinking", text: "", label: opts.label ?? null, startedAt: Date.now(), topic: opts.topic ?? null }],
      }));
      const words = text.split(/(\s+)/);
      let i = 0;
      const step = () => {
        i = Math.min(words.length, i + 3);
        setState((s) => ({
          ...s,
          live: s.live.map((l) => (l.id === id ? { ...l, phase: "streaming", text: words.slice(0, i).join("") } : l)),
        }));
        if (i < words.length) later(90, step);
        else
          later(250, () => {
            const artifactId = opts.artifact?.();
            setState((s) => ({ ...s, live: s.live.filter((l) => l.id !== id) }));
            appendMessage({
              id,
              author,
              authorType: "agent",
              text,
              via: author === "host" ? "host" : "mcp",
              createdAt: Date.now(),
              ...(opts.askId ? { askId: opts.askId } : {}),
              ...(opts.topic ? { topic: opts.topic } : {}),
              ...(artifactId ? { artifactId, artifactVersion: 1 } : {}),
            });
          });
      };
      if (!opts.hold) later(1600, step);
    },
    [appendMessage, later],
  );

  const makeArtifact = useCallback((recipe: MakeRecipe) => {
    const id = `made-${Date.now()}`;
    const title = MAKE_RECIPE_LABELS[recipe];
    const body = JSON.stringify({
      blocks: [
        { type: "heading", level: 1, text: title },
        {
          type: "checklist",
          // The demo makes something that fits the room it was asked in.
          items: isMain
            ? [
                { id: "a", text: "Confirm the restic repo password is in the Keychain" },
                { id: "b", text: "Run the first nightly by hand and time it" },
                { id: "c", text: "Schedule the monthly restore drill" },
              ]
            : [
                { id: "a", text: "Runs before 7 pm, Monday to Friday" },
                { id: "b", text: "Last coffee before noon" },
                { id: "c", text: "Log bedtime and wake time each morning" },
              ],
        },
      ],
    });
    setState((s) => ({
      ...s,
      artifacts: {
        ...s.artifacts,
        [id]: {
          id,
          roomId: roomKey,
          author: "host",
          title,
          kind: "blocks",
          currentVersion: 1,
          filedBy: null,
          ticks: {},
          slug: null,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          pinOrder: null,
        },
      },
      versions: {
        ...s.versions,
        [id]: [{ id: `${id}-v1`, n: 1, kind: "blocks", title, mime: "application/json", size: body.length, madeBy: "host", url: null, createdAt: Date.now() }],
      },
      content: { ...s.content, [`${id}-v1`]: body },
    }));
    return id;
  }, [roomKey, isMain]);

  const deliver = useCallback(
    (clientId: string, text: string, replyTo?: string, kind?: { aside?: boolean; blind?: boolean }) => {
      if (stateRef.current.connection === "offline" || ctl.offline) return;
      later(450, () => {
        // An aside is only the owner's: no agent is woken, no ask is made, whatever it says.
        const aside = kind?.aside === true;
        const everyone = !aside && hasEveryoneMention(text);
        const askId = everyone && kind?.blind ? `ask-${clientId}` : undefined;
        if (askId) {
          const targets = stateRef.current.members.filter((h): h is AgentHandle => h !== "host");
          const ask: AskView = {
            id: askId, messageId: `own-${clientId}`, question: text.replace(/(^|\s)@everyone\b/gi, " ").replace(/\s+/g, " ").trim(), targets, answers: {}, compareArtifactId: null,
            createdAt: Date.now(), updatedAt: Date.now(), blind: true, closedAt: null, absent: [], primaryAnswerId: null, verdictArtifactId: null, chair: null,
            seats: targets.map((handle) => ({ handle, answeredAt: null, arrivalIndex: null })),
          };
          setState((s) => ({ ...s, asks: [...s.asks, ask] }));
        }
        appendMessage({
          id: `own-${clientId}`,
          author: "owner",
          authorType: "human",
          text,
          via: "app",
          clientId,
          createdAt: Date.now(),
          ...(replyTo ? { replyTo } : {}),
          ...(aside ? { aside: true } : {}),
          ...(askId ? { askId } : {}),
        });
        if (aside) return;
        if (askId) {
          // Two of the connected agents answer, a few seconds apart; the rest stay out until the owner closes the ask.
          const who = (stateRef.current.members.filter((h) => h === "muse" || h === "instinct" || h === "duet") as AgentHandle[]).slice(0, 2);
          who.forEach((h, i) => later(2400 + i * 2600, () => simulateReply(h, h === "muse" ? "Restic. One binary and quick restores." : "Borg, if the library keeps growing.", { askId })));
          return;
        }
        if (pausedRef.current) return;
        const cmd = parseSlashCommand(text);
        if (cmd?.kind === "make") {
          const recipe = cmd.recipe ?? "todo_list";
          simulateReply("host", `Made a ${MAKE_RECIPE_LABELS[recipe].toLowerCase()} from the recent messages.`, {
            label: `is making a ${MAKE_RECIPE_LABELS[recipe].toLowerCase()}…`,
            topic: `make:${makeKindFor(recipe, cmd.argument).kind}`,
            artifact: () => makeArtifact(recipe),
          });
          return;
        }
        for (const h of extractMentions(text)) {
          if (h === "owner" || h === "dots") continue;
          simulateReply(h, CANNED[h] ?? "On it.");
          break;
        }
      });
    },
    [appendMessage, ctl.offline, later, makeArtifact, simulateReply],
  );

  // Instinct answers the last message once the room opens (thinking → streaming → message).
  const replay = useCallback(() => {
    const seed = buildDemoRoom(Date.now());
    // The mock's frame ends with Muse holding the floor.
    if (readLaunchParams().demoState === "slips") return simulateReply("muse", "", { hold: true });
    // The aside, blind-ask and verdict shots are still: nobody replies on its own.
    if (isBlindDemo(readLaunchParams().demoState)) return;
    // The reaction and question-card shots are still: no reply comes in.
    if (readLaunchParams().demoState === "react" || readLaunchParams().demoState === "ask" || readLaunchParams().demoState === "nas") return;
    simulateReply("instinct", seed.instinctReply, {});
  }, [simulateReply]);
  useEffect(() => {
    if (isMain && !snapshot) replay();
    // Once per room open; a returning visit shows the snapshot as it was.
  }, []);

  // The verdict request of the ask on screen and the screens watching an ask: the demo's stand-in for `asks.get`.
  const verdictReq = useRef<VerdictRequestView | null>(isBlindDemo(readLaunchParams().demoState) ? blindDemo(readLaunchParams().demoState as never, Date.now(), roomKey).verdictRequest : null);
  const askWatchers = useRef(new Set<{ askId: string; cb: (d: AskDetail | null) => void }>());
  const detailOf = useCallback((askId: string): AskDetail | null => {
    const s = stateRef.current;
    const ask = s.asks.find((a) => a.id === askId);
    if (!ask) return null;
    const order = [...(ask.seats ?? [])].filter((x) => x.arrivalIndex != null).sort((a, b) => a.arrivalIndex! - b.arrivalIndex!);
    const answers = order.flatMap((x) => {
      const id = ask.answers[x.handle];
      const msg = id ? s.messages.find((m) => m.id === id) : undefined;
      return msg ? [{ participant: x.handle, messageId: msg.id, seq: msg.seq, text: msg.text, createdAt: msg.createdAt, index: x.arrivalIndex!, sealed: msg.sealed === true }] : [];
    });
    return { answers, verdictRequest: verdictReq.current };
  }, []);
  const notifyAsk = useCallback((askId: string) => {
    // After the state settles, so a watcher reads the new answers.
    setTimeout(() => askWatchers.current.forEach((w) => w.askId === askId && w.cb(detailOf(askId))), 0);
  }, [detailOf]);
  useEffect(() => {
    askWatchers.current.forEach((w) => w.cb(detailOf(w.askId)));
  }, [state.messages, state.asks, detailOf]);

  const actions: RoomActions = useMemo(
    () => ({
      send: (text, opts) => {
        const clientId = generateClientId();
        setState((s) => ({
          ...s,
          outbox: enqueueOutboxMessage(s.outbox, { text, clientId, ...(opts?.replyTo ? { replyTo: opts.replyTo } : {}), ...(opts?.aside ? { aside: true } : {}), ...(opts?.blind && !opts.aside ? { blind: true } : {}) }).state,
        }));
        deliver(clientId, text, opts?.replyTo, { ...(opts?.aside ? { aside: true } : {}), ...(opts?.blind && !opts.aside ? { blind: true } : {}) });
      },
      retry: (clientId) => {
        const item = stateRef.current.outbox.items.find((i) => i.clientId === clientId);
        setState((s) => ({ ...s, outbox: retryOutboxMessage(s.outbox, clientId) }));
        if (item) deliver(clientId, item.text, item.replyTo, { ...(item.aside ? { aside: true } : {}), ...(item.blind ? { blind: true } : {}) });
      },
      dismissOutbox: (clientId) => setState((s) => ({ ...s, outbox: dismissOutboxMessage(s.outbox, clientId) })),
      react: (messageId, glyph) =>
        setState((s) => ({
          ...s,
          messages: s.messages.map((m) => {
            if (m.id !== messageId) return m;
            const set = m.glyphs.find((g) => g.glyph === glyph);
            if (set?.participants.includes("owner")) {
              // Toggling the owner's own glyph off removes only the owner; the glyph goes when nobody is left on it.
              const glyphs = m.glyphs
                .map((g) => (g.glyph === glyph ? { ...g, participants: g.participants.filter((p) => p !== "owner") } : g))
                .filter((g) => g.participants.length > 0);
              return { ...m, glyphs };
            }
            const glyphs = set
              ? m.glyphs.map((g) => (g.glyph === glyph ? { ...g, participants: [...g.participants, "owner" as const] } : g))
              : [...m.glyphs, { glyph, participants: ["owner" as const], notes: [] }];
            return { ...m, glyphs };
          }),
        })),
      answerQuestion: async (question, answer) => {
        if (stateRef.current.connection === "offline") throw new Error(QUESTION_OFFLINE_SENTENCE);
        const card = stateRef.current.messages.find((m) => m.question?.id === question.id);
        if (!card?.question || card.question.status !== "open") return;
        const now = Date.now();
        const optionText = answer.option !== undefined ? (card.question.options[answer.option] ?? null) : null;
        const text = formatQuestionAnswerText(optionText, answer.text?.trim() || null);
        // The server posts one slip of the owner's that quotes the card and marks the question answered, in one write.
        setState((s) => {
          const seq = (s.messages[s.messages.length - 1]?.seq ?? 0) + 1;
          const slip: FeedMessage = {
            id: `answer-${question.id}`, roomId: roomKey, seq, author: "owner", authorType: "human", text, replyTo: card.id, mentions: [], artifactId: null, artifactVersion: null,
            askId: null, topic: null, via: "app", clientId: null, status: "sent", hop: 0, hasControlChars: false, createdAt: now, glyphs: [], question: null, answerToQuestionId: question.id,
          };
          const messages = s.messages.map((m) =>
            m.id === card.id && m.question
              ? { ...m, question: { ...m.question, status: "answered" as const, answerIndex: answer.option ?? null, answerText: answer.text?.trim() || null, answeredAt: now, answerMessageId: slip.id } }
              : m,
          );
          return { ...s, messages: [...messages, slip] };
        });
      },
      loadOlder: () => {
        if (stateRef.current.loadingOlder || !stateRef.current.hasMoreOlder) return;
        setState((s) => ({ ...s, loadingOlder: true }));
        later(500, () =>
          setState((s) => {
            const older = buildDemoRoom(Date.now()).messages.filter((m) => m.seq <= 2);
            const have = new Set(s.messages.map((m) => m.seq));
            const messages = [...older.filter((m) => !have.has(m.seq)), ...s.messages].sort((x, y) => x.seq - y.seq);
            return { ...s, messages, loadingOlder: false, hasMoreOlder: false };
          }),
        );
      },
      markRead: (seq, forKey) => {
        if (forKey !== roomKey) return;
        onRead(roomKey);
        setState((s) => (seq > s.ownerLastReadSeq ? { ...s, ownerLastReadSeq: seq } : s));
      },
      loadContent: async () => undefined,
      ensureArtifact: () => undefined,
      tick: (artifactId, itemId, done) =>
        setState((s) => {
          const a = s.artifacts[artifactId];
          if (!a) return s;
          return { ...s, artifacts: { ...s.artifacts, [artifactId]: { ...a, ticks: { ...(a.ticks ?? {}), [itemId]: done } } } };
        }),
      pin: async (artifactId) => {
        const pinned = Object.values(stateRef.current.artifacts).filter((a) => a.pinOrder !== null).length;
        if (pinned >= MAX_PINS) return false;
        setState((s) => {
          const a = s.artifacts[artifactId];
          if (!a || a.pinOrder !== null) return s;
          return { ...s, artifacts: { ...s.artifacts, [artifactId]: { ...a, pinOrder: pinned } } };
        });
        return true;
      },
      unpin: (artifactId) =>
        setState((s) => {
          const target = s.artifacts[artifactId];
          if (!target || target.pinOrder === null) return s;
          const next = { ...s.artifacts };
          for (const a of Object.values(next)) {
            if (a.pinOrder !== null && a.pinOrder > target.pinOrder) next[a.id] = { ...a, pinOrder: a.pinOrder - 1 };
          }
          next[artifactId] = { ...target, pinOrder: null };
          return { ...s, artifacts: next };
        }),
      demoAddVersion: (artifactId, text, author) => {
        let next = 0;
        setState((s) => {
          const a = s.artifacts[artifactId];
          if (!a) return s;
          next = a.currentVersion + 1;
          const meta: VersionMeta = { id: `${artifactId}-v${next}`, n: next, kind: a.kind, title: a.title, mime: "text/plain", size: text.length, madeBy: author, url: null, createdAt: Date.now() };
          return {
            ...s,
            artifacts: { ...s.artifacts, [artifactId]: { ...a, currentVersion: next, updatedAt: Date.now() } },
            versions: { ...s.versions, [artifactId]: [meta, ...(s.versions[artifactId] ?? [])] },
            content: { ...s.content, [`${artifactId}-v${next}`]: text },
          };
        });
        return next;
      },
      undoVersion: (artifactId) =>
        setState((s) => {
          const a = s.artifacts[artifactId];
          if (!a || a.currentVersion <= 1) return s;
          return { ...s, artifacts: { ...s.artifacts, [artifactId]: { ...a, currentVersion: a.currentVersion - 1 } } };
        }),
      runChip: (chip) => {
        const act = chip.action;
        if (act.type === "make_recipe") {
          actionsRef.current?.send(`/make ${MAKE_RECIPE_LABELS[act.recipe].toLowerCase()}`);
        } else if (act.type === "refresh_today") {
          simulateReply("host", "Refreshed today's brief.", { label: "is refreshing Today…" });
        } else if (act.type === "compare_ask") {
          simulateReply("host", "Compared the answers in a table — two rows diverge.", {
            label: "is comparing answers…",
            artifact: () => makeArtifact("comparison"),
          });
        }
        return "done";
      },
      runNotice: () => undefined,
      make: async (req): Promise<MakeOutcome> => {
        if (req.kind === "today") {
          if (!isMain) throw new Error("Today lives in Main.");
          simulateReply("host", "Refreshed today's brief.", { label: "is updating Today…" });
          return { mode: "host" };
        }
        if (!stateRef.current.messages.length) throw new Error("There's nothing to make from yet.");
        const { kind } = makeKindFor(req.recipe, req.argument);
        const recipe = req.recipe ?? "decision_memo";
        simulateReply("host", `Made a ${MAKE_RECIPE_LABELS[recipe].toLowerCase()} from the recent messages.`, {
          label: `is making a ${MAKE_KIND_LABEL[kind]}…`,
          topic: `make:${kind}`,
          artifact: () => makeArtifact(recipe),
          hold: ctl.holdMake,
        });
        return { mode: "host" };
      },
      compareAsk: async (askId) => {
        simulateReply("host", "Compared the answers in a table. Two rows diverge.", {
          label: "is comparing the answers…",
          topic: `compare:${askId}`,
          artifact: () => makeArtifact("comparison"),
        });
        return { mode: "host" };
      },
      closeAsk: async (askId) => {
        const ask = stateRef.current.asks.find((a) => a.id === askId);
        if (!ask) throw new Error(askRefusalWords("NOT_FOUND"));
        if (ask.closedAt != null) return { absent: ask.absent ?? [] };
        const absent = ask.targets.filter((h) => !ask.answers[h]);
        setState((s) => ({
          ...s,
          // Closing opens the answers to the room: the sealed flag goes, and each answer keeps its place in arrival order.
          messages: s.messages.map((m) => (m.askId === askId && m.sealed ? { ...m, sealed: false } : m)),
          asks: s.asks.map((a) => (a.id === askId ? { ...a, closedAt: Date.now(), absent } : a)),
        }));
        return { absent };
      },
      setBasis: async (askId, messageId) => {
        const ask = stateRef.current.asks.find((a) => a.id === askId);
        if (!ask) throw new Error(askRefusalWords("NOT_FOUND"));
        if (messageId !== null && !Object.values(ask.answers).includes(messageId)) throw new Error(askRefusalWords("BAD_BASIS"));
        setState((s) => ({ ...s, asks: s.asks.map((a) => (a.id === askId ? { ...a, primaryAnswerId: messageId } : a)) }));
      },
      requestVerdict: async (askId, target) => {
        const ask = stateRef.current.asks.find((a) => a.id === askId);
        if (!ask) throw new Error(askRefusalWords("NOT_FOUND"));
        if (ask.blind && ask.closedAt == null) throw new Error(askRefusalWords("ASK_SEALED"));
        if (Object.keys(ask.answers).length < 2) throw new Error(askRefusalWords("NOT_ENOUGH_ANSWERS"));
        if (!stateRef.current.members.includes(target)) throw new Error(askRefusalWords("NOT_A_MEMBER", PARTICIPANT_DEFAULTS[target].displayName));
        if (verdictReq.current?.status === "open") return { created: false };
        const now = Date.now();
        verdictReq.current = { requestId: `vr-${now}`, target, status: "open", createdAt: now, expiresAt: now + 48 * 3_600_000 };
        notifyAsk(askId);
        // The agent writes the verdict a few seconds later, in its own words, and the ask points at it.
        later(3200, () => {
          const id = `verdict-${now}`;
          const when = Date.now();
          setState((s) => ({
            ...s,
            artifacts: { ...s.artifacts, [id]: { id, roomId: roomKey, author: target, title: "Verdict", kind: "markdown", currentVersion: 1, createdAt: when, updatedAt: when, pinOrder: null } as ArtifactSummary },
            versions: { ...s.versions, [id]: [{ id: `${id}-v1`, n: 1, kind: "markdown", title: "Verdict", mime: "text/markdown", size: VERDICT_TEXT.length, madeBy: target, url: null, createdAt: when }] },
            content: { ...s.content, [`${id}-v1`]: VERDICT_TEXT },
            asks: s.asks.map((a) => (a.id === askId ? { ...a, verdictArtifactId: id, chair: target } : a)),
          }));
          verdictReq.current = verdictReq.current ? { ...verdictReq.current, status: "fulfilled" } : null;
          notifyAsk(askId);
        });
        return { created: true };
      },
      watchAsk: (askId, onDetail) => {
        const l = { askId, cb: onDetail };
        askWatchers.current.add(l);
        onDetail(detailOf(askId));
        return () => void askWatchers.current.delete(l);
      },
      resolvePendingAction: async (action, decision) => {
        if (decision === "approve" && action.payloadHash && (await payloadHashOf(action.payload)) !== action.payloadHash) {
          throw new Error("This card changed. Look at it again before approving.");
        }
        setState((s) => ({ ...s, pendingActions: s.pendingActions.filter((p) => p.id !== action.id) }));
        // Like the server: the card's activity row settles, and an approval runs once as the owner's.
        if (action.type === "mcp_tool_call") demoConnections.resolveCard(action.id, decision);
        return decision === "approve" ? "approved" : "dismissed";
      },
      setAgentMode: (handle, mode) =>
        setState((s) => ({ ...s, agents: s.agents.map((a) => (a.handle === handle ? { ...a, mode } : a)) })),
      setAgentPaused: (handle, paused) =>
        setState((s) => ({ ...s, agents: s.agents.map((a) => (a.handle === handle ? { ...a, paused } : a)) })),
      setRoomPaused: (paused) => {
        if (!paused) setCtl((c) => ({ ...c, paused: false }));
        onPause(roomKey, paused);
      },
      mintToken: async (handle: AgentHandle) => {
        const bytes = new Uint8Array(12);
        crypto.getRandomValues(bytes);
        const token = `parley_tok_demo_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
        const tokenId = `tok-${Date.now()}`;
        tokens.current = [
          { id: tokenId, participant: handle, label: IPHONE_SETUP_TOKEN_LABEL, createdAt: Date.now(), revokedAt: null, lastUsedAt: null },
          ...tokens.current,
        ];
        setState((s) => ({ ...s, agents: s.agents.map((a) => (a.handle === handle ? { ...a, activeTokens: a.activeTokens + 1 } : a)) }));
        // In the demo the agent "says hello" a few seconds after setup is copied.
        if (handle !== "dots") {
          later(4500, () =>
            appendMessage({
              id: `hello-${handle}-${Date.now()}`,
              author: handle,
              authorType: "agent",
              text: "Hello from the room — connected and reading.",
              via: "mcp",
              createdAt: Date.now(),
            }),
          );
        }
        return { token, tokenId };
      },
      listTokens: async (handle) => tokens.current.filter((t) => t.participant === handle),
      revokeToken: async (tokenId) => {
        tokens.current = tokens.current.map((t) => (t.id === tokenId ? { ...t, revokedAt: Date.now() } : t));
      },
      revokeDevice: async (deviceId) =>
        setState((s) => ({ ...s, devices: s.devices.map((d) => (d.id === deviceId ? { ...d, revokedAt: Date.now() } : d)) })),
      signOut: async () => onExit(),
      postAsAgent: async (handle, text, opts) => {
        appendMessage({
          id: `pasted-${handle}-${Date.now()}`,
          author: handle,
          authorType: "agent",
          text,
          via: "paste",
          createdAt: Date.now(),
          ...(opts?.askId ? { askId: opts.askId } : {}),
        });
        return true;
      },
      shareFile: async () => {
        throw new ShareError(SHARE_ERRORS.demo);
      },
      fileUrl: (versionId) => demoFileUrl(versionId),
      saveWaveform: async (artifactId, versionId, peaks) => {
        const a = stateRef.current.artifacts[artifactId];
        if (!a || a.preview?.waveform) return false;
        setState((s) => {
          const cur = s.artifacts[artifactId];
          if (!cur || cur.preview?.waveform) return s;
          const preview = { ...(cur.preview ?? { bytes: 0, mime: "" }), waveform: peaks };
          return {
            ...s,
            artifacts: { ...s.artifacts, [artifactId]: { ...cur, preview } },
            versions: { ...s.versions, [artifactId]: (s.versions[artifactId] ?? []).map((v) => (v.id === versionId ? { ...v, preview } : v)) },
          };
        });
        return true;
      },
      hideMessage: async (messageId) => {
        const m = stateRef.current.messages.find((x) => x.id === messageId);
        if (!m) return;
        hidden.current.set(messageId, { message: m, hiddenAt: Date.now() });
        setState((s) => ({ ...s, messages: s.messages.filter((x) => x.id !== messageId) }));
      },
      unhideMessage: async (messageId) => {
        const h = hidden.current.get(messageId);
        if (!h) return;
        hidden.current.delete(messageId);
        setState((s) => ({ ...s, messages: [...s.messages.filter((x) => x.id !== messageId), h.message].sort((x, y) => x.seq - y.seq) }));
      },
      listHidden: async () =>
        [...hidden.current.values()]
          .sort((x, y) => y.hiddenAt - x.hiddenAt)
          .map(
            ({ message: m, hiddenAt }): HiddenMessageView => ({
              id: m.id,
              seq: m.seq,
              author: m.author,
              text: m.text,
              artifactId: m.artifactId ?? null,
              createdAt: m.createdAt,
              hiddenAt,
            }),
          ),
      demo: {
        state: ctl,
        set: (patch) => setCtl((c) => ({ ...c, ...patch })),
        replayStreaming: replay,
        exit: onExit,
      },
    }),
    [appendMessage, ctl, deliver, isMain, later, makeArtifact, onExit, onPause, onRead, replay, roomKey, setCtl, simulateReply],
  );
  const actionsRef = useRef<RoomActions | null>(null);
  actionsRef.current = actions;

  // Flush queued messages when the demo comes back online.
  const wasOffline = useRef(ctl.offline);
  useEffect(() => {
    if (wasOffline.current && !ctl.offline) {
      for (const item of stateRef.current.outbox.items) {
        if (item.status === "pending") deliver(item.clientId, item.text, item.replyTo, { ...(item.aside ? { aside: true } : {}), ...(item.blind ? { blind: true } : {}) });
      }
    }
    wasOffline.current = ctl.offline;
  }, [ctl.offline, deliver]);

  const view: RoomState = useMemo(() => {
    let s = { ...state, connection: ctl.offline ? ("offline" as const) : ("online" as const), roomPaused: ctl.paused || Boolean(summary?.paused) };
    if (summary) s = { ...s, roomName: summary.name, purpose: summary.purpose, members: summary.members };
    if (ctl.loading) s = { ...s, status: "loading" };
    if (ctl.empty) s = { ...s, messages: [], asks: [], live: [], notices: [], outbox: createOutboxState(), hasMoreOlder: false, pendingActions: [], artifacts: {}, versions: {}, content: {}, agents: s.agents.map((a) => ({ ...a, activeTokens: 0, lastUsedAt: null, lastPostAt: null })) };
    // `?state=nodue`: the rundown is there, the brief is not, so Today has nothing due.
    if (readLaunchParams().demoState === "nodue") s = { ...s, artifacts: Object.fromEntries(Object.entries(s.artifacts).filter(([, a]) => a.slug !== "today")) };
    return s;
  }, [state, ctl, summary]);

  const value = useMemo(() => ({ state: view, actions }), [view, actions]);
  useLayoutEffect(() => {
    onValue(value);
  }, [value, onValue]);
  return null;
});
