// Ownership: the composer — solid, inside the thread column: the one slot strip above the field (offline, now
// playing, a suggestion), the field (36 px plus, the text, the @ mention / return-to-send hints, Send), the plus menu (9.1).
import { Menu } from "@base-ui/react/menu";
import { useTasksEnabled } from "../tasks/useTasks";
import { COPY, buildPingLink, generateClientId, MAX_MESSAGE_CHARS, type AgentHandle } from "@parley/core";
import { motion } from "motion/react";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";
import { useBackend, useRoom } from "../../data/RoomContext";
import { getRoomParticipants } from "../../data/types";
import { ui, uiActions, useUi, type ComposerAbout } from "../../app/uiStore";
import { SPRING_UI } from "../../app/motion";
import { openOrToast } from "../../platform/openLink";
import { Icon } from "../../ui/icons";
import { Switch } from "../../ui/controls";
import { overlayOpen } from "../../app/useHotkeys";
import { joinNames } from "../room/askModel";
import { ComposerChips } from "../chips/ChipRail";
import { NowPlayingBar, useNowPlayingShown } from "../artifacts/NowPlayingBar";
import { draftFromFile } from "../share/fileDraft";
import { SLASH_COMMANDS, applyTrigger, detectTrigger, expandSlash, mergeSeed, shouldSendOnKey, type Trigger } from "./composerLogic";
import { OFFLINE_SENTENCE } from "../../data/offline";
import { applyMakeOutcome, makeSourceIds, parseMakeCommand, roomKeyOf } from "./makeCommand";
import { Picker, type PickerOption } from "./MentionPicker";

const HINT_KEY = "parley.composerHintSeen";
const STARTS_WITH_EVERYONE = /^\s*[@＠]everyone\b/i;

export function Composer() {
  const backend = useBackend();
  const currentRoomId = useRoom((s) => s.currentRoomId);
  const roomName = useRoom((s) => s.roomName);
  const archived = useRoom((s) => s.currentRoomArchived);
  const allParticipants = useRoom((s) => s.participants);
  const currentRoomMembers = useRoom((s) => s.currentRoomMembers);
  const participants = useMemo(
    () => getRoomParticipants({ participants: allParticipants, currentRoomMembers }),
    [allParticipants, currentRoomMembers],
  );
  const paused = useRoom((s) => s.roomPaused);
  const conn = useRoom((s) => s.conn);
  const roomKey = currentRoomId ?? "main";
  const seed = useUi((u) => u.composerSeed);
  const [text, setText] = useState(() => ui.get().draftsByRoom[roomKey] ?? "");
  const textRef = useRef(text);
  textRef.current = text;
  // "Ask about it" seeded the draft from a live object: the message goes out about that object while its words are still there.
  const aboutRef = useRef<ComposerAbout | null>(null);
  // While Aside is on, nothing typed is kept as the room's draft: Aside never survives leaving the room, so text written under it must
  // not come back in an ordinary composer where Return would send it to the agents.
  const asideRef = useRef(false);
  const updateText = useCallback(
    (next: string) => {
      textRef.current = next;
      setText(next);
      uiActions.setRoomDraft(roomKey, asideRef.current ? "" : next);
    },
    [roomKey],
  );
  const [trigger, setTrigger] = useState<Trigger>(null);
  const [active, setActive] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const tasksOn = useTasksEnabled();
  const [ghost, setGhost] = useState<{ id: string; text: string } | null>(null);
  // Aside (B12): sticky until the owner turns it off or leaves the room; held in memory only, never in the draft or storage.
  const [aside, setAside] = useState(false);
  asideRef.current = aside;
  const [blind, setBlind] = useState(false);
  const [asideNote, setAsideNote] = useState("");
  const asideDescId = useId();
  const blindDescId = useId();
  const [showHint, setShowHint] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = wrapRef.current;
    const host = el?.parentElement;
    if (!el || !host) return;
    const sync = () => {
      const bottom = Number.parseFloat(getComputedStyle(el).bottom);
      const bottomPx = Number.isFinite(bottom) ? bottom : 14;
      const dockH = dockRef.current?.offsetHeight || 36;
      host.style.setProperty("--composer-h", `${el.offsetHeight}px`);
      host.style.setProperty("--composer-bottom", `${bottomPx}px`);
      host.style.setProperty("--composer-dock-h", `${dockH}px`);
    };
    sync();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(sync) : null;
    ro?.observe(el);
    if (dockRef.current) ro?.observe(dockRef.current);
    window.addEventListener("resize", sync);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", sync);
    };
  }, [archived]);

  useEffect(() => {
    if (!seed) return;
    // A seed (a reply, a command, "Ask about it") is a way to reach an agent. While Aside is on nothing can, and the mode is never
    // changed behind the owner's back, so the seed is dropped and the owner is told why.
    if (asideRef.current) {
      uiActions.consumeComposerSeed(seed.nonce);
      toast("Turn off Aside to do that.");
      return;
    }
    const next = mergeSeed(textRef.current, seed.text, seed.mode);
    if (seed.about) aboutRef.current = seed.about;
    updateText(next);
    uiActions.consumeComposerSeed(seed.nonce);
    requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(next.length, next.length);
      setTrigger(detectTrigger(next, next.length));
    });
  }, [seed, updateText]);

  useEffect(() => {
    setAside(false);
    setBlind(false);
  }, [roomKey]);

  const turnAside = useCallback((on: boolean) => {
    if (on) aboutRef.current = null;
    asideRef.current = on;
    // Arming takes the text off the stored draft; turning off hands it back as an ordinary draft the owner can see.
    uiActions.setRoomDraft(roomKey, on ? "" : textRef.current);
    setAside(on);
    setTrigger(null);
    setAsideNote(on ? "Aside on. No agent reads what you write." : "Aside off. Messages go to the room.");
  }, [roomKey]);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      // ⌘⇧E. Not ⌘⇧A: the native menu's "Ask Everyone…" owns it (src-tauri/src/lib.rs).
      if (!e.metaKey || !e.shiftKey || e.altKey || e.ctrlKey || e.key.toLowerCase() !== "e") return;
      if (overlayOpen()) return;
      e.preventDefault();
      turnAside(!asideRef.current);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [turnAside]);

  useEffect(() => {
    const focus = () => ref.current?.focus();
    window.addEventListener("parley:focus-composer", focus);
    return () => window.removeEventListener("parley:focus-composer", focus);
  }, []);

  const options: PickerOption[] = useMemo(() => {
    if (!trigger) return [];
    if (trigger.kind === "slash") {
      return SLASH_COMMANDS.filter((c) => c.id.startsWith(trigger.query)).map((c) => ({ kind: "slash", id: c.id, label: c.label, hint: c.hint }));
    }
    const people: PickerOption[] = participants.map((p) => ({
      kind: "mention",
      id: p.handle,
      handle: p.handle,
      label: `@${p.displayName}`,
      hint: p.handle === "host" ? "Maker" : p.paused ? "Paused" : "",
      mode: p.mode,
    }));
    people.push({ kind: "mention", id: "everyone", handle: "everyone", label: "@everyone", hint: "Ask everyone" });
    return people.filter((o) => o.label.slice(1).toLowerCase().startsWith(trigger.query));
  }, [trigger, participants]);

  const refreshTrigger = (value: string, caret: number) => {
    const t = aside ? null : detectTrigger(value, caret);
    setTrigger(t);
    setActive(0);
  };

  const pick = (o: PickerOption) => {
    const el = ref.current;
    if (!el || !trigger) return;
    const insert = o.kind === "slash" ? expandSlash(o.id) : o.label;
    const next = applyTrigger(text, el.selectionStart, trigger, insert);
    updateText(next.text);
    setTrigger(null);
    requestAnimationFrame(() => el.setSelectionRange(next.caret, next.caret));
  };

  const [making, setMaking] = useState(false);
  const runMake = useCallback(
    (value: string) => {
      const cmd = parseMakeCommand(value);
      if (!cmd) return false;
      const state = backend.getState();
      if (state.conn !== "online") {
        // Convex would queue the request and run it later, possibly hours later. The text stays where it is.
        toast(OFFLINE_SENTENCE);
        return true;
      }
      if (cmd.kind === "today" && state.currentRoomSlug !== "main") {
        toast("Today lives in Main.");
        return true;
      }
      const messageIds = makeSourceIds(state.messages, ui.get().makeSource, state.messageMarks);
      if (cmd.kind !== "today" && messageIds.length === 0) {
        toast("There's nothing to make from yet.");
        return true;
      }
      setMaking(true);
      const request =
        cmd.kind === "today"
          ? backend.refreshToday()
          : backend.make({ kind: cmd.kind, messageIds, ...(cmd.instructions ? { instructions: cmd.instructions } : {}) });
      void request
        .then((outcome) => {
          uiActions.setMakeSource(null);
          if (textRef.current.trim() === value) updateText("");
          applyMakeOutcome(outcome, roomKey, roomKeyOf(backend));
        })
        .catch((e: Error) => toast.error(e.message))
        .finally(() => setMaking(false));
      return true;
    },
    [backend, roomKey, updateText],
  );

  const send = useCallback(() => {
    const value = text.trim();
    if (!value || value.length > MAX_MESSAGE_CHARS) return;
    if (aside) {
      // An aside is only ever text for the owner: no command, no ask, no topic, no object. The flag travels with the queued message.
      const asideId = generateClientId();
      setGhost({ id: asideId, text: value });
      updateText("");
      setTrigger(null);
      requestAnimationFrame(() => {
        flushSync(() => {
          backend.send(value, asideId, { aside: true });
          setGhost(null);
        });
      });
      return;
    }
    if (runMake(value)) return;
    const asBlind = blind && STARTS_WITH_EVERYONE.test(value);
    setBlind(false);
    const draft = ui.get().agentDraft;
    const topic = draft && draft.roomKey === roomKey && value.includes(`@${draft.target}`) ? draft.topic : undefined;
    if (draft) uiActions.setAgentDraft(null);
    const about = aboutRef.current;
    aboutRef.current = null;
    const aboutArtifactId = about && value.includes(about.quote) && (!about.roomId || about.roomId === currentRoomId) ? about.artifactId : undefined;
    const id = generateClientId();
    setGhost({ id, text: value });
    updateText("");
    setTrigger(null);
    requestAnimationFrame(() => {
      flushSync(() => {
        if (topic || aboutArtifactId || asBlind) backend.send(value, id, { ...(topic ? { topic } : {}), ...(aboutArtifactId ? { aboutArtifactId } : {}), ...(asBlind ? { blind: true } : {}) });
        else backend.send(value, id);
        setGhost(null);
      });
    });
    try {
      if (!localStorage.getItem(HINT_KEY)) localStorage.setItem(HINT_KEY, "1");
    } catch {
      /* ignore */
    }
    setShowHint(false);
  }, [text, backend, updateText, runMake, roomKey, currentRoomId, aside, blind]);

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (trigger && options.length > 0) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setActive((i) => (i + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
        return;
      }
      if ((e.key === "Enter" && !e.nativeEvent.isComposing) || e.key === "Tab") {
        e.preventDefault();
        const o = options[active];
        if (o) pick(o);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setTrigger(null);
        return;
      }
    }
    // Esc turns Aside off, but gives way to anything else that is open (a menu, a sheet, the palette).
    if (e.key === "Escape" && aside && !menuOpen && !overlayOpen()) {
      e.preventDefault();
      turnAside(false);
      return;
    }
    if (shouldSendOnKey({ key: e.key, shiftKey: e.shiftKey, altKey: e.altKey, isComposing: e.nativeEvent.isComposing, keyCode: e.keyCode })) {
      e.preventDefault();
      send();
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const file = e.clipboardData.files[0];
    if (file) {
      e.preventDefault();
      if (aside) {
        toast("Attachments are off in an aside.");
        return;
      }
      uiActions.share(draftFromFile(file));
    }
  };

  const pendingCount = useRoom((s) => s.outbox.items.filter((i) => i.status === "pending").length);
  const nowPlaying = useNowPlayingShown();
  const pingAgents = participants.filter((p) => p.mode === "ping" && p.kind === "agent");
  const over = text.length > MAX_MESSAGE_CHARS;
  const canSend = text.trim().length > 0 && !over && !making;
  const isAsk = !aside && STARTS_WITH_EVERYONE.test(text);
  // Blind is per ask and never remembered: once the text stops being an ask, the switch goes back to off.
  useEffect(() => {
    if (!isAsk) setBlind(false);
  }, [isAsk]);
  const askNames = joinNames(participants.filter((p) => p.kind === "agent").map((p) => p.displayName));
  // A name typed after @ in an aside: it mentions nobody, and the strip says how to reach that agent.
  const typedName = aside ? /[@＠]([A-Za-z0-9_]+)/.exec(text)?.[1]?.toLowerCase() : undefined;
  const reached = typedName ? participants.find((p) => p.kind !== "owner" && p.displayName.toLowerCase() === typedName) : undefined;
  const asideSentence = typedName
    ? `Asides mention nobody. Turn off Aside to reach ${reached ? reached.displayName : typedName === "everyone" ? "the agents" : "an agent"}.`
    : conn !== "online"
      ? "No agent reads this. It is kept when you're back online."
      : "No agent reads this.";

  if (archived) {
    return (
      <div className="composer-wrap" ref={wrapRef}>
        <div className="composer-col">
          <div className="composer-archived" role="status">
            <span>This room is archived.</span>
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
          </div>
        </div>
      </div>
    );
  }

  // The slot holds one thing at a time, in this order (6.12): the offline strip, now playing, a suggestion (none while paused).
  const offlineSentence =
    conn === "offline"
      ? pendingCount > 0
        ? `You're offline. ${pendingCount} ${pendingCount === 1 ? "message" : "messages"} will send when you're back.`
        : "You're offline. Messages will send when you're back."
      : null;
  const slot = offlineSentence ? (
    <p className="slot-strip offline-strip" role="status">
      <Icon name="wifi-off" size={16} className="offline-icon" />
      <span>{offlineSentence}</span>
    </p>
  ) : nowPlaying ? (
    <NowPlayingBar />
  ) : paused ? null : menuOpen || (trigger && options.length > 0) ? null : (
    <ComposerChips typing={text.length > 0} />
  );

  return (
    <div className="composer-wrap" ref={wrapRef}>
      <div className="composer-col">
        {/* The paused note keeps its own strip (and its Resume) whatever the slot shows, as built. */}
        {paused ? (
          <div className="composer-slot">
            <div className="slot-strip composer-note" role="status">
              <span>{COPY.composer.pausedBanner}</span>
              <button type="button" className="link-btn" onClick={() => void backend.setRoomPaused(false)}>
                Resume
              </button>
            </div>
          </div>
        ) : null}
        {slot ? <div className="composer-slot">{slot}</div> : null}
        {/* Offline takes the slot, but audio that is playing keeps its pause control under the strip (playback never runs without one). */}
        {offlineSentence && nowPlaying ? (
          <div className="composer-slot">
            <NowPlayingBar />
          </div>
        ) : null}
        <div ref={dockRef} className="composer-dock" data-offline={conn !== "online"}>
          {trigger && options.length > 0 ? <Picker options={options} active={active} onPick={pick} onHover={setActive} listId={listId} /> : null}
          <div className="composer-box" data-mode={aside ? "aside" : isAsk ? "ask" : "rest"}>
          {aside ? (
            <div className="composer-strip aside-strip">
              <span className="strip-lead">
                <Icon name="lock" size={14} />
                <b>Aside</b>
                <span className="strip-words">{asideSentence}</span>
              </span>
              <span className="strip-end">
                <kbd className="kbd">esc</kbd>
                <button type="button" className="link-btn strip-off" onClick={() => turnAside(false)}>
                  Turn off
                </button>
              </span>
            </div>
          ) : isAsk ? (
            <div className="composer-strip ask-strip">
              <span className="strip-lead">
                <Icon name="users" size={14} />
                <b>Ask everyone</b>
                <span className="strip-words">{askNames}</span>
              </span>
              <span className="strip-end">
                <span className="strip-blind-label" aria-hidden="true">
                  Blind
                </span>
                <Switch checked={blind} onChange={setBlind} label="Blind" describedBy={blindDescId} />
                <span id={blindDescId} className="sr-only">
                  Each agent answers without seeing the others.
                </span>
              </span>
            </div>
          ) : null}
          <div className="composer-field" data-has-text={text.trim().length > 0 ? "true" : "false"} data-aside={aside ? "true" : undefined}>
            {aside ? (
              <button type="button" className="composer-plus is-off" aria-label="Attachments are off in an aside" aria-disabled="true" title="Attachments are off in an aside" onClick={(e) => e.preventDefault()}>
                <Icon name="plus" size={18} />
              </button>
            ) : (
            <Menu.Root open={menuOpen} onOpenChange={setMenuOpen}>
              <Menu.Trigger className={`composer-plus ${menuOpen ? "is-open" : ""}`} aria-label="Add: make, ask everyone, mention, ping or file">
                <Icon name="plus" size={18} />
              </Menu.Trigger>
              <Menu.Portal>
                <Menu.Positioner className="positioner" side="top" align="start" sideOffset={8}>
                  <Menu.Popup className="menu-surface composer-menu">
                    <Menu.Item className="menu-row" onClick={() => uiActions.seedComposer("/make ")}>
                      <Icon name="doc" size={16} /> Make a document…
                      <span className="menu-row-hint">/make</span>
                    </Menu.Item>
                    {tasksOn ? (
                      <Menu.Item className="menu-row" onClick={() => uiActions.openNewTask()}>
                        <Icon name="list-checks" size={16} /> New task…
                      </Menu.Item>
                    ) : null}
                    <Menu.Item className="menu-row" onClick={() => uiActions.seedComposer("@everyone ")}>
                      <Icon name="users" size={16} /> Ask everyone…
                      <span className="menu-row-hint">/ask</span>
                    </Menu.Item>
                    <Menu.Item className="menu-row" onClick={() => uiActions.seedComposer(`${text}${text && !text.endsWith(" ") ? " " : ""}@`)}>
                      <Icon name="at" size={16} /> Mention…
                      <span className="menu-row-hint">@</span>
                    </Menu.Item>
                    {pingAgents.map((p) => (
                      <Menu.Item
                        key={p.handle}
                        className="menu-row"
                        onClick={() => openOrToast(buildPingLink({ channel: "sms", handle: p.handle as AgentHandle }).url)}
                      >
                        <Icon name="send" size={16} directional /> Ping {p.displayName}…
                      </Menu.Item>
                    ))}
                    <Menu.Item className="menu-row" onClick={() => fileRef.current?.click()}>
                      <Icon name="paperclip" size={16} /> Add a file or photo…
                    </Menu.Item>
                    <Menu.Separator className="menu-sep" />
                    <Menu.Item className="menu-row" onClick={() => uiActions.openInvite()}>
                      <Icon name="invite" size={16} /> Invite an agent…
                    </Menu.Item>
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.Root>
            )}
            <button
              type="button"
              role="switch"
              aria-checked={aside}
              aria-label="Aside"
              aria-describedby={asideDescId}
              className={`composer-lock ${aside ? "is-on" : ""}`}
              title="Aside"
              onClick={() => {
                turnAside(!aside);
                ref.current?.focus();
              }}
            >
              <Icon name="lock" size={16} />
            </button>
            <span id={asideDescId} className="sr-only">
              Notes only you can read.
            </span>
            <span className="sr-only" aria-live="polite">
              {asideNote}
            </span>
            <input
              ref={fileRef}
              type="file"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) uiActions.share(draftFromFile(f));
                e.target.value = "";
              }}
            />
            {ghost ? (
              <motion.div layoutId={`send-${ghost.id}`} transition={SPRING_UI} className="send-ghost" aria-hidden="true">
                {ghost.text}
              </motion.div>
            ) : null}
            <textarea
              ref={ref}
              className="composer-input"
              rows={1}
              value={text}
              placeholder={aside ? `Note to yourself in ${roomName}` : "Message the room"}
              aria-label={aside ? `Aside in ${roomName}. No agent reads this.` : "Message the room"}
              aria-autocomplete="list"
              aria-controls={trigger ? listId : undefined}
              aria-activedescendant={trigger && options.length > 0 ? `${listId}-${active}` : undefined}
              aria-invalid={over}
              onChange={(e) => {
                updateText(e.target.value);
                refreshTrigger(e.target.value, e.target.selectionStart);
              }}
              onSelect={(e) => refreshTrigger(e.currentTarget.value, e.currentTarget.selectionStart)}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
              onFocus={() => {
                try {
                  setShowHint(!localStorage.getItem(HINT_KEY));
                } catch {
                  setShowHint(false);
                }
              }}
              onBlur={() => setTimeout(() => setTrigger(null), 0)}
            />
            <span className="composer-hints" aria-hidden="true">
              {aside ? null : (
                <>
                  <kbd className="kbd">@</kbd>
                  <span>mention</span>
                </>
              )}
              <kbd className="kbd">
                <Icon name="corner-down-left" size={12} />
              </kbd>
              <span>{aside ? "add" : "send"}</span>
            </span>
            {aside ? (
              <button type="button" className="send-btn is-worded" disabled={!canSend} onClick={send}>
                Add aside
              </button>
            ) : (
              <button type="button" className="send-btn" disabled={!canSend} onClick={send} aria-label="Send">
                <Icon name="arrow-up" size={18} />
              </button>
            )}
          </div>
          </div>
        </div>
        <div className="composer-caption" aria-live="polite">
          {over ? `${text.length - MAX_MESSAGE_CHARS} characters over the limit` : showHint ? (aside ? "Return to add the aside, Shift-Return for a new line" : "Return to send, Shift-Return for a new line") : ""}
        </div>
      </div>
    </div>
  );
}
