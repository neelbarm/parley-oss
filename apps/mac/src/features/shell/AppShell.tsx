// Ownership: the Mac window: three panes — the 240 px sidebar over native vibrancy (⌘\ hides it), the main pane
// (solid ground; the active place cross-fades in 180 ms) and the optional 380 px side pane (solid ground, hairline on its left).
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { COPY, type Place } from "@parley/core";
import { useBackend, useRoom } from "../../data/RoomContext";
import { useUi, uiActions } from "../../app/uiStore";
import { SPRING_SHEET, TAB_SWITCH_SEC } from "../../app/motion";
import { useHotkeys } from "../../app/useHotkeys";
import { useAlerts } from "../../app/useAlerts";
import { usePendingSends } from "../../app/usePendingSends";
import { ArtifactPane } from "../artifacts/ArtifactPane";
import { crossRoom } from "../artifacts/crossRoom";
import { mediaPlayback } from "../artifacts/mediaPlayback";
import { NowPlayingBar } from "../artifacts/NowPlayingBar";
import { Composer } from "../composer/Composer";
import { AgentsPlace } from "../agents/AgentsPlace";
import { LinkConfirm } from "../links/LinkConfirm";
import { CommandPalette } from "../palette/CommandPalette";
import { PlaygroundPlace } from "../playground/PlaygroundPlace";
import { ArchivedRoomsSheet } from "../rooms/ArchivedRoomsSheet";
import { NewRoomSheet } from "../rooms/NewRoomSheet";
import { DoctorSheet } from "../presence/DoctorSheet";
import { RoomSettingsSheet } from "../rooms/RoomSettingsSheet";
import { InviteSheet } from "../settings/InviteAgents";
import { SettingsSheet } from "../settings/Settings";
import { PasteReplySheet } from "../share/PasteReplySheet";
import { ShareInSheet } from "../share/ShareInSheet";
import { StatusBar } from "./StatusBar";
import { draftFromFile, draftFromUrl } from "../share/fileDraft";
import { carriesFileOrLink } from "../../platform/dropGuard";
import { onAttentionChange } from "../../platform/native";
import { Thread } from "../room/Thread";
import { TodayPlace } from "../today/TodayPlace";
import { TodayProvider } from "../today/useTodayData";
import { useTaskPage } from "../tasks/useTasks";
import { TaskPage } from "../tasks/TaskPage";
import { NewTaskSheet } from "../tasks/NewTaskSheet";
import { PingSheet } from "../tasks/PingSheet";
import { LedgerPage } from "../ledger/LedgerPage";
import { LivePage } from "../live/LivePage";
import { NewLiveSheet } from "../live/NewLiveSheet";
import { useIsLedger, useOpenLiveId } from "../live/openKind";
import { DemoStrip } from "./DemoStrip";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";

function useMatch(q: string): boolean {
  const [hit, setHit] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const mql = window.matchMedia(q);
    const on = () => setHit(mql.matches);
    on();
    mql.addEventListener("change", on);
    return () => mql.removeEventListener("change", on);
  }, [q]);
  return hit;
}

function useWide(min: number): boolean {
  return useMatch(`(min-width: ${min}px)`);
}

/**
 * `html[data-window="inactive"]` while the window is unfocused or hidden: the sidebar's tint turns solid
 * (`chrome.sidebarSolid`), as the native material does.
 */
function useWindowActive() {
  useEffect(() => {
    const root = document.documentElement;
    const off = onAttentionChange((attentive) => {
      root.dataset.window = attentive ? "active" : "inactive";
    });
    return () => {
      off();
      delete root.dataset.window;
    };
  }, []);
}

/** Reduce Motion keeps the cross-fade, opacity only, at 120 ms. */
export const REDUCED_FADE_SEC = 0.12;

/** One place layer; while it fades out it is inert, so focus and clicks cannot land in the place you left. */
function PlaceLayer({ place, duration, children }: { place: Place; duration: number; children: ReactNode }) {
  const present = useIsPresent();
  return (
    <motion.div
      className="place-layer"
      data-place={place}
      inert={!present}
      aria-hidden={!present || undefined}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration, ease: "easeOut" }}
    >
      {children}
    </motion.div>
  );
}

/**
 * Places cross-fade in 180 ms (`motion.duration.base`); they never slide, because they are not a sequence. The outgoing and
 * incoming place overlap for the whole fade. With Reduce Motion the fade is 120 ms.
 * Only a place change fades: switching rooms inside Chats does not animate.
 */
export function PlaceStage({ place, children }: { place: Place; children: ReactNode }) {
  const reduce = useReducedMotion();
  const duration = reduce ? REDUCED_FADE_SEC : TAB_SWITCH_SEC;
  return (
    <div className="place-stage">
      <AnimatePresence initial={false}>
        <PlaceLayer key={place} place={place} duration={duration}>
          {children}
        </PlaceLayer>
      </AnimatePresence>
    </div>
  );
}

export function AppShell() {
  const backend = useBackend();
  // Playback belongs to this signed-in session: signing out, or switching backend, stops it and drops the signed URL.
  useEffect(
    () => () => {
      mediaPlayback.reset();
      crossRoom.reset();
    },
    [backend],
  );
  const openArtifactId = useUi((u) => u.openArtifactId);
  const openTask = useUi((u) => u.openTask);
  const rail = useUi((u) => u.railCollapsed);
  // A result in review opens as the reader: two thirds of the main area (800 of 1200 at a 1440 window), and the whole main pane when the
  // main area is under 1100. Main is the window minus the 240 sidebar.
  const readerData = useTaskPage(openTask && !openTask.full ? openTask.id : null);
  const readerOpen = readerData?.task.status === "review" && readerData.task.result != null;
  const mainRoomy = useMatch(rail ? "(min-width: 1100px)" : "(min-width: 1340px)");
  const readerFull = readerOpen && !mainRoomy;
  // A map, board or list opens in the main pane (like a full task page); everything else in the side pane.
  const liveOpenId = useOpenLiveId();
  const ledgerOpen = useIsLedger(liveOpenId);
  // One thing in the side pane at a time: a document, or a task page (which can take the whole main pane).
  const openId = liveOpenId ? null : (openArtifactId ?? (openTask ? `task:${openTask.id}` : null));
  const sidePane = openTask ? (
    <TaskPage key={openTask.id} taskId={openTask.id} full={false} intent={openTask.intent} />
  ) : openArtifactId && !liveOpenId ? (
    <ArtifactPane artifactId={openArtifactId} />
  ) : null;
  const activePlace = useUi((u) => u.activePlace);
  const railCollapsed = useUi((u) => u.railCollapsed);
  const currentRoomId = useRoom((s) => s.currentRoomId);
  const roomCount = useRoom((s) => s.rooms.length);
  const prevRoomCount = useRef(0);
  useEffect(() => {
    const crossedToMulti = prevRoomCount.current <= 1 && roomCount >= 2;
    prevRoomCount.current = roomCount;
    uiActions.syncSidebarForRoomCount(roomCount, crossedToMulti);
  }, [roomCount]);
  const wide = useWide(760);
  // Below 600 px the CSS hides the sidebar; it must leave the tab order and the accessibility tree too.
  const narrow = useMatch("(max-width: 600px)");
  const sidebarHidden = railCollapsed || narrow;
  const [dragOver, setDragOver] = useState(false);
  useHotkeys();
  useWindowActive();
  useAlerts();
  usePendingSends();

  const onDrop = (e: DragEvent) => {
    setDragOver(false);
    // Only files and links are ours. Text dragged into the composer is left to the field, and a dropped "https://" word is not a file.
    if (!carriesFileOrLink(e.dataTransfer?.types)) return;
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (file) return uiActions.share(draftFromFile(file));
    const url = e.dataTransfer?.getData("text/uri-list");
    const d = url ? draftFromUrl(url) : null;
    if (d) uiActions.share(d);
  };

  const roomColumn = (
    <section className="room-column" aria-label="Room">
      <TopBar />
      <Thread key={`thread-${currentRoomId ?? "main"}`} />
      <Composer key={`composer-${currentRoomId ?? "main"}`} />
    </section>
  );
  const placeBody =
    activePlace === "today" ? <TodayPlace /> : activePlace === "playground" ? <PlaygroundPlace /> : activePlace === "agents" ? <AgentsPlace /> : roomColumn;
  const room = (
    <div className="place-host">
      <PlaceStage place={activePlace}>{placeBody}</PlaceStage>
      {/* In Chats the line sits above the composer; elsewhere the shell carries it so audio never plays uncontrolled. */}
      {activePlace !== "chats" ? (
        <div className="now-playing-dock">
          <NowPlayingBar />
        </div>
      ) : null}
    </div>
  );

  return (
    <TodayProvider>
      <div
        className="app"
        data-demo={backend.mode === "live" ? undefined : ""}
        data-rail={railCollapsed ? "collapsed" : "open"}
        data-pane={openId ? "open" : "closed"}
        onDragOver={(e) => {
          if (carriesFileOrLink(e.dataTransfer.types)) {
            e.preventDefault();
            setDragOver(true);
          }
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setDragOver(false);
        }}
        onDrop={onDrop}
      >
        <DemoStrip />
        <div className="sidebar-slot" aria-hidden={sidebarHidden || undefined} inert={sidebarHidden}>
          <Sidebar />
        </div>
        <div className="main">
          {openTask?.full || (openTask && readerFull) ? (
            <div className="workspace">
              <div className="place-host task-full">
                <TaskPage key={openTask.id} taskId={openTask.id} full intent={openTask.intent} />
              </div>
            </div>
          ) : liveOpenId ? (
            <div className="workspace">
              <div className="place-host live-full">
                {ledgerOpen ? <LedgerPage key={liveOpenId} artifactId={liveOpenId} /> : <LivePage key={liveOpenId} artifactId={liveOpenId} />}
              </div>
            </div>
          ) : wide ? (
            <Group className="workspace" orientation="horizontal" id="workspace">
              <Panel id="room" minSize={380}>
                {room}
              </Panel>
              {openId ? (
                <>
                  <Separator className="pane-splitter" aria-label="Resize the side pane" />
                  <Panel key={readerOpen ? "reader" : "pane"} id="pane" defaultSize={readerOpen ? "67%" : 380} minSize={readerOpen ? 480 : 340} maxSize={readerOpen ? "80%" : 496}>
                    <motion.div
                      key={openId}
                      className="pane-motion"
                      initial={{ opacity: 0, x: 16 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={SPRING_SHEET}
                    >
                      {sidePane}
                    </motion.div>
                  </Panel>
                </>
              ) : null}
            </Group>
          ) : (
            <div className="workspace">
              {room}
              <AnimatePresence>
                {openId ? (
                  <motion.div
                    key="overlay"
                    className="pane-overlay"
                    initial={{ x: "100%" }}
                    animate={{ x: 0 }}
                    exit={{ x: "100%" }}
                    transition={SPRING_SHEET}
                  >
                    {sidePane}
                  </motion.div>
                ) : null}
              </AnimatePresence>
            </div>
          )}
        </div>
        <StatusBar />
        {dragOver ? (
          <div className="drop-overlay" aria-hidden="true">
            <span>{COPY.composer.dropHint}</span>
          </div>
        ) : null}
        <CommandPalette />
        <InviteSheet />
        <SettingsSheet />
        <NewRoomSheet />
        <RoomSettingsSheet />
        <DoctorSheet />
        <ArchivedRoomsSheet />
        <ShareInSheet />
        <NewTaskSheet />
        <NewLiveSheet />
        <PingSheet />
        <PasteReplySheet />
        <LinkConfirm />
      </div>
    </TodayProvider>
  );
}
