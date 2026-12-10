// Ownership: demo fixtures for B12 on the Mac (`?demo=1&state=aside|blind|closed|verdict`): Main as one short NAS conversation, so every state of an
// aside, a blind ask, the basis and the verdict is on screen. Explicit demo data only (the D3 mock's words). QUIET adds `quiet` (a blind ask where
// Instinct and Dots have not answered in 18 minutes) and `quietplain` (a plain ask where Instinct has not). `blind` is a fresh ask, never quiet.
import type { ParticipantHandle, RoomMessage } from "@parley/core";
import type { AskView, MessageMark, VerdictRequestView } from "../asks";
import type { ArtifactSummary, ArtifactVersion } from "../types";

const MIN = 60_000;

export type CouncilStage = "aside" | "blind" | "closed" | "verdict" | "quiet" | "quietplain";
export type CouncilFixture = {
  messages: RoomMessage[];
  marks: Record<string, MessageMark>;
  asks: Record<string, AskView>;
  verdictRequests: Record<string, VerdictRequestView>;
  artifacts: Array<{ summary: ArtifactSummary; versions: Array<ArtifactVersion & { content: string }> }>;
};

export const COUNCIL_ASK_ID = "ask-nas";

function msg(seq: number, author: ParticipantHandle, text: string, createdAt: number, extra: Partial<RoomMessage> = {}): RoomMessage {
  return {
    id: `m${seq}`,
    seq,
    author,
    authorType: author === "owner" ? "human" : "agent",
    text,
    mentions: Array.from(new Set((text.match(/@(duet|muse|instinct|dots|host)\b/gi) ?? []).map((m) => m.slice(1).toLowerCase() as ParticipantHandle))),
    via: author === "owner" ? "app" : "mcp",
    hop: author === "owner" ? 0 : 1,
    createdAt,
    status: "sent",
    ...extra,
  };
}

const VERDICT_BLOCKS = JSON.stringify({
  blocks: [
    { type: "heading", level: 2, text: "The call" },
    { type: "text", text: "Time Machine over SMB for the nightly copy, and Restic to a second place later." },
    { type: "heading", level: 2, text: "How sure" },
    { type: "text", text: "Fairly. Both answers would work; the difference is how a bad day feels." },
    { type: "heading", level: 2, text: "Where we still disagree" },
    {
      type: "text",
      text: "Muse puts the NAS vendor first: a Restic repository is plain files, so a restore never depends on them. Instinct puts the restore first: one screen in Migration Assistant, nothing to install. They agree on a monthly restore test.",
    },
    { type: "heading", level: 2, text: "What would change the answer" },
    { type: "text", text: "A NAS firmware change that breaks SMB, or a restore test that takes longer than an evening." },
  ],
});

export function buildCouncilFixture(now: number, stage: CouncilStage): CouncilFixture {
  const day = new Date(now);
  day.setHours(9, 0, 0, 0);
  // The sealed shot is a fresh ask (asked 6 minutes ago), so it is never quiet; the quiet shots were asked 18 minutes ago (QUIET).
  const t0 = stage === "blind" ? now - 46 * MIN : stage === "quiet" || stage === "quietplain" ? now - 58 * MIN : Math.min(day.getTime(), now - 120 * MIN);
  const at = (m: number) => t0 + m * MIN;
  const marks: Record<string, MessageMark> = {};
  const asks: Record<string, AskView> = {};
  const verdictRequests: Record<string, VerdictRequestView> = {};
  const artifacts: CouncilFixture["artifacts"] = [];

  if (stage === "aside") {
    const messages = [
      msg(1, "owner", "@Muse one page on backing the Mac up to a NAS every night. Get @Instinct to cost it.", at(30)),
      msg(2, "instinct", "Costs are in. Power is small, about $15–30 a year, so the number to look at is the upfront one: about **$680–750**.", at(31)),
      msg(3, "owner", "That is more than I told Alex. Keep the budget out of this room until I have talked to her tonight.", at(33)),
      msg(4, "owner", "@Instinct what does it cost with two 2 TB drives instead?", at(37), { replyTo: "m3" }),
      msg(5, "muse", "Two 2 TB drives bring it down to about **$520–580**, mirrored, with 2 TB usable. Your photos and documents are 1.3 TB today, so it fits with room for about two more years.", at(38)),
    ];
    marks["m3"] = { aside: true, sealed: false };
    return { messages, marks, asks, verdictRequests, artifacts };
  }

  const question = "Restic, Borg, or plain Time Machine for the nightly backup to the NAS? One recommendation each, and the reason.";
  const ask = (extra: Partial<AskView>): AskView => ({
    id: COUNCIL_ASK_ID,
    messageId: "m1",
    question,
    targets: ["muse", "instinct", "duet", "dots"],
    answers: { muse: "m2", instinct: "m3" },
    compareArtifactId: null,
    createdAt: at(40),
    updatedAt: at(44),
    blind: true,
    closedAt: null,
    absent: [],
    primaryAnswerId: null,
    verdictArtifactId: null,
    chair: null,
    arrivals: [
      { handle: "muse", messageId: "m2", index: 1, answeredAt: at(42) },
      { handle: "instinct", messageId: "m3", index: 2, answeredAt: at(44) },
    ],
    ...extra,
  });
  const messages: RoomMessage[] = [
    msg(1, "owner", `@everyone ${question}`, at(40), { askId: COUNCIL_ASK_ID }),
    msg(
      2,
      "muse",
      "Restic. It runs nightly from launchd, encrypts before anything leaves the Mac, and the repository is plain files, so a restore never depends on the NAS vendor. The cost is one evening of setup and a password you must not lose.",
      at(42),
      { askId: COUNCIL_ASK_ID },
    ),
    msg(
      3,
      "instinct",
      "Time Machine over SMB. It is already on the Mac, it needs nothing installed, and a restore is one screen in Migration Assistant. Add a monthly restore test and it is boring in the right way.",
      at(44),
      { askId: COUNCIL_ASK_ID },
    ),
  ];
  if (stage === "quiet" || stage === "quietplain") {
    // QUIET: Muse and Duet answered; Instinct (connected, reached in Messages) has not. On the blind ask Dots (Ping only) has not either.
    const plain = stage === "quietplain";
    const duet = msg(
      3,
      "duet",
      "Restic over SFTP with a LaunchAgent. No daemon to babysit, and the script stays under forty lines. Test a restore on the first of each month.",
      at(46),
      { askId: COUNCIL_ASK_ID },
    );
    const quietMessages = [{ ...messages[0]!, text: plain ? question : `@everyone ${question}` }, messages[1]!, duet];
    if (!plain) {
      marks["m2"] = { aside: false, sealed: true };
      marks["m3"] = { aside: false, sealed: true };
    }
    asks[COUNCIL_ASK_ID] = ask({
      targets: plain ? ["muse", "instinct", "duet"] : ["muse", "instinct", "duet", "dots"],
      answers: { muse: "m2", duet: "m3" },
      updatedAt: at(46),
      blind: !plain,
      arrivals: [
        { handle: "muse", messageId: "m2", index: 1, answeredAt: at(42) },
        { handle: "duet", messageId: "m3", index: 2, answeredAt: at(46) },
      ],
    });
    return { messages: quietMessages, marks, asks, verdictRequests, artifacts };
  }
  if (stage === "blind") {
    marks["m2"] = { aside: false, sealed: true };
    marks["m3"] = { aside: false, sealed: true };
    asks[COUNCIL_ASK_ID] = ask({});
    return { messages, marks, asks, verdictRequests, artifacts };
  }

  messages.push(msg(4, "duet", "Read both. I would go with Time Machine too, and keep Restic for the off-site copy later.", at(55)));
  const closed: Partial<AskView> = { closedAt: at(52), absent: ["duet", "dots"], primaryAnswerId: "m3", updatedAt: at(52) };
  if (stage === "closed") {
    asks[COUNCIL_ASK_ID] = ask(closed);
    return { messages, marks, asks, verdictRequests, artifacts };
  }

  messages.push(msg(5, "muse", "Muse filed a verdict on the ask: The verdict on the backup question", at(58), { artifactId: "a-verdict", artifactVersion: 1 }));
  const summary: ArtifactSummary = {
    id: "a-verdict",
    author: "muse",
    title: "The verdict on the backup question",
    kind: "blocks",
    currentVersion: 1,
    filedBy: null,
    ticks: {},
    slug: null,
    hasControlChars: false,
    createdAt: at(58),
    updatedAt: at(58),
  };
  artifacts.push({
    summary,
    versions: [
      {
        id: "v-verdict-1",
        n: 1,
        kind: "blocks",
        title: summary.title,
        size: VERDICT_BLOCKS.length,
        madeBy: "muse",
        url: null,
        createdAt: at(58),
        content: VERDICT_BLOCKS,
      },
    ],
  });
  asks[COUNCIL_ASK_ID] = ask({ ...closed, chair: "muse", verdictArtifactId: "a-verdict", updatedAt: at(58) });
  verdictRequests[COUNCIL_ASK_ID] = { requestId: "req-verdict", target: "muse", status: "fulfilled", createdAt: at(53), expiresAt: at(53) + 48 * 60 * MIN };
  return { messages, marks, asks, verdictRequests, artifacts };
}
