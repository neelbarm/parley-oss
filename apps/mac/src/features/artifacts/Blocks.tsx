// Ownership: the document viewer's blocks — a byline and a display title, paragraphs in read, h2 in headline,
// to-dos as 16 px round checkboxes (done: filled ink 3, text ink 3), tables as 6.7, a suggested edit with its proposer's 2 px line.
import { extractChecklistProgress, PARTICIPANT_DEFAULTS, type Block, type BlocksArtifact, type ParticipantHandle } from "@parley/core";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { uiActions } from "../../app/uiStore";
import { Icon } from "../../ui/icons";
import { Count, Meter } from "../../ui/Count";
import { Dot } from "../../ui/Dot";
import { Markdown } from "../room/Markdown";
import { ReportView, type ByLine } from "../report/ReportView";
import { joinReportBlocks } from "../report/reportModel";

function Checklist({
  items,
  ticks,
  onTick,
}: {
  items: Extract<Block, { type: "checklist" }>["items"];
  ticks: Record<string, boolean>;
  onTick: (id: string, done: boolean) => void;
}) {
  return (
    <ul className="doc-todo">
      {items.map((item) => {
        const done = item.id in ticks ? Boolean(ticks[item.id]) : Boolean(item.done);
        return (
          <li key={item.id} className={done ? "is-done" : ""}>
            <button
              type="button"
              role="checkbox"
              aria-checked={done}
              className="doc-todo-item"
              onClick={() => onTick(item.id, !done)}
            >
              <span className="doc-todo-box" aria-hidden="true">
                {done ? <Icon name="check" size={12} stroke={2} /> : null}
              </span>
              <span className="doc-todo-label">{item.text}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function TableBlock({ headers, rows }: { headers: string[]; rows: string[][] }) {
  return (
    <div className="bt-wrap">
      <table className="bt">
        <thead>
          <tr>
            {headers.map((h, i) => (
              <th key={i} scope="col">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j} className="tabular">{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function copy(text: string, what: string) {
  void navigator.clipboard?.writeText(text).then(
    () => toast(`${what} copied`),
    () => toast.error("Couldn't copy"),
  );
}

/** What a stored result card needs to draw its page: whose text it is and the byline's words (the viewer knows both). */
export type ReportDraw = { by: ByLine; status: string; fallbackTitle: string };

/**
 * Who the lead is on a stored result card: Parley writes "Written by {name}." just before the `report` blocks (core's `byLead`).
 * The hero's byline says it, so that line and the "Result" heading before it are not drawn again.
 */
export function reportLead(doc: BlocksArtifact, participants: readonly { handle: string; displayName: string }[] = []): { handle: string; name: string } | null {
  const first = doc.blocks.findIndex((b) => b.type === "report");
  const line = first > 0 ? doc.blocks[first - 1] : undefined;
  if (!line || line.type !== "text") return null;
  const name = /^Written by (.+)\.$/.exec(line.text.trim())?.[1];
  if (!name) return null;
  // The room's own names first (a renamed agent), then the defaults. Unknown: the neutral dot, never another agent's colour.
  const inRoom = participants.filter((p) => p.displayName === name);
  const known =
    inRoom.length === 1 ? inRoom[0]!.handle : Object.entries(PARTICIPANT_DEFAULTS as Record<string, { displayName: string }>).find(([, v]) => v.displayName === name)?.[0];
  return { handle: known ?? "host", name };
}

/** True when the document holds the lead's text as `report` blocks (a result card made after the presentation change). */
export function hasReportBlocks(doc: BlocksArtifact | null): boolean {
  return doc?.blocks.some((b) => b.type === "report") ?? false;
}

export function BlocksView({ doc, ticks, onTick, report }: { doc: BlocksArtifact; ticks: Record<string, boolean>; onTick: (id: string, done: boolean) => void; report?: ReportDraw }) {
  const joined = joinReportBlocks(doc.blocks);
  const firstReport = doc.blocks.findIndex((b) => b.type === "report");
  // The "Result" heading and the "Written by Muse." line that lead into the lead's text give way to the hero's own byline.
  const lead = joined ? reportLead(doc) : null;
  const skip = lead && firstReport >= 2 && doc.blocks[firstReport - 2]?.type === "heading" ? new Set([firstReport - 2, firstReport - 1]) : new Set<number>();
  return (
    <div className="blocks">
      {doc.blocks.map((b, i) => {
        if (skip.has(i)) return null;
        switch (b.type) {
          case "report": {
            // One page for all the report blocks, drawn where the first one sits; the later ones are the same text.
            if (i !== firstReport || !joined) return null;
            return (
              <div key={i} className="rd-doc">
                <ReportView text={joined.text} credited={joined.credited} by={report?.by ?? lead ?? { handle: "host", name: "The lead" }} status={report?.status ?? "Result"} layout="panel" fallbackTitle={report?.fallbackTitle ?? "Result"} />
              </div>
            );
          }
          case "heading": {
            const level = b.level ?? 2;
            if (i === 0 && level === 1) return null; // the pane title already shows it
            const next = doc.blocks[i + 1];
            const checklist = next?.type === "checklist" ? next : null;
            const progress = checklist ? extractChecklistProgress(JSON.stringify({ blocks: [checklist] }), ticks) : null;
            return level === 1 ? (
              <h3 key={i} className="block-h1">{b.text}</h3>
            ) : (
              <h2 key={i} className="block-sec">
                <span>{b.text}</span>
                {progress && progress.total > 0 ? (
                  <span className="block-sec-progress">
                    <Count value={progress.done} total={progress.total} />
                    <Meter done={progress.done} total={progress.total} segments={Math.min(progress.total, 12)} />
                  </span>
                ) : null}
              </h2>
            );
          }
          case "text":
            return <Markdown key={i} text={b.text} className="viewer-prose doc-prose" />;
          case "checklist": {
            const prev = doc.blocks[i - 1];
            const hasSectionHeader = prev?.type === "heading" && (prev.level ?? 2) !== 1;
            const progress = !hasSectionHeader ? extractChecklistProgress(JSON.stringify({ blocks: [b] }), ticks) : null;
            return (
              <div key={i} className="doc-todo-block">
                {progress && progress.total > 0 ? (
                  <div className="block-sec is-small">
                    <span>To do</span>
                    <span className="block-sec-progress">
                      <Count value={progress.done} total={progress.total} />
                      <Meter done={progress.done} total={progress.total} segments={Math.min(progress.total, 12)} />
                    </span>
                  </div>
                ) : null}
                <Checklist items={b.items} ticks={ticks} onTick={onTick} />
              </div>
            );
          }
          case "table":
            return <TableBlock key={i} headers={b.headers} rows={b.rows} />;
          case "callout":
            return (
              <div key={i} className="callout" role="note">
                {b.title ? <strong className="callout-title">{b.title}</strong> : null}
                <p>{b.text}</p>
              </div>
            );
          case "link_list":
            return (
              <ul key={i} className="link-list">
                {b.items.map((l, j) => (
                  <li key={j}>
                    <button type="button" className="link-row" onClick={() => uiActions.confirmLink(l.url, l.label)}>
                      <span className="link-label">{l.label}</span>
                      <span className="link-host">{new URL(l.url).host}</span>
                    </button>
                  </li>
                ))}
              </ul>
            );
          case "draft":
            return (
              <div key={i} className="draft-block">
                {b.recipient || b.subject ? (
                  <div className="draft-meta">
                    {b.recipient ? <span>To {b.recipient}</span> : null}
                    {b.subject ? <span>{b.subject}</span> : null}
                  </div>
                ) : null}
                <p className="draft-text">{b.text}</p>
                <button type="button" className="btn-well" onClick={() => copy(b.text, "Draft")}>
                  <Icon name="copy" size={14} />
                  Copy draft
                </button>
              </div>
            );
        }
      })}
    </div>
  );
}

/** The byline over a document: the author's dot and name, then where it lives ("Document, in Main"). */
export function DocByline({ author, where, label }: { author: ParticipantHandle | string; where: string; label?: string }) {
  const name = label ?? (PARTICIPANT_DEFAULTS as Record<string, { displayName: string } | undefined>)[author]?.displayName ?? String(author);
  return (
    <p className="doc-byline">
      <Dot handle={author} />
      <b>{name}</b>
      <span>{where}</span>
    </p>
  );
}

/**
 * A suggested edit (13.5): an added passage with its proposer's 2 px line and "Instinct suggests" above it; a removed one struck
 * through in ink 3; Accept (primary) and Reject under it. Core has no suggestion block yet, so the gallery feeds this.
 */
export function SuggestedEdit({
  by,
  added,
  removed,
  onAccept,
  onReject,
}: {
  by: ParticipantHandle | string;
  added?: ReactNode;
  removed?: ReactNode;
  onAccept?: () => void;
  onReject?: () => void;
}) {
  const name = (PARTICIPANT_DEFAULTS as Record<string, { displayName: string } | undefined>)[by]?.displayName ?? String(by);
  return (
    <div className={`doc-suggest hue-${by}`}>
      <p className="doc-suggest-who">
        <Dot handle={by} small />
        {name} suggests
      </p>
      {removed ? <p className="doc-removed">{removed}</p> : null}
      {added ? <p className="doc-added">{added}</p> : null}
      <div className="doc-suggest-acts">
        <button type="button" className="btn-well btn-compact" onClick={onReject}>
          Reject
        </button>
        <button type="button" className="btn-primary btn-compact" onClick={onAccept}>
          Accept
        </button>
      </div>
    </div>
  );
}
