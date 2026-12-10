// Ownership: WEB13 demo data for asides, blind asks and the verdict (`?state=aside`, `blind`, `blindall` (every agent answered, so the ask opened itself), `blindone`, `blindclosed`, `verdict`,
// `verdictasked`, `verdictexpired`): every state the room draws, from one fixed conversation, so a shot and a test can reach each of them. Pure.
// QUIET adds `quiet` (a blind ask where Instinct and Dots have not answered in 18 minutes) and `quietplain` (a plain ask where Instinct has not).
// The sealed `blind` and `blindone` asks are fresh (asked 11 minutes ago), so they are never quiet.
import type { AgentHandle } from "@parley/core";
import type { ArtifactSummary, AskView, FeedMessage, VerdictRequestView, VersionMeta } from "./types";

export type BlindDemoVariant = "aside" | "blind" | "blindall" | "blindone" | "blindclosed" | "verdict" | "verdictasked" | "verdictexpired" | "quiet" | "quietplain";
export const BLIND_DEMO_VARIANTS: readonly BlindDemoVariant[] = ["aside", "blind", "blindall", "blindone", "blindclosed", "verdict", "verdictasked", "verdictexpired", "quiet", "quietplain"];
export const isBlindDemo = (s: string | null | undefined): s is BlindDemoVariant => BLIND_DEMO_VARIANTS.includes(s as BlindDemoVariant);

const MIN = 60_000;
export const VERDICT_ARTIFACT_ID = "verdict1";
export const VERDICT_TEXT = [
  "## The call",
  "Use restic for the nightly run, and keep Time Machine on for thirty days.",
  "",
  "## How sure",
  "Fairly sure. Both agents can restore from either tool.",
  "",
  "## Where we still disagree",
  "Muse wants one tool after the first restore drill. Instinct would keep Borg open if the photo library passes 8 TB, because the dedupe ratio is better.",
  "",
  "## What would change the answer",
  "A restore drill that takes longer than an hour, or a library over 8 TB.",
].join("\n");

export type BlindDemo = {
  messages: FeedMessage[];
  asks: AskView[];
  artifacts: Record<string, ArtifactSummary>;
  versions: Record<string, VersionMeta[]>;
  content: Record<string, string>;
  verdictRequest: VerdictRequestView | null;
};

const ANSWERS: Record<string, { at: number; text: string }> = {
  muse: { at: 3, text: "Restic. One binary, quick restores, and the repository format is simple enough to read by hand.\nI would drop Time Machine after two restore drills pass." },
  instinct: { at: 5, text: "Borg, if the photo library keeps growing. The dedupe ratio is better and the NAS has CPU to spare.\nRestic is fine under 4 TB." },
  duet: { at: 8, text: "Restic over SFTP with a LaunchAgent. No daemon, and the script stays under 40 lines." },
  dots: { at: 9, text: "Pasted from ChatGPT: either works; pick the one you will actually run a restore drill for." },
};

export function blindDemo(variant: BlindDemoVariant, now: number, roomId: string): BlindDemo {
  // QUIET: the sealed asks are fresh (asked 11 minutes ago); the quiet ones were asked 18 minutes ago; the rest keep their old clock.
  const t0 = variant === "blind" || variant === "blindone" ? now - 12 * MIN : variant === "quiet" || variant === "quietplain" ? now - 19 * MIN : now - 50 * MIN;
  const m = (seq: number, min: number, d: Pick<FeedMessage, "author" | "text"> & Partial<FeedMessage>): FeedMessage => ({
    id: `b${seq}`, roomId, seq, authorType: d.author === "owner" ? "human" : "agent", mentions: [], via: d.author === "owner" ? "app" : "mcp", hop: 0, createdAt: t0 + min * MIN, glyphs: [], question: null, answerToQuestionId: null, ...d,
  });
  const none = { artifacts: {}, versions: {}, content: {}, verdictRequest: null };

  if (variant === "aside") {
    const messages = [
      m(1, 0, { author: "instinct", text: "Costs are in. Two 2 TB drives is **€148**; the single 4 TB is **€119**." }),
      m(2, 2, { author: "owner", text: "Then the single 4 TB. Order it today." }),
      m(3, 3, { author: "instinct", text: "Ordered. It lands Thursday." }),
      m(4, 6, { author: "owner", text: "That is more than I told Alex. Keep the receipt out of the shared room.", aside: true }),
      m(5, 9, { author: "owner", text: "Remind me Friday to tell her before she sees the card statement.", aside: true }),
      m(6, 12, { author: "owner", text: "@Instinct what does it cost with two 2 TB drives instead?", replyTo: "b4" }),
      m(7, 13, { author: "instinct", text: "About **€29** more, and you would survive one drive failing." }),
    ];
    return { messages, asks: [], ...none };
  }

  const quiet = variant === "quiet" || variant === "quietplain";
  const plainAsk = variant === "quietplain";
  const targets: AgentHandle[] = plainAsk ? ["muse", "instinct", "duet"] : ["muse", "instinct", "duet", "dots"];
  const order: AgentHandle[] =
    variant === "blindall"
      ? ["muse", "instinct", "duet", "dots"]
      : variant === "blindone"
        ? ["muse"]
        : quiet
          ? ["muse", "duet"]
          : ["muse", "instinct"];
  const closed = variant === "blindall" || variant === "blindclosed" || variant === "verdict" || variant === "verdictasked" || variant === "verdictexpired";
  const sealed = !closed && !plainAsk;
  const answers: Record<string, string> = {};
  const messages: FeedMessage[] = [
    m(1, 0, { author: "owner", text: "Which backup tool should the NAS nightly run use, restic or Borg?" }),
    m(2, 1, { author: "owner", text: plainAsk ? "Restic or Borg for the nightly NAS backup?" : "@everyone Restic or Borg for the nightly NAS backup?", askId: "bask1" }),
  ];
  order.forEach((h, i) => {
    const a = ANSWERS[h]!;
    const id = `b${3 + i}`;
    answers[h] = id;
    messages.push(m(3 + i, 1 + a.at, { author: h, text: a.text, askId: "bask1", ...(sealed ? { sealed: true } : {}) }));
  });
  const seats = targets.map((handle) => {
    const i = order.indexOf(handle);
    return { handle, answeredAt: i >= 0 ? t0 + (1 + ANSWERS[handle]!.at) * MIN : null, arrivalIndex: i >= 0 ? i + 1 : null };
  });
  const absent: AgentHandle[] = closed ? (["duet", "dots"] as const).filter((h) => !answers[h]) : [];
  const withVerdict = variant === "verdict";
  const ask: AskView = {
    id: "bask1", messageId: "b2", question: "Restic or Borg for the nightly NAS backup?", targets, answers,
    compareArtifactId: null, createdAt: t0 + MIN, updatedAt: t0 + 10 * MIN, blind: !plainAsk, closedAt: closed ? t0 + 14 * MIN : null, absent,
    primaryAnswerId: withVerdict ? answers.instinct ?? null : null, verdictArtifactId: withVerdict ? VERDICT_ARTIFACT_ID : null, chair: withVerdict ? "muse" : null, seats,
  };
  let artifacts: Record<string, ArtifactSummary> = {};
  let versions: Record<string, VersionMeta[]> = {};
  let content: Record<string, string> = {};
  if (withVerdict) {
    artifacts = { [VERDICT_ARTIFACT_ID]: { id: VERDICT_ARTIFACT_ID, roomId, author: "muse", title: "Verdict: restic or Borg", kind: "markdown", currentVersion: 1, createdAt: t0 + 20 * MIN, updatedAt: t0 + 20 * MIN, pinOrder: null } as ArtifactSummary };
    versions = { [VERDICT_ARTIFACT_ID]: [{ id: `${VERDICT_ARTIFACT_ID}-v1`, n: 1, kind: "markdown", title: "Verdict: restic or Borg", mime: "text/markdown", size: VERDICT_TEXT.length, madeBy: "muse", url: null, createdAt: t0 + 20 * MIN }] };
    content = { [`${VERDICT_ARTIFACT_ID}-v1`]: VERDICT_TEXT };
  }
  const verdictRequest: VerdictRequestView | null =
    variant === "verdictasked"
      ? { requestId: "vr1", target: "muse", status: "open", createdAt: now - 2 * MIN, expiresAt: now + 48 * 60 * MIN }
      : variant === "verdictexpired"
        ? { requestId: "vr1", target: "muse", status: "expired", createdAt: now - 49 * 60 * MIN, expiresAt: now - 60 * MIN }
        : null;
  return { messages, asks: [ask], artifacts, versions, content, verdictRequest };
}
