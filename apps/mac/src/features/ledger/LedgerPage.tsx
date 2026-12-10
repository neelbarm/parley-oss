// Ownership: the room ledger. A list with five fixed sections that agents can only propose to: what an agent
// proposes is a dashed box where the row would land, and nothing of theirs is a row until the owner accepts it. The side column says how many
// wait, takes them all in one tap, and holds the switch that decides whether agents read the ledger at all. Everything an agent wrote
// (a row, a proposal, its note) is plain text. No boxes, no counts, no checklist: a ledger is not a to-do list.
import { PARTICIPANT_DEFAULTS, indexLiveDoc, liveChildren, liveDescendants, type LiveDoc, type LiveNode, type ParticipantHandle } from "@parley/core";
import { Fragment, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useRoom } from "../../data/RoomContext";
import type { LiveProposalItem, LiveProposalView, ProposalListRow } from "../../data/objects/types";
import { IconButton, Switch } from "../../ui/controls";
import { Dot } from "../../ui/Dot";
import { Icon } from "../../ui/icons";
import { formatClock } from "../../ui/time";
import { openArtifactWithTransition } from "../artifacts/openArtifact";
import { LiveSessionProvider, itemSentence, useLiveSession } from "../live/LiveSession";
import { InlineEdit } from "../live/parts";
import { plain } from "../live/liveModel";
import { rememberLedger } from "../live/openKind";
import { useLiveObject, useObjectsPort } from "../live/useLiveObject";

const nameOf = (h: ParticipantHandle | string): string => (h === "owner" ? "You" : ((PARTICIPANT_DEFAULTS as Record<string, { displayName: string } | undefined>)[h]?.displayName ?? h));

/** What an agent's new row would be, in the section's own word. */
function nounFor(sectionTitle: string | null): string {
  switch ((sectionTitle ?? "").trim().toLowerCase()) {
    case "decisions":
      return "a decision";
    case "purpose":
      return "a purpose";
    case "open questions":
      return "a question";
    case "facts to remember":
      return "a fact";
    case "who is doing what":
      return "who is doing what";
    default:
      return "a row";
  }
}

/** The button under a section that adds the owner's own row: "Add a decision" where the word is known, else "Add to Purpose". */
function addLabel(title: string): string {
  const t = title.trim().toLowerCase();
  if (t === "decisions") return "Add a decision";
  if (t === "open questions") return "Add a question";
  if (t === "facts to remember") return "Add a fact";
  return `Add to ${plain(title)}`;
}

/** The place a proposal sits: the row it is about, else the section it would add to. */
function anchorOf(p: LiveProposalView): string | null {
  const first = p.items[0];
  return first ? first.targetId : null;
}

/** A section is a top-level container of the list (13.6); a top-level row has `done`. */
const isSection = (n: LiveNode | undefined): n is LiveNode => n !== undefined && n.parentId === null && n.done === undefined;

/** A proposal that changes a section itself (renames it or removes it with its rows), not a row in it. */
function sectionChange(p: LiveProposalView, byId: ReadonlyMap<string, LiveNode>): { op: "edit" | "remove"; section: LiveNode } | null {
  const first = p.items[0];
  if (!first || (first.op !== "edit" && first.op !== "remove")) return null;
  const node = first.targetId ? byId.get(first.targetId) : undefined;
  return isSection(node) ? { op: first.op, section: node } : null;
}

/** "the section Decisions and its 4 rows": what removing a section takes with it. */
function sectionWords(doc: LiveDoc, section: LiveNode): string {
  const rows = liveDescendants(doc, section.id).length;
  return `the section ${plain(section.text)} and its ${rows} ${rows === 1 ? "row" : "rows"}`;
}

function ProposalBox({ proposal }: { proposal: LiveProposalView }) {
  const s = useLiveSession();
  const index = useMemo(() => indexLiveDoc(s.doc), [s.doc]);
  const first = proposal.items[0];
  const target = first?.targetId ? index.byId.get(first.targetId) : undefined;
  const who = nameOf(proposal.author);
  const onSection = sectionChange(proposal, index.byId);
  const head = (() => {
    if (!first) return "proposes a change";
    // A section's title and its rows are the owner's structure: say plainly when that is what would change (13.6 names rows only).
    if (onSection?.op === "remove") return `would remove ${sectionWords(s.doc, onSection.section)}`;
    if (onSection?.op === "edit" && first.text !== undefined) return `would rename the section ${plain(onSection.section.text)}`;
    if (proposal.items.length > 1) return `proposes ${proposal.items.length} changes`;
    if (first.op === "add") return `proposes ${nounFor(target?.text ?? null)}`;
    if (first.op === "edit" && first.text !== undefined) return "would reword the row above";
    if (first.op === "remove") {
      const under = first.targetId ? liveDescendants(s.doc, first.targetId).length : 0;
      return under > 0 ? `would remove the row above and ${under} ${under === 1 ? "row" : "rows"} under it` : "would remove the row above";
    }
    return "proposes a change";
  })();
  const lines = proposal.items.map((item: LiveProposalItem) => {
    if (item.op === "add" || (item.op === "edit" && item.text !== undefined)) return { key: item.index, text: plain(item.text ?? ""), struck: false };
    if (item.op === "remove") return { key: item.index, text: plain(index.byId.get(item.targetId ?? "")?.text ?? "a row that is gone"), struck: true };
    return { key: item.index, text: itemSentence(s.doc, item), struck: false };
  });
  const sentence = lines.map((l) => (l.struck ? `Remove: ${l.text}` : l.text)).join(" ");
  return (
    <div className={`lg-prop hue-${proposal.author}`} role="group" aria-label={`${who} ${head}: ${sentence}. Not yet in the ledger.`} data-testid="ledger-proposal">
      <p className="lg-prop-head">
        <Dot handle={proposal.author} small />
        <span>
          <b>{who}</b> {head}
        </span>
        <span className="lg-prop-acts">
          <button type="button" className="btn-well btn-compact" disabled={s.ctl.busy} onClick={() => void s.answer(proposal, "reject")} aria-label={`Reject: ${sentence}`}>
            Reject
          </button>
          <button type="button" className="btn-primary btn-compact" disabled={s.ctl.busy} onClick={() => void s.answer(proposal, "all")} aria-label={`Accept: ${sentence}`}>
            Accept
          </button>
        </span>
      </p>
      {lines.map((l) => (
        <p key={l.key} className={`lg-prop-text ${l.struck ? "is-struck" : ""}`}>
          {l.text}
        </p>
      ))}
      {proposal.note ? <p className="lg-prop-note">{plain(proposal.note)}</p> : null}
    </div>
  );
}

function Row({ node, when }: { node: LiveNode; when: string | null }) {
  const s = useLiveSession();
  const editing = s.editing === node.id;
  const mine = node.author === "owner";
  const stamp = when ? (mine ? when : `accepted ${when}`) : null;
  const label = `${plain(node.text)}.${mine ? "" : ` Proposed by ${nameOf(node.author)}${stamp ? `, ${stamp}` : ""}.`}`;
  return (
    <li
      className="lg-row"
      data-node-id={node.id}
      aria-label={editing ? undefined : label}
      tabIndex={editing ? -1 : 0}
      onDoubleClick={() => s.startEdit(node.id)}
      onKeyDown={(e) => {
        if (editing || (e.target as HTMLElement).tagName === "INPUT") return;
        if (e.key === "e" || e.key === "E") {
          e.preventDefault();
          s.startEdit(node.id);
        } else if (e.key === "Delete" || e.key === "Backspace") {
          e.preventDefault();
          s.removeNode(node.id);
        }
      }}
    >
      {editing ? (
        <InlineEdit initial={node.text} max={s.limit} label="Edit row" onCommit={(t) => s.commitEdit(node.id, t)} onCancel={s.cancelEdit} />
      ) : (
        <span className="lg-text">{plain(node.text)}</span>
      )}
      <span className="lg-meta tabular">
        {stamp}
        {mine ? <Dot handle="owner" size={7} /> : <Dot handle={node.author} />}
      </span>
    </li>
  );
}

function LedgerBody({ artifactId }: { artifactId: string }) {
  const s = useLiveSession();
  const port = useObjectsPort();
  const { ctl, doc } = s;
  const data = ctl.data!;
  const roomId = data.artifact.roomId;
  const roomName = data.artifact.roomName;
  const on = useRoom((r) => r.rooms.find((x) => x.id === roomId)?.ledgerArtifactId === artifactId);
  const [busy, setBusy] = useState(false);
  const [withdrawn, setWithdrawn] = useState<ProposalListRow[]>([]);
  const index = useMemo(() => indexLiveDoc(doc), [doc]);
  const sections = liveChildren(index, null).filter((n) => n.done === undefined);
  const strays = liveChildren(index, null).filter((n) => n.done !== undefined);
  const proposals = data.proposals;
  const waiting = proposals.reduce((n, p) => n + Math.max(1, p.items.length), 0);
  const rows = sections.reduce((n, sec) => n + liveChildren(index, sec.id).length, 0) + strays.length;
  const timeOf = (v: number): string | null => {
    const at = data.changes.find((c) => c.version === v)?.createdAt;
    return at ? formatClock(at) : null;
  };

  // While the ledger is off its open proposals are withdrawn: say how many (the server keeps their words out of reach).
  useEffect(() => {
    if (on || !port) return;
    return port.watchProposals(artifactId, "withdrawn", setWithdrawn);
  }, [on, port, artifactId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector("[role=dialog],[role=menu]") && s.editing === null && s.draft === null) openArtifactWithTransition(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [s.editing, s.draft]);

  const setOn = (v: boolean) => {
    if (!port || busy) return;
    setBusy(true);
    port
      .setLedger(roomId, v)
      .then(() => toast(v ? "Agents can read the ledger again." : "Agents no longer receive the ledger."))
      .catch((e: Error) => toast.error(e.message || "That didn't work. Try again."))
      .finally(() => setBusy(false));
  };

  const answerAll = async (decision: "all" | "reject") => {
    for (const p of proposals) await s.answer(p, decision);
  };

  // A change to a section itself sits under its head; an add to a section sits after its rows, where the row would land.
  const atHead = (p: LiveProposalView) => sectionChange(p, index.byId) !== null;
  const placed = (anchor: string | null) => proposals.filter((p) => anchorOf(p) === anchor && !atHead(p));
  const headOf = (sectionId: string) => proposals.filter((p) => anchorOf(p) === sectionId && atHead(p));
  const sectionRemovals = proposals.flatMap((p) => {
    const c = sectionChange(p, index.byId);
    return c?.op === "remove" ? [c.section] : [];
  });
  const known = new Set<string | null>([...sections.map((x) => x.id), ...doc.nodes.map((n) => n.id)]);
  const orphans = proposals.filter((p) => !known.has(anchorOf(p)) && anchorOf(p) !== null);
  const topLevel = placed(null);
  const empty = rows === 0 && proposals.length === 0;

  return (
    <aside className="artifact-pane lv-page lg-page" aria-labelledby="lg-title" data-kind="list" data-testid="ledger-page">
      <header className="pane-head lv-head">
        <IconButton icon="back" label="Back" shortcut="Esc" onClick={() => openArtifactWithTransition(null)} />
        <div className="lv-titles">
          <h2 id="lg-title" className="pane-title">
            Ledger
          </h2>
          <p className="lv-dateline" data-testid="dateline">
            what {plain(roomName)} has agreed
          </p>
        </div>
        <span className="pane-spacer" />
        <IconButton icon="x" label="Close" onClick={() => openArtifactWithTransition(null)} />
      </header>
      <p className="sr-only" aria-live="polite" data-testid="announce">
        {ctl.announce}
      </p>
      <div className="lg-wrap">
        <div className="lg-main">
          {empty ? (
            <div className="lg-empty" data-testid="ledger-empty">
              <p className="state-title">Nothing agreed in {plain(roomName)} yet.</p>
              <p className="state-sub">Write down what this room is for. Agents can propose rows, and nothing of theirs is kept until you accept it.</p>
              {sections[0] ? (
                <button type="button" className="btn-well" onClick={() => s.startDraft({ parentId: sections[0]!.id })}>
                  Write the purpose
                </button>
              ) : null}
            </div>
          ) : null}
          {sections.map((sec) => {
            const kids = liveChildren(index, sec.id);
            const draftHere = s.draft && s.draft.parentId === sec.id && !s.draft.section;
            return (
              <section key={sec.id} className="lg-section" aria-labelledby={`lg-h-${sec.id}`} data-node-id={sec.id}>
                <h3 id={`lg-h-${sec.id}`} className="lg-head">
                  {plain(sec.text)}
                </h3>
                {headOf(sec.id).map((p) => (
                  <ProposalBox key={p.id} proposal={p} />
                ))}
                <ul className="lg-rows">
                  {kids.map((n) => (
                    <Fragment key={n.id}>
                      <Row node={n} when={timeOf(n.createdV)} />
                      {placed(n.id).map((p) => (
                        <li key={p.id} className="lg-prop-li">
                          <ProposalBox proposal={p} />
                        </li>
                      ))}
                    </Fragment>
                  ))}
                  {draftHere ? (
                    <li className="lg-row">
                      <InlineEdit initial="" max={s.limit} label={`New row in ${plain(sec.text)}`} placeholder="A row, then Return" onCommit={(t) => s.commitDraft(t, false)} onCancel={s.cancelEdit} />
                    </li>
                  ) : null}
                </ul>
                {placed(sec.id).map((p) => (
                  <ProposalBox key={p.id} proposal={p} />
                ))}
                <button type="button" className="lv-add" onClick={() => s.startDraft({ parentId: sec.id })}>
                  <Icon name="plus" size={14} />
                  {addLabel(sec.text)}
                </button>
              </section>
            );
          })}
          {topLevel.map((p) => (
            <ProposalBox key={p.id} proposal={p} />
          ))}
          {orphans.map((p) => (
            <ProposalBox key={p.id} proposal={p} />
          ))}
        </div>

        <div className="lg-side" data-testid="ledger-side">
          {waiting > 0 ? (
            <>
              <h3>Waiting for you</h3>
              <span className="lg-count tabular" data-testid="waiting-count">
                {waiting}
              </span>
              <p>{waiting === 1 ? "An agent proposed this. It is not in the ledger until you accept it." : "Agents proposed these. None is in the ledger until you accept it."}</p>
              {sectionRemovals.map((sec) => (
                <p key={sec.id} data-testid="removes-section">
                  {waiting === 1 ? "It removes" : "One of these removes"} {sectionWords(doc, sec)}.
                </p>
              ))}
              <div className="lg-side-acts">
                <button type="button" className="link-btn" disabled={ctl.busy} onClick={() => void answerAll("all")}>
                  Accept all {waiting}
                </button>
                <button type="button" className="link-btn quiet" disabled={ctl.busy} onClick={() => void answerAll("reject")}>
                  Reject all
                </button>
              </div>
            </>
          ) : (
            <>
              <h3>Waiting for you</h3>
              <p>Nothing. Whatever an agent proposes arrives here, and stays out of the ledger until you accept it.</p>
            </>
          )}
          <div className="lg-switch">
            <span>Agents read the ledger</span>
            <Switch checked={on} label="Agents read the ledger" disabled={busy} onChange={setOn} />
          </div>
          {on ? (
            <p>
              On. Agents in {plain(roomName)} get these {rows} {rows === 1 ? "row" : "rows"} each time they check in.{rows >= 36 ? " Agents receive the newest 40." : ""}
            </p>
          ) : (
            <>
              <p>Off. The rows stay here for you. Agents stop receiving them and can no longer propose.</p>
              {withdrawn.length > 0 ? (
                <p className="lg-withdrawn" data-testid="withdrawn">
                  {withdrawn.length === 1 ? "One proposal" : `${withdrawn.length} proposals`} withdrawn when you turned the ledger off.
                </p>
              ) : null}
            </>
          )}
        </div>
      </div>
    </aside>
  );
}

export function LedgerPage({ artifactId }: { artifactId: string }) {
  const ctl = useLiveObject(artifactId);
  // However it was opened (room settings, the shelf, a link), it stays the ledger page after the owner turns it off and it leaves the room's row.
  rememberLedger(artifactId);
  if (ctl.data === undefined) {
    return (
      <aside className="artifact-pane lv-page" aria-label="Opening">
        <header className="pane-head">
          <span className="pane-title">Opening…</span>
          <span className="pane-spacer" />
          <IconButton icon="x" label="Close" shortcut="Esc" onClick={() => openArtifactWithTransition(null)} />
        </header>
      </aside>
    );
  }
  if (ctl.data === null) {
    return (
      <aside className="artifact-pane lv-page" aria-label="Unavailable">
        <header className="pane-head">
          <span className="pane-title">Unavailable</span>
          <span className="pane-spacer" />
          <IconButton icon="x" label="Close" onClick={() => openArtifactWithTransition(null)} />
        </header>
        <div className="pane-body">
          <p className="pane-note">This isn't available.</p>
        </div>
      </aside>
    );
  }
  return (
    <LiveSessionProvider ctl={ctl}>
      <LedgerBody artifactId={artifactId} />
    </LiveSessionProvider>
  );
}
