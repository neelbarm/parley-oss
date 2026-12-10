// Ownership: "Ask <Maker> for the verdict" and the verdict card (the card itself is not drawn in D3:
// composed here from shipped parts). The request is `asks.requestVerdict`; every refusal is said in Parley's own words. When the
// verdict lands (`verdictArtifactId`) the card shows what Parley knows from `asks.get`: the positions in arrival order, the basis, who
// was absent; and, flat and labelled as the agent's, the verdict's own section on where they still disagree. The verdict artifact itself
// opens in the shipped reader. Agent text is never in a filled card and never under a head that looks like Parley's.
import { PARTICIPANT_DEFAULTS, TASK_COPY, inspectUntrustedText, type AgentHandle } from "@parley/core";
import { useEffect, useMemo, useState } from "react";
import { AskActionError, errorCodeOf, verdictRefusal, type AskDetail, type AskView } from "../../data/asks";
import { useBackend, useRoom } from "../../data/RoomContext";
import { Icon } from "../../ui/icons";
import { formatClock } from "../../ui/time";
import { useArtifactContent } from "../artifacts/useArtifactContent";
import { openArtifactWithTransition } from "../artifacts/openArtifact";
import { joinNames, verdictSection } from "./askModel";

const DISAGREE = TASK_COPY.councilVerdict.sections[2] ?? "Where we still disagree";
const plain = (t: string) => inspectUntrustedText(t).displayPlainText;
const nameOf = (h: AgentHandle) => PARTICIPANT_DEFAULTS[h].displayName;

/** `asks.get` for one ask: calls back now and on every change. `undefined` until the first answer. */
export function useAskDetail(askId: string, enabled: boolean): AskDetail | null | undefined {
  const backend = useBackend();
  const [detail, setDetail] = useState<AskDetail | null | undefined>(undefined);
  useEffect(() => {
    if (!enabled) return undefined;
    return backend.watchAsk(askId, setDetail);
  }, [backend, askId, enabled]);
  return detail;
}

/** The agent the verdict is asked of: the room's Maker agent, the same rule the server uses (Muse when Muse is the Maker, else Duet). */
export function verdictTarget(maker: string): AgentHandle {
  return maker === "muse" ? "muse" : "duet";
}

export function VerdictSection({ ask, answered, offline }: { ask: AskView; answered: number; offline: boolean }) {
  const backend = useBackend();
  const maker = useRoom((s) => s.settings.maker);
  const target = verdictTarget(maker);
  const name = nameOf(target);
  const detail = useAskDetail(ask.id, true);
  const [pending, setPending] = useState(false);
  const [askedAt, setAskedAt] = useState<number | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);

  if (ask.verdictArtifactId) return <VerdictCard ask={ask} detail={detail ?? null} artifactId={ask.verdictArtifactId} />;

  const req = detail?.verdictRequest ?? null;
  const open = (req !== null && req.status === "open") || (req === null && askedAt !== null) || (detail === undefined && ask.chair !== null);
  const lapsed = req !== null && (req.status === "expired" || req.status === "cancelled");
  const asker = req ? nameOf(req.target) : ask.chair ? nameOf(ask.chair) : name;
  const at = req?.createdAt ?? askedAt;

  const request = () => {
    if (offline || pending) return;
    setPending(true);
    setRefusal(null);
    backend
      .requestVerdict(ask.id, target)
      .then(() => setAskedAt(Date.now()))
      .catch((e: unknown) => {
        const code = e instanceof AskActionError ? e.code : errorCodeOf(e);
        setRefusal(verdictRefusal(code, name, answered));
      })
      .finally(() => setPending(false));
  };

  return (
    <div className="verdict-ask">
      {open ? (
        <p className="verdict-wait">
          {asker} was asked for the verdict{at !== null ? ` at ${formatClock(at)}` : ""}. It can answer for 48 hours.
        </p>
      ) : (
        <>
          {lapsed ? <p className="verdict-wait">{asker} did not give the verdict in time.</p> : null}
          <button type="button" className="link-btn" disabled={offline || pending} onClick={request}>
            {lapsed ? `Ask ${name} again` : `Ask ${name} for the verdict`}
          </button>
        </>
      )}
      {refusal ? (
        <p className="verdict-refusal" role="alert">
          {refusal}
        </p>
      ) : null}
    </div>
  );
}

function VerdictCard({ ask, detail, artifactId }: { ask: AskView; detail: AskDetail | null; artifactId: string }) {
  const summary = useRoom((s) => s.artifacts[artifactId]);
  const messages = useRoom((s) => s.messages);
  const content = useArtifactContent(artifactId);
  const author = summary?.author && summary.author !== "owner" ? (summary.author as AgentHandle) : ask.chair;
  const who = author ? nameOf(author) : "The agent";
  const disagreement = useMemo(() => verdictSection(content.blocks, DISAGREE), [content.blocks]);
  // Positions: asks.get in arrival order when it has answered; until then the ask's own arrivals and the messages already loaded.
  const positions = useMemo(() => {
    if (detail && detail.answers.length > 0) return detail.answers.map((a) => ({ n: a.index, handle: a.participant, id: a.messageId, text: a.text }));
    return (ask.arrivals ?? []).map((a) => ({ n: a.index, handle: a.handle, id: a.messageId, text: messages.find((m) => m.id === a.messageId)?.text ?? "" }));
  }, [detail, ask.arrivals, messages]);
  const absent = ask.absent ?? [];
  const ready = !content.loading;

  return (
    <section className="verdict-card" aria-label="Verdict">
      <div className="verdict-head">
        <b>Verdict</b>
        <span className="verdict-by">
          {who} gave it{summary ? ` at ${formatClock(summary.createdAt)}` : ""}
        </span>
      </div>

      <p className="verdict-label">Positions, in the order they came in</p>
      <ol className="verdict-positions">
        {positions.map((p) => (
          <li key={p.id} className="verdict-position">
            <span className="verdict-n tabular">{p.n}</span>
            <b>{nameOf(p.handle)}</b>
            {ask.primaryAnswerId === p.id ? (
              <span className="answer-basis">
                <Icon name="check" size={14} />
                <span>The basis</span>
              </span>
            ) : null}
            <span className="verdict-flat verdict-clamp" data-untrusted="true">
              {plain(p.text)}
            </span>
          </li>
        ))}
      </ol>
      {absent.length > 0 ? <p className="verdict-absent">Absent: {joinNames(absent.map(nameOf))}.</p> : null}

      <p className="verdict-label">Where they still disagree</p>
      {ready && disagreement === null ? (
        <p className="verdict-missing">
          {who}&apos;s verdict has no section called {DISAGREE}. Read it to see what it says.
        </p>
      ) : disagreement !== null ? (
        <>
          <p className="verdict-credit">Written by {who}, not by Parley.</p>
          <p className="verdict-flat verdict-prose" data-untrusted="true">
            {plain(disagreement)}
          </p>
        </>
      ) : null}

      <div className="verdict-actions">
        <button type="button" className="link-btn" onClick={() => openArtifactWithTransition(artifactId)}>
          Read the verdict
        </button>
      </div>
    </section>
  );
}
