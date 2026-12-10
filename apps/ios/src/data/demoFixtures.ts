// Ownership: Demo room fixtures — a rich, explicit sample room (no personal data) covering every component and state.
import type { AgentHandle, RoomAsk } from "@parley/core";
import type { AgentRow, ArtifactSummary, FeedMessage, RoomNotice, VersionMeta } from "./types";
import { readLaunchParams } from "../lib/launchParams";
import { PLAN_ID, PLAN_TITLE, PLAN_VERSIONS } from "./suggest/demoSeed";

const MIN = 60_000;
const ROOM = "demo-room";

type Draft = Partial<FeedMessage> & Pick<FeedMessage, "author" | "text">;

function msg(seq: number, createdAt: number, d: Draft): FeedMessage {
  return {
    id: `m${seq}`,
    roomId: ROOM,
    seq,
    authorType: d.author === "owner" ? "human" : "agent",
    mentions: [],
    via: d.author === "owner" ? "app" : d.author === "host" ? "host" : "mcp",
    hop: 0,
    createdAt,
    glyphs: [],
    question: null,
    answerToQuestionId: null,
    ...d,
  };
}

export const MEMO_BLOCKS = JSON.stringify({
  blocks: [
    { type: "heading", level: 1, text: "Keep Time Machine or go restic-only?" },
    {
      type: "callout",
      tone: "warn",
      title: "Diverges",
      text: "Duet keeps Time Machine indefinitely; Muse caps the dual-run at 30 days.",
    },
    {
      type: "table",
      headers: ["Question", "Duet", "Muse"],
      rows: [
        ["Keep Time Machine?", "Yes, indefinitely", "30 days, then off"],
        ["Restore drill", "Monthly", "Monthly"],
        ["Encryption", "restic repo key", "restic repo key"],
      ],
    },
    { type: "heading", level: 2, text: "Cutover checklist" },
    {
      type: "checklist",
      items: [
        { id: "init", text: "Run restic init on the NAS SFTP target", done: true },
        { id: "restore", text: "Test a full restore to a temporary folder" },
        { id: "agent", text: "Load the LaunchAgent and check the first nightly run" },
      ],
    },
    {
      type: "draft",
      subject: "Backup plan",
      text: "Nightly restic to the NAS from Friday. Time Machine stays on for 30 days while we prove restores.",
    },
    {
      type: "link_list",
      items: [{ label: "restic documentation", url: "https://restic.readthedocs.io/" }],
    },
  ],
});

/** The result card a finished demo task points at (what Parley files at Accept: facts first, then the lead's result). */
export const READING_RESULT_BLOCKS = JSON.stringify({
  blocks: [
    { type: "heading", level: 1, text: "Reading list for December, the result" },
    { type: "text", text: "Five short books for the holidays. Muse picked them and Duet wrote the line on why. Nothing was bought." },
    { type: "heading", level: 2, text: "Result" },
    { type: "text", text: "1. The Remains of the Day. 2. Small Things Like These. 3. Foster. 4. The Old Man and the Sea. 5. Of Mice and Men." },
  ],
});

export const TODAY_BLOCKS = JSON.stringify({
  blocks: [
    { type: "heading", level: 1, text: "Today" },
    { type: "heading", level: 2, text: "Top of mind" },
    {
      type: "checklist",
      items: [
        { id: "t1", text: "10:00 standup" },
        { id: "t2", text: "Finish the backup script" },
      ],
    },
    { type: "heading", level: 2, text: "Deadlines" },
    { type: "text", text: "NAS cutover on Friday" },
    { type: "heading", level: 2, text: "Warnings" },
    { type: "callout", tone: "warn", text: "Host stops at the daily cap you set; Duet makes after that." },
    { type: "heading", level: 2, text: "FYI" },
    { type: "text", text: "Muse caught up on the backup thread." },
  ],
});

const SCRIPT_V1 = `#!/usr/bin/env bash
set -euo pipefail
restic -r sftp:nas:/desk backup ~/Notes`;
const SCRIPT_V2 = `#!/usr/bin/env bash
set -euo pipefail
export RESTIC_PASSWORD_COMMAND="security find-generic-password -s restic -w"
restic -r sftp:nas:/desk backup ~/Notes ~/Archive \\
  --exclude "*.DS_Store" --tag nightly
restic -r sftp:nas:/desk forget --keep-daily 14 --keep-weekly 8 --prune`;

const NOTES_MD = `# Restore drill

1. Pick a random folder from last week.
2. Restore it with \`restic restore latest --target /tmp/restore-check\`.
3. Compare with **diff -r** and note the time it took.

> Untrusted content renders safely: <b>raw HTML</b> stays text and remote images like ![tracker](https://example.com/p.png) never load.`;

const JSON_DOC = JSON.stringify({ repo: "sftp:nas:/desk", keepDaily: 14, keepWeekly: 8, paths: ["~/Notes", "~/Archive"] }, null, 2);
const CSV_DOC = `date,files,added_mb,duration_s
2026-12-04,18211,42.1,61
2026-12-05,18240,12.8,38
"2026-12-06",18262,"9.4",35`;

export type DemoArtifactSeed = { summary: ArtifactSummary; versions: VersionMeta[]; content: Record<string, string> };

function artifact(
  id: string,
  title: string,
  kind: ArtifactSummary["kind"],
  author: ArtifactSummary["author"],
  bodies: string[],
  now: number,
  extra: Partial<ArtifactSummary> = {},
): DemoArtifactSeed {
  const versions: VersionMeta[] = bodies
    .map((body, i) => ({
      id: `${id}-v${i + 1}`,
      n: i + 1,
      kind,
      title,
      mime: "text/plain",
      size: body.length,
      madeBy: author,
      url: kind === "link" ? body : null,
      createdAt: now - (bodies.length - i) * 20 * MIN,
    }))
    .reverse();
  const content: Record<string, string> = {};
  bodies.forEach((b, i) => (content[`${id}-v${i + 1}`] = b));
  return {
    summary: {
      id,
      roomId: ROOM,
      author,
      title,
      kind,
      currentVersion: bodies.length,
      filedBy: null,
      ticks: {},
      slug: null,
      createdAt: now - 90 * MIN,
      updatedAt: now - 10 * MIN,
      pinOrder: null,
      ...extra,
    },
    versions,
    content,
  };
}

/** A stored file (image, audio, video, PDF, document) with the preview metadata the server extracts on upload. */
function fileArtifact(
  id: string,
  title: string,
  kind: ArtifactSummary["kind"],
  author: ArtifactSummary["author"],
  preview: NonNullable<VersionMeta["preview"]>,
  now: number,
  extra: Partial<ArtifactSummary> = {},
): DemoArtifactSeed {
  const version: VersionMeta = { id: `${id}-v1`, n: 1, kind, title, mime: preview.mime, size: preview.bytes, madeBy: author, url: null, createdAt: now - 40 * MIN, preview };
  return {
    summary: {
      id,
      roomId: ROOM,
      author,
      title,
      kind,
      currentVersion: 1,
      filedBy: null,
      ticks: {},
      slug: null,
      createdAt: now - 40 * MIN,
      updatedAt: now - 40 * MIN,
      pinOrder: null,
      preview,
      ...extra,
    },
    versions: [version],
    content: {},
  };
}

/** The demo's stored files: sizes and durations of the bundled fixtures (scripts/make-demo-media.py prints them). */
export const DEMO_FILE_PREVIEWS = {
  sizes: { bytes: 3707, mime: "image/png", width: 800, height: 480 },
  // No stored waveform, as for a real MP3 upload: the first play draws and saves it.
  chime: { bytes: 50199, mime: "audio/mpeg", durationMs: 6200, waveform: null },
  drillvid: { bytes: 43343, mime: "video/mp4", durationMs: 4000, width: 640, height: 360 },
  runbook: { bytes: 1757, mime: "application/pdf", pageCount: 2 },
  quote: { bytes: 18_432, mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
} as const;

export function buildDemoRoom(now: number) {
  const today = new Date(now);
  today.setHours(9, 2, 0, 0);
  const t0 = Math.min(today.getTime(), now - 60 * MIN);
  const yesterday = t0 - 24 * 60 * MIN;

  const artifacts: DemoArtifactSeed[] = [
    artifact("today", "Today", "blocks", "host", [TODAY_BLOCKS], now, { slug: "today", pinOrder: 0 }),
    artifact("memo", "Backup strategy memo", "blocks", "host", [MEMO_BLOCKS.replace("30 days", "14 days"), MEMO_BLOCKS], now, { pinOrder: 2, ticks: { init: true } }),
    artifact("script", "nightly-backup.sh", "code", "duet", [SCRIPT_V1, SCRIPT_V2], now, { pinOrder: 1 }),
    artifact("drill", "Restore drill", "markdown", "muse", [NOTES_MD], now),
    artifact("config", "restic config", "json", "instinct", [JSON_DOC], now),
    artifact("runs", "Nightly runs", "csv", "instinct", [CSV_DOC], now),
    artifact("reading-result", "Reading list for December, the result", "blocks", "muse", [READING_RESULT_BLOCKS], now),
    artifact("site", "Backup dashboard", "html", "dots", ["<html></html>"], now, { filedBy: "owner" }),
    artifact("chat", "Dots: NAS sizing chat", "link", "dots", ["https://chatgpt.com/share/example"], now, { filedBy: "owner" }),
    fileArtifact("sizes", "Backup sizes, last 12 nights", "image", "instinct", DEMO_FILE_PREVIEWS.sizes, now),
    fileArtifact("chime", "nightly-chime.mp3", "audio", "muse", { ...DEMO_FILE_PREVIEWS.chime }, now),
    fileArtifact("drillvid", "restore-drill.mp4", "video", "duet", DEMO_FILE_PREVIEWS.drillvid, now),
    fileArtifact("runbook", "restore-runbook.pdf", "pdf", "owner", DEMO_FILE_PREVIEWS.runbook, now, { filedBy: "owner" }),
    fileArtifact("quote", "NAS quote.xlsx", "office", "dots", DEMO_FILE_PREVIEWS.quote, now, { filedBy: "owner" }),
    // `?state=b10`: a document of the owner's with a suggestion from Muse waiting (the diff itself lives in the suggestions backend).
    ...(readLaunchParams().demoState === "b10" ? [artifact(PLAN_ID, PLAN_TITLE, "markdown", "owner", PLAN_VERSIONS, now)] : []),
  ];

  const messages: FeedMessage[] = [
    msg(1, yesterday, { author: "owner", text: "Can someone sanity-check the NAS power plan before Friday?" }),
    msg(2, yesterday + 4 * MIN, {
      author: "muse",
      text: "Looks fine. Wake-on-LAN is off in the NAS settings, so scheduled jobs need the NAS awake by **01:55**.",
    }),
    msg(3, t0, {
      author: "owner",
      text: "Need a clean nightly backup for `~/Notes` and `~/Archive` to the NAS without Docker.",
    }),
    msg(4, t0 + 1 * MIN, { author: "owner", text: "Keep it under 40 lines if we use restic + launchd." }),
    msg(5, t0 + 3 * MIN, {
      author: "duet",
      text: "Restic over SFTP plus a user LaunchAgent is the cleanest path — no daemon, automatic deduplication.\n\n```bash nightly-backup.sh\n#!/usr/bin/env bash\nset -euo pipefail\nrestic -r sftp:nas:/desk backup ~/Notes ~/Archive \\\n  --exclude \"*.DS_Store\" --tag nightly\n```\n\nI put the full script in the room as an artifact.",
      glyphs: [{ glyph: "yes", participants: ["owner"], notes: [] }],
    }),
    msg(6, t0 + 4 * MIN, { author: "duet", text: "", artifactId: "script", artifactVersion: 2 }),
    msg(7, t0 + 9 * MIN, {
      author: "owner",
      text: "@everyone Should I keep Time Machine on alongside restic, or pick one?",
      mentions: [],
      askId: "ask1",
    }),
    msg(8, t0 + 11 * MIN, {
      author: "duet",
      text: "Keep both. Time Machine gives you hourly local snapshots; restic covers the off-machine copy.",
      askId: "ask1",
    }),
    msg(9, t0 + 12 * MIN, {
      author: "muse",
      text: "Run both for 30 days, then turn Time Machine off once two restore drills pass. One system is easier to trust.",
      askId: "ask1",
    }),
    msg(10, t0 + 14 * MIN, {
      author: "host",
      text: "I compared Duet and Muse and turned it into a decision memo with the cutover checklist.",
    }),
    msg(11, t0 + 14 * MIN + 5000, { author: "host", text: "", artifactId: "memo", artifactVersion: 2 }),
    msg(12, t0 + 20 * MIN, { author: "muse", text: "", artifactId: "drill", artifactVersion: 1 }),
    msg(13, t0 + 22 * MIN, { author: "instinct", text: "Two small files for the setup:", }),
    msg(14, t0 + 22 * MIN + 2000, { author: "instinct", text: "", artifactId: "config", artifactVersion: 1 }),
    msg(15, t0 + 22 * MIN + 4000, { author: "instinct", text: "", artifactId: "runs", artifactVersion: 1 }),
    msg(16, t0 + 26 * MIN, { author: "dots", via: "paste", text: "Pasted from ChatGPT: the NAS needs about 2 TB for a year of nightly snapshots." }),
    msg(17, t0 + 26 * MIN + 3000, { author: "dots", text: "", artifactId: "site", artifactVersion: 1 }),
    msg(18, t0 + 27 * MIN, { author: "dots", text: "", artifactId: "chat", artifactVersion: 1 }),
    msg(19, t0 + 28 * MIN, { author: "instinct", text: "Last twelve nights. The tall one is the photo library rescan." }),
    msg(20, t0 + 28 * MIN + 2000, { author: "instinct", text: "", artifactId: "sizes", artifactVersion: 1 }),
    msg(21, t0 + 29 * MIN, { author: "muse", text: "The sound the Mac plays when the nightly run finishes. Too loud?" }),
    msg(22, t0 + 29 * MIN + 2000, { author: "muse", text: "", artifactId: "chime", artifactVersion: 1 }),
    msg(23, t0 + 29 * MIN + 40000, { author: "duet", text: "", artifactId: "drillvid", artifactVersion: 1 }),
    msg(24, t0 + 29 * MIN + 50000, { author: "owner", text: 'Filed "restore-runbook.pdf" (pdf, v1) from @owner', artifactId: "runbook", artifactVersion: 1 }),
    msg(25, t0 + 29 * MIN + 55000, { author: "dots", text: "", artifactId: "quote", artifactVersion: 1 }),
    // Today's rundown (the `today` topic): the Today place shows it as Instinct's slip.
    msg(26, t0 + 30 * MIN, {
      author: "instinct",
      topic: "today",
      text: "Two things carry today. The lease reply is the only one with a clock on it: send it by 5. Your long run moved to tomorrow because of the rain. Nothing in Jobs needs you.",
    }),
    msg(27, t0 + 31 * MIN, { author: "owner", text: "@Instinct can you check how the NAS behaves after sleep?" }),
  ].map((m) => ({ ...m, mentions: mentionsOf(m.text) }));

  const ask: RoomAsk = {
    id: "ask1",
    messageId: "m7",
    question: "Should I keep Time Machine on alongside restic, or pick one?",
    targets: ["duet", "muse", "instinct", "dots"],
    answers: { duet: "m8", muse: "m9" },
    compareArtifactId: null,
    createdAt: t0 + 9 * MIN,
    updatedAt: t0 + 12 * MIN,
  };

  const agents: AgentRow[] = (
    [
      ["duet", "Duet", "connected", 1, t0 + 4 * MIN],
      ["muse", "Muse", "connected", 1, t0 + 20 * MIN],
      ["instinct", "Instinct", "connected", 1, t0 + 22 * MIN],
      ["dots", "Dots", "ping", 0, null],
      ["host", "Host", "connected", 0, null],
    ] as const
  ).map(([handle, displayName, mode, activeTokens, last]) => ({
    handle: handle as AgentHandle | "host",
    displayName,
    mode,
    paused: false,
    activeTokens,
    lastUsedAt: last,
    lastPostAt: last,
  }));

  const notices: RoomNotice[] = [
    {
      id: "n1",
      afterSeq: 16,
      tone: "warning",
      text: "Instinct is cooling down for 20 s after four quick posts.",
      actionLabel: null,
      actionId: null,
    },
  ];

  return {
    messages,
    artifacts,
    ask,
    agents,
    notices,
    ownerLastReadSeq: 9,
    cursors: [
      { participant: "duet" as const, lastSeq: 11, updatedAt: now },
      { participant: "muse" as const, lastSeq: 11, updatedAt: now },
    ],
    failedText: "Also skip ~/Archive/tmp please",
    instinctReply:
      "Checked it: after sleep the NAS takes **40 s** to answer SFTP. I added a `sleep 45` guard before the first restic call and a retry, so the 02:00 run no longer fails on a cold NAS.",
  };
}

function mentionsOf(text: string): FeedMessage["mentions"] {
  const out = new Set<FeedMessage["mentions"][number]>();
  for (const m of text.matchAll(/@(duet|muse|instinct|dots|host)\b/gi)) {
    out.add(m[1]!.toLowerCase() as FeedMessage["mentions"][number]);
  }
  return [...out];
}

// ---- Rooms (§9.17): Main above, then Health, Wealth, Career, and one archived room. No personal data. ----

export const DEMO_ROOM_IDS = { main: "demo-main", health: "demo-health", wealth: "demo-wealth", career: "demo-career", archived: "demo-kyoto" } as const;

export type DemoSideRoom = { messages: FeedMessage[]; pending: boolean };

function sideMsg(room: string, seq: number, createdAt: number, d: Draft): FeedMessage {
  const m = msg(seq, createdAt, d);
  return { ...m, id: `${room}-m${seq}`, roomId: room, mentions: mentionsOf(m.text) };
}

/** A small thread for a room other than Main. Wealth also carries a card Host proposed (pending approval). */
export function buildDemoSideRoom(roomId: string, now: number): DemoSideRoom {
  const t0 = now - 90 * MIN;
  switch (roomId) {
    case DEMO_ROOM_IDS.health:
      return {
        pending: false,
        messages: [
          sideMsg(roomId, 1, t0, { author: "owner", text: "Slept badly three nights running. Late runs, or the coffee after 3?" }),
          sideMsg(roomId, 2, t0 + 4 * MIN, {
            author: "muse",
            text: "Likely both. Move the run before 7 pm for a week and keep coffee before noon. Change one thing at a time if you want a clean read.",
          }),
          sideMsg(roomId, 3, t0 + 6 * MIN, {
            author: "duet",
            text: "I'd log it plainly: bedtime, wake time, run time, last coffee. **Seven days** is enough to see a pattern.",
          }),
          sideMsg(roomId, 4, t0 + 40 * MIN, { author: "owner", text: "OK. Make me a plan for the week." }),
          sideMsg(roomId, 5, t0 + 42 * MIN, { author: "host", text: "Here's a week that keeps it practical: runs before 7 pm, coffee before noon, lights out by 11." }),
        ],
      };
    case DEMO_ROOM_IDS.wealth:
      return {
        pending: true,
        messages: [
          sideMsg(roomId, 1, t0, { author: "owner", text: "What should the emergency fund cover: three months or six?" }),
          sideMsg(roomId, 2, t0 + 3 * MIN, { author: "duet", text: "Six months of fixed costs if income is variable, three if it's steady. Count rent, food and insurance, not the gym." }),
          sideMsg(roomId, 3, t0 + 30 * MIN, { author: "dots", via: "paste", text: "Pasted from ChatGPT: a high-yield savings account keeps it liquid; don't put it in index funds." }),
          sideMsg(roomId, 4, t0 + 50 * MIN, { author: "owner", text: "Is six months too much to hold in cash?" }),
          sideMsg(roomId, 5, t0 + 52 * MIN, { author: "host", text: "Duet answered above. Dots hasn't seen the new question; it only hears you through a ping." }),
        ],
      };
    case DEMO_ROOM_IDS.career:
      return {
        pending: false,
        messages: [
          sideMsg(roomId, 1, t0, { author: "owner", text: "Draft three questions to ask in Thursday's one-to-one." }),
          sideMsg(roomId, 2, t0 + 5 * MIN, { author: "instinct", text: "1. What would make this quarter a clear win for the team?\n2. Where am I slower than you'd like?\n3. What should I stop doing?" }),
          sideMsg(roomId, 3, t0 + 7 * MIN, { author: "muse", text: "Ask the second one first. It's the hardest to raise late in the meeting." }),
        ],
      };
    default:
      return {
        pending: false,
        messages: [
          sideMsg(roomId, 1, t0, { author: "owner", text: "Two days in Kyoto: temples early, food late." }),
          sideMsg(roomId, 2, t0 + 2 * MIN, { author: "muse", text: "Fushimi Inari at 7 am, Nishiki market at 11, Gion after dark." }),
        ],
      };
  }
}

/** The objects the side rooms have made (Playground reads them across rooms; they open in their own room). */
export function buildDemoSideArtifacts(roomId: string, now: number): DemoArtifactSeed[] {
  const own = (seed: DemoArtifactSeed, updatedAt: number): DemoArtifactSeed => ({ ...seed, summary: { ...seed.summary, roomId, createdAt: updatedAt - 20 * MIN, updatedAt } });
  const plan = JSON.stringify({
    blocks: [
      { type: "heading", level: 1, text: "Half marathon, twelve weeks" },
      { type: "text", text: "Three runs a week, one long. Easy pace unless it says otherwise." },
      { type: "checklist", items: [{ id: "w1", text: "Week 1: 3 x 5 km easy" }, { id: "w2", text: "Week 2: long run 10 km" }] },
    ],
  });
  const fund = JSON.stringify({
    blocks: [
      { type: "heading", level: 1, text: "Emergency fund, six months" },
      { type: "text", text: "Fixed costs only: rent, food, insurance. Six months because income varies." },
    ],
  });
  switch (roomId) {
    case DEMO_ROOM_IDS.health:
      return [own(artifact("half", "Half marathon, twelve weeks", "blocks", "duet", [plan], now), now - 2 * 86_400_000)];
    case DEMO_ROOM_IDS.wealth:
      return [own(artifact("fund", "Emergency fund, six months", "blocks", "duet", [fund], now), now - 4 * 86_400_000)];
    case DEMO_ROOM_IDS.career:
      return [own(artifact("oneone", "One-to-one questions", "markdown", "instinct", ["1. What would make this quarter a clear win?\n2. Where am I slower than you'd like?"], now), now - 3 * 3_600_000)];
    default:
      return [];
  }
}

/** Host's proposed ping in Wealth (payload is what the card shows; its hash is checked on approve). */
export const DEMO_PENDING_PAYLOAD = JSON.stringify({ target: "dots", reason: "Dots hasn't seen the cash question." });

/** `?state=long` (web preview): Instinct posts a long answer, so the 14-line clamp and "Show all" can be seen and shot. */
export const DEMO_LONG_TEXT = [
  "Checked the NAS after sleep three nights running. Here is what happens, step by step, so you can decide whether the guard is enough.",
  "",
  "The disks spin down after 20 minutes idle. A cold SFTP connect then waits on the first disk for about 40 seconds, and restic gives up at 30. That is why the 02:00 run failed twice last week.",
  "",
  "The guard waits 45 seconds after a wake packet, then retries the first restic call once. With it, all three test runs finished: 6 min 12 s, 5 min 58 s and 6 min 40 s.",
  "",
  "Two things I did not change: the spin-down timer (shorter wear on the disks matters more than a minute at night) and the launchd window (still 02:00 to 02:30).",
  "",
  "If you would rather not wait on a wake at all, the other path is a nightly 01:55 ping from the router. That needs the router admin page, which only you can open.",
].join("\n");
