// Ownership: demo-only gallery of the card, viewer and board states that the demo thread can't reach
// on its own: every approval state, the question card's states, the task card, board, map and list previews and viewers, the
// document viewer with suggested edits, and the card body states. Nothing in the app imports it; screenshots mount it over the
// main pane with `import("/src/features/artifacts/CardGallery.tsx").then((m) => m.mountGallery("cards"))` on `?demo=1`.
import { Tooltip } from "@base-ui/react/tooltip";
import { describeArguments } from "@parley/core";
import { createRoot, type Root } from "react-dom/client";
import type { ReactNode } from "react";
import { RoomProvider } from "../../data/RoomContext";
import { DemoBackend } from "../../data/demo/demoBackend";
import { Dot } from "../../ui/Dot";
import { Icon } from "../../ui/icons";
import { QuestionCard } from "../room/QuestionCard";
import { ApprovalCardView, ArgumentLines, QuoteBlock, type ApprovalState } from "../room/HostRows";
import { ArtifactCard } from "./ArtifactCard";
import { BlocksView, DocByline, SuggestedEdit } from "./Blocks";
import { BoardPreview, BoardView, ListPreview, ListView, MapCanvas, MapPreview, ObjectCard, type BoardModel, type ListItem, type MapNode } from "./Boards";
import { CardDetails, CardHeader, CardLoading, CardNote } from "./Card";
import { TaskCard, type TaskCardModel } from "./TaskCard";

export type GalleryMode = "cards" | "board" | "map" | "list" | "doc";

// ---------- Fixtures (no Codex anywhere: runners are Claude Code only) ----------

export const BOARD: BoardModel = {
  title: "Flat move",
  columns: [
    {
      id: "todo",
      title: "To do",
      cards: [
        { id: "c1", text: "Book the van for the 14th", author: "duet", meta: "Due Friday" },
        { id: "c2", text: "Ask the landlord about the deposit", author: "owner", meta: "You, yesterday" },
        { id: "c3", text: "Measure the hallway for the sofa", author: "muse", isNew: true, meta: "10:41 PM" },
        { id: "c4", text: "Cancel the old broadband", author: "instinct", proposal: true },
      ],
    },
    {
      id: "doing",
      title: "Doing",
      cards: [
        { id: "c5", text: "Pack the study, one box a night", author: "owner", meta: "4 of 9 boxes" },
        { id: "c6", text: "Compare three removal quotes", author: "instinct", meta: "Instinct, 9:12 PM" },
      ],
    },
    {
      id: "waiting",
      title: "Waiting",
      cards: [{ id: "c7", text: "Council tax transfer form", author: "dots", meta: "Sent Monday" }],
    },
    {
      id: "done",
      title: "Done",
      cards: [
        { id: "c8", text: "Give notice on the flat", author: "owner", meta: "Done Dec 1" },
        { id: "c9", text: "Redirect the post", author: "duet", meta: "Done Dec 3" },
      ],
    },
  ],
};

export const MAP: MapNode = {
  id: "r",
  text: "Backup plan",
  author: "host",
  children: [
    { id: "a", text: "Restic nightly", author: "duet", children: [{ id: "a1", text: "SFTP to the NAS", author: "duet" }, { id: "a2", text: "Retry on a cold NAS", author: "instinct", isNew: true }] },
    { id: "b", text: "Time Machine", author: "muse", children: [{ id: "b1", text: "Paused 02:00 to 04:00", author: "muse" }] },
    { id: "c", text: "Restore drill", author: "dots", children: [{ id: "c1", text: "Monthly, one folder", author: "dots" }, { id: "c2", text: "Check the key file", author: "instinct" }] },
  ],
};

export const LIST: ListItem[] = [
  { id: "l1", text: "Label both Ethernet runs", done: true, due: "Mon", adder: "muse" },
  { id: "l2", text: "Move the NAS onto the shelf", done: true, due: "Tue", adder: "owner" },
  { id: "l3", text: "Run the first restore drill", done: false, due: "Sat", adder: "dots" },
  { id: "l4", text: "Register the warranty", done: false, due: "Dec 12", adder: "instinct" },
  { id: "l5", text: "Turn on the nightly LaunchAgent", done: false, adder: "duet" },
];

const MEMBERS = [{ handle: "claude" }, { handle: "muse" }, { handle: "instinct" }, { handle: "dots" }];

export const TASKS: TaskCardModel[] = [
  {
    state: "running",
    title: "Lisbon in March",
    meta: "2 of 6 steps",
    holder: "claude",
    now: [{ b: "Claude" }, " has step 3, the budget table. Muse has step 4 and hasn't checked in yet."],
    steps: ["done", "done", "doing", "todo", "todo", "todo"],
    footer: "5 of 24 turns, ends tomorrow 6:00 PM",
    members: MEMBERS,
  },
  {
    state: "waiting",
    title: "Lisbon in March",
    meta: "Paused for you",
    now: [{ b: "8 turns in." }, " It has paused for you. Claude has the next step ready."],
    steps: ["done", "done", "done", "todo", "todo", "todo"],
    actions: { secondary: "Stop the task", primary: "Continue" },
    footer: "8 of 24 turns, ends tomorrow 6:00 PM",
  },
  {
    state: "spent",
    title: "Flat move paperwork",
    meta: "24 of 24 turns",
    now: [{ b: "This task has used its 24 turns." }, " Two steps are still open."],
    steps: ["done", "done", "done", "done", "todo", "todo"],
    actions: { secondary: "Wrap up now", primary: "Give 12 more" },
    footer: "Or stop the task from its page",
  },
  {
    state: "result",
    title: "Lisbon in March",
    meta: "6 of 6 steps",
    holder: "claude",
    now: [{ b: "Claude" }, " filed the result at 11:02 PM. It waits for you."],
    steps: ["done", "done", "done", "done", "done", "done"],
    file: { title: "Lisbon in March, the plan", kind: "Document" },
    actions: { secondary: "Send it back", primary: "Read the result" },
    footer: "19 of 24 turns used",
    members: MEMBERS,
  },
  {
    state: "stalled",
    title: "Lisbon in March",
    meta: "waiting on Muse",
    holder: "muse",
    now: [{ b: "Muse" }, " has step 4 and hasn't picked up its turn."],
    steps: ["done", "done", "done", "doing", "todo", "todo"],
    textActions: [{ label: "Ping Muse" }, { label: "Hand to…" }],
    footer: "11 of 24 turns, ends tomorrow 6:00 PM",
    members: MEMBERS,
  },
  {
    state: "done",
    title: "NAS warranty",
    meta: "Done",
    now: ["Done at 4:12 PM. The receipt is filed in Main."],
    steps: ["done", "done", "done"],
    footer: "7 of 12 turns used",
    members: [{ handle: "instinct" }],
  },
];

const NOTE_ARGS = describeArguments({ note: "backup-plan", text: "Restic nightly at 03:00. Time Machine paused 02:00 to 04:00." });
const TOOL_DETAILS = [
  { key: "Action", value: "append_note", mono: true },
  { key: "Connector", value: "Notes" },
  { key: "Note", value: "backup-plan" },
  { key: "Applies to", value: "This one request" },
];
const noop = () => undefined;

function Approval({ state, open }: { state: ApprovalState; open?: boolean }) {
  const settled = state !== "waiting" && state !== "allowing";
  const footer =
    state === "allowed"
      ? { text: "You allowed this at 10:39 PM" }
      : state === "denied"
        ? { text: "You denied this at 10:39 PM" }
        : state === "expired"
          ? { text: "Expired at 11:00 PM" }
          : state === "failed"
            ? { text: "Allowed, but Notes refused it.", danger: true, onRetry: noop }
            : null;
  return (
    <ApprovalCardView
      sentence="Duet wants to add a note to Notes"
      state={state}
      allow={settled ? null : { label: "Allow", onClick: noop }}
      deny={settled ? null : { label: "Deny", onClick: noop }}
      footer={footer}
      details={TOOL_DETAILS}
      detailsOpen={open}
    >
      <QuoteBlock icon="sticky-note" label="backup-plan">
        Restic nightly at 03:00. Time Machine paused 02:00 to 04:00.
      </QuoteBlock>
    </ApprovalCardView>
  );
}

function Msg({ who, name, time, text, children }: { who: string; name: string; time: string; text?: string; children: ReactNode }) {
  return (
    <article className="g-msg">
      <header>
        <Dot handle={who} />
        <b>{name}</b>
        <time className="tabular">{time}</time>
      </header>
      {text ? <p className="g-text">{text}</p> : null}
      <div className="g-card">{children}</div>
    </article>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={`g-${id}`} className="g-section">
      <h5>{title}</h5>
      {children}
    </section>
  );
}

const FILE_IDS = ["a-script", "a-memo", "a-desk", "a-stats", "a-sizes", "a-dash", "a-drill", "a-manual", "a-photo", "a-audio", "a-video", "a-office"];

function Cards({ room, reactions }: { room: DemoBackend; reactions: DemoBackend }) {
  return (
    <div className="g-col">
      <Section id="approval" title="Approval: waiting, Details open">
        <Msg who="duet" name="Duet" time="10:38 PM">
          <Approval state="waiting" open />
        </Msg>
      </Section>
      <Section id="approval-states" title="Approval: allowing, allowed, denied, expired, failed">
        {(["allowing", "allowed", "denied", "expired", "failed"] as const).map((s) => (
          <div key={s} className="g-card">
            <Approval state={s} />
          </div>
        ))}
      </Section>
      <Section id="connection" title="Connection call: the argument lines, Run it and Not now">
        <Msg who="duet" name="Duet" time="10:38 PM">
          <ApprovalCardView
            sentence="Duet wants to add a note to Notes"
            note={<p className="ap-fine">This is exactly what it will send.</p>}
            allow={{ label: "Run it", onClick: noop }}
            deny={{ label: "Not now", onClick: noop }}
            details={TOOL_DETAILS.filter((d) => d.key !== "Note")}
          >
            <div className="args-sheet">
              <ArgumentLines lines={NOTE_ARGS} />
            </div>
          </ApprovalCardView>
        </Msg>
      </Section>
      <Section id="question" title="Question: open, answered, closed">
        <RoomProvider backend={reactions}>
          <Msg who="muse" name="Muse" time="10:44 PM" text="The long dinner needs a night before I book anything.">
            <QuestionCard messageId="m9" />
          </Msg>
          <Msg who="instinct" name="Instinct" time="10:46 PM">
            <QuestionCard messageId="m4" />
          </Msg>
          <Msg who="duet" name="Duet" time="Monday">
            <QuestionCard messageId="m1" />
          </Msg>
        </RoomProvider>
      </Section>
      <Section id="task" title="Task card">
        {TASKS.map((t) => (
          <div key={t.state} className="g-card">
            <TaskCard model={t} />
          </div>
        ))}
      </Section>
      <Section id="previews" title="Board, map and list previews">
        <div className="g-card">
          <ObjectCard icon="square-kanban" title="Flat move" meta="Board, 9 cards" footer="Board, 9 cards, in Wealth" dots={["duet", "muse", "instinct", "dots"]}>
            <BoardPreview board={BOARD} />
          </ObjectCard>
        </div>
        <div className="g-card">
          <ObjectCard icon="network" title="Backup plan" meta="Map, 9 ideas" footer="Map, 9 ideas, in Main" dots={["host", "duet", "muse", "dots"]}>
            <MapPreview root={MAP} />
          </ObjectCard>
        </div>
        <div className="g-card">
          <ObjectCard icon="list" title="NAS move" meta="List, 2 of 5 done" footer="List, 5 items, in Main" dots={["muse", "dots", "instinct", "duet"]}>
            <ListPreview items={LIST} />
          </ObjectCard>
        </div>
      </Section>
      <Section id="files" title="Every file kind">
        <RoomProvider backend={room}>
          {FILE_IDS.map((id) => (
            <div key={id} className="g-card">
              <ArtifactCard artifactId={id} />
            </div>
          ))}
        </RoomProvider>
      </Section>
      <Section id="states" title="Card states: loading, empty, offline, error, writing">
        {(["loading", "empty", "offline", "error"] as const).map((s) => (
          <div key={s} className="g-card c-card">
            <CardHeader icon="file-code" title="nightly-backup.sh" meta="zsh, v2" />
            {s === "loading" ? <CardLoading /> : <CardNote tone={s} onRetry={noop} />}
          </div>
        ))}
        <div className="g-card c-card">
          <CardHeader icon="file-text" title="Backup strategy memo" meta="writing" />
          <p className="c-body g-writing">
            Restic nightly at 03:00, Time Machine paused from 02:00 to 04:00<span className="g-caret" />
          </p>
          <CardDetails lines={[{ key: "Made by", value: "Host" }, { key: "Version", value: "3" }]} />
        </div>
      </Section>
    </div>
  );
}

function Doc() {
  return (
    <div className="g-doc-pane">
      <aside className="artifact-pane" aria-label="Document">
        <header className="pane-head">
          <Icon name="file-text" size={16} className="pane-kind" />
          <h2 className="pane-title">Backup strategy memo</h2>
          <span className="pane-meta">Memo</span>
          <span className="pane-spacer" />
          <button type="button" className="icon-btn" aria-label="Copy">
            <Icon name="copy" size={16} />
          </button>
          <button type="button" className="icon-btn" aria-label="Download">
            <Icon name="download" size={16} />
          </button>
          <button type="button" className="icon-btn" aria-label="Close">
            <Icon name="x" size={16} />
          </button>
        </header>
        <div className="pane-body is-doc">
          <article className="doc-view">
            <DocByline author="host" where="Memo, in Main" />
            <h1 className="doc-title">Backup strategy memo</h1>
            <BlocksView
              doc={{
                blocks: [
                  { type: "text", text: "Restic runs nightly at 03:00 over SFTP. Time Machine stays on, paused from 02:00 to 04:00 so the two never scan the volume at once." },
                  { type: "heading", level: 2, text: "Why both, for now" },
                  { type: "text", text: "Time Machine gives a bare-metal restore. Restic gives off-machine history. They don't conflict if Time Machine excludes the restic cache." },
                ],
              }}
              ticks={{}}
              onTick={noop}
            />
            <div className="blocks g-doc-gap">
              <SuggestedEdit by="instinct" added="Drop Time Machine after 30 days if restic passes two verify runs." removed="Keep both indefinitely." />
              <BlocksView
                doc={{
                  blocks: [
                    { type: "heading", level: 2, text: "Sizes" },
                    { type: "table", headers: ["Folder", "Files", "Size"], rows: [["Notes", "4,812", "1.2 GB"], ["Archive", "38,104", "41.6 GB"], ["Documents", "9,330", "6.8 GB"]] },
                  ],
                }}
                ticks={{}}
                onTick={noop}
              />
            </div>
          </article>
        </div>
        <footer className="pane-foot">
          <Dot handle="host" />
          <span className="pane-version">Version 2</span>
          <span className="pane-version-by">by Host, 10:21 PM</span>
          <button type="button" className="icon-btn" aria-label="Earlier version">
            <Icon name="chevron-left" size={16} />
          </button>
          <button type="button" className="icon-btn" aria-label="Later version" disabled>
            <Icon name="chevron-right" size={16} />
          </button>
        </footer>
      </aside>
    </div>
  );
}

let root: Root | null = null;

/** Mounts the gallery over the main pane (the sidebar stays). `section` scrolls the cards gallery to one section. */
export async function mountGallery(mode: GalleryMode, section?: string): Promise<void> {
  const host = document.querySelector<HTMLElement>(".place-host") ?? document.body;
  const rect = host.getBoundingClientRect();
  let el = document.getElementById("card-gallery");
  if (!el) {
    el = document.createElement("div");
    el.id = "card-gallery";
    document.body.appendChild(el);
  }
  Object.assign(el.style, { position: "fixed", left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px`, zIndex: "25" });
  el.className = `card-gallery is-${mode}`;
  const room = ((window as unknown as { parleyDemo?: DemoBackend }).parleyDemo ?? new DemoBackend("full")) as DemoBackend;
  const reactions = new DemoBackend("reactions");
  reactions.start();
  root?.unmount();
  root = createRoot(el);
  root.render(
    <Tooltip.Provider>
      {mode === "cards" ? <Cards room={room} reactions={reactions} /> : null}
      {mode === "board" ? (
        <>
          <header className="g-board-head">
            <Icon name="square-kanban" size={16} className="pane-kind" />
            <b>{BOARD.title}</b>
            <span>Board, in Wealth</span>
          </header>
          <BoardView board={BOARD} initialDrag={{ cardId: "c3", toCol: "doing", toIndex: 1, x: 640, y: 288 }} />
        </>
      ) : null}
      {mode === "map" ? <MapCanvas root={MAP} /> : null}
      {mode === "list" ? (
        <div className="g-list">
          <ListView items={LIST} />
        </div>
      ) : null}
      {mode === "doc" ? <Doc /> : null}
    </Tooltip.Provider>,
  );
  await new Promise((r) => setTimeout(r, 600));
  if (section) document.getElementById(`g-${section}`)?.scrollIntoView({ block: "start" });
}
