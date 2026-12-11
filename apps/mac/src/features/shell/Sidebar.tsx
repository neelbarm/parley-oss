// Ownership: the Mac sidebar: 240 wide over native vibrancy. Top to bottom: the traffic-light row with Hide
// sidebar, a Search field that opens the palette, Today (+ its desks) and Playground, "Rooms" with a plus, one row per room,
// Archived; Agents and Settings pinned to the bottom. Text is ink 1 or ink 2 only.
import { COPY, DESKS, DESK_LABELS, placeBadge } from "@parley/core";
import { useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { uiActions, useUi } from "../../app/uiStore";
import { useBackend, useRoom } from "../../data/RoomContext";
import { IconButton } from "../../ui/controls";
import { Count } from "../../ui/Count";
import { Dot, type DotShape } from "../../ui/Dot";
import { Icon } from "../../ui/icons";
import type { AgentSeat } from "../presence/presenceModel";
import { nameOfSeat } from "../presence/presenceModel";
import { useSeats } from "../presence/usePresence";
import { useTodayData } from "../today/useTodayData";
import { seatShape } from "./seatDot";

/** A member dot in a room row: the row only ever told set-up from not set up, plus Ping's ring. */
function memberShape(handle: string, seat: AgentSeat | undefined): DotShape {
  if (handle === "host") return "solid";
  if (!seat) return "solid";
  if (seat.lightState === "ping") return "ring";
  return seat.keyState === "empty" ? "dim" : "solid";
}

export function Sidebar() {
  const backend = useBackend();
  const rooms = useRoom((s) => s.rooms);
  const currentRoomId = useRoom((s) => s.currentRoomId);
  // The agents' dots across rooms: facts plus the shared clock, re-rendered only when a seat changes (a streamed token changes none).
  const allSeats = useSeats("agent");
  const seats = useMemo(() => new Map(allSeats.map((s) => [s.handle, s])), [allSeats]);
  // Every avatar stack runs in the same order: the participants' own (the top bar and the Agents row use it as is).
  const seatRank = useMemo(() => new Map(allSeats.map((s, i) => [s.handle as string, i])), [allSeats]);
  const inSeatOrder = <H extends string>(members: readonly H[]): H[] =>
    [...members].sort((a, b) => (seatRank.get(a) ?? Number.MAX_SAFE_INTEGER) - (seatRank.get(b) ?? Number.MAX_SAFE_INTEGER));
  const footerSeats = allSeats.filter((s) => s.handle !== "host").slice(0, 4);
  const activePlace = useUi((u) => u.activePlace);
  const todayDesk = useUi((u) => u.todayDesk);
  const { dueCount } = useTodayData();

  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [reorderNote, setReorderNote] = useState("");
  const rowRefs = useRef(new Map<string, HTMLButtonElement | null>());

  const unreadRooms = rooms.filter((r) => r.unreadCount > 0).length;
  const todayBadge = placeBadge("today", { dueToday: dueCount, unreadRooms });

  const selectRoom = (id: string) => {
    uiActions.openArtifact(null);
    uiActions.openPlace("chats");
    if (id !== currentRoomId) backend.switchRoom(id);
  };

  const commitReorder = (nonMain: string[], movedName?: string, toIdx?: number) => {
    if (movedName !== undefined && toIdx !== undefined) {
      setReorderNote(`Moved ${movedName} to position ${toIdx + 1} of ${nonMain.length}`);
    }
    void backend.reorderRooms(nonMain).catch((err: Error) => toast.error(err.message));
  };

  const handleDrop = (targetId: string, e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const sourceId = dragId || e.dataTransfer.getData("text/plain");
    setDragId(null);
    setOverId(null);
    if (!sourceId || sourceId === targetId) return;
    const nonMain = rooms.filter((r) => r.slug !== "main").map((r) => r.id);
    const fromIdx = nonMain.indexOf(sourceId);
    const toIdx = nonMain.indexOf(targetId);
    if (fromIdx < 0 || toIdx < 0) return;
    nonMain.splice(fromIdx, 1);
    nonMain.splice(toIdx, 0, sourceId);
    const movedName = rooms.find((r) => r.id === sourceId)?.name;
    commitReorder(nonMain, movedName, toIdx);
  };

  const handleRowKeyDown = (roomId: string, roomName: string, isMain: boolean, e: KeyboardEvent<HTMLButtonElement>) => {
    if (isMain || !e.altKey || !e.metaKey || e.ctrlKey || e.shiftKey) return;
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const nonMain = rooms.filter((r) => r.slug !== "main").map((r) => r.id);
    const fromIdx = nonMain.indexOf(roomId);
    const toIdx = e.key === "ArrowUp" ? fromIdx - 1 : fromIdx + 1;
    if (fromIdx < 0 || toIdx < 0 || toIdx >= nonMain.length) return;
    nonMain.splice(fromIdx, 1);
    nonMain.splice(toIdx, 0, roomId);
    commitReorder(nonMain, roomName, toIdx);
    requestAnimationFrame(() => rowRefs.current.get(roomId)?.focus());
  };

  return (
    <nav className="sidebar" aria-label="Sidebar">
      {/* The traffic lights sit in this row at x 20; the row is the window's drag region. */}
      <div className="sidebar-lights" data-tauri-drag-region>
        <IconButton
          icon="panel-left"
          label="Hide sidebar"
          shortcut="⌘\"
          className="sidebar-hide"
          data-sidebar-kind="hide-sidebar"
          onClick={() => uiActions.toggleRail()}
        />
      </div>
      <button type="button" className="sidebar-search" data-sidebar-kind="search" aria-keyshortcuts="Meta+K" onClick={() => uiActions.setPalette(true)}>
        <Icon name="search" size={14} />
        <span className="sidebar-search-label">Search</span>
        <kbd className="sidebar-kbd" aria-hidden="true">
          ⌘K
        </kbd>
      </button>

      <div className="sidebar-scroll">
        <div className="side-top-nav">
          <button
            type="button"
            className="srow"
            data-sidebar-kind="today"
            aria-current={activePlace === "today" && !todayDesk ? "page" : undefined}
            aria-expanded={activePlace === "today"}
            onClick={() => {
              uiActions.openArtifact(null);
              uiActions.openTodayOverview();
            }}
          >
            <Icon name="today" size={16} />
            <span className="srow-title">{COPY.places.today}</span>
            {todayBadge !== null ? <Count value={todayBadge} ariaLabel={`${todayBadge} due today`} className="srow-n" /> : null}
          </button>
          {activePlace === "today" ? (
            <div className="sidebar-desks" role="group" aria-label="Desks">
              {DESKS.map((desk) => (
                <button
                  key={desk}
                  type="button"
                  className="srow srow-sub"
                  data-sidebar-kind="desk"
                  aria-current={todayDesk === desk ? "page" : undefined}
                  onClick={() => {
                    uiActions.openArtifact(null);
                    uiActions.openTodayDesk(desk);
                  }}
                >
                  <span className="srow-title">{DESK_LABELS[desk]}</span>
                </button>
              ))}
            </div>
          ) : null}
          <button
            type="button"
            className="srow"
            data-sidebar-kind="playground"
            aria-current={activePlace === "playground" ? "page" : undefined}
            onClick={() => {
              uiActions.openArtifact(null);
              uiActions.openPlace("playground");
            }}
          >
            <Icon name="playground" size={16} />
            <span className="srow-title">{COPY.places.playground}</span>
          </button>
        </div>

        <section className="side-section" aria-label={COPY.places.rooms}>
          <div className="side-lab">
            <span>{COPY.places.rooms}</span>
            <IconButton
              icon="plus"
              iconSize={14}
              label={COPY.places.newRoom}
              shortcut="⌘N"
              className="icon-btn-compact side-lab-add"
              data-sidebar-kind="new-room"
              onClick={() => uiActions.setNewRoom(true)}
            />
          </div>
          <ul className="room-list">
            {rooms.map((r) => {
              const isMain = r.slug === "main";
              const isSelected = activePlace === "chats" && r.id === currentRoomId;
              return (
                <li
                  key={r.id}
                  draggable={!isMain}
                  className={overId === r.id ? "is-drop-target" : undefined}
                  onDragStart={(e) => {
                    if (isMain) return;
                    setDragId(r.id);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", r.id);
                  }}
                  onDragOver={(e) => {
                    if (isMain || !dragId || dragId === r.id) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    if (overId !== r.id) setOverId(r.id);
                  }}
                  onDragLeave={() => {
                    if (overId === r.id) setOverId(null);
                  }}
                  onDrop={(e) => {
                    if (!isMain) handleDrop(r.id, e);
                  }}
                  onDragEnd={() => {
                    setDragId(null);
                    setOverId(null);
                  }}
                >
                  <button
                    ref={(el) => {
                      rowRefs.current.set(r.id, el);
                    }}
                    type="button"
                    className="room-row"
                    data-sidebar-kind="room"
                    data-unread={r.unreadCount > 0 || undefined}
                    aria-current={isSelected ? "true" : undefined}
                    aria-keyshortcuts={!isMain ? "Alt+Meta+ArrowUp Alt+Meta+ArrowDown" : undefined}
                    onClick={() => selectRoom(r.id)}
                    onKeyDown={(e) => handleRowKeyDown(r.id, r.name, isMain, e)}
                  >
                    <span className="room-row-name">{r.name}</span>
                    <span className="room-dots" aria-hidden="true">
                      {inSeatOrder(r.members).map((h) => (
                        <Dot key={h} handle={h} small shape={memberShape(h, seats.get(h))} />
                      ))}
                    </span>
                    {r.unreadCount > 0 ? (
                      <Count
                        value={r.unreadCount}
                        {...(r.unreadCapped ? { suffix: "+" } : {})}
                        ariaLabel={`${r.unreadCount}${r.unreadCapped ? "+" : ""} unread`}
                        className="badge room-unread"
                      />
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
          <button type="button" className="srow" data-sidebar-kind="archived" onClick={() => uiActions.setArchived(true)}>
            <Icon name="archive" size={16} />
            <span className="srow-title">Archived</span>
          </button>
        </section>
      </div>

      {/* Pinned to the bottom: Agents with its dot stack, then Settings. */}
      <div className="sidebar-footer">
        <button
          type="button"
          className="srow sidebar-agents"
          data-sidebar-kind="agents"
          aria-current={activePlace === "agents" ? "page" : undefined}
          onClick={() => {
            uiActions.openArtifact(null);
            uiActions.openPlace("agents");
          }}
        >
          <Icon name="agents" size={16} />
          <span className="srow-title">{COPY.places.agents}</span>
          <span
            className="sidebar-agents-keys dot-stack"
            {...(footerSeats.length > 0
              ? { role: "img", "aria-label": footerSeats.map((s) => nameOfSeat(s.handle)).join(", ") }
              : { "aria-hidden": true })}
          >
            {footerSeats.map((seat) => (
              <Dot key={seat.handle} handle={seat.handle} small shape={seatShape(seat)} />
            ))}
          </span>
        </button>
        <button type="button" className="srow" data-sidebar-kind="settings" aria-keyshortcuts="Meta+," onClick={() => uiActions.openSettings()}>
          <Icon name="settings" size={16} />
          <span className="srow-title">Settings</span>
          <kbd className="sidebar-kbd" aria-hidden="true">
            ⌘,
          </kbd>
        </button>
      </div>
      <div className="sr-only" role="status" aria-live="polite">
        {reorderNote}
      </div>
    </nav>
  );
}
