// Ownership: Today (orchestrator ruling 11) — two columns on Mac: the date, the brief (Instinct's
// latest rundown) and Needs you on the left; Due today, the brief's other sections and the desks on the right. Desks collapse to
// one quiet line while nobody keeps one.
import { COPY, DESK_LABELS, PARTICIPANT_DEFAULTS, deskEmptyTitle, inspectUntrustedText, type Desk } from "@parley/core";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { uiActions, useUi } from "../../app/uiStore";
import { useBackend, useRoom } from "../../data/RoomContext";
import { OFFLINE_SENTENCE } from "../../data/offline";
import { Count } from "../../ui/Count";
import { Dot } from "../../ui/Dot";
import { IconButton } from "../../ui/controls";
import { Icon } from "../../ui/icons";
import { formatClock, formatDateline } from "../../ui/time";
import { openArtifactWithTransition } from "../artifacts/openArtifact";
import { CUT_SHORT_SENTENCE, requestIsWhole } from "../room/HostRows";
import { hasHiddenChars, toolCardView } from "../room/pendingActions";
import { useClocked, useSeats } from "../presence/usePresence";
import { TaskNeedRow } from "../tasks/TaskNeedRow";
import { useTaskNeeding, useTasksReadable } from "../tasks/useTasks";
import { argumentLinesOf, needRows, type NeedRow } from "./needs";
import { useTodayData } from "./useTodayData";

/** Mac shows five Needs you rows before "Show all" (8.4). */
const NEEDS_SHOWN = 5;

/** Opens Main with the composer seeded (Reply to the rundown, Ask for the rundown). */
function useOpenMain() {
  const backend = useBackend();
  const rooms = useRoom((s) => s.rooms);
  return (seedText: string) => {
    const main = rooms.find((r) => r.slug === "main");
    uiActions.openArtifact(null);
    uiActions.openPlace("chats");
    if (main) backend.switchRoom(main.id);
    uiActions.seedComposer(seedText);
  };
}

export function TodayPlace() {
  const phase = useRoom((s) => s.phase);
  const desk = useUi((u) => u.todayDesk);
  const today = useTodayData();
  const dateline = formatDateline(new Date());
  const title = desk ? DESK_LABELS[desk] : COPY.places.today;

  return (
    <section className="place-column" aria-label={title} data-place-view="today">
      <header className="place-head" data-tauri-drag-region>
        <h1 className="place-title" data-tauri-drag-region>
          {title}
        </h1>
        <span className="place-head-fill" data-tauri-drag-region />
        <IconButton icon="search" label="Find" shortcut="⌘K" onClick={() => uiActions.setPalette(true)} />
      </header>

      <div className="place-scroll">
        {phase === "loading" || today.loading ? (
          <div className="place-body">
            <p className="thread-loading-line place-loading">Opening Today…</p>
          </div>
        ) : desk ? (
          <div className="place-body">
            <DeskEmpty desk={desk} />
          </div>
        ) : (
          <div className="place-body today-grid" data-ready="true">
            <div className="today-main">
              <p className="today-date">{dateline}</p>
              {today.rundown ? <Rundown /> : <TodayEmpty />}
              <NeedsYou />
            </div>
            <div className="today-side">
              {today.rundown ? <DueToday /> : null}
              {today.sections.length > 0 ? <BriefTable /> : null}
              <Desks />
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

const LINK_RE = /\[([^\]]+)\]\(([^)\s]*)\)/g;
const LINK_MARK_RE = /\uE000(\d+)\uE001/g;

/**
 * The rundown as plain words: markdown marks and list bullets dropped, paragraphs joined into one lede. A link keeps its label:
 * `marked` has a placeholder where each link goes (drawn as a link that asks first), `plain` has the label (copy, VoiceOver).
 */
export function rundownWords(text: string): { marked: string; plain: string; links: { label: string; href: string }[] } {
  const links: { label: string; href: string }[] = [];
  const marked = inspectUntrustedText(text)
    .displayPlainText.replace(LINK_RE, (_m, label: string, href: string) => `\uE000${links.push({ label, href }) - 1}\uE001`)
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|\d+\.\s+|>\s*)/, "").replace(/\*\*|__|`/g, "").trim())
    .filter(Boolean)
    .join(" ");
  return { marked, plain: marked.replace(LINK_MARK_RE, (_m, i: string) => links[Number(i)]?.label ?? ""), links };
}

/** A stretch of the lede with its links drawn: an http(s) link goes through the link confirm, anything else is just its label. */
export function Inline({ text, links }: { text: string; links: readonly { label: string; href: string }[] }) {
  return (
    <>
      {text.split(LINK_MARK_RE).map((part, i) => {
        if (i % 2 === 0) return part;
        const link = links[Number(part)];
        if (!link) return null;
        if (!/^https?:\/\//i.test(link.href)) return <span key={i}>{link.label}</span>;
        return (
          <a
            key={i}
            href={link.href}
            className="md-link"
            rel="noreferrer noopener"
            onClick={(e) => {
              e.preventDefault();
              uiActions.confirmLink(link.href);
            }}
          >
            {link.label}
          </a>
        );
      })}
    </>
  );
}

function Rundown() {
  const { rundown, brief } = useTodayData();
  const openMain = useOpenMain();
  if (!rundown) return null;
  const words = rundownWords(rundown.text);
  const text = words.marked;
  const plainText = words.plain;
  const when = formatClock(rundown.createdAt);
  // The first two sentences in ink 1; the rest may drop to ink 2 (8.4).
  const parts = text.match(/[^.!?]+[.!?]+(\s+|$)/g) ?? [text];
  const joined = parts.join("");
  const lead = joined.length === text.length ? parts.slice(0, 2).join("") : text;
  const rest = joined.length === text.length ? parts.slice(2).join("") : "";
  return (
    <div className="today-brief" role="group" aria-label={`Instinct, the rundown, ${when}. ${plainText}`} tabIndex={0}>
      <div className="brief-head">
        <Dot handle="instinct" />
        <b>Instinct</b>
        <span className="brief-when">the rundown, {when}</span>
        <span className="brief-tools" role="group" aria-label="Rundown actions">
          <IconButton icon="reply" label="Reply" onClick={() => openMain("@Instinct ")} />
          <IconButton
            icon="copy"
            label="Copy"
            onClick={() =>
              void navigator.clipboard?.writeText(plainText).then(
                () => toast("Copied"),
                () => toast.error("Couldn't copy"),
              )
            }
          />
        </span>
      </div>
      <p className="brief-text">
        <Inline text={lead} links={words.links} />
        {rest ? (
          <span className="brief-rest">
            <Inline text={rest} links={words.links} />
          </span>
        ) : null}
      </p>
      {brief ? (
        <button type="button" className="btn-ghost btn-compact brief-open" onClick={() => openArtifactWithTransition(brief.id)}>
          Open the brief
          <Icon name="arrow-up-right" size={14} />
        </button>
      ) : null}
    </div>
  );
}

function TodayEmpty() {
  const openMain = useOpenMain();
  return (
    <div className="place-empty" data-testid="empty-today">
      <h2 className="state-title">{COPY.places.empty.today.title}</h2>
      <p className="state-sub">{COPY.places.empty.today.sentence}</p>
      <button type="button" className="btn-well" onClick={() => openMain("@Instinct Could I have today's rundown?")}>
        {COPY.places.empty.today.action}
      </button>
    </div>
  );
}

/** A sentence with the agent's name in 600 where it leads (8.4). */
function Sentence({ text, agent }: { text: string; agent: string }) {
  const name = (PARTICIPANT_DEFAULTS as Record<string, { displayName: string } | undefined>)[agent]?.displayName ?? "";
  if (!name || !text.startsWith(name)) return <p className="need-sentence">{text}</p>;
  return (
    <p className="need-sentence">
      <strong>{name}</strong>
      {text.slice(name.length)}
    </p>
  );
}

export function NeedsYou() {
  const roomName = useRoom((s) => s.roomName);
  const pendingActions = useRoom((s) => s.pendingActions);
  const questions = useRoom((s) => s.questions);
  const seats = useSeats("agent");
  const now = useClocked((_s, t) => Math.floor(t / 60_000) * 60_000, Object.is);
  const rows = needRows({ roomName, pendingActions, questions, seats, now });
  const [openId, setOpenId] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const taskRows = useTaskNeeding(useTasksReadable()) ?? [];
  if (rows.length === 0 && taskRows.length === 0) return null;
  const shown = all ? rows : rows.slice(0, NEEDS_SHOWN);
  return (
    <section className="needs" aria-label="Needs you">
      <div className="sec">
        <h2>Needs you</h2>
        <span className="sec-note">waiting on your word</span>
      </div>
      {shown.map((row) => (
        <NeedItem key={row.id} row={row} open={openId === row.id} onToggle={() => setOpenId((cur) => (cur === row.id ? null : row.id))} />
      ))}
      {taskRows.map((t) => (
        <TaskNeedRow key={`task-${t.taskId}`} row={t} />
      ))}
      {!all && rows.length > NEEDS_SHOWN ? (
        <button type="button" className="needs-more" onClick={() => setAll(true)}>
          Show all {rows.length}
        </button>
      ) : null}
    </section>
  );
}

function NeedItem({ row, open, onToggle }: { row: NeedRow; open: boolean; onToggle: () => void }) {
  const backend = useBackend();
  const offline = useRoom((s) => s.conn !== "online");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  // A connection call binds to the payload it first showed (as the room's card does); a later update can't change what runs.
  const [action] = useState(row.kind === "tool" ? row.action : null);
  const lead = row.kind === "flag" ? <Dot handle={row.agent} shape="dim" /> : <Dot handle={row.agent} />;

  if (row.kind === "action") {
    return (
      <div className="need">
        <button type="button" className="need-row-btn" onClick={() => uiActions.openPlace("chats")}>
          <span className="need-lead">{lead}</span>
          <span className="need-tx">
            <Sentence text={row.sentence} agent={row.agent} />
            <span className="need-meta">{row.meta}</span>
          </span>
          <Icon name="chevron-right" size={16} className="need-go" />
        </button>
      </div>
    );
  }

  if (row.kind === "flag") {
    return (
      <div className="need">
        <span className="need-lead">{lead}</span>
        <div className="need-tx">
          <Sentence text={row.sentence} agent={row.agent} />
          {row.meta ? <p className="need-meta">{row.meta}</p> : null}
        </div>
        <button type="button" className="link-btn need-why" aria-label={`See why, ${PARTICIPANT_DEFAULTS[row.agent].displayName}`} onClick={() => uiActions.openDoctor(row.agent)}>
          See why
        </button>
      </div>
    );
  }

  if (row.kind === "question") {
    const q = row.question;
    const answer = (option: number) => {
      if (offline || lock.current) return;
      lock.current = true;
      setBusy(true);
      backend
        .answerQuestion(q.id, { option })
        .catch((err: unknown) => toast.error(err instanceof Error ? err.message : "Couldn't send that."))
        .finally(() => {
          lock.current = false;
          setBusy(false);
        });
    };
    return (
      <div className="need">
        <span className="need-lead">{lead}</span>
        <div className="need-tx">
          <Sentence text={row.sentence} agent={row.agent} />
          <p className="need-meta">{row.meta}</p>
          <div className="need-do">
            {q.options.map((o, i) => (
              <button key={`${i}:${o}`} type="button" className="btn-well btn-compact" disabled={busy || offline} onClick={() => answer(i)}>
                {inspectUntrustedText(o).displayPlainText}
              </button>
            ))}
            <button type="button" className="btn-ghost btn-compact" onClick={() => uiActions.openPlace("chats")}>
              Reply
            </button>
          </div>
        </div>
      </div>
    );
  }

  // A connection call: Review opens the argument lines in place; Run it only when what is shown is exactly what runs.
  const view = action ? toolCardView(action, hasHiddenChars) : null;
  // The lines come from the same frozen action that Run it sends, so "exactly what it will send" stays true.
  const lines = action ? argumentLinesOf(action.payload) : [];
  const complete = requestIsWhole(lines);
  const expired = (action?.expiresAt ?? 0) <= Date.now();
  const runnable = Boolean(view?.runnable) && complete && !offline && !expired;
  const resolve = (decision: "approve" | "dismiss") => {
    if (!action || lock.current || (decision === "approve" && !runnable)) return;
    lock.current = true;
    setBusy(true);
    backend
      .resolvePendingAction(action, decision)
      .then((status) => {
        if (decision === "dismiss") return;
        toast(status === "approved" ? "Running it." : "That request expired.");
      })
      .catch((e: Error) => toast.error(e.message))
      .finally(() => {
        lock.current = false;
        setBusy(false);
      });
  };
  const panelId = `need-${row.id}`;
  return (
    <div className="need" data-open={open ? "true" : undefined}>
      <span className="need-lead">{lead}</span>
      <div className="need-tx">
        <Sentence text={row.sentence} agent={row.agent} />
        <p className="need-meta">
          {row.meta}
          {open && complete && view?.runnable ? ". This is exactly what it will send." : null}
        </p>
        <div className="need-do">
          <button type="button" className="btn-well btn-compact" aria-expanded={open} aria-controls={panelId} onClick={onToggle}>
            Review
          </button>
        </div>
        {open ? (
          <div id={panelId} className="need-panel">
            <dl className="need-args">
              {lines.map((l, i) => (
                <div key={`${l.label}-${i}`} className="need-arg">
                  <dt>{l.label}</dt>
                  <dd className={l.mono ? "is-mono" : undefined}>{l.value}</dd>
                </div>
              ))}
            </dl>
            {view?.problem ? <p className="need-problem">{view.problem}</p> : null}
            {!complete ? (
              <p className="need-problem">
                {CUT_SHORT_SENTENCE} Open it in {row.roomName} to read what it says.
              </p>
            ) : null}
            {offline ? <p className="need-problem">{OFFLINE_SENTENCE}</p> : null}
            <div className="need-do">
              <button type="button" className="btn-primary btn-compact" disabled={busy || !runnable} onClick={() => resolve("approve")}>
                Run it
              </button>
              <button type="button" className="btn-well btn-compact" disabled={busy} onClick={() => resolve("dismiss")}>
                Not now
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function DueToday() {
  const { items, doneCount, toggle } = useTodayData();
  return (
    <section className="today-due" aria-label="Due today">
      <div className="sec">
        <h2>Due today</h2>
        {items.length > 0 ? <Count className="sec-note" value={doneCount} total={items.length} ariaLabel={`${doneCount} of ${items.length} done`} /> : null}
      </div>
      {items.length > 0 ? (
        <ul className="todos">
          {items.map((item) => (
            <li key={item.id} className={`todo ${item.done ? "is-done" : ""}`}>
              <button type="button" role="checkbox" aria-checked={item.done} className="todo-box" aria-label={item.text} onClick={() => toggle(item)}>
                {item.done ? <Icon name="check" size={12} stroke={2} /> : null}
              </button>
              <span className="todo-text">{item.text}</span>
              <span className="todo-meta">{item.done ? "done" : "today"}</span>
            </li>
          ))}
          <AddSomething />
        </ul>
      ) : (
        <p className="today-nothing">{COPY.places.empty.todayNothingDue}</p>
      )}
    </section>
  );
}

/**
 * The last row of Due today: "Add something" in ink 3. Nothing is filed on the owner's behalf: Return opens Main with the line
 * addressed to Instinct, who keeps the list, and the owner sends it personally.
 */
function AddSomething() {
  const openMain = useOpenMain();
  const [text, setText] = useState("");
  return (
    <li className="todo todo-add">
      <span className="todo-add-box" aria-hidden="true">
        <Icon name="plus" size={14} />
      </span>
      <input
        className="todo-add-input"
        value={text}
        placeholder="Add something"
        aria-label="Add something to today"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
          const t = text.trim();
          if (!t) return;
          e.preventDefault();
          setText("");
          openMain(`@Instinct add to today: ${t}`);
        }}
      />
    </li>
  );
}

function BriefTable() {
  const { sections } = useTodayData();
  return (
    <section className="today-from-brief" aria-label="From the brief">
      <div className="sec">
        <h2>From the brief</h2>
      </div>
      <dl className="brief-rows">
        {sections.map((sec, idx) => (
          <div key={`${sec.heading}-${idx}`} className="brief-row">
            <dt>{sec.heading}</dt>
            <dd>{sec.text}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** Nobody keeps a desk yet, so the three collapse to one quiet line (as the web app does); each desk's page stays. */
function Desks() {
  return (
    <section className="today-desks" aria-label="Desks">
      <div className="sec">
        <h2>Desks</h2>
      </div>
      <button type="button" className="desks-off" onClick={() => uiActions.openPlace("agents")}>
        <span>Desks are off. Set them up in Agents.</span>
        <Icon name="chevron-right" size={16} />
      </button>
    </section>
  );
}

function DeskEmpty({ desk }: { desk: Desk }) {
  return (
    <div className="place-empty" data-testid={`empty-desk-${desk}`}>
      <h2 className="state-title">{deskEmptyTitle(desk)}</h2>
      <p className="state-sub">{COPY.places.empty.desk.sentence}</p>
      <button type="button" className="btn-well" onClick={() => uiActions.openPlace("agents")}>
        {COPY.places.empty.desk.action}
      </button>
    </div>
  );
}
