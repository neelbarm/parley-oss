/**
 * Ownership: Shared Zod schemas for block catalog, messages, artifacts, gateway inputs, and domain models (`packages/core/src/schemas.ts`).
 */

import { z } from "zod";
import {
  ACTION_STATUSES,
  ACTION_TYPES,
  AGENT_HANDLES,
  ALL_ARTIFACT_KINDS,
  KNOWN_ARTIFACT_KINDS,
  DEVICE_PLATFORMS,
  HOST_MODELS,
  INLINE_ARTIFACT_KINDS,
  MAKER_OPTIONS,
  MAKE_KINDS,
  MAX_ARTIFACT_BYTES,
  MAX_ARTIFACT_ID_CHARS,
  MAX_ARTIFACT_TITLE_CHARS,
  MAX_CLIENT_ID_CHARS,
  MAX_DEVICE_NAME_CHARS,
  MAX_EMOJI_CHARS,
  MAX_EXPO_PUSH_TOKEN_CHARS,
  MAX_IDEMPOTENCY_KEY_CHARS,
  MAX_MESSAGE_CHARS,
  MAX_READ_LIMIT,
  MAX_REPLY_TO_CHARS,
  MAX_ROOM_NAME_CHARS,
  MAX_ROOM_PURPOSE_CHARS,
  MAX_ROOM_SLUG_CHARS,
  MAX_SETUP_CODE_CHARS,
  MAX_TOKEN_LABEL_CHARS,
  MAX_TOPIC_CHARS,
  MAX_ANY_UPLOAD_BYTES,
  MESSAGE_STATUS_VALUES,
  PARTICIPANT_HANDLES,
  PARTICIPANT_MODES,
  PRESENCE_STATES,
  QUESTION_STATUSES,
  REPLY_MODES,
  ROOM_MEMBER_HANDLES,
  SCHEMA_V2_LIMITS,
  TOKEN_SCOPES,
  VIA_VALUES,
  type AllArtifactKind,
  type InlineArtifactKind,
} from "./constants";
import { hasControlOrBidiChars } from "./text";

export const httpsUrlSchema = z
  .string()
  .min(1)
  .max(2048)
  .refine((value) => {
    try {
      const parsed = new URL(value);
      return parsed.protocol === "https:";
    } catch {
      return false;
    }
  }, "URL must be a valid https:// URL");

export const headingBlockSchema = z
  .object({
    type: z.literal("heading"),
    level: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
    text: z.string().min(1).max(300),
  })
  .strict();

export const textBlockSchema = z
  .object({
    type: z.literal("text"),
    text: z.string().min(1).max(20_000),
  })
  .strict();

export const checklistItemSchema = z
  .object({
    id: z.string().min(1).max(80),
    text: z.string().min(1).max(1000),
    done: z.boolean().optional(),
  })
  .strict();

export const checklistBlockSchema = z
  .object({
    type: z.literal("checklist"),
    items: z.array(checklistItemSchema).min(1).max(200),
  })
  .strict();

export const tableBlockSchema = z
  .object({
    type: z.literal("table"),
    headers: z.array(z.string().min(1).max(200)).min(1).max(20),
    rows: z.array(z.array(z.string().max(1000))).max(500),
  })
  .strict()
  .refine(
    (table) => table.rows.every((row) => row.length === table.headers.length),
    "Every table row must have the same number of cells as headers",
  );

export const calloutBlockSchema = z
  .object({
    type: z.literal("callout"),
    tone: z.enum(["info", "warn", "danger", "tip"]).optional(),
    title: z.string().min(1).max(200).optional(),
    text: z.string().min(1).max(5000),
  })
  .strict();

export const linkListBlockSchema = z
  .object({
    type: z.literal("link_list"),
    items: z
      .array(
        z
          .object({
            label: z.string().min(1).max(200),
            url: httpsUrlSchema,
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict();

export const draftBlockSchema = z
  .object({
    type: z.literal("draft"),
    recipient: z.string().min(1).max(200).optional(),
    subject: z.string().min(1).max(300).optional(),
    text: z.string().min(1).max(20_000),
  })
  .strict();

/**
 * The lead's text of a task result, written by Parley only. `credited` sits on the
 * first block of a card: the members who took a turn, kept because the turn rows are swept after 30 days.
 * `validateArtifactContent` refuses it from every agent path.
 */
export const reportBlockSchema = z
  .object({
    type: z.literal("report"),
    text: z.string().min(1).max(20_000),
    credited: z
      .array(z.object({ handle: z.string().min(1).max(64), name: z.string().min(1).max(80) }).strict())
      .max(8)
      .optional(),
  })
  .strict();

export const blockSchema = z.discriminatedUnion("type", [
  headingBlockSchema,
  textBlockSchema,
  checklistBlockSchema,
  tableBlockSchema,
  calloutBlockSchema,
  linkListBlockSchema,
  draftBlockSchema,
  reportBlockSchema,
]);
export type Block = z.infer<typeof blockSchema>;

export const blocksArtifactSchema = z
  .object({
    blocks: z.array(blockSchema).min(1).max(200),
  })
  .strict();
export type BlocksArtifact = z.infer<typeof blocksArtifactSchema>;

export const BLOCKS_SCHEMA_DESCRIPTION = `For kind="blocks", content MUST be a JSON string matching {"blocks": Block[]} where each Block is one of:
1. {"type":"heading","level":1|2|3 (optional),"text":"..."}
2. {"type":"text","text":"..."}
3. {"type":"checklist","items":[{"id":"stable-id","text":"...","done":false (optional)}]}
4. {"type":"table","headers":["Col1","Col2"],"rows":[["a","b"]]}
5. {"type":"callout","tone":"info"|"warn"|"danger"|"tip" (optional),"title":"..." (optional),"text":"..."}
6. {"type":"link_list","items":[{"label":"...","url":"https://..."}]}
7. {"type":"draft","recipient":"..." (optional),"subject":"..." (optional),"text":"..."}
Unknown block types or extra fields are rejected with 422.`;

export const participantHandleSchema = z.enum(PARTICIPANT_HANDLES);
export const agentHandleSchema = z.enum(AGENT_HANDLES);
export const roomMemberHandleSchema = z.enum(ROOM_MEMBER_HANDLES);
export const participantModeSchema = z.enum(PARTICIPANT_MODES);
export const tokenScopeSchema = z.enum(TOKEN_SCOPES);
export const allArtifactKindSchema = z.enum(ALL_ARTIFACT_KINDS);
/** Client-side tolerant kind: accepts known kinds plus any unknown future kind from a newer server. */
export type ArtifactKind = AllArtifactKind | (string & {});
export const tolerantArtifactKindSchema = z.string().min(1) as z.ZodType<ArtifactKind>;
/** Parser-side schema: stored kinds plus `map`, `board`, `list`. */
export const knownArtifactKindSchema = z.enum(KNOWN_ARTIFACT_KINDS);
export const inlineArtifactKindSchema = z.enum(INLINE_ARTIFACT_KINDS);
export const viaSchema = z.enum(VIA_VALUES);
export const messageStatusSchema = z.enum(MESSAGE_STATUS_VALUES);
export const makerOptionSchema = z.enum(MAKER_OPTIONS);
export const actionTypeSchema = z.enum(ACTION_TYPES);
export const actionStatusSchema = z.enum(ACTION_STATUSES);
export const devicePlatformSchema = z.enum(DEVICE_PLATFORMS);
export const hostModelSchema = z.enum(HOST_MODELS);
export const makeKindSchema = z.enum(MAKE_KINDS);
export const presenceStateSchema = z.enum(PRESENCE_STATES);
export const replyModeSchema = z.enum(REPLY_MODES);

export const versionPreviewSchema = z.object({
  bytes: z.number(),
  mime: z.string(),
  durationMs: z.number().nullable().optional(),
  width: z.number().nullable().optional(),
  height: z.number().nullable().optional(),
  pageCount: z.number().nullable().optional(),
  waveform: z.array(z.number()).nullable().optional(),
});
export type VersionPreview = z.infer<typeof versionPreviewSchema>;

/**
 * Optional v5 fields on a feed row (additive, B4): the glyph view of reactions, the question card and the answer link.
 * A row cached with these must read back with them, so the strict message shape names them. The glyph list mirrors
 * `REACTION_GLYPHS` (kept literal here: `reactions.ts` imports modules that import this one; a test pins them equal).
 */
export const glyphGroupSchema = z
  .object({
    glyph: z.enum(["yes", "no", "keep", "unclear", "later", "pass"]),
    participants: z.array(participantHandleSchema).max(8),
    notes: z.array(z.object({ participant: participantHandleSchema, note: z.string().max(SCHEMA_V2_LIMITS.reactionNoteChars) }).strict()).max(8),
  })
  .strict();
export type GlyphGroup = z.infer<typeof glyphGroupSchema>;

export const questionViewSchema = z
  .object({
    id: z.string().min(1).max(128),
    agent: agentHandleSchema,
    text: z.string().max(SCHEMA_V2_LIMITS.questionTextChars * 4),
    options: z.array(z.string().max(SCHEMA_V2_LIMITS.questionOptionChars * 4)).max(SCHEMA_V2_LIMITS.questionOptionsMax),
    allowText: z.boolean(),
    status: z.enum(QUESTION_STATUSES),
    answerIndex: z.number().int().min(0).nullable(),
    answerText: z.string().max(MAX_MESSAGE_CHARS).nullable(),
    answeredAt: z.number().nullable(),
    answerMessageId: z.string().min(1).max(128).nullable(),
    expiresAt: z.number(),
    createdAt: z.number(),
  })
  .strict();
export type QuestionView = z.infer<typeof questionViewSchema>;

export const messageSchema = z
  .object({
    id: z.string().min(1).max(128),
    roomId: z.string().min(1).max(128).optional(),
    seq: z.number().int().min(1),
    author: participantHandleSchema,
    authorType: z.enum(["human", "agent"]),
    text: z.string().max(MAX_MESSAGE_CHARS),
    replyTo: z.string().min(1).max(128).nullable().optional(),
    mentions: z.array(participantHandleSchema),
    artifactId: z.string().min(1).max(128).nullable().optional(),
    artifactVersion: z.number().int().min(1).nullable().optional(),
    askId: z.string().min(1).max(128).nullable().optional(),
    topic: z.string().max(MAX_TOPIC_CHARS).nullable().optional(),
    via: viaSchema,
    clientId: z.string().max(MAX_CLIENT_ID_CHARS).nullable().optional(),
    status: messageStatusSchema.optional(),
    hop: z.number().int().min(0),
    hasControlChars: z.boolean().optional(),
    createdAt: z.number(),
    // v5 additions, all optional so older rows and older clients still parse.
    glyphs: z.array(glyphGroupSchema).max(6).optional(),
    questionId: z.string().min(1).max(128).nullable().optional(),
    answerToQuestionId: z.string().min(1).max(128).nullable().optional(),
    question: questionViewSchema.nullable().optional(),
  })
  .strict();
export type RoomMessage = z.infer<typeof messageSchema>;

export const artifactSchema = z.object({
  id: z.string().min(1).max(128),
  roomId: z.string().min(1).max(128),
  author: participantHandleSchema,
  title: z.string().min(1).max(MAX_ARTIFACT_TITLE_CHARS),
  kind: knownArtifactKindSchema,
  currentVersion: z.number().int().min(1),
  filedBy: participantHandleSchema.nullable().optional(),
  ticks: z.record(z.string().max(80), z.boolean()).optional(),
  slug: z.string().max(80).nullable().optional(),
  hasControlChars: z.boolean().optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
  preview: versionPreviewSchema.nullable().optional(),
});
export type RoomArtifact = z.infer<typeof artifactSchema>;

export const artifactVersionSchema = z.object({
  id: z.string().min(1).max(128),
  artifactId: z.string().min(1).max(128),
  n: z.number().int().min(1),
  kind: knownArtifactKindSchema,
  title: z.string().min(1).max(MAX_ARTIFACT_TITLE_CHARS),
  mime: z.string().min(1).max(200),
  size: z.number().int().min(0),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  madeBy: participantHandleSchema,
  url: httpsUrlSchema.nullable().optional(),
  hasStorage: z.boolean().optional(),
  hasControlChars: z.boolean().optional(),
  createdAt: z.number(),
  preview: versionPreviewSchema.nullable().optional(),
});
export type ArtifactVersionMeta = z.infer<typeof artifactVersionSchema>;

export const participantSchema = z
  .object({
    handle: participantHandleSchema,
    kind: z.enum(["owner", "agent", "host"]),
    displayName: z.string().min(1).max(80),
    accent: z.string().min(1).max(32),
    avatar: z.string().min(1).max(32).optional(),
    mode: participantModeSchema,
    ping: z
      .object({
        smsNumber: z.string().max(40).optional(),
        appUrl: httpsUrlSchema.optional(),
        label: z.string().max(60).optional(),
      })
      .strict()
      .optional(),
    paused: z.boolean(),
  })
  .strict();
export type ParticipantInfo = z.infer<typeof participantSchema>;

export const askSchema = z
  .object({
    id: z.string().min(1).max(128),
    messageId: z.string().min(1).max(128),
    question: z.string().min(1).max(MAX_MESSAGE_CHARS),
    targets: z.array(agentHandleSchema),
    answers: z.record(z.string(), z.string()),
    compareArtifactId: z.string().min(1).max(128).nullable().optional(),
    createdAt: z.number(),
    updatedAt: z.number(),
  })
  .strict();
export type RoomAsk = z.infer<typeof askSchema>;

export const pendingActionSchema = z
  .object({
    id: z.string().min(1).max(128),
    type: actionTypeSchema,
    payload: z.string().max(16_384),
    proposedBy: participantHandleSchema,
    status: actionStatusSchema,
    createdAt: z.number(),
    resolvedAt: z.number().nullable().optional(),
  })
  .strict();
export type PendingAction = z.infer<typeof pendingActionSchema>;

export const pinSchema = z
  .object({
    artifactId: z.string().min(1).max(128),
    order: z.number().int().min(0).max(3),
  })
  .strict();
export type RoomPin = z.infer<typeof pinSchema>;

export const settingsSchema = z
  .object({
    roomPaused: z.boolean(),
    maker: makerOptionSchema,
    hostEnabled: z.boolean(),
    hostDailyCapCents: z.number().int().min(0),
    hostEndsAt: z.number().nullable(),
    updatedAt: z.number(),
  })
  .strict();
export type RoomSettings = z.infer<typeof settingsSchema>;

export const roomSlugSchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_ROOM_SLUG_CHARS)
  .regex(/^[a-z0-9-]+$/, "Room slug must contain only lowercase letters, numbers, and hyphens");

export const ownerRoomCreateInputSchema = z
  .object({
    name: z.string().trim().min(1).max(MAX_ROOM_NAME_CHARS),
    purpose: z.string().trim().max(MAX_ROOM_PURPOSE_CHARS).optional(),
    members: z.array(roomMemberHandleSchema).max(ROOM_MEMBER_HANDLES.length),
  })
  .strict();

/** Owner guidance for a room, served to agents as owner text. Newlines allowed. */
export const roomGuidanceSchema = z
  .string()
  .trim()
  .max(SCHEMA_V2_LIMITS.roomGuidanceChars)
  .refine((s) => !hasControlOrBidiChars(s), "Guidance must not contain control or bidi characters");

/** A member's role word in one room (e.g. "skeptic"), at most 40 chars, one line. */
export const memberRoleSchema = z
  .string()
  .trim()
  .max(SCHEMA_V2_LIMITS.memberRoleChars)
  .refine((s) => !/[\r\n]/.test(s) && !hasControlOrBidiChars(s), "Role must be one line of plain text");

export const ownerRoomUpdateInputSchema = z
  .object({
    name: z.string().trim().min(1).max(MAX_ROOM_NAME_CHARS).optional(),
    purpose: z.union([z.string().trim().max(MAX_ROOM_PURPOSE_CHARS), z.null()]).optional(),
    members: z.array(roomMemberHandleSchema).max(ROOM_MEMBER_HANDLES.length).optional(),
    order: z.number().finite().optional(),
    paused: z.boolean().optional(),
    // Omitted leaves guidance unchanged; null or "" clears it.
    guidance: z.union([roomGuidanceSchema, z.null()]).optional(),
  })
  .strict();

/** `roomMembers.set`: role and/or reply mode for one agent in one room. Null or "" clears the role. */
export const ownerRoomMemberSetInputSchema = z
  .object({
    participant: agentHandleSchema,
    role: z.union([memberRoleSchema, z.null()]).optional(),
    replyMode: replyModeSchema.optional(),
  })
  .strict()
  .refine((v) => v.role !== undefined || v.replyMode !== undefined, "Pass a role, a reply mode, or both");

/** One agent's settings in one room as `roomMembers.list` returns them. */
export const roomMemberSettingsSchema = z
  .object({
    participant: agentHandleSchema,
    role: z.string().max(SCHEMA_V2_LIMITS.memberRoleChars).nullable(),
    replyMode: replyModeSchema,
    updatedAt: z.number().nullable(),
  })
  .strict();
export type RoomMemberSettings = z.infer<typeof roomMemberSettingsSchema>;

// Gateway boundary schemas (all .strict() and all strings bounded with .max())
export const readCursorInputSchema = z
  .object({
    room: roomSlugSchema.optional(),
    since_cursor: z.number().int().min(0).optional(),
    limit: z.number().int().min(1).max(MAX_READ_LIMIT).optional(),
  })
  .strict();

export const postMessageInputSchema = z
  .object({
    room: roomSlugSchema.optional(),
    text: z.string().trim().min(1).max(MAX_MESSAGE_CHARS),
    reply_to: z.string().trim().min(1).max(MAX_REPLY_TO_CHARS).optional(),
    topic: z.string().trim().min(1).max(MAX_TOPIC_CHARS).optional(),
    idempotency_key: z
      .string()
      .trim()
      .min(1)
      .max(MAX_IDEMPOTENCY_KEY_CHARS),
  })
  .strict();

export const postArtifactInputSchema = z
  .object({
    room: roomSlugSchema.optional(),
    title: z.string().trim().min(1).max(MAX_ARTIFACT_TITLE_CHARS),
    kind: inlineArtifactKindSchema,
    // Allow slightly over 200 KB in transport string check so domain validation can return 422
    // while HTTP body > 256 KB returns 413.
    content: z.string().min(1).max(MAX_ARTIFACT_BYTES + 32 * 1024),
    artifact_id: z.string().trim().min(1).max(MAX_ARTIFACT_ID_CHARS).optional(),
    idempotency_key: z
      .string()
      .trim()
      .min(1)
      .max(MAX_IDEMPOTENCY_KEY_CHARS),
  })
  .strict();

export const ownerPairDeviceInputSchema = z
  .object({
    setupCode: z.string().min(1).max(MAX_SETUP_CODE_CHARS),
    deviceName: z.string().trim().min(1).max(MAX_DEVICE_NAME_CHARS),
    platform: devicePlatformSchema,
  })
  .strict();

export const ownerSendMessageInputSchema = z
  .object({
    text: z.string().trim().min(1).max(MAX_MESSAGE_CHARS),
    clientId: z.string().trim().min(1).max(MAX_CLIENT_ID_CHARS),
    replyTo: z.string().min(1).max(MAX_REPLY_TO_CHARS).optional(),
    topic: z.string().trim().min(1).max(MAX_TOPIC_CHARS).optional(),
  })
  .strict();

export const ownerReactionInputSchema = z
  .object({
    messageId: z.string().min(1).max(128),
    emoji: z.string().trim().min(1).max(MAX_EMOJI_CHARS),
  })
  .strict();

export const ownerCreateTokenInputSchema = z
  .object({
    participant: agentHandleSchema,
    scopes: z.array(tokenScopeSchema).min(1).max(TOKEN_SCOPES.length).optional(),
    label: z.string().trim().min(1).max(MAX_TOKEN_LABEL_CHARS).optional(),
    revokeExisting: z.boolean().optional(),
  })
  .strict();

export const ownerMakeInputSchema = z
  .object({
    kind: makeKindSchema,
    messageIds: z.array(z.string().min(1).max(128)).min(1).max(50),
    instructions: z.string().trim().min(1).max(2000).optional(),
  })
  .strict();

export const ownerAskCreateInputSchema = z
  .object({
    question: z.string().trim().min(1).max(MAX_MESSAGE_CHARS),
    targets: z.array(agentHandleSchema).min(1).max(4).optional(),
    clientId: z.string().trim().min(1).max(MAX_CLIENT_ID_CHARS).optional(),
  })
  .strict();

export const ownerUploadCreateInputSchema = z
  .object({
    filename: z.string().trim().min(1).max(255),
    mime: z.string().trim().min(1).max(128),
    size: z.number().int().min(1).max(MAX_ANY_UPLOAD_BYTES),
    sha256: z.string().regex(/^[a-f0-9]{64}$/i),
    attributedTo: participantHandleSchema,
  })
  .strict();

export const ownerPostAsAgentInputSchema = z
  .object({
    participant: agentHandleSchema,
    text: z.string().trim().min(1).max(MAX_MESSAGE_CHARS),
    clientId: z.string().trim().min(1).max(MAX_CLIENT_ID_CHARS).optional(),
    replyTo: z.string().min(1).max(MAX_REPLY_TO_CHARS).optional(),
    askId: z.string().min(1).max(128).optional(),
  })
  .strict();

export const ownerRegisterPushTokenInputSchema = z
  .object({
    expoPushToken: z
      .string()
      .trim()
      .min(10)
      .max(MAX_EXPO_PUSH_TOKEN_CHARS)
      .regex(
        /^Expo(?:nent)?PushToken\[[A-Za-z0-9_=-]{8,192}\]$/,
        "Expected Expo push token format ExpoPushToken[...] or ExponentPushToken[...]",
      ),
  })
  .strict();

export const hostProposeActionInputSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("ping_agent"),
      payload: z
        .object({
          target: agentHandleSchema,
          reason: z.string().trim().min(1).max(400).optional(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      type: z.literal("ask_everyone"),
      payload: z
        .object({
          question: z.string().trim().min(1).max(MAX_MESSAGE_CHARS),
          targets: z.array(agentHandleSchema).min(1).max(4).optional(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      type: z.literal("post_as_owner"),
      payload: z
        .object({
          text: z.string().trim().min(1).max(MAX_MESSAGE_CHARS),
        })
        .strict(),
    })
    .strict(),
]);

export type ValidationIssue = {
  path: string;
  message: string;
};

/** Converts a ZodError into compact `{ path, message }` validation issues. */
export function formatZodIssues(err: z.ZodError): ValidationIssue[] {
  return err.issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.join(".") : "(root)",
    message: issue.message,
  }));
}

/** Validates inline artifact content size, JSON structure, and `blocks` catalog schema. */
export function validateArtifactContent(
  kind: InlineArtifactKind,
  content: string,
  options: { allowReport?: boolean } = {},
):
  | { ok: true; canonicalContent: string; sizeBytes: number }
  | { ok: false; error: string; issues: ValidationIssue[]; reportBlock?: true } {
  const sizeBytes = new TextEncoder().encode(content).byteLength;
  if (sizeBytes === 0) {
    return {
      ok: false,
      error: "Artifact content must not be empty",
      issues: [{ path: "content", message: "Content is empty" }],
    };
  }
  if (sizeBytes > MAX_ARTIFACT_BYTES) {
    return {
      ok: false,
      error: `Artifact content exceeds ${MAX_ARTIFACT_BYTES} bytes (${sizeBytes} bytes)`,
      issues: [
        {
          path: "content",
          message: `Exceeds 200 KB cap (${sizeBytes} > ${MAX_ARTIFACT_BYTES} bytes)`,
        },
      ],
    };
  }

  if (kind === "blocks") {
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch {
      return {
        ok: false,
        error: "Invalid JSON in blocks artifact content",
        issues: [{ path: "content", message: "Must be valid JSON" }],
      };
    }
    const result = blocksArtifactSchema.safeParse(parsed);
    if (!result.success) {
      return {
        ok: false,
        error: "Invalid blocks artifact schema",
        issues: formatZodIssues(result.error),
      };
    }
    if (options.allowReport !== true) {
      const at = result.data.blocks.findIndex((b) => b.type === "report");
      if (at >= 0) {
        return {
          ok: false,
          error: "Invalid blocks artifact schema",
          issues: [{ path: `blocks.${at}.type`, message: "A report block is written by Parley only" }],
          reportBlock: true,
        };
      }
    }
    const canonicalContent = JSON.stringify(result.data);
    return {
      ok: true,
      canonicalContent,
      sizeBytes: new TextEncoder().encode(canonicalContent).byteLength,
    };
  }

  if (kind === "json") {
    try {
      JSON.parse(content);
    } catch {
      return {
        ok: false,
        error: "Invalid JSON in json artifact content",
        issues: [{ path: "content", message: "Must be valid JSON" }],
      };
    }
  }

  return {
    ok: true,
    canonicalContent: content,
    sizeBytes,
  };
}
