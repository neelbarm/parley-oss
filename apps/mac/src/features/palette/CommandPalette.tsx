// Ownership: ⌘K command palette (cmdk): the overlay surface with `elevation.sheet`, radius 12, a 44 px search
// row, rows drawn as menu rows. Opens at once (opacity and scale from 0.98, 180 ms) and leaves in 120 ms.
import { Command } from "cmdk";
import { COPY, PLACE_HOTKEY_DIGITS, buildPingLink, hotkeyDigitForRoomIndex, type AgentHandle } from "@parley/core";
import { AnimatePresence, motion } from "motion/react";
import { BASE_SEC, EASE_OUT, FAST_SEC } from "../../app/motion";
import { useEffect, useRef } from "react";
import { useBackend, useRoom } from "../../data/RoomContext";
import { getRoomParticipants } from "../../data/types";
import { uiActions, useUi } from "../../app/uiStore";
import { openOrToast } from "../../platform/openLink";
import { Icon } from "../../ui/icons";
import { Kbd } from "../../ui/controls";
import { DotStack } from "../../ui/Dot";
import { openArtifactWithTransition } from "../artifacts/openArtifact";

export function CommandPalette() {
  const open = useUi((u) => u.paletteOpen);
  return <AnimatePresence>{open ? <PaletteBody key="palette" /> : null}</AnimatePresence>;
}

function PaletteBody() {
  const backend = useBackend();
  const rooms = useRoom((s) => s.rooms);
  const archivedRooms = useRoom((s) => s.archivedRooms);
  const currentRoomId = useRoom((s) => s.currentRoomId);
  const artifacts = useRoom((s) => s.artifacts);
  const allParticipants = useRoom((s) => s.participants);
  const currentRoomMembers = useRoom((s) => s.currentRoomMembers);
  const participants = getRoomParticipants({ participants: allParticipants, currentRoomMembers });
  const restore = useRef<HTMLElement | null>(document.activeElement as HTMLElement | null);
  const close = () => uiActions.setPalette(false);
  useEffect(() => () => restore.current?.focus?.(), []);
  const run = (fn: () => void) => () => {
    close();
    fn();
  };
  const list = Object.values(artifacts).sort((a, b) => b.updatedAt - a.updatedAt);
  return (
    <motion.div
      className="cmd-scrim"
      initial={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: FAST_SEC, ease: EASE_OUT } }}
      onMouseDown={(e) => e.target === e.currentTarget && close()}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className="cmd"
        initial={{ opacity: 0, scale: 0.98, y: -4 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: BASE_SEC, ease: EASE_OUT }}
      >
        <Command
          label="Command palette"
          loop
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              close();
            }
          }}
        >
          <div className="cmd-input-row">
            <Icon name="search" size={16} />
            <Command.Input autoFocus className="cmd-input" placeholder="Search documents and actions" />
            <Kbd>esc</Kbd>
          </div>
          <Command.List className="cmd-list">
            <Command.Empty className="cmd-empty">Nothing matches.</Command.Empty>
            <Command.Group heading="Actions">
              <Command.Item className="menu-row cmd-item" onSelect={run(() => uiActions.seedComposer("/make "))}>
                <Icon name="doc" size={16} /> Make a document…
              </Command.Item>
              <Command.Item className="menu-row cmd-item" onSelect={run(() => uiActions.seedComposer("@everyone "))}>
                <Icon name="users" size={16} /> Ask everyone…
              </Command.Item>
              {participants
                .filter((p) => p.mode !== "connected" && p.kind === "agent")
                .map((p) => (
                  <Command.Item
                    key={p.handle}
                    className="menu-row cmd-item"
                    onSelect={run(() => openOrToast(buildPingLink({ channel: "sms", handle: p.handle as AgentHandle }).url))}
                  >
                    <Icon name="send" size={16} directional /> Ping {p.displayName}
                  </Command.Item>
                ))}
              <Command.Item className="menu-row cmd-item" onSelect={run(() => uiActions.openInvite())}>
                <Icon name="invite" size={16} /> Invite your agents
              </Command.Item>
              <Command.Item
                value="today brief rundown"
                className="menu-row cmd-item"
                onSelect={run(() => {
                  uiActions.openArtifact(null);
                  uiActions.openTodayOverview();
                })}
              >
                <Icon name="today" size={16} /> {COPY.places.today}{" "}
                <span className="menu-row-hint">⌘{PLACE_HOTKEY_DIGITS.today}</span>
              </Command.Item>
              <Command.Item
                value="playground library artifacts files"
                className="menu-row cmd-item"
                onSelect={run(() => {
                  uiActions.openArtifact(null);
                  uiActions.openPlace("playground");
                })}
              >
                <Icon name="playground" size={16} /> {COPY.places.playground}{" "}
                <span className="menu-row-hint">⌘{PLACE_HOTKEY_DIGITS.playground}</span>
              </Command.Item>
              <Command.Item
                value="agents people invite connections"
                className="menu-row cmd-item"
                onSelect={run(() => {
                  uiActions.openArtifact(null);
                  uiActions.openPlace("agents");
                })}
              >
                <Icon name="agents" size={16} /> {COPY.places.agents}{" "}
                <span className="menu-row-hint">⌘{PLACE_HOTKEY_DIGITS.agents}</span>
              </Command.Item>
              <Command.Item className="menu-row cmd-item" onSelect={run(() => uiActions.toggleRail())}>
                <Icon name="panel-left" size={16} /> Toggle sidebar <span className="menu-row-hint">⌘\</span>
              </Command.Item>
              <Command.Item className="menu-row cmd-item" onSelect={run(() => uiActions.setNewRoom(true))}>
                <Icon name="plus" size={16} /> New room… <span className="menu-row-hint">⌘N</span>
              </Command.Item>
              {archivedRooms.length > 0 ? (
                <Command.Item className="menu-row cmd-item" onSelect={run(() => uiActions.setArchived(true))}>
                  <Icon name="library" size={16} /> Archived rooms…
                </Command.Item>
              ) : null}
              <Command.Item className="menu-row cmd-item" onSelect={run(() => uiActions.setRoomSettings(true))}>
                <Icon name="settings" size={16} /> Room settings…
              </Command.Item>
              <Command.Item className="menu-row cmd-item" onSelect={run(() => uiActions.openSettings())}>
                <Icon name="settings" size={16} /> Settings <span className="menu-row-hint">⌘,</span>
              </Command.Item>
            </Command.Group>
            {rooms.length > 0 ? (
              <Command.Group heading="Rooms">
                {rooms.map((r, idx) => {
                  const digit = hotkeyDigitForRoomIndex(idx);
                  return (
                    <Command.Item
                      key={r.id}
                      value={`room ${r.name} ${r.slug}`}
                      className="menu-row cmd-item"
                      onSelect={run(() => {
                        uiActions.openArtifact(null);
                        uiActions.openPlace("chats");
                        if (r.id !== currentRoomId) backend.switchRoom(r.id);
                      })}
                    >
                      <span className="cmd-title">{r.name}</span>
                      <DotStack handles={r.members} />
                      {digit ? <span className="menu-row-hint">⌘{digit}</span> : null}
                    </Command.Item>
                  );
                })}
              </Command.Group>
            ) : null}
            {list.length > 0 ? (
              <Command.Group heading="Documents">
                {list.map((a) => (
                  <Command.Item key={a.id} value={`${a.title} ${a.id}`} className="menu-row cmd-item" onSelect={run(() => openArtifactWithTransition(a.id))}>
                    <Icon name="doc" size={16} />
                    <span className="cmd-title">{a.title}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            ) : null}
          </Command.List>
        </Command>
      </motion.div>
    </motion.div>
  );
}
