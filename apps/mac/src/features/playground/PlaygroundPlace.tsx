// Ownership: Playground — the header with the kind segments, a room well and an agent well, Find
// and New; "Changed since you looked" (up to three cards, the newest two thirds wide); the shelf as a grid of real miniatures,
// newest first. Pinned objects stay on the shelf (there is no Pinned section).
import { Menu } from "@base-ui/react/menu";
import { COPY, PARTICIPANT_DEFAULTS, type ParticipantHandle } from "@parley/core";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { toast } from "sonner";
import { uiActions, useUi } from "../../app/uiStore";
import { useBackend, useRoom } from "../../data/RoomContext";
import type { ArtifactKind, ArtifactSummary, PlaygroundArtifactItem } from "../../data/types";
import { ContextMenu, anchorFor, isContextMenuKey, type ContextMenuAnchor } from "../../ui/ContextMenu";
import { Dot, DotStack } from "../../ui/Dot";
import { IconButton, Segmented } from "../../ui/controls";
import { Icon, type IconName } from "../../ui/icons";
import { formatClock } from "../../ui/time";
import { cardKindWord } from "../artifacts/ArtifactCard";
import { crossRoom } from "../artifacts/crossRoom";
import { openArtifactWithTransition } from "../artifacts/openArtifact";
import { TaskShelf } from "../tasks/TaskShelf";
import { LiveShelfLine } from "../live/LiveShelfLine";
import { KIND_TITLE, isLiveKind } from "../live/liveModel";
import { useKindsEnabled, useLiveShelf } from "../live/useLiveObject";
import { useTaskList, useTasksEnabled, useTasksReadable } from "../tasks/useTasks";
import { changeCandidates, changedSince, useCurrentVersions, useLookedAt } from "./lookedAt";
import { ShelfThumb, TextMini, formatDuration, thumbLines, useObjectContent } from "./ShelfTextThumb";

export type KindSegment = "all" | "tasks" | "maps" | "documents" | "boards" | "lists" | "files";

const SEGMENTS: ReadonlyArray<{ value: KindSegment; label: string }> = [
  { value: "all", label: "All" },
  { value: "tasks", label: "Tasks" },
  { value: "maps", label: "Maps" },
  { value: "documents", label: "Documents" },
  { value: "boards", label: "Boards" },
  { value: "lists", label: "Lists" },
  { value: "files", label: "Files" },
];

/** The agent filter's order: the five speakers, as in the room's dot stack. */
export const KEY_FILTER_ORDER: readonly ParticipantHandle[] = ["muse", "instinct", "duet", "dots", "host"];
const DOCUMENT_KINDS = new Set<string>(["blocks", "markdown", "html", "app", "csv", "json", "code", "link", "list"]);
const weekdayFmt = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const dayFmt = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

/** Maps, Documents (every v4 artifact, and lists), Boards, Files (image, audio, video, PDF, other). */
export function kindSegment(kind: ArtifactKind): Exclude<KindSegment, "all" | "tasks" | "lists"> {
  if (kind === "map") return "maps";
  if (kind === "board") return "boards";
  if (DOCUMENT_KINDS.has(kind)) return "documents";
  return "files";
}

/** Tasks and Lists pick their own kind; a list also stays under Documents. */
function inSegment(kind: ArtifactKind, segment: KindSegment): boolean {
  if (segment === "all") return true;
  if (segment === "tasks") return kind === "task";
  if (segment === "lists") return kind === "list";
  return kindSegment(kind) === segment;
}

export function filterShelf(
  items: readonly PlaygroundArtifactItem[],
  f: { agent: ParticipantHandle | "all"; segment: KindSegment; roomId: string | "all" },
): PlaygroundArtifactItem[] {
  return items.filter(
    (it) => (f.agent === "all" || it.artifact.author === f.agent) && (f.roomId === "all" || it.roomId === f.roomId) && inSegment(it.artifact.kind, f.segment),
  );
}

/** "10:12 PM" today, then "Yesterday", a weekday within the week, a date after that. */
export function shelfTime(ts: number, now = Date.now()): string {
  const d = new Date(now);
  const startToday = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  if (ts >= startToday) return formatClock(ts);
  if (ts >= startToday - 86_400_000) return "Yesterday";
  if (ts >= startToday - 6 * 86_400_000) return weekdayFmt.format(ts);
  return dayFmt.format(ts);
}

const upper = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
const KIND_WORD: Record<string, string> = { json: "JSON", pdf: "PDF", csv: "Table", svg: "SVG", html: "Web page" };

/** The kind as the caption says it: "Code, v2", "Audio, 0:06", "Table". */
export function kindCaption(a: ArtifactSummary): string {
  const word = isLiveKind(a.kind) ? KIND_TITLE[a.kind] : (KIND_WORD[a.kind] ?? upper(cardKindWord(a.kind, a.title)));
  if (a.kind === "audio" || a.kind === "video") {
    const dur = formatDuration(a.preview?.durationMs);
    return dur ? `${word}, ${dur}` : word;
  }
  if (a.kind === "pdf" && a.preview?.pageCount) return `${word}, ${a.preview.pageCount} ${a.preview.pageCount === 1 ? "page" : "pages"}`;
  return a.currentVersion > 1 ? `${word}, v${a.currentVersion}` : word;
}

const KIND_ICON: Record<string, IconName> = {
  blocks: "file-text",
  markdown: "file-text",
  html: "file-text",
  app: "file-text",
  pdf: "file-text",
  csv: "table",
  code: "file-code",
  json: "file-code",
  link: "link-2",
  image: "image",
  audio: "audio-lines",
  video: "video",
  board: "square-kanban",
  map: "network",
  list: "list",
  task: "list-checks",
};

const nameOf = (h: ParticipantHandle) => (h === "owner" ? "You" : PARTICIPANT_DEFAULTS[h]?.displayName ?? h);

/** Columns at least 212 wide, 16 apart: the scale that fits the 240 x 160 miniature to one cell. */
function useShelfScale(ref: React.RefObject<HTMLElement | null>): number {
  const [scale, setScale] = useState(0.9);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      if (w <= 0) return;
      const cols = Math.max(1, Math.floor((w + 16) / (212 + 16)));
      const cell = (w - 16 * (cols - 1)) / cols;
      setScale(Math.round((cell / 240) * 10_000) / 10_000);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  });
  return scale;
}

export function PlaygroundPlace() {
  const backend = useBackend();
  const rooms = useRoom((s) => s.rooms);
  const openArtifactId = useUi((u) => u.openArtifactId);
  const lookedAt = useLookedAt();

  const [items, setItems] = useState<PlaygroundArtifactItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [agent, setAgent] = useState<ParticipantHandle | "all">("all");
  const [segment, setSegment] = useState<KindSegment>("all");
  const [roomId, setRoomId] = useState<string | "all">("all");
  const kindsOn = useKindsEnabled();
  const liveShapes = useLiveShelf();
  const switchOn = useTasksEnabled();
  const taskList = useTaskList(useTasksReadable());
  // Existing tasks stay reachable with the switch off; the segment goes only when there is nothing to show and nothing can be made.
  const tasksOn = switchOn || (taskList?.length ?? 0) > 0;
  const segments = useMemo(() => SEGMENTS.filter((x) => x.value !== "tasks" || tasksOn), [tasksOn]);
  const [rowMenu, setRowMenu] = useState<{ item: PlaygroundArtifactItem; anchor: ContextMenuAnchor } | null>(null);

  // The data layer owns when the shelf changes (RoomBackend.watchShelf); the items also tell the viewer about
  // objects outside the open room.
  useEffect(() => {
    if (!backend.watchShelf) {
      setLoading(false);
      return;
    }
    return backend.watchShelf((list) => {
      crossRoom.setShelf(list);
      setItems(list);
      setLoading(false);
    });
  }, [backend]);

  const filtered = useMemo(() => filterShelf(items, { agent, segment, roomId }), [items, agent, segment, roomId]);
  const candidates = useMemo(() => changeCandidates(filtered, lookedAt), [filtered, lookedAt]);
  const versions = useCurrentVersions(backend, candidates);
  const changed = useMemo(() => {
    const docs = changedSince(filtered, lookedAt, versions);
    // A map, board or list is news when the server says someone else changed it since the owner last opened it.
    const live = filtered.filter((it) => isLiveKind(it.artifact.kind) && liveShapes[it.artifact.id]?.changedSinceSeen);
    return [...docs, ...live].sort((a, b) => b.artifact.updatedAt - a.artifact.updatedAt);
  }, [filtered, lookedAt, versions, liveShapes]);
  const roomLabel = roomId === "all" ? "Any room" : rooms.find((r) => r.id === roomId)?.name ?? "Any room";
  const agentLabel = agent === "all" ? "Everyone" : nameOf(agent);

  const goToRoom = (id: string | undefined, seed?: string) => {
    uiActions.openPlace("chats");
    if (id) backend.switchRoom(id);
    if (seed) uiActions.seedComposer(seed);
  };
  const startInMain = () => {
    uiActions.openArtifact(null);
    goToRoom((rooms.find((r) => r.slug === "main") ?? rooms[0])?.id, "/make ");
  };
  const openInRoom = (item: PlaygroundArtifactItem) => {
    goToRoom(item.roomId);
    uiActions.openArtifact(item.artifact.id);
  };
  const togglePin = (item: PlaygroundArtifactItem) => {
    const run = item.pinned ? backend.unpin(item.artifact.id) : backend.pin(item.artifact.id);
    void run.then(
      () => {
        toast(item.pinned ? "Unpinned" : "Pinned");
        setItems((list) => {
          const next = list.map((it) => (it.artifact.id === item.artifact.id ? { ...it, pinned: !item.pinned } : it));
          crossRoom.setShelf(next);
          return next;
        });
      },
      (e: Error) => toast.error(e.message),
    );
  };
  const onContextMenu = (item: PlaygroundArtifactItem, anchor: ContextMenuAnchor) => setRowMenu({ item, anchor });
  const ready = !loading && (items.length > 0 || (tasksOn && (taskList?.length ?? 0) > 0));
  const showTasks = tasksOn && segment === "tasks";

  return (
    <section className="place-column" aria-label={COPY.places.playground} data-place-view="playground">
      <header className="place-head" data-tauri-drag-region>
        <h1 className="place-title" data-tauri-drag-region>
          {COPY.places.playground}
        </h1>
        {ready ? <Segmented value={segment} options={segments} onChange={setSegment} label="Kind" /> : null}
        <span className="place-head-fill" data-tauri-drag-region />
        {ready ? (
          <>
            <Menu.Root>
              <Menu.Trigger className="head-well" aria-label={`Room: ${roomLabel}`}>
                {roomLabel}
                <Icon name="updown" size={14} />
              </Menu.Trigger>
              <Menu.Portal>
                <Menu.Positioner className="positioner" side="bottom" align="end" sideOffset={6}>
                  <Menu.Popup className="menu-surface">
                    {[{ id: "all", name: "Any room" }, ...rooms].map((r) => (
                      <Menu.Item key={r.id} className="menu-row" onClick={() => setRoomId(r.id)}>
                        {r.name}
                        <span className="menu-row-hint">{roomId === r.id ? <Icon name="check" size={14} /> : null}</span>
                      </Menu.Item>
                    ))}
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.Root>
            <Menu.Root>
              <Menu.Trigger className="head-well" aria-label={`Agent: ${agentLabel}`}>
                {agent === "all" ? <DotStack handles={KEY_FILTER_ORDER} /> : <Dot handle={agent} />}
                {agentLabel}
                <Icon name="updown" size={14} />
              </Menu.Trigger>
              <Menu.Portal>
                <Menu.Positioner className="positioner" side="bottom" align="end" sideOffset={6}>
                  <Menu.Popup className="menu-surface" aria-label="Show one agent's work">
                    <Menu.Item className="menu-row" onClick={() => setAgent("all")}>
                      <DotStack handles={KEY_FILTER_ORDER} />
                      Everyone
                      <span className="menu-row-hint">{agent === "all" ? <Icon name="check" size={14} /> : null}</span>
                    </Menu.Item>
                    <div className="menu-sep" />
                    {KEY_FILTER_ORDER.map((h) => (
                      <Menu.Item key={h} className="menu-row" aria-label={`Only ${nameOf(h)}`} onClick={() => setAgent(h)}>
                        <Dot handle={h} />
                        {nameOf(h)}
                        <span className="menu-row-hint">{agent === h ? <Icon name="check" size={14} /> : null}</span>
                      </Menu.Item>
                    ))}
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.Root>
          </>
        ) : null}
        <IconButton icon="search" label="Find" shortcut="⌘K" onClick={() => uiActions.setPalette(true)} />
        <Menu.Root>
          <Menu.Trigger className="icon-btn" aria-label="New">
            <Icon name="plus" size={16} />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner className="positioner" side="bottom" align="end" sideOffset={6}>
              <Menu.Popup className="menu-surface">
                <Menu.Item className="menu-row" onClick={startInMain}>
                  <Icon name="file-text" size={16} /> Document…
                </Menu.Item>
                {kindsOn ? (
                  <>
                    <Menu.Item className="menu-row" onClick={() => uiActions.openNewLive("map")}>
                      <Icon name="network" size={16} /> Map…
                    </Menu.Item>
                    <Menu.Item className="menu-row" onClick={() => uiActions.openNewLive("board")}>
                      <Icon name="square-kanban" size={16} /> Board…
                    </Menu.Item>
                    <Menu.Item className="menu-row" onClick={() => uiActions.openNewLive("list")}>
                      <Icon name="list" size={16} /> List…
                    </Menu.Item>
                  </>
                ) : null}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      </header>

      <div className="place-scroll">
        {loading ? (
          <div className="place-body">
            <p className="thread-loading-line place-loading">Opening Playground…</p>
          </div>
        ) : items.length === 0 && !ready ? (
          <div className="place-body">
            <div className="place-empty" data-testid="empty-playground">
              <h2 className="state-title">{COPY.places.empty.playground.title}</h2>
              <p className="state-sub">{COPY.places.empty.playground.sentence}</p>
              <button type="button" className="btn-well" onClick={startInMain}>
                {COPY.places.empty.playground.action}
              </button>
            </div>
          </div>
        ) : (
          <div className="place-body playground-page" data-ready="true">
            {showTasks ? (
              <section className="pg-section" aria-label="Tasks">
                <div className="plabel">
                  <h2>Tasks</h2>
                  <span>newest change first</span>
                </div>
                <TaskShelf canStart={switchOn} tasks={(taskList ?? []).filter((t) => roomId === "all" || t.roomId === roomId)} />
              </section>
            ) : filtered.length === 0 ? (
              <p className="playground-none">
                Nothing here for these filters.{" "}
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => {
                    setAgent("all");
                    setSegment("all");
                    setRoomId("all");
                  }}
                >
                  Show everything
                </button>
              </p>
            ) : (
              <>
                {changed.length > 0 ? (
                  <section className="pg-section" aria-label="Changed since you looked">
                    <div className="plabel">
                      <h2>Changed since you looked</h2>
                      <span className="tabular">{changed.length}</span>
                    </div>
                    <div className="changed" data-count={Math.min(3, changed.length)}>
                      {changed.slice(0, 3).map((it, i) => (
                        <ChangedCard key={it.artifact.id} item={it} big={i === 0} onContextMenu={onContextMenu} />
                      ))}
                    </div>
                  </section>
                ) : null}
                <section className="pg-section" aria-label="Shelf">
                  <div className="plabel">
                    <h2>Shelf</h2>
                    <span>newest first</span>
                  </div>
                  <ShelfGrid items={filtered} openArtifactId={openArtifactId} onContextMenu={onContextMenu} />
                </section>
              </>
            )}
          </div>
        )}
      </div>

      {rowMenu ? (
        <ContextMenu
          anchor={rowMenu.anchor}
          label="Object options"
          onClose={() => setRowMenu(null)}
          items={[
            { label: `Open in ${rowMenu.item.roomName}`, onSelect: () => openInRoom(rowMenu.item) },
            { label: rowMenu.item.pinned ? "Unpin" : "Pin", onSelect: () => togglePin(rowMenu.item) },
          ]}
        />
      ) : null}
    </section>
  );
}

function menuHandlers(item: PlaygroundArtifactItem, onContextMenu: (item: PlaygroundArtifactItem, anchor: ContextMenuAnchor) => void) {
  return {
    onContextMenu: (e: MouseEvent<HTMLElement>) => {
      e.preventDefault();
      onContextMenu(item, { x: e.clientX, y: e.clientY, returnFocus: e.currentTarget });
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
      if (!isContextMenuKey(e)) return;
      e.preventDefault();
      onContextMenu(item, anchorFor(e.currentTarget));
    },
  };
}

/** Who changed it, as one clause: "Host wrote version 2 at 9:41 PM". */
function changedClause(a: ArtifactSummary): string {
  const who = a.resultCardOf ? "Parley" : nameOf(a.author);
  const when = shelfTime(a.updatedAt);
  const at = when === formatClock(a.updatedAt) ? `at ${when}` : when === "Yesterday" ? "yesterday" : `on ${when}`;
  return a.currentVersion > 1 ? `${who} wrote version ${a.currentVersion} ${at}` : `${who} made this ${at}`;
}

function ChangedCard({
  item,
  big,
  onContextMenu,
}: {
  item: PlaygroundArtifactItem;
  big: boolean;
  onContextMenu: (item: PlaygroundArtifactItem, anchor: ContextMenuAnchor) => void;
}) {
  const a = item.artifact;
  const { ref, text, url, image } = useObjectContent(a);
  const textKind = !["image", "audio", "video", "pdf", "office", "link", "map", "board", "list"].includes(a.kind);
  const all = textKind && text !== null ? thumbLines(a.kind, a.title, text, a.ticks) : null;
  // A small card shows what fits in whole lines: a document's title and lede, a table's head and two rows, three lines of code.
  const lines = all && !big ? all.slice(0, a.kind === "csv" || a.kind === "code" || a.kind === "json" ? 3 : 2) : all;
  const mono = a.kind === "code" || a.kind === "json";
  return (
    <button
      type="button"
      className={`changed-card ${big ? "is-big" : ""}`}
      onClick={() => openArtifactWithTransition(a.id)}
      {...menuHandlers(item, onContextMenu)}
    >
      <span className="card-head">
        <Icon name={KIND_ICON[a.kind] ?? "file"} size={16} />
        <b>{a.title}</b>
        <span className="card-meta">
          {kindCaption(a)}, in {item.roomName}
        </span>
      </span>
      <span className="changed-what">
        {isLiveKind(a.kind) ? (
          <LiveShelfLine id={a.id} kind={a.kind} mode="changed" />
        ) : (
          <>
            <Dot handle={a.author} small />
            {changedClause(a)}
          </>
        )}
      </span>
      <span ref={ref} className={`changed-body is-${mono ? "code" : a.kind === "csv" ? "table" : a.kind}`}>
        {a.kind === "image" ? (
          image ? <img src={image} alt="" draggable={false} /> : null
        ) : a.kind === "link" ? (
          <>
            <b>{a.title}</b>
            {url ? <span className="mini-p">{url}</span> : null}
          </>
        ) : textKind ? (
          <TextMini kind={a.kind} lines={lines} title={a.title} />
        ) : (
          <ShelfThumb artifact={a} />
        )}
      </span>
    </button>
  );
}

function ShelfGrid({
  items,
  openArtifactId,
  onContextMenu,
}: {
  items: PlaygroundArtifactItem[];
  openArtifactId: string | null;
  onContextMenu: (item: PlaygroundArtifactItem, anchor: ContextMenuAnchor) => void;
}) {
  const ref = useRef<HTMLUListElement>(null);
  const scale = useShelfScale(ref);
  return (
    <ul ref={ref} className="shelf" data-layout="grid" style={{ "--ts": scale } as CSSProperties}>
      {items.map((item) => {
        const a = item.artifact;
        const mine = a.author === "owner" && !a.resultCardOf;
        return (
          <li key={a.id}>
            <button
              type="button"
              className="shelf-row"
              aria-current={openArtifactId === a.id ? "true" : undefined}
              onClick={() => openArtifactWithTransition(a.id)}
              {...menuHandlers(item, onContextMenu)}
            >
              <ShelfThumb artifact={a} />
              <span className="shelf-title">{a.title}</span>
              <span className="shelf-meta">
                <span className="shelf-kind">{mine ? `${kindCaption(a)}, yours` : kindCaption(a)}</span>
                {mine ? null : a.resultCardOf ? (
                  <span className="shelf-by">Parley</span>
                ) : (
                  <>
                    <Dot handle={a.author} small />
                    <span className="shelf-by">{nameOf(a.author)}</span>
                  </>
                )}
                <span className="sr-only">, in {item.roomName}</span>
                <time className="tabular">{shelfTime(a.updatedAt)}</time>
              </span>
              {isLiveKind(a.kind) ? <LiveShelfLine id={a.id} kind={a.kind} mode="shelf" /> : <LiveShelfLine id={a.id} kind="document" mode="shelf" />}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
