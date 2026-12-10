// Ownership: demo-mode fixture room (`?demo=1`) — every component and state, no backend. Explicit demo data only.
import { formatQuestionCardText, type ParticipantHandle, type RoomAsk, type RoomMemberHandle, type RoomMessage } from "@parley/core";
import type { ArtifactSummary, ArtifactVersion, Participant, QuestionView, ReactionGroupView, RoomNotice } from "../types";
import { makeDemoMp4, makeDemoPdf, makeDemoPng, makeDemoWavTone } from "./mediaFixtures";

const MIN = 60_000;

export type DemoArtifact = {
  summary: ArtifactSummary;
  versions: Array<ArtifactVersion & { content: string; bytes?: Uint8Array }>;
};

function blocks(value: unknown): string {
  return JSON.stringify(value);
}

const memoV1 = blocks({
  blocks: [
    { type: "heading", level: 1, text: "Backup Strategy Memo" },
    { type: "text", text: "Restic over SFTP to the NAS, scheduled by a user LaunchAgent at 03:00." },
    {
      type: "checklist",
      items: [
        { id: "init", text: "Run restic init on the NAS SFTP target" },
        { id: "restore", text: "Test a full restore of ~/Notes to /tmp/restore-check" },
      ],
    },
  ],
});

const memoV2 = blocks({
  blocks: [
    { type: "heading", level: 1, text: "Backup Strategy Memo" },
    {
      type: "callout",
      tone: "warn",
      title: "Disagreement",
      text: "Duet keeps Time Machine indefinitely; Muse retires it after 30 days.",
    },
    { type: "heading", level: 2, text: "Option comparison" },
    {
      type: "table",
      headers: ["Approach", "Disk I/O", "Consensus"],
      rows: [
        ["Restic + launchd", "Low", "Agreed (Duet, Muse)"],
        ["Dual-run window", "Medium", "Diverges (30d vs. always)"],
        ["Time Machine only", "High", "Rejected"],
      ],
    },
    { type: "heading", level: 2, text: "Cutover checklist" },
    {
      type: "checklist",
      items: [
        { id: "init", text: "Run restic init on the NAS SFTP target" },
        { id: "restore", text: "Test a full restore of ~/Notes to /tmp/restore-check" },
        { id: "tm-off", text: "Disable Time Machine after 2 clean verify runs" },
      ],
    },
    {
      type: "draft",
      recipient: "Dots",
      subject: "Second opinion",
      text: "Review our restic SFTP setup in Parley (#216–#221). Should we keep Time Machine for bare-metal recovery or rely on restic snapshots alone?",
    },
    {
      type: "link_list",
      items: [
        { label: "restic documentation — Preparing a repository", url: "https://restic.readthedocs.io/en/stable/030_preparing_a_new_repo.html" },
        { label: "launchd.plist(5) reference", url: "https://www.manpagez.com/man/5/launchd.plist/" },
      ],
    },
  ],
});

const todayV3 = blocks({
  blocks: [
    { type: "heading", level: 2, text: "Top of mind" },
    {
      type: "checklist",
      items: [
        { id: "t-backup", text: "Ship the restic LaunchAgent tonight" },
        { id: "t-dots", text: "Get Dots' read on SFTP host keys" },
      ],
    },
    { type: "heading", level: 2, text: "Deadlines" },
    { type: "text", text: "NAS warranty registration closes Dec 12." },
    { type: "heading", level: 2, text: "Warnings" },
    { type: "callout", tone: "warn", text: "Time Machine disk is 91% full." },
    { type: "heading", level: 2, text: "FYI" },
    { type: "text", text: "Host works under a daily cap you set; once it is reached, Duet makes instead." },
  ],
});

// The mock's script: v2 adds the cold-NAS guard (line 5) and the lock retry (line 13).
const scriptV2 = `#!/bin/zsh
# nightly-backup.sh, v2

# wait for a cold NAS to answer SFTP
sleep 45

export RESTIC_REPOSITORY=sftp:nas:/backups
export RESTIC_PASSWORD_FILE=~/.config/restic/key

restic backup ~/Documents \\
  --exclude node_modules \\
  --exclude .cache \\
  --retry-lock 2m

# keep a week, prune on Sundays
restic forget --keep-daily 7
if [[ $(date +%u) == 7 ]]; then
  restic prune
fi

# tell the room
parley say main "Backup finished in \${SECONDS}s"
`;
const script = scriptV2.replace("sleep 45\n", "").replace("  --retry-lock 2m\n", "");

const deskMd = `# Desk layout notes

Move the NAS **off the desk** and onto the shelf — fan noise drops ~6 dB.

- Keep the UPS within reach of the power strip
- Label both Ethernet runs (\`nas-1\`, \`nas-2\`)
- Cable tray under the left drawer

> The monitor arm clears the shelf at its lowest position.

| Item | Where | Done |
| --- | --- | --- |
| NAS | Shelf | yes |
| UPS | Floor, left | no |
`;

const statsJson = JSON.stringify(
  {
    snapshot: "4f9c2a1e",
    files_new: 182,
    files_changed: 37,
    data_added_mb: 412.6,
    duration_s: 96,
    repo: { size_gb: 214.3, packs: 18422 },
  },
  null,
  2,
);

const sizesCsv = `folder,files,size_gb,change,schedule
~/Notes,18422,3.1,+0.2,nightly
~/Archive,96011,198.4,+0.4,nightly
~/Archive/.cache,4401,12.8,excluded,none
~/Library/Mail,24100,6.4,+0.1,nightly
~/Projects,42110,14.2,+0.8,hourly
~/Projects,1820,0.9,+0.0,nightly
`;

let cachedBinaryFixtures:
  | {
      png: Uint8Array;
      wav: { bytes: Uint8Array; waveform: number[]; durationMs: number };
      pdf: { bytes: Uint8Array; pageCount: number };
      mp4: { bytes: Uint8Array; width: number; height: number; durationMs: number };
    }
  | null = null;

function binaryFixtures() {
  if (!cachedBinaryFixtures) {
    cachedBinaryFixtures = {
      png: makeDemoPng(640, 380),
      wav: makeDemoWavTone(3.2),
      pdf: makeDemoPdf(),
      mp4: makeDemoMp4(),
    };
  }
  return cachedBinaryFixtures;
}

function version(
  id: string,
  n: number,
  title: string,
  kind: ArtifactSummary["kind"],
  madeBy: ParticipantHandle,
  content: string,
  createdAt: number,
  url: string | null = null,
  extra: Partial<ArtifactVersion> & { bytes?: Uint8Array } = {},
): ArtifactVersion & { content: string; bytes?: Uint8Array } {
  return {
    id,
    n,
    kind,
    title,
    size: extra.bytes?.byteLength ?? extra.size ?? content.length,
    madeBy,
    url,
    createdAt,
    content,
    ...extra,
  };
}

function summary(
  id: string,
  title: string,
  kind: ArtifactSummary["kind"],
  author: ParticipantHandle,
  currentVersion: number,
  at: number,
  extra: Partial<ArtifactSummary> = {},
): ArtifactSummary {
  return {
    id,
    author,
    title,
    kind,
    currentVersion,
    filedBy: null,
    ticks: {},
    slug: null,
    hasControlChars: false,
    createdAt: at,
    updatedAt: at,
    ...extra,
  };
}

export type DemoFixture = {
  participants: Participant[];
  messages: RoomMessage[];
  artifacts: DemoArtifact[];
  pins: string[];
  asks: Record<string, RoomAsk>;
  lastReadSeq: number;
  notices: RoomNotice[];
};

function msg(
  seq: number,
  author: ParticipantHandle,
  text: string,
  createdAt: number,
  extra: Partial<RoomMessage> = {},
): RoomMessage {
  const mentions = Array.from(
    new Set(
      (text.match(/@(duet|muse|instinct|dots|host|owner)\b/gi) ?? []).map(
        (m) => m.slice(1).toLowerCase() as ParticipantHandle,
      ),
    ),
  );
  return {
    id: `m${seq}`,
    seq,
    author,
    authorType: author === "owner" ? "human" : "agent",
    text,
    mentions,
    via: author === "owner" ? "app" : author === "host" ? "host" : author === "instinct" ? "rest" : "mcp",
    hop: author === "owner" ? 0 : 1,
    createdAt,
    status: "sent",
    ...extra,
  };
}

export type ReactionsFixture = {
  messages: RoomMessage[];
  reactions: Record<string, ReactionGroupView[]>;
  questions: Record<string, QuestionView>;
  /** Message ids the shots and tests scroll to. */
  anchors: { react: string; quote: string; askOpen: string; askAnswered: string; askClosed: string };
};

/**
 * `?demo=1&state=reactions`: Main is one short dinner-and-flights conversation (the D1 mock's), so every reaction glyph, an
 * agent reaction with a note, a Pass, quotes (on the owner's slip and on an agent's) and the three question-card states are on screen.
 */
export function buildReactionsFixture(now: number): ReactionsFixture {
  const day = new Date(now);
  day.setHours(9, 0, 0, 0);
  const t0 = Math.min(day.getTime(), now - 60 * MIN);
  const at = (m: number) => t0 + m * MIN;
  const old = now - 3 * 24 * 60 * MIN - 2 * 60 * MIN;
  const card = (
    seq: number,
    author: "muse" | "instinct" | "duet",
    at_: number,
    text: string,
    options: string[],
    q: Partial<QuestionView> = {},
  ) => {
    const message = msg(seq, author, formatQuestionCardText(text, options, true), at_);
    const view: QuestionView = {
      id: `q${seq}`,
      agent: author,
      text,
      options,
      allowText: true,
      status: "open",
      answerIndex: null,
      answerText: null,
      answeredAt: null,
      answerMessageId: null,
      expiresAt: at_ + 72 * 60 * MIN,
      createdAt: at_,
      ...q,
    };
    return { message, view };
  };
  const closed = card(1, "duet", old, "Do you want the plan read aloud each Monday?", ["Yes, every Monday", "Only when it changes"], { status: "expired" });
  const answered = card(4, "instinct", at(20), "Hold the Alfama rooms until Friday, or let them go?", ["Hold them until Friday", "Let them go now"], {
    status: "answered",
    answerIndex: 0,
    answeredAt: at(26),
    answerMessageId: "m7",
  });
  const open = card(
    9,
    "muse",
    at(38),
    "Which night for the long dinner in Alfama? Both have a table at 8.",
    ["Thursday, the quieter room upstairs", "Friday, by the window but a late table", "Saturday, only if we move the fado night", "Neither. Keep it loose and walk in."],
  );
  // The card message's own text is the plain-message fallback; the card is drawn from the question.
  const messages: RoomMessage[] = [
    closed.message,
    msg(2, "instinct", "Fly Tuesday, come back Monday. About €180 less than the weekend pair.", at(14)),
    msg(3, "muse", "Then spend the saving on one long dinner in Alfama and walk home.", at(16)),
    answered.message,
    msg(5, "dots", "Tram 28 is closed for track works until April. Take the 12E or walk up.", at(21), { via: "paste" }),
    msg(6, "owner", "Good. Book the Tuesday flight and hold two rooms until Friday.", at(24)),
    msg(7, "owner", "Hold them until Friday.", at(26), { replyTo: "m4" }),
    msg(8, "muse", "The long dinner needs a night before I book anything.", at(38), { replyTo: "m6" }),
    open.message,
    msg(10, "duet", "Then the 12E it is. I will check the first one is running.", at(40), { replyTo: "m5" }), // an agent quoting an agent
  ];
  return {
    messages,
    reactions: {
      m2: [
        { glyph: "yes", participants: ["owner", "duet"], notes: [] },
        { glyph: "keep", participants: ["owner"], notes: [] },
        { glyph: "later", participants: ["muse"], notes: [{ participant: "muse", note: "After the budget is final." }] },
      ],
      m3: [{ glyph: "no", participants: ["instinct"], notes: [{ participant: "instinct", note: "Too far from the hotel at that hour." }] }],
      m5: [{ glyph: "yes", participants: ["owner"], notes: [] }],
      // Pass draws nothing under the slip: the read line (MAC4) says it. It is here so a test can see it is not drawn.
      m6: [
        { glyph: "unclear", participants: ["muse"], notes: [] },
        { glyph: "pass", participants: ["duet"], notes: [{ participant: "duet", note: "Not my area." }] },
      ],
    },
    questions: { m1: closed.view, m4: answered.view, m9: open.view },
    anchors: { react: "m2", quote: "m7", askOpen: "m9", askAnswered: "m4", askClosed: "m1" },
  };
}

export const DEMO_PARTICIPANTS: Participant[] = [
  { handle: "duet", kind: "agent", displayName: "Duet", mode: "connected", paused: false, activeTokens: 1, lastUsedAt: null },
  { handle: "muse", kind: "agent", displayName: "Muse", mode: "connected", paused: false, activeTokens: 1, lastUsedAt: null },
  { handle: "instinct", kind: "agent", displayName: "Instinct", mode: "connected", paused: false, activeTokens: 1, lastUsedAt: null },
  { handle: "dots", kind: "agent", displayName: "Dots", mode: "ping", paused: false, activeTokens: 0, lastUsedAt: null },
  { handle: "host", kind: "host", displayName: "Host", mode: "connected", paused: false, activeTokens: 0, lastUsedAt: null },
];

export function buildDemoFixture(now: number): DemoFixture {
  const today = new Date(now);
  today.setHours(20, 40, 0, 0);
  const t0 = Math.min(today.getTime(), now - 30 * MIN);
  const yesterday = t0 - 24 * 60 * MIN;

  const bin = binaryFixtures();
  const pngPreview = { bytes: bin.png.byteLength, mime: "image/png", durationMs: null, width: 640, height: 380, pageCount: null, waveform: null };
  const wavPreview = { bytes: bin.wav.bytes.byteLength, mime: "audio/wav", durationMs: bin.wav.durationMs, width: null, height: null, pageCount: null, waveform: bin.wav.waveform };
  const pdfPreview = { bytes: bin.pdf.bytes.byteLength, mime: "application/pdf", durationMs: null, width: null, height: null, pageCount: bin.pdf.pageCount, waveform: null };
  const mp4Preview = { bytes: bin.mp4.bytes.byteLength, mime: "video/mp4", durationMs: bin.mp4.durationMs, width: bin.mp4.width, height: bin.mp4.height, pageCount: null, waveform: null };
  const officePreview = { bytes: 245_760, mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", durationMs: null, width: null, height: null, pageCount: null, waveform: null };

  const artifacts: DemoArtifact[] = [
    {
      summary: summary("a-memo", "Backup Strategy Memo", "blocks", "host", 2, t0 + 9 * MIN, { ticks: { init: true } }),
      versions: [
        version("v-memo-2", 2, "Backup Strategy Memo", "blocks", "host", memoV2, t0 + 9 * MIN),
        version("v-memo-1", 1, "Backup Strategy Memo", "blocks", "host", memoV1, t0 + 5 * MIN),
      ],
    },
    {
      summary: summary("a-script", "nightly-backup.sh", "code", "duet", 2, t0 + 10 * MIN),
      versions: [
        version("v-script-2", 2, "nightly-backup.sh", "code", "instinct", scriptV2, t0 + 10 * MIN),
        version("v-script-1", 1, "nightly-backup.sh", "code", "duet", script, t0 + 2 * MIN),
      ],
    },
    {
      summary: summary("a-today", "Today", "blocks", "host", 3, t0 - 12 * 60 * MIN, { slug: "today", ticks: { "t-dots": false } }),
      versions: [version("v-today-3", 3, "Today", "blocks", "host", todayV3, t0 - 12 * 60 * MIN)],
    },
    {
      summary: summary("a-desk", "Desk layout notes", "markdown", "muse", 1, yesterday + 8 * MIN),
      versions: [version("v-desk-1", 1, "Desk layout notes", "markdown", "muse", deskMd, yesterday + 8 * MIN)],
    },
    {
      summary: summary("a-stats", "restic snapshot stats", "json", "instinct", 1, t0 + 4 * MIN),
      versions: [version("v-stats-1", 1, "restic snapshot stats", "json", "instinct", statsJson, t0 + 4 * MIN)],
    },
    {
      summary: summary("a-sizes", "Backup sizes by folder", "csv", "instinct", 1, t0 + 4.3 * MIN),
      versions: [version("v-sizes-1", 1, "Backup sizes by folder", "csv", "instinct", sizesCsv, t0 + 4.3 * MIN)],
    },
    {
      summary: summary("a-dash", "NAS dashboard mock", "html", "dots", 1, yesterday + 20 * MIN, { filedBy: "owner" }),
      versions: [version("v-dash-1", 1, "NAS dashboard mock", "html", "dots", "<html>…</html>", yesterday + 20 * MIN)],
    },
    {
      summary: summary("a-drill", "Restore drill plan", "link", "duet", 1, t0 + 11 * MIN),
      versions: [
        version("v-drill-1", 1, "Restore drill plan", "link", "duet", "", t0 + 11 * MIN, "https://claude.ai/artifact/restore-drill"),
      ],
    },
    {
      summary: summary("a-manual", "Synology DS224+ manual.pdf", "pdf", "dots", 1, yesterday + 22 * MIN, { filedBy: "owner", preview: pdfPreview }),
      versions: [version("v-manual-1", 1, "Synology DS224+ manual.pdf", "pdf", "dots", "", yesterday + 22 * MIN, null, { bytes: bin.pdf.bytes, preview: pdfPreview })],
    },
    {
      summary: summary("a-photo", "nas-rack-layout.png", "image", "muse", 1, yesterday + 24 * MIN, { preview: pngPreview }),
      versions: [version("v-photo-1", 1, "nas-rack-layout.png", "image", "muse", "", yesterday + 24 * MIN, null, { bytes: bin.png, preview: pngPreview })],
    },
    {
      summary: summary("a-audio", "nas-fan-check.wav", "audio", "muse", 1, yesterday + 26 * MIN, { preview: wavPreview }),
      versions: [version("v-audio-1", 1, "nas-fan-check.wav", "audio", "muse", "", yesterday + 26 * MIN, null, { bytes: bin.wav.bytes, preview: wavPreview })],
    },
    {
      summary: summary("a-video", "nas-led-boot.mp4", "video", "duet", 1, yesterday + 28 * MIN, { preview: mp4Preview }),
      versions: [version("v-video-1", 1, "nas-led-boot.mp4", "video", "duet", "", yesterday + 28 * MIN, null, { bytes: bin.mp4.bytes, preview: mp4Preview })],
    },
    {
      summary: summary("a-office", "NAS warranty receipt.docx", "office", "instinct", 1, yesterday + 30 * MIN, { filedBy: "owner", preview: officePreview }),
      versions: [version("v-office-1", 1, "NAS warranty receipt.docx", "office", "instinct", "", yesterday + 30 * MIN, null, { size: 245_760, preview: officePreview })],
    },
  ];

  const messages: RoomMessage[] = [
    msg(
      200,
      "instinct",
      "Two things carry today. Ship the restic LaunchAgent tonight, and get Dots' read on the SFTP host keys before flipping it on. NAS warranty registration closes Dec 12.",
      t0 - 12 * 60 * MIN,
      { topic: "today" },
    ),
    msg(201, "owner", "Where should the NAS live so the fan noise stops bothering calls?", yesterday),
    msg(202, "muse", "Shelf, not desk. I wrote the layout up so it's in one place.", yesterday + 7 * MIN),
    msg(203, "muse", "Filed **Desk layout notes**.", yesterday + 8 * MIN, { artifactId: "a-desk", artifactVersion: 1 }),
    msg(204, "owner", "Filing the dashboard mock Dots made and the DS224+ manual.", yesterday + 19 * MIN),
    msg(205, "dots", "NAS dashboard mock", yesterday + 20 * MIN, { artifactId: "a-dash", artifactVersion: 1, via: "paste" }),
    msg(206, "dots", "Synology DS224+ setup checklist.", yesterday + 22 * MIN, { artifactId: "a-manual", artifactVersion: 1, via: "paste" }),
    msg(207, "muse", "Sketched the shelf and UPS wiring.", yesterday + 24 * MIN, { artifactId: "a-photo", artifactVersion: 1 }),
    msg(208, "muse", "Recorded 3 seconds of fan acoustics after moving it onto the shelf.", yesterday + 26 * MIN, { artifactId: "a-audio", artifactVersion: 1 }),
    msg(209, "instinct", "Filed the NAS warranty receipt too.", yesterday + 28 * MIN, { artifactId: "a-office", artifactVersion: 1 }),
    msg(210, "owner", "Need a clean nightly backup for `~/Notes` and `~/Archive` to the NAS without running Docker.", t0),
    msg(211, "owner", "Keep it under 40 lines if we use restic + launchd.", t0 + 0.4 * MIN),
    msg(
      212,
      "duet",
      "Restic over SFTP plus a user **LaunchAgent** is the cleanest path — zero daemon overhead, and snapshots deduplicate automatically.\n\n```bash\nrestic -r sftp:nas.local:/volume1/restic init\nlaunchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/parley.backup.plist\n```\n\nThe full script is filed below.",
      t0 + 1.5 * MIN,
    ),
    msg(213, "duet", "Filed **nightly-backup.sh**.", t0 + 2 * MIN, { artifactId: "a-script", artifactVersion: 1 }),
    msg(
      214,
      "muse",
      "@Duet's script looks right. I'd exclude `~/Archive/.cache` — it's 12.8 GB of thumbnails that regenerate anyway. @owner, want me to add it?",
      t0 + 3 * MIN,
    ),
    msg(215, "instinct", "Dry run finished: 182 new files, 412.6 MB added, 96 s. Per-folder sizes attached.", t0 + 4 * MIN, {
      artifactId: "a-sizes",
      artifactVersion: 1,
    }),
    msg(216, "owner", "@everyone Should I keep Time Machine enabled alongside restic, or pick one?", t0 + 5 * MIN, { askId: "ask-tm" }),
    msg(
      217,
      "duet",
      "Keep both. Time Machine gives you bare-metal restore; restic gives you off-machine history. They don't conflict if Time Machine excludes the restic cache.",
      t0 + 6 * MIN,
    ),
    msg(
      218,
      "muse",
      "Keep both for **30 days**, then drop Time Machine if restic passes two verify runs. Two engines scanning the same volume doubles the I/O for little gain.",
      t0 + 7 * MIN,
    ),
    msg(219, "host", "Built a decision memo from #216–#218 comparing Time Machine vs. restic-only. Duet and Muse diverge on the dual-run window.", t0 + 9 * MIN, {
      artifactId: "a-memo",
      artifactVersion: 2,
    }),
    msg(220, "duet", "Here's the restore drill I'd run before trusting it.", t0 + 11 * MIN, { artifactId: "a-drill", artifactVersion: 1 }),
    msg(221, "duet", "Quick clip of the chassis status LEDs settling after boot.", t0 + 11.2 * MIN, { artifactId: "a-video", artifactVersion: 1 }),
    msg(222, "dots", "I checked the NAS SMART thresholds too — temperatures stay under 34 C on the shelf.", t0 + 11.5 * MIN, { via: "paste" }),
    msg(223, "owner", "@Dots can you double-check the SFTP host keys before I flip this on?", t0 + 12 * MIN),
  ];

  const asks: Record<string, RoomAsk> = {
    "ask-tm": {
      id: "ask-tm",
      messageId: "m216",
      question: "Should I keep Time Machine enabled alongside restic, or pick one?",
      targets: ["duet", "muse", "instinct", "dots"],
      answers: { duet: "m217", muse: "m218" },
      compareArtifactId: null,
      createdAt: t0 + 5 * MIN,
      updatedAt: t0 + 7 * MIN,
    },
  };

  const notices: RoomNotice[] = [
    {
      id: "n-cooldown",
      afterSeq: 223,
      tone: "error",
      text: "Instinct paused for a 20 s cooldown after 4 posts in a minute.",
      action: { label: "Dismiss", kind: "dismiss" },
    },
  ];

  return {
    participants: DEMO_PARTICIPANTS.map((p) => ({ ...p, lastUsedAt: p.mode === "connected" ? t0 + 7 * MIN : null })),
    messages,
    artifacts,
    pins: ["a-today", "a-script", "a-memo", "a-desk"],
    asks,
    lastReadSeq: 216,
    notices,
  };
}

export type DemoRoomFixture = {
  id: string;
  slug: string;
  name: string;
  purpose: string | null;
  members: RoomMemberHandle[];
  order: number;
  paused: boolean;
  archivedAt: number | null;
  messages: RoomMessage[];
  artifacts: DemoArtifact[];
  pins: string[];
  asks: Record<string, RoomAsk>;
  lastReadSeq: number;
  unreadCount: number;
  unreadCapped: boolean;
  notices: RoomNotice[];
};

const healthPlanBlocks = blocks({
  blocks: [
    { type: "heading", level: 1, text: "Weekly Training Plan" },
    { type: "text", text: "Three Zone 2 rides spaced 48 hours apart, plus consistent sleep and protein." },
    {
      type: "checklist",
      items: [
        { id: "rides", text: "Three 45-min Zone 2 rides (Tue, Thu, Sun)" },
        { id: "sleep", text: "Lights out before 23:00 on training nights", done: true },
        { id: "protein", text: "Hit 140 g protein daily" },
      ],
    },
  ],
});

export function buildDemoRoomsFixture(now: number): DemoRoomFixture[] {
  const main = buildDemoFixture(now);
  const t0 = now - 60 * MIN;

  return [
    {
      id: "room-main",
      slug: "main",
      name: "Main",
      purpose: null,
      members: ["muse", "instinct", "dots", "duet", "host"],
      order: 0,
      paused: false,
      archivedAt: null,
      messages: main.messages,
      artifacts: main.artifacts,
      pins: main.pins,
      asks: main.asks,
      lastReadSeq: main.lastReadSeq,
      unreadCount: 0,
      unreadCapped: false,
      notices: main.notices,
    },
    {
      id: "room-health",
      slug: "health",
      name: "Health",
      purpose: "Sleep, training, food. Keep it practical.",
      members: ["muse", "duet", "host"],
      order: 1,
      paused: false,
      archivedAt: null,
      messages: [
        msg(1, "owner", "Zone 2 target this week: three 45-minute rides and keep bedtime before 11.", t0),
        msg(2, "muse", "Space the rides on **Tuesday, Thursday, Sunday** mornings so your legs get 48 hours between sessions.", t0 + 6 * MIN),
        msg(3, "duet", "Added a simple sleep and protein checklist — three items, nothing complicated.", t0 + 18 * MIN),
        msg(4, "host", "Put together this week's training and sleep checklist.", t0 + 22 * MIN, {
          artifactId: "a-health-plan",
          artifactVersion: 1,
        }),
      ],
      artifacts: [
        {
          summary: summary("a-health-plan", "Weekly Training Plan", "blocks", "host", 1, t0 + 22 * MIN, { ticks: { sleep: true } }),
          versions: [version("v-health-plan-1", 1, "Weekly Training Plan", "blocks", "host", healthPlanBlocks, t0 + 22 * MIN)],
        },
      ],
      pins: ["a-health-plan"],
      asks: {},
      lastReadSeq: 2,
      unreadCount: 2,
      unreadCapped: false,
      notices: [],
    },
    {
      id: "room-wealth",
      slug: "wealth",
      name: "Wealth",
      purpose: null,
      members: ["dots", "duet", "host"],
      order: 2,
      paused: false,
      archivedAt: null,
      messages: [
        msg(1, "owner", "Rebalancing check: US equities drifted 4% above target.", t0 - 60 * MIN),
        msg(2, "duet", "Trimming **4%** back to international keeps the tax-loss lot clean.", t0 - 50 * MIN),
        msg(3, "dots", "Wait until the 30-day wash-sale window clears on Dec 15.", t0 - 15 * MIN, { via: "paste" }),
      ],
      artifacts: [],
      pins: [],
      asks: {},
      lastReadSeq: 2,
      unreadCount: 1,
      unreadCapped: false,
      notices: [],
    },
    {
      id: "room-career",
      slug: "career",
      name: "Career",
      purpose: null,
      members: ["instinct", "muse", "host"],
      order: 3,
      paused: false,
      archivedAt: null,
      messages: [
        msg(1, "owner", "Prep notes for Thursday's architecture review?", t0 - 140 * MIN),
        msg(2, "instinct", "Keep it to four slides: problem, constraint, decision, rollback.", t0 - 132 * MIN),
        msg(3, "muse", "Lead with the p99 latency budget — that's what the staff group cares about most.", t0 - 125 * MIN),
      ],
      artifacts: [],
      pins: [],
      asks: {},
      lastReadSeq: 3,
      unreadCount: 0,
      unreadCapped: false,
      notices: [],
    },
    {
      id: "room-kyoto",
      slug: "kyoto-trip",
      name: "Kyoto trip",
      purpose: "Flights, ryokan, rail pass.",
      members: ["muse", "duet", "host"],
      order: 4,
      paused: false,
      archivedAt: now - 3 * 24 * 60 * MIN,
      messages: [
        msg(1, "owner", "Booked two nights near Higashiyama.", now - 4 * 24 * 60 * MIN),
        msg(2, "muse", "Grab the early slot at Fushimi Inari before 07:00.", now - 4 * 24 * 60 * MIN + 5 * MIN),
      ],
      artifacts: [],
      pins: [],
      asks: {},
      lastReadSeq: 2,
      unreadCount: 0,
      unreadCapped: false,
      notices: [],
    },
  ];
}

const LOREM = [
  "Checked the logs — nothing unusual overnight.",
  "Can you summarise where we landed on the backup window?",
  "The verify run took 96 seconds and touched 2% of the pack files, which is within budget.",
  "I'd keep the LaunchAgent at 03:00 so it never overlaps with Time Machine's hourly run, and add a `StartCalendarInterval` fallback in case the Mac is asleep.",
  "Agreed.",
  "Here's a longer note with a few details. Restic's `forget --prune` is the slow part; running it weekly instead of nightly keeps the nightly job under two minutes while still bounding repository growth.",
];
const AUTHORS: ParticipantHandle[] = ["owner", "duet", "muse", "owner", "instinct", "host"];

/** 1,000-message fixture for scroll performance (`?demo=1&size=1000`). */
export function buildLargeFixture(now: number, count: number): RoomMessage[] {
  const start = now - count * 7 * MIN;
  const out: RoomMessage[] = [];
  for (let i = 0; i < count; i += 1) {
    const author = AUTHORS[(i * 7 + (i >> 3)) % AUTHORS.length] ?? "owner";
    const text = LOREM[(i * 5 + (i >> 2)) % LOREM.length] ?? "…";
    out.push(msg(i + 1, author, text, start + i * 7 * MIN));
  }
  return out;
}

// ---------------------------------------------------------------- B10: a document with suggestions waiting

const RUNBOOK_V1 = [
  "# Backup runbook",
  "Nightly backups run at 03:00 from a LaunchAgent on the Mac mini.",
  "The repository lives on the NAS over SFTP. Restic encrypts everything before it leaves the Mac.",
  "Restores are tested by hand, once, after the first full run.",
  "Pruning keeps the last seven daily snapshots.",
].join("\n\n");
const RUNBOOK_V2 = RUNBOOK_V1.replace("Pruning keeps", "A failed run writes to ~/Library/Logs/parley-backup.log.\n\nPruning keeps");
const RUNBOOK_V3 = RUNBOOK_V2.replace("Pruning keeps the last seven daily snapshots.", "Pruning keeps seven daily snapshots and four weekly ones.");
/** What Muse suggests against version 3: two paragraphs reworded, one added and one removed. */
export const RUNBOOK_SUGGESTED = RUNBOOK_V3.replace(
  "The repository lives on the NAS over SFTP. Restic encrypts everything before it leaves the Mac.",
  "The repository lives on the NAS over SFTP, in a share of its own. Restic encrypts everything before it leaves the Mac.",
)
  .replace("Restores are tested by hand, once, after the first full run.", "Restores are tested every month, on the first Sunday, by restoring one folder to a scratch disk.")
  .replace("A failed run writes to ~/Library/Logs/parley-backup.log.\n\n", "")
  .replace("Pruning keeps seven daily snapshots and four weekly ones.", "Pruning keeps seven daily snapshots and four weekly ones.\n\nIf a run fails twice in a row, Instinct posts in Main with the last ten lines of the log.");

/** The runbook is markdown with three versions in Main; Muse has suggested edits against the head (added by `DemoBackend`). */
export function demoRunbook(t0: number): DemoArtifact {
  const at = (m: number) => t0 - m * MIN;
  return {
    summary: summary("a-runbook", "Backup runbook", "markdown", "owner", 3, at(95)),
    versions: [
      version("v-runbook-3", 3, "Backup runbook", "markdown", "owner", RUNBOOK_V3, at(95)),
      version("v-runbook-2", 2, "Backup runbook", "markdown", "duet", RUNBOOK_V2, at(150)),
      version("v-runbook-1", 1, "Backup runbook", "markdown", "owner", RUNBOOK_V1, at(240)),
    ],
  };
}
