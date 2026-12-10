/**
 * Ownership: Convex database schema (`convex/schema.ts`) implementing ARCHITECTURE §3 and
 * Schema v2, with additive migration compatibility for Spike S-A tables.
 * Schema v2 is additive only: new fields are optional, new tables start empty, unions only widen.
 */

import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const participantHandleValidator = v.union(
  v.literal("owner"),
  v.literal("host"),
  v.literal("muse"),
  v.literal("instinct"),
  v.literal("dots"),
  v.literal("duet"),
);

export const agentHandleValidator = v.union(
  v.literal("muse"),
  v.literal("instinct"),
  v.literal("dots"),
  v.literal("duet"),
);

export const participantModeValidator = v.union(
  v.literal("connected"),
  v.literal("ping"),
  v.literal("paste"),
);

export const roomMemberHandleValidator = v.union(
  v.literal("muse"),
  v.literal("instinct"),
  v.literal("dots"),
  v.literal("duet"),
  v.literal("host"),
);

export const tokenScopeValidator = v.union(
  v.literal("chat:read"),
  v.literal("chat:post"),
  v.literal("artifacts:write"),
  // Schema v2 scopes. Never in DEFAULT_TOKEN_SCOPES: granted per agent by the owner.
  v.literal("artifacts:read"),
  v.literal("objects:write"),
  v.literal("today:write"),
);

export const inlineArtifactKindValidator = v.union(
  v.literal("markdown"),
  v.literal("blocks"),
  v.literal("code"),
  v.literal("json"),
  v.literal("csv"),
);

export const artifactKindValidator = inlineArtifactKindValidator;

export const allArtifactKindValidator = v.union(
  v.literal("blocks"),
  v.literal("markdown"),
  v.literal("html"),
  v.literal("app"),
  v.literal("svg"),
  v.literal("csv"),
  v.literal("json"),
  v.literal("code"),
  v.literal("image"),
  v.literal("pdf"),
  v.literal("office"),
  v.literal("link"),
  v.literal("audio"),
  v.literal("video"),
  // Live kinds (schema v2). Stored only once `settings.liveKindsEnabled` is on.
  v.literal("map"),
  v.literal("board"),
  v.literal("list"),
);

export const liveArtifactKindValidator = v.union(
  v.literal("map"),
  v.literal("board"),
  v.literal("list"),
);

export const artifactPolicyValidator = v.union(v.literal("open"), v.literal("propose_only"));

export const replyModeValidator = v.union(
  v.literal("mentioned"),
  v.literal("after_owner"),
  v.literal("muted"),
);

export const reactionGlyphValidator = v.union(
  v.literal("yes"),
  v.literal("no"),
  v.literal("keep"),
  v.literal("unclear"),
  v.literal("later"),
  v.literal("pass"),
);

export const slipPaperValidator = v.object({
  day: v.string(),
  dayEdge: v.string(),
  night: v.string(),
  nightEdge: v.string(),
});

/** B11: why a message pushes (the planner's reason). */
export const pushMessageReasonValidator = v.union(
  v.literal("mention"),
  v.literal("reply"),
  v.literal("question"),
  v.literal("rundown"),
);
const pushMessageSource = v.object({ kind: v.literal("message"), messageId: v.id("messages"), reason: pushMessageReasonValidator });
const pushNeedsSource = v.object({ kind: v.literal("needs"), agent: v.string(), roomId: v.union(v.id("rooms"), v.null()) });
const pushDueSource = v.object({ kind: v.literal("due"), itemId: v.id("dueItems"), alertAt: v.number() });

/** B11: one event a push is about; also what quiet hours hold (`pushHeld`). */
export const pushEventSourceValidator = v.union(pushMessageSource, pushNeedsSource, pushDueSource);

/**
 * B11: what a push is about. The sending action re-reads it, so no text rides in scheduler args.
 * `held` is the one push for several alerts held by quiet hours.
 */
export const pushSourceValidator = v.union(
  pushMessageSource,
  pushNeedsSource,
  pushDueSource,
  v.object({ kind: v.literal("held"), count: v.number() }),
  // WEB12: a test alert to one device (`push.sendTest`).
  v.object({ kind: v.literal("test"), deviceId: v.id("devices") }),
);

export const quietHoursValidator = v.object({
  startMin: v.number(),
  endMin: v.number(),
});

export const questionStatusValidator = v.union(
  v.literal("open"),
  v.literal("answered"),
  v.literal("expired"),
  v.literal("withdrawn"),
);

/** One node of a live kind (map, board, list). Text is plain, never markdown, never linkified. */
export const liveNodeValidator = v.object({
  id: v.string(),
  parentId: v.union(v.string(), v.null()),
  order: v.number(),
  text: v.string(),
  note: v.optional(v.string()),
  author: participantHandleValidator,
  createdV: v.number(),
  editedBy: v.optional(participantHandleValidator),
  // B9 C1: who wrote the text now / the note now, apart from `editedBy` (the last editor of either).
  textBy: v.optional(participantHandleValidator),
  noteBy: v.optional(participantHandleValidator),
  editedV: v.optional(v.number()),
  done: v.optional(v.boolean()),
  // Day key (YYYY-MM-DD).
  due: v.optional(v.string()),
  // B8: the owner placed this node on someone else's behalf (a node added from a slip): `author` is the
  // speaker, the owner dot is drawn. Only ever "owner".
  via: v.optional(v.literal("owner")),
});

export const liveLooseValidator = v.object({
  nodeId: v.string(),
  reason: v.string(),
  version: v.number(),
});

/**
 * B8: the small JSON thumbnail of a live object, kept on its `artifacts` row so Playground never
 * reads `liveDocs`. At most 24 nodes in reading order; `parent` is an index into `nodes` (-1 for
 * the top level). Built by core `liveShape`.
 */
export const liveShapeValidator = v.object({
  version: v.number(),
  items: v.number(),
  containers: v.number(),
  loose: v.number(),
  unseen: v.number(),
  nodes: v.array(
    v.object({
      depth: v.number(),
      parent: v.number(),
      author: participantHandleValidator,
      unseen: v.boolean(),
      text: v.string(),
      done: v.optional(v.boolean()),
    }),
  ),
});

/** B8: per-author tally of what changed since the owner last looked (Playground's change line). */
export const sinceSeenValidator = v.object({
  author: participantHandleValidator,
  added: v.number(),
  moved: v.number(),
  changed: v.number(),
  removed: v.number(),
  versions: v.number(),
});

export const proposalKindValidator = v.union(v.literal("ops"), v.literal("content"));

export const proposalStatusValidator = v.union(
  v.literal("open"),
  v.literal("accepted"),
  v.literal("partly"),
  v.literal("rejected"),
  v.literal("stale"),
  v.literal("withdrawn"),
  v.literal("expired"),
);

export const requestKindValidator = v.union(
  v.literal("expand"),
  v.literal("critique"),
  v.literal("council"),
  v.literal("verdict"),
  v.literal("extract_due"),
);

export const requestStatusValidator = v.union(
  v.literal("open"),
  v.literal("fulfilled"),
  v.literal("expired"),
  v.literal("cancelled"),
);

export const dueItemKindValidator = v.union(
  v.literal("todo"),
  v.literal("deadline"),
  v.literal("event"),
);

export const dueItemStatusValidator = v.union(
  v.literal("suggested"),
  v.literal("open"),
  v.literal("done"),
  v.literal("dismissed"),
);

export const deskKeyValidator = v.union(
  v.literal("growth"),
  v.literal("news"),
  v.literal("jobs"),
);

export const jobListingStateValidator = v.union(
  v.literal("new"),
  v.literal("kept"),
  v.literal("dismissed"),
);

export const viaValidator = v.union(
  v.literal("app"),
  v.literal("mcp"),
  v.literal("rest"),
  v.literal("paste"),
  v.literal("host"),
  v.literal("cli"),
);

export const messageStatusValidator = v.union(
  v.literal("pending"),
  v.literal("sent"),
  v.literal("failed"),
  v.literal("thinking"),
  v.literal("streaming"),
  v.literal("done"),
  v.literal("resting"),
);

export const presenceStateValidator = v.union(
  v.literal("idle"),
  v.literal("thinking"),
  v.literal("streaming"),
  v.literal("done"),
  v.literal("resting"),
);

export const hostModelValidator = v.union(
  v.literal("claude-sonnet-5-5"),
  v.literal("claude-haiku-5-5"),
);

export const makeKindValidator = v.union(
  v.literal("todo"),
  v.literal("compare"),
  v.literal("memo"),
  v.literal("plan"),
  v.literal("draft"),
);

export const makerOptionValidator = v.union(
  v.literal("host"),
  v.literal("duet"),
  v.literal("muse"),
);

export const actionTypeValidator = v.union(
  v.literal("ping_agent"),
  v.literal("ask_everyone"),
  v.literal("post_as_owner"),
  v.literal("mcp_tool_call"),
);

export const actionStatusValidator = v.union(
  v.literal("pending"),
  v.literal("approved"),
  v.literal("dismissed"),
  v.literal("expired"),
);

export const actionExecutionStatusValidator = v.union(
  v.literal("running"),
  v.literal("ok"),
  v.literal("error"),
  v.literal("refused"),
);

export const connectorAuthKindValidator = v.union(
  v.literal("none"),
  v.literal("bearer"),
  v.literal("oauth"),
);

export const connectorModeValidator = v.union(
  v.literal("read"),
  v.literal("ask"),
  v.literal("off"),
);

export const connectorStatusValidator = v.union(
  v.literal("needs_auth"),
  v.literal("active"),
  v.literal("error"),
  v.literal("removed"),
);

export const toolKindValidator = v.union(v.literal("read"), v.literal("write"));

export const toolCallActorValidator = v.union(
  v.literal("host"),
  v.literal("owner"),
  v.literal("agent:muse"),
  v.literal("agent:instinct"),
  v.literal("agent:dots"),
  v.literal("agent:duet"),
);

export const toolCallStatusValidator = v.union(
  v.literal("ok"),
  v.literal("pending_tap"),
  // Additive: the `pending_tap` row of a card the owner approved / dismissed / let expire. An
  // approved card then gets its own run row (`ok` / `error`) as before.
  v.literal("approved"),
  v.literal("dismissed"),
  v.literal("expired"),
  v.literal("denied"),
  v.literal("error"),
);

export const deviceCalendarEventValidator = v.object({
  title: v.string(),
  startAt: v.number(),
  endAt: v.number(),
  allDay: v.boolean(),
});

export const devicePlatformValidator = v.union(
  v.literal("ios"),
  v.literal("mac"),
  v.literal("cli"),
  v.literal("web"),
);

export const pingConfigValidator = v.object({
  smsNumber: v.optional(v.string()),
  appUrl: v.optional(v.string()),
  label: v.optional(v.string()),
});


// Tasks (wave 7). Member handles are plain strings (core's task-local handle),
// so runner members (TB6) join without a rewrite. Status and kind unions only ever widen.
export const taskTypeValidator = v.union(v.literal("work"), v.literal("council"));
export const taskStatusValidator = v.union(
  v.literal("draft"),
  v.literal("running"),
  v.literal("waiting_owner"),
  v.literal("review"),
  v.literal("done"),
  v.literal("stopped"),
  v.literal("expired"),
);
export const taskWaitReasonValidator = v.union(
  v.literal("budget_turns"),
  v.literal("budget_writes"),
  v.literal("checkpoint"),
  v.literal("pair"),
  v.literal("agent_budget"),
  v.literal("daily"),
  v.literal("nobody"),
  v.literal("blocked"),
  v.literal("refusals"),
  v.literal("round"),
);
export const taskEndReasonValidator = v.union(
  v.literal("accepted"),
  v.literal("taken_over"),
  v.literal("stopped"),
  v.literal("expired"),
);
export const taskStepStatusValidator = v.union(
  v.literal("todo"),
  v.literal("doing"),
  v.literal("blocked"),
  v.literal("done"),
  v.literal("skipped"),
);
export const taskStepValidator = v.object({
  id: v.string(),
  text: v.string(),
  owner: v.union(v.string(), v.null()),
  status: taskStepStatusValidator,
  note: v.optional(v.string()),
  noteBy: v.optional(v.string()),
  textBy: v.optional(v.string()),
  addedBy: v.string(),
  updatedBy: v.string(),
  updatedAt: v.number(),
});
export const taskBudgetValidator = v.object({
  turnsMax: v.number(),
  turnsUsed: v.number(),
  writesMax: v.number(),
  writesUsed: v.number(),
  perAgentMax: v.number(),
});
export const taskHeldValidator = v.object({
  participant: v.string(),
  from: v.string(),
  reason: v.union(v.literal("handoff"), v.literal("mention")),
  stepId: v.optional(v.string()),
  note: v.optional(v.string()),
});
// Council state (TB5). Phase-keyed maps are records ("1", "2", "3"); TB2 refuses councils at create.
export const taskCouncilValidator = v.object({
  phase: v.union(v.literal(1), v.literal(2), v.literal(3)),
  chair: v.string(),
  phaseStartedAt: v.number(),
  phaseEndsAt: v.number(),
  askEachRound: v.boolean(),
  answered: v.record(v.string(), v.array(v.string())),
  absent: v.record(v.string(), v.array(v.string())),
  labels: v.record(v.string(), v.record(v.string(), v.string())),
});
const amountValidator = v.object({ qualifier: v.optional(v.string()), figure: v.string(), unit: v.optional(v.string()) });
const contentsKindValidator = v.union(v.literal("points"), v.literal("lines"), v.literal("rows"), v.literal("text"));
/** The room card's keep of a filed result (core's `presentPreview`, at most 900 bytes). */
/** FINISH: one check of the owner's finish line by the agent that filed the result (`n` 1-based; the note is the agent's, untrusted). */
export const finishCheckValidator = v.object({ n: v.number(), met: v.boolean(), note: v.optional(v.string()) });

export const resultPreviewValidator = v.object({
  title: v.optional(v.string()),
  lede: v.optional(v.string()),
  figures: v.array(v.object({ label: v.string(), amount: amountValidator, note: v.optional(v.string()) })),
  contents: v.array(v.object({ heading: v.string(), kind: contentsKindValidator, count: v.number() })),
  first: v.optional(v.object({ heading: v.string(), point: v.object({ label: v.optional(v.string()), text: v.string() }) })),
  more: v.optional(v.number()),
});
/** The notes on a `revise` ticket (core's `presentationNotes`). */
export const presentationValidator = v.object({
  title: v.optional(v.string()),
  figures: v.number(),
  sections: v.array(v.object({ heading: v.string(), kind: contentsKindValidator, count: v.number() })),
  notes: v.array(v.string()),
});
export const taskTicketReasonValidator = v.union(
  v.literal("start"),
  v.literal("handoff"),
  v.literal("mention"),
  v.literal("owner"),
  v.literal("council"),
  v.literal("revise"),
);
export const taskTicketStatusValidator = v.union(
  v.literal("open"),
  v.literal("used"),
  v.literal("passed"),
  v.literal("expired"),
  v.literal("cancelled"),
);
export const taskTurnKindValidator = v.union(
  v.literal("start"),
  v.literal("claim"),
  v.literal("update"),
  v.literal("handoff"),
  v.literal("mention"),
  v.literal("message"),
  v.literal("artifact"),
  v.literal("pass"),
  v.literal("result"),
  v.literal("accept"),
  v.literal("revise"),
  v.literal("nudge"),
  v.literal("ping"),
  v.literal("refused"),
  v.literal("budget"),
  v.literal("checkpoint"),
  v.literal("extend"),
  v.literal("stall"),
  v.literal("stop"),
  v.literal("expire"),
  v.literal("phase"),
);
export const taskViaValidator = v.union(
  v.literal("mcp"),
  v.literal("rest"),
  v.literal("paste"),
  v.literal("app"),
  v.literal("runner"),
  v.literal("engine"),
);
export const taskTurnDetailValidator = v.object({
  reason: v.optional(taskWaitReasonValidator),
  turns: v.optional(v.number()),
  writes: v.optional(v.number()),
  phase: v.optional(v.union(v.literal(1), v.literal(2), v.literal(3))),
  done: v.optional(v.number()),
  total: v.optional(v.number()),
  absent: v.optional(v.array(v.string())),
  wrote: v.optional(v.literal(true)),
  from: v.optional(v.string()),
  act: v.optional(
    v.union(
      v.literal("continue"),
      v.literal("turns"),
      v.literal("writes"),
      v.literal("deadline"),
      v.literal("wrap_up"),
      v.literal("send_back"),
      v.literal("take_over"),
      v.literal("accept"),
    ),
  ),
});
export const taskEngineValidator = v.union(v.literal("local"), v.literal("gemini"), v.literal("host"));

export default defineSchema({
  rooms: defineTable({
    slug: v.string(),
    name: v.string(),
    members: v.optional(v.array(v.string())),
    purpose: v.optional(v.string()),
    archivedAt: v.optional(v.number()),
    order: v.optional(v.number()),
    nextSeq: v.number(),
    paused: v.boolean(),
    storageBytes: v.optional(v.number()),
    // Schema v2: owner guidance (<= 1,000 chars) served to agents as owner text.
    guidance: v.optional(v.string()),
    guidanceUpdatedAt: v.optional(v.number()),
    ledgerArtifactId: v.optional(v.id("artifacts")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_slug", ["slug"])
    .index("by_order", ["order"])
    .index("by_archivedAt", ["archivedAt"])
    .index("by_archivedAt_and_order", ["archivedAt", "order"]),

  participants: defineTable({
    handle: participantHandleValidator,
    kind: v.union(v.literal("owner"), v.literal("agent"), v.literal("host")),
    displayName: v.string(),
    accent: v.optional(v.string()),
    avatar: v.optional(v.string()),
    mode: participantModeValidator,
    ping: v.optional(pingConfigValidator),
    paused: v.boolean(),
    // Schema v2: slip paper (hex), seeded from tokens-v5; clients fall back to tokens when absent.
    paper: v.optional(slipPaperValidator),
    createdAt: v.number(),
  }).index("by_handle", ["handle"]),

  messages: defineTable({
    roomId: v.id("rooms"),
    seq: v.number(),
    author: participantHandleValidator,
    authorId: v.optional(v.id("participants")),
    authorType: v.union(v.literal("human"), v.literal("agent")),
    text: v.string(),
    replyTo: v.optional(v.id("messages")),
    mentions: v.array(participantHandleValidator),
    artifactId: v.optional(v.id("artifacts")),
    artifactVersion: v.optional(v.number()),
    askId: v.optional(v.id("asks")),
    topic: v.optional(v.string()),
    via: viaValidator,
    clientId: v.optional(v.string()),
    status: v.optional(messageStatusValidator),
    idempotencyKey: v.optional(v.string()),
    idempotencyPayloadHash: v.optional(v.string()),
    hasControlChars: v.optional(v.boolean()),
    hop: v.number(),
    createdAt: v.number(),
    // Owner soft-hide: hidden rows leave the owner feed, agent reads, unread counts and previews.
    hiddenAt: v.optional(v.number()),
    // Schema v2. `aside` is owner-only and only ever `true` (absent otherwise) so the
    // `aside = undefined` index ranges below select every non-aside row.
    aside: v.optional(v.literal(true)),
    // B12: an agent's answer to an open blind ask. Only its author and the owner can
    // read it (`room.agentMayReadMessage`); cleared on every answer when the ask closes (the reveal).
    sealed: v.optional(v.literal(true)),
    questionId: v.optional(v.id("questions")),
    answerToQuestionId: v.optional(v.id("questions")),
    aboutArtifactId: v.optional(v.id("artifacts")),
    aboutNodeId: v.optional(v.string()),
    // Tasks. A thread row has `taskId` and a task-local `seq`; no room
    // path returns it (every room read uses a `taskId = undefined` index range, `room.ts`).
    taskId: v.optional(v.id("tasks")),
    toParticipant: v.optional(v.string()),
    // A thread row's real author when it is not a room handle (a runner or engine member, TB6): then
    // `author` holds a placeholder handle, and no room path ever reads the row.
    taskAuthor: v.optional(v.string()),
    // The task card in the room (a room row, not a thread row). Server-written only, so the loop
    // rules can skip it the way they skip answer slips; never settable by a client.
    taskCardId: v.optional(v.id("tasks")),
    // MAC13: the message is the card of an agent's or Host's approval (`insertPendingAction` stamps the proposer's own
    // message). Server-written only and only ever `true`; `rooms.list`'s `lastMessage.approvalCard` reads it from the row it
    // already reads, so a background room does not alert the card as a message as well as the approval.
    approvalCard: v.optional(v.literal(true)),
  })
    .index("by_roomId_and_seq", ["roomId", "seq"])
    .index("by_roomId_and_author_and_seq", ["roomId", "author", "seq"])
    .index("by_author_and_idempotencyKey", ["author", "idempotencyKey"])
    .index("by_roomId_and_clientId", ["roomId", "clientId"])
    .index("by_roomId_and_hiddenAt_and_seq", ["roomId", "hiddenAt", "seq"])
    .index("by_roomId_and_author_and_hiddenAt_and_seq", [
      "roomId",
      "author",
      "hiddenAt",
      "seq",
    ])
    .index("by_hiddenAt", ["hiddenAt"])
    .index("by_roomId_and_hiddenAt_and_aside_and_seq", ["roomId", "hiddenAt", "aside", "seq"])
    .index("by_roomId_and_author_and_hiddenAt_and_aside_and_seq", [
      "roomId",
      "author",
      "hiddenAt",
      "aside",
      "seq",
    ])
    // B3/B5 review #10: the keeper's latest visible rundown in a room in one indexed read (limit 1).
    .index("by_roomId_and_topic_and_author_and_hiddenAt_and_aside_and_seq", [
      "roomId",
      "topic",
      "author",
      "hiddenAt",
      "aside",
      "seq",
    ])
    // Tasks TB2: the room read paths, each with `taskId` (always `undefined` for a room read) so a
    // thread row never enters a room range or crowds a `take(n)` window.
    .index("by_roomId_and_taskId_and_seq", ["roomId", "taskId", "seq"])
    .index("by_roomId_and_taskId_and_author_and_seq", ["roomId", "taskId", "author", "seq"])
    .index("by_roomId_and_taskId_and_hiddenAt_and_seq", ["roomId", "taskId", "hiddenAt", "seq"])
    .index("by_roomId_and_taskId_and_author_and_hiddenAt_and_seq", [
      "roomId",
      "taskId",
      "author",
      "hiddenAt",
      "seq",
    ])
    .index("by_roomId_and_taskId_and_hiddenAt_and_aside_and_seq", [
      "roomId",
      "taskId",
      "hiddenAt",
      "aside",
      "seq",
    ])
    .index("by_roomId_and_taskId_and_author_and_hiddenAt_and_aside_and_seq", [
      "roomId",
      "taskId",
      "author",
      "hiddenAt",
      "aside",
      "seq",
    ])
    // The task thread (task-local `seq`).
    .index("by_taskId_and_seq", ["taskId", "seq"]),

  messageMentions: defineTable({
    roomId: v.id("rooms"),
    target: participantHandleValidator,
    messageId: v.id("messages"),
    seq: v.number(),
    authorType: v.union(v.literal("human"), v.literal("agent")),
    hop: v.number(),
    // Mirrors the message's `hiddenAt` so agent mention reads skip hidden messages by index.
    hiddenAt: v.optional(v.number()),
  })
    .index("by_roomId_and_target_and_seq", ["roomId", "target", "seq"])
    .index("by_roomId_and_target_and_hiddenAt_and_seq", [
      "roomId",
      "target",
      "hiddenAt",
      "seq",
    ])
    .index("by_messageId", ["messageId"]),

  artifacts: defineTable({
    roomId: v.id("rooms"),
    author: participantHandleValidator,
    authorId: v.optional(v.id("participants")),
    title: v.string(),
    kind: allArtifactKindValidator,
    currentVersion: v.number(),
    filedBy: v.optional(participantHandleValidator),
    ticks: v.optional(v.record(v.string(), v.boolean())),
    slug: v.optional(v.string()),
    hasControlChars: v.optional(v.boolean()),
    untrusted: v.optional(v.boolean()),
    // Schema v2 (Playground, co-editing).
    lastChangeBy: v.optional(participantHandleValidator),
    lastChangeSummary: v.optional(v.string()),
    contributors: v.optional(v.array(participantHandleValidator)),
    ownerSeenAt: v.optional(v.number()),
    originMessageId: v.optional(v.id("messages")),
    policy: v.optional(artifactPolicyValidator),
    // "Keep from agents": only ever `true` (absent otherwise).
    ownerOnly: v.optional(v.literal(true)),
    // B8: when the content last changed (a new version or a live batch; never a tick, pin or
    // Mark seen). Rows without it predate B8 and are treated as seen by Playground's table.
    lastChangeAt: v.optional(v.number()),
    // B8: what changed since `ownerSeenAt`, per author (cleared when the owner opens or touches it).
    sinceSeen: v.optional(v.array(sinceSeenValidator)),
    // B8: live kinds only, the Playground thumbnail (rewritten on every version and Mark seen).
    liveShape: v.optional(liveShapeValidator),
    // B9 review S4: open proposals on it, kept by every path that opens or closes one, so a list
    // counts them without reading proposal rows (which carry their ops).
    openProposalCount: v.optional(v.number()),
    // Tasks TB3: a document made inside a task turn. It has no room card row.
    taskId: v.optional(v.id("tasks")),
    // TB4 review B1: set on a task's result card (written by Parley only). No agent path, its
    // author's included, and not Host, may re-post or edit it: they answer 409 RESULT_CARD.
    resultCardOf: v.optional(v.id("tasks")),
    // B10: turn gate owner-touch timestamp for text documents (live objects track it on liveDocs).
    lastOwnerTouchAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_roomId", ["roomId"])
    .index("by_roomId_and_slug", ["roomId", "slug"])
    .index("by_roomId_and_updatedAt", ["roomId", "updatedAt"])
    .index("by_roomId_and_kind", ["roomId", "kind"])
    .index("by_updatedAt", ["updatedAt"])
    .index("by_kind_and_updatedAt", ["kind", "updatedAt"])
    // B9 review S4: `list_artifacts` with a kind filter reads only the page it returns.
    .index("by_roomId_and_kind_and_updatedAt", ["roomId", "kind", "updatedAt"])
    // Follow-up (c): `artifacts.listAll` filtered by agent, newest first.
    .index("by_author_and_updatedAt", ["author", "updatedAt"]),

  artifactVersions: defineTable({
    artifactId: v.id("artifacts"),
    n: v.number(),
    kind: allArtifactKindValidator,
    title: v.string(),
    storageId: v.optional(v.id("_storage")),
    url: v.optional(v.string()),
    mime: v.optional(v.string()),
    size: v.optional(v.number()),
    // Legacy spike fields kept optional for additive migration
    sizeBytes: v.optional(v.number()),
    content: v.optional(v.string()),
    sha256: v.string(),
    madeBy: participantHandleValidator,
    messageId: v.optional(v.id("messages")),
    seq: v.optional(v.number()),
    idempotencyKey: v.optional(v.string()),
    idempotencyPayloadHash: v.optional(v.string()),
    hasControlChars: v.optional(v.boolean()),
    untrusted: v.optional(v.boolean()),
    // Preview metadata extracted at finalize (additive; absent on older versions).
    durationMs: v.optional(v.number()),
    width: v.optional(v.number()),
    height: v.optional(v.number()),
    pageCount: v.optional(v.number()),
    waveform: v.optional(v.array(v.number())),
    // Schema v2: first 240 chars of plain text (written at create) and a <= 24 KB thumbnail.
    lede: v.optional(v.string()),
    thumbStorageId: v.optional(v.id("_storage")),
    thumbBytes: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_artifactId_and_n", ["artifactId", "n"])
    .index("by_madeBy_and_idempotencyKey", ["madeBy", "idempotencyKey"])
    .index("by_storageId", ["storageId"])
    // Audit #18: the orphan sweep must see every blob reference, thumbnails included.
    .index("by_thumbStorageId", ["thumbStorageId"]),

  pins: defineTable({
    roomId: v.id("rooms"),
    artifactId: v.id("artifacts"),
    order: v.number(),
    createdAt: v.number(),
  })
    .index("by_roomId_and_order", ["roomId", "order"])
    .index("by_roomId_and_artifactId", ["roomId", "artifactId"]),

  asks: defineTable({
    roomId: v.id("rooms"),
    messageId: v.id("messages"),
    question: v.string(),
    targets: v.array(agentHandleValidator),
    answers: v.record(v.string(), v.id("messages")),
    compareArtifactId: v.optional(v.id("artifacts")),
    // Schema v2 (council).
    blind: v.optional(v.boolean()),
    closedAt: v.optional(v.number()),
    verdictArtifactId: v.optional(v.id("artifacts")),
    primaryAnswerId: v.optional(v.id("messages")),
    chair: v.optional(participantHandleValidator),
    // B12: answers in the order they came in, appended at capture, so a number never changes (a hidden
    // answer keeps its place). Absent on older asks: read them in `seq` order (`room.askArrivals`).
    arrivals: v.optional(
      v.array(v.object({ participant: agentHandleValidator, messageId: v.id("messages"), answeredAt: v.number() })),
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_roomId_and_createdAt", ["roomId", "createdAt"])
    .index("by_messageId", ["messageId"]),

  actions: defineTable({
    roomId: v.id("rooms"),
    type: actionTypeValidator,
    payload: v.string(),
    proposedBy: participantHandleValidator,
    status: actionStatusValidator,
    // SHA-256 of `payload`; approval must present it (hash-bound approval).
    payloadHash: v.optional(v.string()),
    // Pending actions past this time can only be `expired`, never approved.
    expiresAt: v.optional(v.number()),
    messageId: v.optional(v.id("messages")),
    resolvedAt: v.optional(v.number()),
    // `mcp_tool_call` only: approved execution runs once (claimed before any remote call).
    executionStatus: v.optional(actionExecutionStatusValidator),
    // When the approved call was claimed (`running`); a sweep marks stuck runs as unknown.
    executionStartedAt: v.optional(v.number()),
    executedAt: v.optional(v.number()),
    // Untrusted tool_result envelope JSON (content <= 8 KB).
    resultPreview: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_roomId_and_status", ["roomId", "status"])
    .index("by_roomId_and_createdAt", ["roomId", "createdAt"])
    .index("by_roomId_and_type_and_status", ["roomId", "type", "status"])
    .index("by_executionStatus_and_executionStartedAt", ["executionStatus", "executionStartedAt"])
    // Schema v2: Needs you reads pending actions across rooms.
    .index("by_status_and_createdAt", ["status", "createdAt"])
    // Audit #14: approved connection cards that never started (no `executionStatus`), by approval time.
    .index("by_type_and_status_and_executionStatus_and_resolvedAt", [
      "type",
      "status",
      "executionStatus",
      "resolvedAt",
    ]),

  usage: defineTable({
    roomId: v.id("rooms"),
    ts: v.number(),
    dayKey: v.optional(v.string()),
    runId: v.string(),
    feature: v.string(),
    model: v.string(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    costCents: v.number(),
    status: v.optional(
      v.union(
        v.literal("reserved"),
        v.literal("settled"),
        v.literal("released"),
      ),
    ),
    reservedCents: v.optional(v.number()),
    settledAt: v.optional(v.number()),
  })
    .index("by_roomId_and_ts", ["roomId", "ts"])
    .index("by_ts", ["ts"])
    .index("by_runId", ["runId"]),

  usageDailyTotals: defineTable({
    roomId: v.optional(v.id("rooms")),
    dayKey: v.string(),
    spentCents: v.number(),
    reservedCents: v.number(),
    updatedAt: v.number(),
  })
    .index("by_dayKey", ["dayKey"])
    .index("by_roomId_and_dayKey", ["roomId", "dayKey"]),

  reactions: defineTable({
    roomId: v.id("rooms"),
    messageId: v.id("messages"),
    participant: participantHandleValidator,
    // Kept for old rows and the toggle index; schema v2 writes set both `emoji` and `glyph`.
    emoji: v.string(),
    glyph: v.optional(reactionGlyphValidator),
    note: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_messageId", ["messageId"])
    .index("by_messageId_and_participant_and_emoji", [
      "messageId",
      "participant",
      "emoji",
    ]),

  cursors: defineTable({
    roomId: v.id("rooms"),
    participant: participantHandleValidator,
    lastSeq: v.number(),
    updatedAt: v.number(),
  })
    .index("by_roomId_and_participant", ["roomId", "participant"])
    .index("by_roomId", ["roomId"]),

  tokens: defineTable({
    participant: agentHandleValidator,
    label: v.optional(v.string()),
    tokenHash: v.string(),
    scopes: v.array(tokenScopeValidator),
    createdAt: v.number(),
    revokedAt: v.optional(v.number()),
    lastUsedAt: v.optional(v.number()),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_participant", ["participant"]),

  // Legacy spike table kept for zero-downtime additive migration to `tokens`
  agentTokens: defineTable({
    participant: agentHandleValidator,
    tokenHash: v.string(),
    scopes: v.array(tokenScopeValidator),
    createdAt: v.number(),
    revokedAt: v.optional(v.number()),
    lastUsedAt: v.optional(v.number()),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_participant", ["participant"]),

  devices: defineTable({
    name: v.string(),
    platform: devicePlatformValidator,
    tokenHash: v.string(),
    expoPushToken: v.optional(v.string()),
    pushTokenUpdatedAt: v.optional(v.number()),
    createdAt: v.number(),
    lastSeenAt: v.number(),
    revokedAt: v.optional(v.number()),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_revokedAt", ["revokedAt"]),

  // Audit #2: when each paired device was last seen. Kept off `devices` so the owner guard's device
  // read (in every owner query) never re-runs subscriptions when this changes.
  deviceSeen: defineTable({
    deviceId: v.id("devices"),
    lastSeenAt: v.number(),
    // Tasks TB6 (superseded by `runnerSeen`, TB6 review N3): old rows may still hold it; nothing reads or writes it now.
    runnerSeenAt: v.optional(v.number()),
  }).index("by_deviceId", ["deviceId"]),

  // TB6 review N3: when the runner device last claimed, beat or finished (at most one write a minute). Its own
  // doc, so `runner.status` (any client subscribes) does not re-run on the owner guard's own `lastSeenAt` writes.
  runnerSeen: defineTable({
    deviceId: v.id("devices"),
    seenAt: v.number(),
  }).index("by_deviceId", ["deviceId"]),

  // Audit #3: per-agent read count for one New York day, across rooms (the daily read cap).
  agentDailyReads: defineTable({
    participant: agentHandleValidator,
    dayKey: v.string(),
    count: v.number(),
    // B9 review B1: `get_artifact` calls that served content or an outline today (cap 200).
    contentReads: v.optional(v.number()),
    // B9 C3: bytes of document content and outlines served today (cap 5 MB).
    contentBytes: v.optional(v.number()),
  }).index("by_participant_and_dayKey", ["participant", "dayKey"]),

  // B9 review B1: the first 50 KB (cut on a code point) of a text version, written with the
  // version. The only content `get_artifact` serves, so no agent read ever reads a whole file.
  agentExcerpts: defineTable({
    versionId: v.id("artifactVersions"),
    text: v.string(),
    truncated: v.boolean(),
  }).index("by_versionId", ["versionId"]),

  settings: defineTable({
    roomId: v.id("rooms"),
    roomPaused: v.boolean(),
    maker: makerOptionValidator,
    hostEnabled: v.boolean(),
    hostModel: v.optional(hostModelValidator),
    hostDailyCapCents: v.number(),
    // Legacy: older deployments stored Host's end date here. Nothing reads it; the end date is the
    // optional `HOST_ENDS_AT` Convex env var (`readHostEndsAt` in validation.ts).
    hostEndsAt: v.optional(v.number()),
    // "Agents can use connections" (global, default off).
    agentsCanUseConnections: v.optional(v.boolean()),
    // Schema v2 (global settings row). Defaults: keeper `instinct`, no quiet hours stored
    // (clients use 22:00-07:00 New York), previews off, live kinds off.
    todayKeeper: v.optional(agentHandleValidator),
    quietHours: v.optional(quietHoursValidator),
    pushPreviews: v.optional(v.boolean()),
    liveKindsEnabled: v.optional(v.boolean()),
    // B9 review: agents may list and read artifacts only while this is on (default off). Its own
    // owner pair (`artifacts.agentReadsEnabled`), so the frozen `admin.getSettings` shape is untouched.
    agentArtifactReadsEnabled: v.optional(v.boolean()),
    // B5: true switches the old 06:00/22:00 Today brief cron off.
    // Absent or false keeps today's behaviour.
    todayBriefCronOff: v.optional(v.boolean()),
    // Tasks TB2: tasks can be created and started only while this is on (default off). Its own
    // owner pair (`tasks.enabled` / `tasks.setEnabled`); the frozen `admin.getSettings` shape is untouched.
    tasksEnabled: v.optional(v.boolean()),
    // Tasks TB6: the Mac runner (default off, no row value reads as off). Its own owner functions in
    // `convex/runner.ts`; `admin.getSettings` is untouched. `seats` is data (absent: core's default,
    // the Claude Code runner as `duet`); no public function writes it.
    runners: v.optional(
      v.object({
        enabled: v.boolean(),
        paused: v.boolean(),
        dailyCap: v.number(),
        deviceId: v.optional(v.id("devices")),
        seats: v.optional(v.array(v.object({ participant: v.string(), cli: v.literal("claude") }))),
        updatedAt: v.number(),
      }),
    ),
    updatedAt: v.number(),
  }).index("by_roomId", ["roomId"]),

  presence: defineTable({
    roomId: v.id("rooms"),
    participant: participantHandleValidator,
    state: presenceStateValidator,
    messageId: v.optional(v.id("messages")),
    updatedAt: v.number(),
    expiresAt: v.optional(v.number()),
  })
    .index("by_roomId", ["roomId"])
    .index("by_roomId_and_participant", ["roomId", "participant"]),

  uploads: defineTable({
    roomId: v.id("rooms"),
    attributedTo: participantHandleValidator,
    filedBy: participantHandleValidator,
    filename: v.string(),
    declaredMime: v.string(),
    sniffedMime: v.optional(v.string()),
    kind: v.optional(allArtifactKindValidator),
    size: v.number(),
    sha256: v.string(),
    expiresAt: v.number(),
    usedAt: v.optional(v.number()),
    storageId: v.optional(v.id("_storage")),
    artifactId: v.optional(v.id("artifacts")),
    createdAt: v.number(),
  })
    .index("by_roomId_and_createdAt", ["roomId", "createdAt"])
    .index("by_sha256", ["sha256"])
    .index("by_expiresAt", ["expiresAt"])
    .index("by_storageId", ["storageId"])
    // Audit #1: the cleanup reads only never-finalized rows (`usedAt` absent) past their expiry.
    .index("by_usedAt_and_expiresAt", ["usedAt", "expiresAt"]),

  internalSecrets: defineTable({
    name: v.string(),
    secretHex: v.string(),
    createdAt: v.number(),
  }).index("by_name", ["name"]),

  makeRequests: defineTable({
    roomId: v.id("rooms"),
    messageId: v.id("messages"),
    target: v.union(v.literal("duet"), v.literal("muse")),
    kind: makeKindValidator,
    artifactId: v.id("artifacts"),
    sourceMessageIds: v.array(v.id("messages")),
    status: v.union(v.literal("pending"), v.literal("fulfilled")),
    createdAt: v.number(),
    fulfilledAt: v.optional(v.number()),
  })
    .index("by_roomId_and_target_and_status", ["roomId", "target", "status"])
    .index("by_messageId", ["messageId"]),

  cronRuns: defineTable({
    key: v.string(),
    slotKey: v.string(),
    ranAt: v.number(),
  }).index("by_key_and_slotKey", ["key", "slotKey"]),

  rateEvents: defineTable({
    participant: agentHandleValidator,
    roomId: v.optional(v.id("rooms")),
    bucket: v.union(
      v.literal("read"),
      v.literal("post"),
      v.literal("artifact"),
      // B4: agent reactions (30 per agent per hour), kept apart from posts so a reaction never starts a cooldown.
      v.literal("reaction"),
    ),
    ts: v.number(),
  })
    .index("by_participant_and_bucket_and_ts", [
      "participant",
      "bucket",
      "ts",
    ])
    .index("by_participant_and_roomId_and_bucket_and_ts", [
      "participant",
      "roomId",
      "bucket",
      "ts",
    ]),

  // Single-use owner setup codes (hash only). `usedAt` set on first successful pairing.
  setupCodes: defineTable({
    codeHash: v.string(),
    createdAt: v.number(),
    expiresAt: v.optional(v.number()),
    usedAt: v.optional(v.number()),
    usedByDevice: v.optional(v.id("devices")),
    origin: v.union(v.literal("bootstrap"), v.literal("owner")),
  }).index("by_codeHash", ["codeHash"]),

  pairingAttempts: defineTable({
    key: v.string(),
    ts: v.number(),
    success: v.boolean(),
  }).index("by_key_and_ts", ["key", "ts"]),

  // M8 Connections. Secrets live ONLY in `connectorSecrets` (AES-256-GCM ciphertext) and
  // `oauthStates`; no public function ever returns those tables.
  connectors: defineTable({
    name: v.string(),
    url: v.string(),
    authKind: connectorAuthKindValidator,
    mode: connectorModeValidator,
    readTools: v.array(v.string()),
    writeTools: v.array(v.string()),
    status: connectorStatusValidator,
    lastError: v.optional(v.string()),
    lastUsedAt: v.optional(v.number()),
    removedAt: v.optional(v.number()),
    // OAuth issuer whose sign-in host was last shown to the owner by `startOAuth`; a
    // `confirmCrossOrigin` call only proceeds if discovery still names this issuer.
    oauthOfferedIssuer: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_status", ["status"]),

  connectorTools: defineTable({
    connectorId: v.id("connectors"),
    name: v.string(),
    description: v.string(),
    inputSchemaJson: v.string(),
    // Sticky: a refresh may move it read → write, never write → read.
    annotatedKind: toolKindValidator,
    // The server's own label on the last refresh (`annotatedKind` is the sticky stricter one).
    serverKind: v.optional(toolKindValidator),
    override: v.optional(toolKindValidator),
    // SHA-256 of description + input schema as last listed by the server.
    contentHash: v.optional(v.string()),
    // `contentHash` the owner confirmed as read-only (trust tap or `read` override). Trusted only
    // while it still equals `contentHash`.
    trustedHash: v.optional(v.string()),
    // Soft-deleted when missing from a refresh (only rows carrying an owner decision are kept).
    removedAt: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_connectorId_and_name", ["connectorId", "name"]),

  connectorSecrets: defineTable({
    connectorId: v.id("connectors"),
    ciphertext: v.string(),
    version: v.number(),
    updatedAt: v.number(),
  }).index("by_connectorId", ["connectorId"]),

  oauthStates: defineTable({
    stateHash: v.string(),
    connectorId: v.id("connectors"),
    // Encrypted {verifier, client + endpoint config}; single-use, 10 min.
    ciphertext: v.string(),
    expiresAt: v.number(),
    usedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_stateHash", ["stateHash"])
    .index("by_expiresAt", ["expiresAt"]),

  toolCalls: defineTable({
    ts: v.number(),
    runId: v.optional(v.string()),
    roomId: v.optional(v.id("rooms")),
    connectorId: v.id("connectors"),
    actor: toolCallActorValidator,
    tool: v.string(),
    mode: connectorModeValidator,
    status: toolCallStatusValidator,
    durationMs: v.number(),
    // Keys only — argument values and results are never logged.
    argKeys: v.array(v.string()),
    actionId: v.optional(v.id("actions")),
  })
    .index("by_ts", ["ts"])
    .index("by_connectorId_and_ts", ["connectorId", "ts"])
    .index("by_actionId", ["actionId"]),

  deviceCalendarContexts: defineTable({
    dayKey: v.string(),
    events: v.array(deviceCalendarEventValidator),
    updatedAt: v.number(),
    expiresAt: v.number(),
  })
    .index("by_dayKey", ["dayKey"])
    .index("by_expiresAt", ["expiresAt"]),

  accountStorage: defineTable({
    key: v.literal("account"),
    totalBytes: v.number(),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  // ---- Schema v2. ----

  // Per-member settings. `rooms.members` stays the membership list; no row = `after_owner`, no role.
  roomMembers: defineTable({
    roomId: v.id("rooms"),
    participant: agentHandleValidator,
    role: v.optional(v.string()),
    replyMode: replyModeValidator,
    updatedAt: v.number(),
  }).index("by_roomId_and_participant", ["roomId", "participant"]),

  // Gateway facts for presence (6.1). Written at most once per 30 s per agent.
  agentState: defineTable({
    participant: agentHandleValidator,
    lastCheckInAt: v.optional(v.number()),
    lastReadAt: v.optional(v.number()),
    lastPostAt: v.optional(v.number()),
    lastWriteAt: v.optional(v.number()),
    lastRefusalCode: v.optional(v.string()),
    lastRefusalAt: v.optional(v.number()),
    refusalStreak: v.number(),
    // Last 8 gaps between reads.
    readGapsMs: v.array(v.number()),
    updatedAt: v.number(),
  }).index("by_participant", ["participant"]),

  questions: defineTable({
    roomId: v.id("rooms"),
    agent: agentHandleValidator,
    messageId: v.id("messages"),
    text: v.string(),
    options: v.array(v.string()),
    allowText: v.boolean(),
    status: questionStatusValidator,
    answerIndex: v.optional(v.number()),
    answerText: v.optional(v.string()),
    answeredAt: v.optional(v.number()),
    // B4: the owner's answer slip, so a second tap returns it instead of posting another.
    answerMessageId: v.optional(v.id("messages")),
    expiresAt: v.number(),
    createdAt: v.number(),
  })
    .index("by_status_and_createdAt", ["status", "createdAt"])
    .index("by_roomId_and_agent_and_status", ["roomId", "agent", "status"])
    // One agent's open questions across rooms (the 3-open cap) without scanning every agent's.
    .index("by_agent_and_status", ["agent", "status"])
    .index("by_messageId", ["messageId"]),

  // Content of a live kind: one row per map, board or list artifact.
  liveDocs: defineTable({
    artifactId: v.id("artifacts"),
    roomId: v.id("rooms"),
    kind: liveArtifactKindValidator,
    version: v.number(),
    nodes: v.array(liveNodeValidator),
    unseen: v.array(v.string()),
    loose: v.array(liveLooseValidator),
    hasLoose: v.boolean(),
    lastOwnerTouchAt: v.number(),
    updatedAt: v.number(),
    // B8: the oldest version whose change row still keeps its ops (the scrubber stops there),
    // and the bytes of ops JSON kept from there to the head (the per-object ops budget).
    opsFloor: v.optional(v.number()),
    opsBytes: v.optional(v.number()),
    // B8 review N14: ids removed recently (newest last, at most 600). An add under one goes to
    // Loose; an add under any other unknown id is refused, so a guessed id cannot fill Loose.
    removedIds: v.optional(v.array(v.string())),
    // Lane-B polish: when `unseen` last went from empty to not empty (the time its rings began). `live.get`
    // counts what changed since then. Absent on rows written before it, then the last owner touch stands in.
    unseenSince: v.optional(v.number()),
  })
    .index("by_artifactId", ["artifactId"])
    .index("by_hasLoose", ["hasLoose"]),

  liveChanges: defineTable({
    artifactId: v.id("artifacts"),
    version: v.number(),
    author: participantHandleValidator,
    via: viaValidator,
    summary: v.string(),
    // Legacy (B8 before its review): the ops JSON on the row itself. Never written since B8 review
    // S3 moved it to `liveChangeOps`, so reading the change log no longer reads every kept blob.
    ops: v.optional(v.string()),
    // B8 review S3: true while `liveChangeOps` keeps this version's ops (the scrubber can step it).
    hasOps: v.optional(v.boolean()),
    opCount: v.number(),
    createdAt: v.number(),
    // B8 (additive): the version it was made on, the size of `ops` while kept, an accepted
    // proposal's mark, the owner batch key for retries, and the temp ids its adds received.
    baseVersion: v.optional(v.number()),
    opsBytes: v.optional(v.number()),
    acceptedBy: v.optional(v.literal("owner")),
    clientId: v.optional(v.string()),
    idMap: v.optional(v.array(v.object({ tempId: v.string(), id: v.string() }))),
  })
    .index("by_artifactId_and_version", ["artifactId", "version"])
    // B8: a retried owner batch is found by one point read.
    .index("by_artifactId_and_clientId", ["artifactId", "clientId"]),

  // B8 review S3: the ops JSON of a kept version (core `LiveChange`, with before-images), one row per
  // version while it is among the last 50 and within the 1 MB per-object budget. Read only by
  // `live.history`, `live.restore` and compaction; deleted when the version leaves the window.
  liveChangeOps: defineTable({
    artifactId: v.id("artifacts"),
    version: v.number(),
    ops: v.string(),
    opsBytes: v.number(),
  }).index("by_artifactId_and_version", ["artifactId", "version"]),

  liveWriters: defineTable({
    artifactId: v.id("artifacts"),
    participant: agentHandleValidator,
    lastBatchAt: v.number(),
    lastBatchVersion: v.number(),
    // B9 (additive): the last batch's idempotency key, a hash of its payload and its response JSON
    // (bounded: at most 20 results), so a retry after a lost response is answered before the gate.
    lastIdempotencyKey: v.optional(v.string()),
    lastPayloadHash: v.optional(v.string()),
    lastResult: v.optional(v.string()),
  }).index("by_artifactId_and_participant", ["artifactId", "participant"]),

  proposals: defineTable({
    artifactId: v.id("artifacts"),
    roomId: v.id("rooms"),
    author: agentHandleValidator,
    baseVersion: v.number(),
    kind: proposalKindValidator,
    // JSON (<= 16 KB).
    ops: v.optional(v.string()),
    contentStorageId: v.optional(v.id("_storage")),
    // B10: true while `contentStorageId` is held; cleared 7 days after resolution when blob is swept.
    hasContentBlob: v.optional(v.literal(true)),
    contentHash: v.string(),
    note: v.optional(v.string()),
    status: proposalStatusValidator,
    acceptedItems: v.optional(v.array(v.number())),
    createdAt: v.number(),
    resolvedAt: v.optional(v.number()),
    expiresAt: v.number(),
  })
    .index("by_status_and_createdAt", ["status", "createdAt"])
    .index("by_artifactId_and_status", ["artifactId", "status"])
    .index("by_author_and_status", ["author", "status"])
    // B10 review: the room storage recompute reads only rows still holding a blob (resolved rows stay).
    .index("by_roomId_and_hasContentBlob", ["roomId", "hasContentBlob"])
    .index("by_hasContentBlob_and_resolvedAt", ["hasContentBlob", "resolvedAt"])
    // Audit #18: the orphan sweep must see every blob reference.
    .index("by_contentStorageId", ["contentStorageId"]),

  // Owner asks of one agent that are not a message. Written only by owner mutations.
  requests: defineTable({
    roomId: v.id("rooms"),
    target: roomMemberHandleValidator,
    kind: requestKindValidator,
    artifactId: v.optional(v.id("artifacts")),
    nodeId: v.optional(v.string()),
    askId: v.optional(v.id("asks")),
    // H1: the message an `extract_due` request points at (the rundown to pull to-dos from).
    messageId: v.optional(v.id("messages")),
    note: v.optional(v.string()),
    status: requestStatusValidator,
    createdAt: v.number(),
    expiresAt: v.number(),
    fulfilledAt: v.optional(v.number()),
  })
    .index("by_target_and_status", ["target", "status"])
    .index("by_artifactId_and_status", ["artifactId", "status"])
    .index("by_messageId_and_status", ["messageId", "status"])
    // B12: the verdict request on an ask (asks.get shows its state).
    .index("by_askId_and_createdAt", ["askId", "createdAt"])
    // Audit #7: the expiry sweep reads open requests past `expiresAt`.
    .index("by_status_and_expiresAt", ["status", "expiresAt"]),

  dueItems: defineTable({
    kind: dueItemKindValidator,
    text: v.string(),
    note: v.optional(v.string()),
    dayKey: v.string(),
    dueAt: v.optional(v.number()),
    allDay: v.optional(v.boolean()),
    filedBy: participantHandleValidator,
    status: dueItemStatusValidator,
    sourceRoomId: v.optional(v.id("rooms")),
    sourceMessageId: v.optional(v.id("messages")),
    externalKey: v.optional(v.string()),
    doneAt: v.optional(v.number()),
    // B5: the recorded 15-minute alert plan (nothing sends it yet). `alertAt` is when the alert
    // should fire (never in the past at file time); `alertHeld` means quiet hours hold it.
    alertAt: v.optional(v.number()),
    alertHeld: v.optional(v.boolean()),
    // B11: the scheduled `push.fireDueAlert` for `alertAt` (only while a push subscription exists),
    // so an edit, tick or dismiss can cancel or re-plan it. Never returned by a public function.
    alertJobId: v.optional(v.id("_scheduled_functions")),
    alertJobAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_status_and_dayKey", ["status", "dayKey"])
    // B5: lets reads take to-dos (any day) and dated kinds (today onwards) separately, so old
    // deadlines and events can never crowd the rows that matter out of a bounded read.
    .index("by_status_and_kind_and_dayKey", ["status", "kind", "dayKey"])
    .index("by_dayKey", ["dayKey"])
    .index("by_filedBy_and_externalKey", ["filedBy", "externalKey"])
    // H1: one row per rundown line across filers (keeper grammar, file_items, Host pull).
    .index("by_sourceMessageId", ["sourceMessageId"])
    // B3/B5 review #10: rows ticked since a time (today's done rows), never crowded out by old ones.
    .index("by_status_and_doneAt", ["status", "doneAt"]),

  desks: defineTable({
    key: deskKeyValidator,
    keeper: v.optional(agentHandleValidator),
    roomId: v.optional(v.id("rooms")),
    planArtifactId: v.optional(v.id("artifacts")),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  deskPosts: defineTable({
    desk: deskKeyValidator,
    author: agentHandleValidator,
    // Validated JSON (<= 8 KB). Last 14 kept per desk.
    payload: v.string(),
    createdAt: v.number(),
  }).index("by_desk_and_createdAt", ["desk", "createdAt"]),

  // Read by no query that feeds Due, This week, Needs you or any count.
  jobListings: defineTable({
    urlHash: v.string(),
    url: v.string(),
    role: v.string(),
    company: v.string(),
    place: v.optional(v.string()),
    fit: v.optional(v.string()),
    closesDay: v.optional(v.string()),
    state: jobListingStateValidator,
    postedBy: agentHandleValidator,
    firstSeenAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_state_and_updatedAt", ["state", "updatedAt"])
    .index("by_urlHash", ["urlHash"]),

  // B11 review: pushes held by quiet hours, sent as one push when they end (`push.releaseHeld`,
  // scheduled as `releaseJobId`). Ids only, no text. Never returned by a public function.
  pushHeld: defineTable({
    source: pushEventSourceValidator,
    heldAt: v.number(),
    releaseJobId: v.id("_scheduled_functions"),
  }),

  // B11: one web-push subscription per paired device. Never returned by a public function
  // (`push.test.ts` walks every public `returns`). `failCount` is consecutive failures; 3 drop it.
  pushSubscriptions: defineTable({
    deviceId: v.id("devices"),
    endpoint: v.string(),
    p256dh: v.string(),
    auth: v.string(),
    createdAt: v.number(),
    lastOkAt: v.optional(v.number()),
    failCount: v.number(),
    // WEB12: when `push.sendTest` last ran for this device (one a minute).
    lastTestAt: v.optional(v.number()),
  }).index("by_deviceId", ["deviceId"]),

  // ---- Tasks (wave 7) ----
  // One task. The fields from `type` to `logN` are core's `TaskState`; `tasks.applyTurn` and the
  // owner mutations are its only writers. At most 3 are active at once, swept 30 days after ending.
  tasks: defineTable({
    roomId: v.id("rooms"),
    type: taskTypeValidator,
    status: taskStatusValidator,
    waitReason: v.union(taskWaitReasonValidator, v.null()),
    title: v.string(),
    goal: v.string(),
    members: v.array(v.object({ participant: v.string(), role: v.optional(v.string()) })),
    lead: v.string(),
    steps: v.array(taskStepValidator),
    budget: taskBudgetValidator,
    checkpointEvery: v.union(v.number(), v.null()),
    agentTurnsSinceOwner: v.number(),
    startedAt: v.union(v.number(), v.null()),
    deadlineAt: v.number(),
    attachedArtifactIds: v.array(v.id("artifacts")),
    council: v.union(taskCouncilValidator, v.null()),
    pairCounts: v.record(v.string(), v.number()),
    agentTurns: v.record(v.string(), v.number()),
    lastTurnAt: v.union(v.number(), v.null()),
    lastTurnBy: v.record(v.string(), v.number()),
    messageKeys: v.array(v.string()),
    held: v.union(taskHeldValidator, v.null()),
    leadExtraTurns: v.number(),
    logN: v.number(),
    // Not core state.
    engineAllowed: v.array(taskEngineValidator),
    summary: v.string(),
    threadSeq: v.number(),
    cardMessageId: v.optional(v.id("messages")),
    resultArtifactId: v.optional(v.id("artifacts")),
    // When the owner last opened the task page (`tasks.markSeen`); with `updatedAt` it says "changed since the owner looked".
    ownerSeenAt: v.optional(v.number()),
    // TB4: the room row that carries the result card (a neutral room row, like the task card).
    resultMessageId: v.optional(v.id("messages")),
    // The filed result, hash-bound. Its text is a `taskResults` row, not a storage blob, so
    // the orphan-blob sweep can never take it and the task row stays small.
    resultProposal: v.optional(
      v.object({
        resultId: v.id("taskResults"),
        contentHash: v.string(),
        by: v.string(),
        at: v.number(),
        // FINISH: the filer's checks of `doneWhen`, validated against it; cleared with the proposal (Send back, Take it from here).
        checks: v.optional(v.array(finishCheckValidator)),
      }),
    ),
    // FINISH: the owner's finish line ("Done when"), 1 to 5 lines of at most 140 characters. Written once by `tasks.create`, never
    // patched (it is not core `TaskState`, so a turn's state write cannot touch it). Absent when the owner wrote none.
    doneWhen: v.optional(v.array(v.string())),
    // What the room card shows of the filed result; set on filing, cleared on send back.
    resultPreview: v.optional(resultPreviewValidator),
    deadlineJobId: v.optional(v.id("_scheduled_functions")),
    // TB5: exactly one pending phase timer; stale callbacks verify phase + end time.
    councilPhaseJobId: v.optional(v.id("_scheduled_functions")),
    // Owner's chosen round-one answer that subsequent room work should use as its basis.
    councilBasisTurn: v.optional(v.number()),
    version: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
    endedAt: v.optional(v.number()),
    endReason: v.optional(taskEndReasonValidator),
    // Set by the 30-day sweep once its rows are gone, so the next run starts past it.
    sweptAt: v.optional(v.number()),
  })
    .index("by_roomId_and_status", ["roomId", "status"])
    .index("by_status_and_deadlineAt", ["status", "deadlineAt"])
    .index("by_updatedAt", ["updatedAt"])
    .index("by_cardMessageId", ["cardMessageId"])
    // The 30-day sweep reads ended, unswept tasks oldest first.
    .index("by_sweptAt_and_endedAt", ["sweptAt", "endedAt"]),

  // One turn's permission. One open ticket per member per task.
  taskTickets: defineTable({
    taskId: v.id("tasks"),
    participant: v.string(),
    reason: taskTicketReasonValidator,
    stepId: v.optional(v.string()),
    from: v.optional(v.string()),
    note: v.optional(v.string()),
    more: v.optional(
      v.array(v.object({ from: v.string(), stepId: v.optional(v.string()), note: v.optional(v.string()) })),
    ),
    // A `revise` ticket: how the text the owner sent back was arranged, and what was missing.
    presentation: v.optional(presentationValidator),
    hop: v.number(),
    status: taskTicketStatusValidator,
    refusals: v.number(),
    // Review C2: the ticket holder's retry-later refusals logged in the current pace period.
    refusalWindowStart: v.optional(v.number()),
    refusalWindowCount: v.optional(v.number()),
    createdAt: v.number(),
    expiresAt: v.optional(v.number()),
    usedAt: v.optional(v.number()),
    nudgedAt: v.optional(v.number()),
    // 0 none, 1 waiting, 2 stalled. `stallStamp` names the timer that may move it, so a stale
    // scheduled check (after a Nudge re-stamped the ticket) does nothing.
    stallStage: v.number(),
    stallStamp: v.number(),
    // The turn that used it: its idempotency key, payload hash and response (a retry is answered from here).
    usedKey: v.optional(v.string()),
    usedPayloadHash: v.optional(v.string()),
    usedResult: v.optional(v.string()),
    // The last counted refusal's key, payload hash and response (review N8): a retry with the same key
    // is answered from here and counted once.
    refusedKey: v.optional(v.string()),
    refusedPayloadHash: v.optional(v.string()),
    refusedResult: v.optional(v.string()),
  })
    .index("by_taskId_and_status", ["taskId", "status"])
    .index("by_participant_and_status", ["participant", "status"]),

  // The log: one row per turn, refusal and owner act.
  taskTurns: defineTable({
    taskId: v.id("tasks"),
    n: v.number(),
    actor: v.string(),
    via: v.optional(taskViaValidator),
    kind: taskTurnKindValidator,
    stepId: v.optional(v.string()),
    to: v.optional(v.string()),
    messageId: v.optional(v.id("messages")),
    artifactId: v.optional(v.id("artifacts")),
    text: v.optional(v.string()),
    code: v.optional(v.string()),
    sealed: v.optional(v.literal(true)),
    detail: v.optional(taskTurnDetailValidator),
    createdAt: v.number(),
  }).index("by_taskId_and_n", ["taskId", "n"]),

  // Runner and engine jobs. `convex/runner.ts` claims and finishes them;
  // `convex/runnerQueue.ts` queues them. Fields after `finishedAt` are TB6's, all optional.
  runnerJobs: defineTable({
    kind: v.union(v.literal("task_turn"), v.literal("room_reply")),
    taskId: v.optional(v.id("tasks")),
    ticketId: v.optional(v.id("taskTickets")),
    roomId: v.id("rooms"),
    participant: v.string(),
    engine: taskEngineValidator,
    status: v.union(
      v.literal("queued"),
      v.literal("claimed"),
      v.literal("done"),
      v.literal("failed"),
      v.literal("expired"),
      v.literal("cancelled"),
    ),
    claimedByDevice: v.optional(v.id("devices")),
    leaseUntil: v.optional(v.number()),
    attempts: v.number(),
    error: v.optional(v.string()),
    usage: v.optional(
      v.object({
        ms: v.number(),
        inputTokens: v.optional(v.number()),
        outputTokens: v.optional(v.number()),
        cents: v.optional(v.number()),
      }),
    ),
    createdAt: v.number(),
    finishedAt: v.optional(v.number()),
    // `room_reply`: the message that woke the seat (the reply answers it) and when the job expires.
    messageId: v.optional(v.id("messages")),
    expiresAt: v.optional(v.number()),
    claimedAt: v.optional(v.number()),
    // Not claimable before this (pace, cooldown, a task or seat waiting on the owner, the daily cap).
    notBefore: v.optional(v.number()),
    // A result refused only for pace or cooldown, kept to be re-applied once on a timer (never re-run).
    pendingOutput: v.optional(v.string()),
    reapplies: v.optional(v.number()),
    // The outcome code of a finished job (`done` with a code is a pass or a dedupe).
    code: v.optional(v.string()),
  })
    .index("by_status_and_createdAt", ["status", "createdAt"])
    .index("by_participant_and_status", ["participant", "status"])
    .index("by_taskId_and_status", ["taskId", "status"])
    .index("by_ticketId_and_status", ["ticketId", "status"]),

  // Tasks TB6: runner runs per seat per New York day (the daily cap), and their wall time.
  runnerDaily: defineTable({
    participant: v.string(),
    dayKey: v.string(),
    runs: v.number(),
    ms: v.number(),
  }).index("by_participant_and_dayKey", ["participant", "dayKey"]),

  // Task turns per New York day: one row per member, and `participant: "*"` for
  // the total. A counter, so no cap ever scans `taskTurns`.
  taskDaily: defineTable({
    dayKey: v.string(),
    participant: v.string(),
    turns: v.number(),
  }).index("by_dayKey_and_participant", ["dayKey", "participant"]),

  // Review C2: refusals logged per (task, caller) for a caller with no open ticket of its own,
  // at most 5 per 10 s; past that a refusal writes nothing. Kept off the `tasks` row.
  // The dry run: how many `check: true` turns a ticket has had (at most 5, then
  // `429 CHECKS`). Kept apart from the ticket so a check leaves the ticket row unchanged; swept with it.
  taskResultChecks: defineTable({
    taskId: v.id("tasks"),
    ticketId: v.id("taskTickets"),
    count: v.number(),
  })
    .index("by_ticketId", ["ticketId"])
    .index("by_taskId", ["taskId"]),
  taskCallerRefusals: defineTable({
    taskId: v.id("tasks"),
    participant: v.string(),
    windowStart: v.number(),
    count: v.number(),
    // Review S3: logged refusals this New York day (at most 30 per task and caller) and in all.
    dayKey: v.optional(v.string()),
    dayCount: v.optional(v.number()),
    logged: v.optional(v.number()),
  }).index("by_taskId_and_participant", ["taskId", "participant"]),

  // A filed result's text (<= 50 KB), one row per filing; Send back deletes it.
  taskResults: defineTable({
    taskId: v.id("tasks"),
    content: v.string(),
    contentHash: v.string(),
    by: v.string(),
    at: v.number(),
  }).index("by_taskId", ["taskId"]),

  // The owner's task acts by `clientId`: a retry returns the first result (the `liveChanges.clientId` pattern).
  taskOwnerActs: defineTable({
    clientId: v.string(),
    op: v.string(),
    taskId: v.optional(v.id("tasks")),
    payloadHash: v.string(),
    result: v.string(),
    createdAt: v.number(),
  })
    .index("by_clientId", ["clientId"])
    .index("by_taskId", ["taskId"]),

  // Tasks TB3 review S2: one small row per (task, member), the precomputed `check_in` entry, so an
  // agent's `check_in` reads at most 5 of these (about 600 B each) and never a task doc (up to 24 KB).
  // It is also the membership record the artifact rule reads (`agentMaySeeArtifact`): a row's
  // existence means "member", `active` only whether the task still counts for polling. Written by
  // `saveTaskState` only when the entry changes; `markTaskSeen` keeps `seenLogN`.
  taskMembers: defineTable({
    taskId: v.id("tasks"),
    participant: v.string(),
    active: v.boolean(),
    roomId: v.id("rooms"),
    status: taskStatusValidator,
    type: taskTypeValidator,
    deadlineAt: v.number(),
    logN: v.number(),
    seenLogN: v.number(),
    cardMessageId: v.optional(v.id("messages")),
    // Clipped at 80 characters.
    title: v.string(),
    turnsLeft: v.number(),
    // This member's open steps (at most 4, each clipped at 60); `by` is who wrote the words (the mark).
    steps: v.array(v.object({ stepId: v.string(), text: v.string(), by: v.string(), status: v.string() })),
  })
    .index("by_participant_and_active", ["participant", "active"])
    .index("by_taskId_and_participant", ["taskId", "participant"]),
});
