// Ownership: the waiting sentence — asking an agent to expand or critique is a request, and until it answers one
// plain sentence says so, with the agent's usual interval from its presence facts, a Ping chip and Cancel. After 48 hours the request
// is closed and the line says the agent did not pick it up, with Ask again. No agent text is in it except node names, as plain text.
import type { AgentHandle } from "@parley/core";
import type { LiveRequestRow } from "../../data/objects/types";
import { useRoom } from "../../data/RoomContext";
import { Dot } from "../../ui/Dot";
import { formatClock } from "../../ui/time";
import { openPing } from "../room/pingOpen";
import { usualGapWords } from "../tasks/taskWords";
import { useLiveSession, usualGapFor } from "./LiveSession";
import { nameOf, plain } from "./liveModel";

/** The sentence itself, exported so a test can read exactly what is said. */
export function waitingSentence(r: LiveRequestRow, nodeText: string | null, gapMs: number | null): string {
  const who = nameOf(r.target);
  const verb = r.kind === "critique" ? "for a critique of" : "to expand";
  const what = nodeText ? plain(nodeText) : "this";
  const at = formatClock(r.createdAt);
  // The usual-gap clause only when it is known: a missing or zero gap says nothing.
  const gap = gapMs !== null && gapMs > 0 ? ` It usually checks in ${usualGapWords(gapMs)}.` : "";
  return r.kind === "critique" && !nodeText ? `Asked ${who} for a critique at ${at}.${gap}` : `Asked ${who} ${verb} ${what} at ${at}.${gap}`;
}

export function WaitingLine({ request }: { request: LiveRequestRow }) {
  const s = useLiveSession();
  const facts = useRoom((x) => x.presence?.facts);
  const node = request.nodeId ? s.doc.nodes.find((n) => n.id === request.nodeId) : null;
  const who = nameOf(request.target);
  if (request.status === "expired") {
    return (
      <p className="lv-waiting is-expired" data-testid="waiting-line">
        <Dot handle={request.target} small />
        <span>
          {who} did not pick this up.{" "}
          <button
            type="button"
            className="link-btn"
            disabled={s.ctl.busy || s.readOnly}
            onClick={() => s.ask(request.target as AgentHandle, request.kind, request.nodeId ?? undefined)}
          >
            Ask again
          </button>
        </span>
      </p>
    );
  }
  // The server's own figure for this request (`requests.listForArtifact`); the presence facts only when it sent none.
  const text = waitingSentence(request, node ? node.text : null, request.usualGapMs ?? usualGapFor(facts, request.target));
  return (
    <div className="lv-waiting" data-testid="waiting-line" role="status">
      <p>
        <Dot handle={request.target} small />
        <span>{text}</span>
      </p>
      <div className="lv-waiting-acts">
        <button type="button" className="btn-well btn-compact" onClick={() => openPing(request.target as AgentHandle)}>
          Ping {who}
        </button>
        <button type="button" className="link-btn quiet" disabled={s.ctl.busy} onClick={() => void s.ctl.cancelAsk(request.requestId)}>
          Cancel
        </button>
      </div>
    </div>
  );
}
