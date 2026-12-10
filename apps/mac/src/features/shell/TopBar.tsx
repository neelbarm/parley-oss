// Ownership: the Mac room header: solid 52 px, the room's name in headline at the 24 px gutter (opens Room
// settings), the presence row inline in label type (opens People), then Search, the side-pane toggle and More. Its empty space is
// the window's drag region. When the sidebar is hidden it makes room for the traffic lights and offers Show sidebar.
import { Menu } from "@base-ui/react/menu";
import { toast } from "sonner";
import { uiActions, useUi } from "../../app/uiStore";
import { useBackend, useRoom } from "../../data/RoomContext";
import { IconButton } from "../../ui/controls";
import { Dot } from "../../ui/Dot";
import { Icon } from "../../ui/icons";
import { openArtifactWithTransition } from "../artifacts/openArtifact";
import { nameOfSeat as nameOfAgent } from "../presence/presenceModel";
import { useSeats } from "../presence/usePresence";
import { PeoplePopover } from "./PeoplePopover";
import { seatNameInk, seatShape } from "./seatDot";

export function TopBar() {
  const backend = useBackend();
  const currentRoomId = useRoom((s) => s.currentRoomId);
  const roomName = useRoom((s) => s.roomName);
  const archived = useRoom((s) => s.currentRoomArchived);
  const conn = useRoom((s) => s.conn);
  const paused = useRoom((s) => s.roomPaused);
  const latestArtifactId = useRoom((s) => {
    let best: { id: string; at: number } | null = null;
    for (const a of Object.values(s.artifacts)) if (!best || a.updatedAt > best.at) best = { id: a.id, at: a.updatedAt };
    return best?.id ?? null;
  });
  const seats = useSeats("room");
  const railCollapsed = useUi((u) => u.railCollapsed);
  const paneOpen = useUi((u) => u.openArtifactId !== null || u.openTask !== null);

  return (
    <header className="topbar" data-tauri-drag-region>
      {railCollapsed ? <IconButton icon="panel-left" label="Show sidebar" shortcut="⌘\" className="topbar-show-sidebar" onClick={() => uiActions.toggleRail()} /> : null}
      <h1 className="room-name">
        <button type="button" className="room-name-btn" onClick={() => uiActions.setRoomSettings(true)}>
          {roomName}
        </button>
      </h1>
      {/* Read with the presence row (aria-describedby), outside the button so its visible text stays its own. */}
      <span id="key-stack-says" className="sr-only">
        {seats.slice(0, 5).map((seat) => `${nameOfAgent(seat.handle)}: ${seat.sentence ?? "nothing known yet"}.`).join(" ")}
      </span>
      <PeoplePopover
        trigger={
          <button type="button" className="key-stack presence-row" aria-describedby="key-stack-says">
            {/* The visible names are the button's name (no aria-label that would hide them); "People" says where it goes. */}
            {seats.slice(0, 5).map((seat) => (
              <span key={seat.handle} className="presence-name" data-ink={seatNameInk(seat)}>
                <Dot handle={seat.handle} shape={seatShape(seat)} />
                {nameOfAgent(seat.handle)}{" "}
              </span>
            ))}
            <span className="sr-only">People and agent setup</span>
          </button>
        }
      />
      <span className="topbar-notes" data-tauri-drag-region>
        {archived ? (
          <>
            <span className="conn-note">Archived</span>
            {currentRoomId ? (
              <button
                type="button"
                className="link-btn"
                onClick={() =>
                  void backend
                    .unarchiveRoom(currentRoomId)
                    .then(() => toast(`${roomName} unarchived`))
                    .catch((e: Error) => toast.error(e.message))
                }
              >
                Unarchive
              </button>
            ) : null}
          </>
        ) : null}
        {conn === "reconnecting" ? <span className="conn-note">Reconnecting…</span> : null}
        {!archived && paused ? <span className="conn-note">Room paused</span> : null}
      </span>
      <div className="topbar-right">
        <IconButton icon="search" label="Search and commands" shortcut="⌘K" onClick={() => uiActions.setPalette(true)} />
        <IconButton
          icon="panel-right"
          label={paneOpen ? "Close the side pane" : "Open the latest in the side pane"}
          aria-pressed={paneOpen}
          disabled={!paneOpen && !latestArtifactId}
          onClick={() => (paneOpen ? uiActions.openArtifact(null) : latestArtifactId ? openArtifactWithTransition(latestArtifactId) : undefined)}
        />
        <Menu.Root>
          <Menu.Trigger className="icon-btn" aria-label="More">
            <Icon name="more" size={16} />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner className="positioner" side="bottom" align="end" sideOffset={6}>
              <Menu.Popup className="menu-surface">
                <Menu.Item className="menu-row" onClick={() => uiActions.setRoomSettings(true)}>
                  <Icon name="settings" size={16} />
                  Room settings…
                </Menu.Item>
                <Menu.Item className="menu-row" onClick={() => uiActions.setPeople(true)}>
                  <Icon name="users" size={16} />
                  People
                </Menu.Item>
                <Menu.Item className="menu-row" onClick={() => uiActions.openInvite()}>
                  <Icon name="user-plus" size={16} />
                  Invite your agents
                </Menu.Item>
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      </div>
    </header>
  );
}
