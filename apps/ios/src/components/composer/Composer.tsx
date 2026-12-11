// Ownership: Composer dock (v7 Graphite+): one field, radius 16, `bg.2`, a real 1 px `line.2` edge (indigo while
// focused), in two rows: the text in `body`, then the tool row — the plus (attach, Make, Mention, Ping, Invite), the Aside mode chip
// (a pill; on, indigo text on an indigo tint), and a round 30 px indigo Send at the right (`bg.3` with an ink 4 arrow while empty). One strip above the field, 32 px, one thing at a time (reply, a hint,
// the offline sentence, or a file being shared); mention suggestions are an overlay menu above the field. Send: light haptic, press scale.
import {
  applyMentionCompletion,
  filterMentionCandidates,
  getActiveMentionQuery,
  getComposerSendState,
  hasEveryoneMention,
  MAKE_RECIPE_LABELS,
  PARTICIPANT_DEFAULTS,
  parseSlashCommand,
  type AgentHandle,
  type MakeRecipe,
} from "@parley/core";
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState, type ComponentRef } from "react";
import { AccessibilityInfo, Platform, Pressable, Switch, TextInput, View, type TextInputKeyPressEvent } from "react-native";
import { useRoom } from "../../data/RoomContext";
import { useRoomsMaybe } from "../../data/RoomsContext";
import { draftKeyOf, OFFLINE_TRY_AGAIN } from "../../data/rooms";
import type { FeedMessage, MakeOutcome, MakeRequest } from "../../data/types";
import { snippet } from "../../lib/format";
import { haptics } from "../../lib/haptics";
import { ASIDE_COPY, asideStripLine } from "../../room/asideWords";
import { BLIND_COPY, askStripNames } from "../../room/blindWords";
import { possessive, usePasteReplyFor } from "../../room/usePasteReply";
import { pickFile, pickPhoto } from "../../lib/picker";
import { openPing } from "../../lib/ping";
import { precheckPicked, SHARE_ERRORS, ShareError, type PickedFile } from "../../lib/upload";
import { useTheme } from "../../theme/ThemeProvider";
import { radius, size, type } from "../../theme/theme";
import { Icon } from "../icons/Icon";
import { IconButton, TextButton } from "../ui/Buttons";
import { PressableScale } from "../ui/PressableScale";
import { Txt } from "../ui/Txt";
import { useUi, type MenuItem } from "../ui/UiProvider";
import { useTasksEnabled } from "../../data/tasks/TasksContext";
import { useTaskNav } from "../../room/taskNav";
import { MentionPicker } from "./MentionPicker";

export type ComposerHandle = {
  seed: (text: string) => void;
  focus: () => void;
  /** The agent Maker's draft: seeded for the owner to check and send, with its topic kept for the send. */
  seedDraft: (o: Extract<MakeOutcome, { mode: "agent_required" }>) => void;
};

type Props = {
  replyTo: FeedMessage | null;
  onClearReply: () => void;
  onSent: () => void;
  onTypingChange: (typing: boolean) => void;
  /** The + menu opened or closed (the suggestion steps aside while it is open). */
  onMenuChange?: (open: boolean) => void;
  /** "Invite an agent…" from the + menu. */
  onInvite?: () => void;
};

const FIELD_TYPE = type.body;
/** The composer's second row: plus, the Aside chip and Send. */
const TOOL_ROW = 40;
const LINE = 22;
/** v4 grows the field to five lines (§9.8). */
export const COMPOSER_LINES = 5;
const RECIPES: MakeRecipe[] = ["decision_memo", "todo_list", "catch_up", "plan", "comparison", "draft_reply"];

/** "/make today", "/make brief": Today's brief (Main only). */
export function makeRequestFor(cmd: { recipe: MakeRecipe | null; argument: string }): MakeRequest {
  if (!cmd.recipe && /^(today('|’)?s?(\s+brief)?|brief|rundown)\b/i.test(cmd.argument.trim())) return { kind: "today" };
  return { kind: "recipe", recipe: cmd.recipe, argument: cmd.argument };
}

/** The + menu. Ping and Paste rows exist only for agents in this room that can't hear it directly, each named for its agent (§9.8). */
export function plusMenuItems(agents: readonly { handle: string; mode: string }[], members?: readonly string[], opts: { tasks?: boolean } = {}): MenuItem[] {
  const pingable = agents
    .filter((a) => a.handle !== "host" && a.mode !== "connected" && (!members || members.includes(a.handle)))
    .map((a) => a.handle as AgentHandle);
  return [
    { id: "make", title: "Make a document…", icon: "file-text", children: RECIPES.map((r) => ({ id: `make:${r}`, title: MAKE_RECIPE_LABELS[r] })) },
    { id: "ask", title: "Ask everyone…", icon: "at" },
    // Only while tasks are on: a menu row that opens nothing is a dead button.
    ...(opts.tasks ? [{ id: "task", title: "New task…", icon: "task" as const }] : []),
    { id: "mention", title: "Mention…", icon: "at" },
    ...pingable.flatMap((h): MenuItem[] => [
      { id: `ping:${h}`, title: `Ping ${PARTICIPANT_DEFAULTS[h].displayName}…`, icon: "arrow-up-right" },
      { id: `paste:${h}`, title: `Paste ${possessive(PARTICIPANT_DEFAULTS[h].displayName)} reply…`, icon: "copy" },
    ]),
    {
      id: "add",
      title: "Add a file or photo…",
      icon: "paperclip",
      children: [
        { id: "add:photo", title: "Photo library" },
        { id: "add:file", title: "Files" },
      ],
    },
    { id: "invite", title: "Invite an agent…", icon: "user-plus", separatorBefore: true },
  ];
}

export const Composer = forwardRef<ComposerHandle, Props>(function Composer({ replyTo, onClearReply, onSent, onTypingChange, onMenuChange, onInvite }, ref) {
  const t = useTheme();
  const ui = useUi();
  const { state, actions } = useRoom();
  const rooms = useRoomsMaybe();
  // Main's draft lives under one key even after its real id arrives, so the field is never swapped under the owner's hands.
  const roomKey = draftKeyOf(state);
  const pasteReplyFor = usePasteReplyFor();
  const taskNav = useTaskNav();
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const plusRef = useRef<ComponentRef<typeof View>>(null);
  // Each room keeps its own unsent words; the composer is keyed by room, so this reads once per room.
  const [text, setText] = useState(() => rooms?.actions.draftFor(roomKey) ?? "");
  const [agentDraft, setAgentDraft] = useState<{ topic: string; target: string } | null>(() => rooms?.actions.draftMetaFor(roomKey) ?? null);
  const textRef = useRef(text);
  textRef.current = text;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [sharing, setSharing] = useState<{ name: string; abort: AbortController } | null>(null);
  const [caret, setCaret] = useState(0);
  const [height, setHeight] = useState<number>(LINE);
  const [menuOpen, setMenuOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  // Aside (14.1) and the blind switch are held in memory for this composer only. It is keyed by room, so leaving the room
  // drops both: the owner can never come back to a room that is silently in Aside, and Blind is chosen again for each ask.
  const [aside, setAside] = useState(false);
  const [blind, setBlind] = useState(false);
  const asideRef = useRef(aside);
  asideRef.current = aside;
  const pendingCaret = useRef<number | null>(null);
  useEffect(() => {
    onMenuChange?.(menuOpen);
  }, [menuOpen, onMenuChange]);

  const update = (next: string, nextCaret?: number) => {
    textRef.current = next;
    setText(next);
    // An aside is never kept as a draft: a normal composer must not open on a private note (and send it to the room). While it is on the
    // room's draft is kept empty, so words typed as a message and then sent as an aside never come back as a message (WEB13 review).
    rooms?.actions.setDraft(roomKey, asideRef.current ? "" : next);
    if (nextCaret !== undefined) {
      pendingCaret.current = nextCaret;
      setCaret(nextCaret);
    }
    onTypingChange(next.length > 0);
  };

  /** Adds words under what the owner has typed (a new line); words already in the field are not added twice. Never replaces. */
  const addWords = (words: string) => {
    const have = textRef.current;
    const add = words.trim();
    if (!add || have.includes(add)) return;
    const next = have.trim() ? `${have.replace(/\s+$/, "")}\n${add}` : add;
    update(next, next.length);
  };

  useImperativeHandle(ref, () => ({
    seed: (s) => {
      addWords(s);
      setTimeout(() => input.current?.focus(), 30);
    },
    focus: () => input.current?.focus(),
    seedDraft: (o) => {
      addWords(o.draftText);
      setAgentDraft({ topic: o.topic, target: o.target });
      ui.toast(`${o.displayName} makes this one. Check the message, then send.`);
      setTimeout(() => input.current?.focus(), 30);
    },
  }));

  const nameTyped = aside && getActiveMentionQuery(text, caret) !== null;
  // Nothing opens in an aside: its words are plain text, so there is no picker, no command and no Ask everyone.
  const active = aside ? null : getActiveMentionQuery(text, caret);
  const candidates = useMemo(
    () =>
      active
        ? filterMentionCandidates(
            active.query,
            state.agents.filter((a) => a.handle !== "host" && state.members.includes(a.handle)).map((a) => ({ handle: a.handle, mode: a.mode, paused: a.paused })),
          )
        : [],
    [active?.query, active === null, state.agents, state.members],
  );
  const slash = aside ? null : parseSlashCommand(text);
  const sendState = getComposerSendState(text);
  const offlineMake = slash?.kind === "make" && state.supports.make && state.connection !== "online";
  const send = { ...sendState, canSend: sendState.canSend && !offlineMake };

  const runMake = (cmd: { recipe: MakeRecipe | null; argument: string }) => {
    const before = send.trimmed;
    update("", 0);
    setHeight(LINE);
    actions
      .make(makeRequestFor(cmd))
      .then((o) => {
        if (o.mode !== "agent_required") return;
        const meta = { topic: o.topic, target: o.target };
        if (mounted.current) {
          addWords(o.draftText);
          setAgentDraft(meta);
        } else rooms?.actions.appendDraft(roomKey, o.draftText, meta); // the owner left the room: the draft waits in the room that asked
        ui.toast(`${o.displayName} makes this one. Check the message${mounted.current ? "" : " in that room"}, then send.`);
      })
      .catch((e: unknown) => {
        ui.toast(e instanceof Error ? e.message : "Couldn't make that. Try again.");
        // The owner's request comes back; if the owner has typed since, it goes under the owner's new words and never over them.
        if (mounted.current) addWords(before);
        else rooms?.actions.appendDraft(roomKey, before);
      });
    onSent();
  };

  const toggleAside = (on: boolean) => {
    haptics.selection();
    setAside(on);
    asideRef.current = on;
    if (on) {
      // A Make draft's topic and a blind choice belong to messages that reach agents; neither goes into an aside. The saved draft is
      // dropped too: the words in the field are an aside's now, and must not reopen as a message after the owner leaves the room.
      rooms?.actions.setDraft(roomKey, "");
      setAgentDraft(null);
      setBlind(false);
    } else if (textRef.current) {
      // The words the owner wrote stay in the field (never destroyed); they are a normal draft again from here.
      rooms?.actions.setDraft(roomKey, textRef.current);
    }
    AccessibilityInfo.announceForAccessibility?.(on ? ASIDE_COPY.announceOn : ASIDE_COPY.announceOff);
  };

  const doSend = () => {
    if (!send.canSend) return;
    haptics.send();
    if (aside) {
      // The one path an aside takes: `messages.send` with `aside: true` and nothing that reaches an agent (no topic, no ask, no Make).
      actions.send(send.trimmed, { aside: true, ...(replyTo ? { replyTo: replyTo.id } : {}) });
      update("", 0);
      setHeight(LINE);
      onClearReply();
      onSent();
      return;
    }
    if (slash?.kind === "make" && state.supports.make) {
      // A Make asked offline would queue and run Host later; ask again when the connection is back.
      if (state.connection !== "online") return void ui.toast(OFFLINE_TRY_AGAIN);
      return runMake(slash);
    }
    // A send that answers the agent Maker's draft carries its topic, so the made document lands in the right thread.
    const topic = agentDraft && send.trimmed.toLowerCase().includes(`@${agentDraft.target}`) ? agentDraft.topic : undefined;
    setAgentDraft(null);
    const everyone = hasEveryoneMention(send.trimmed);
    const opts = { ...(replyTo ? { replyTo: replyTo.id } : {}), ...(topic ? { topic } : {}), ...(everyone && blind ? { blind: true } : {}) };
    actions.send(send.trimmed, Object.keys(opts).length ? opts : undefined);
    setBlind(false);
    update("", 0);
    setHeight(LINE);
    onClearReply();
    onSent();
  };

  const tasksOn = useTasksEnabled();
  const plusItems = plusMenuItems(state.agents, state.members, { tasks: tasksOn });

  /** Pick, check the limits, then share. The picker only opens after the owner chose it; nothing is read before. */
  const share = async (pick: () => Promise<PickedFile | null>) => {
    if (sharing) return;
    // Offline, a share would queue and finish later, in a room the owner may have left: say so now, before the picker opens.
    if (state.connection !== "online") {
      ui.toast(SHARE_ERRORS.offline);
      return;
    }
    let file: PickedFile | null;
    try {
      file = await pick();
    } catch {
      ui.toast("Couldn't open that. Try again.");
      return;
    }
    if (!file) return;
    const early = precheckPicked(file);
    if (early) {
      ui.toast(early);
      return;
    }
    const abort = new AbortController();
    setSharing({ name: file.name, abort });
    try {
      await actions.shareFile(file, { signal: abort.signal });
      haptics.success();
      ui.toast("Shared in the room");
    } catch (err) {
      ui.toast(err instanceof ShareError ? err.message : SHARE_ERRORS.failed);
    } finally {
      if (mounted.current) setSharing(null);
    }
  };

  const onPlus = (id: string) => {
    if (id.startsWith("make:")) {
      const label = MAKE_RECIPE_LABELS[id.slice(5) as MakeRecipe].toLowerCase();
      const next = `/make ${label}`;
      update(next, next.length);
      input.current?.focus();
    } else if (id === "ask") {
      const next = `@everyone ${text.replace(/^@everyone\s*/, "")}`;
      update(next, next.length);
      input.current?.focus();
    } else if (id === "task") {
      taskNav.newTask();
    } else if (id === "mention") {
      const sep = text && !text.endsWith(" ") ? " " : "";
      const next = `${text}${sep}@`;
      update(next, next.length);
      input.current?.focus();
    } else if (id.startsWith("ping:")) {
      void openPing(id.slice(5) as AgentHandle);
    } else if (id.startsWith("paste:")) {
      void pasteReplyFor(id.slice(6) as AgentHandle);
    } else if (id === "add:photo") {
      void share(pickPhoto);
    } else if (id === "add:file") {
      void share(pickFile);
    } else if (id === "invite") {
      onInvite?.();
    }
  };

  const openPlus = () => {
    haptics.selection();
    plusRef.current?.measureInWindow((x: number, y: number, width: number, h: number) => {
      setMenuOpen(true);
      ui.openMenu({ items: plusItems, onSelect: onPlus, anchor: { x, y, width, height: h }, placement: "above-left", onClose: () => setMenuOpen(false) });
    });
  };

  const maxHeight = LINE * COMPOSER_LINES;
  const maker = state.maker === "host" ? "Host" : PARTICIPANT_DEFAULTS[state.maker].displayName;
  const slashHint =
    slash?.kind === "make"
      ? offlineMake
        ? OFFLINE_TRY_AGAIN
        : state.supports.make
        ? `${slash.recipe ? MAKE_RECIPE_LABELS[slash.recipe] : "A document"}. ${maker} will make it.`
        : `Posts as a request to ${maker}.`
      : slash?.kind === "ask"
        ? "Send with @everyone to ask everyone in this room."
        : null;
  const offline = state.connection !== "online" && text.length > 0 && !offlineMake && !aside;
  // The one strip above the field (6.12): reply, a hint, the offline sentence, or a file being shared; one at a time.
  const strip = replyTo ? "reply" : sharing ? "sharing" : slashHint ? "hint" : offline ? "offline" : null;
  // Inside the box (14.1, 14.2): the Aside label while it is on, else the Ask everyone label with its Blind switch.
  const askNames = !aside && hasEveryoneMention(text) ? askStripNames(state.members) : null;

  return (
    <View style={{ paddingHorizontal: 10, paddingTop: 8 }}>
      {active && candidates.length ? (
        <View style={{ position: "absolute", left: 12, bottom: "100%", marginBottom: 8, width: 280 }}>
          <MentionPicker
            candidates={candidates}
            onPick={(c) => {
              haptics.selection();
              const res = applyMentionCompletion(text, active, c.handle);
              update(res.text, res.caret);
            }}
          />
        </View>
      ) : null}
      {strip ? (
        <View style={{ minHeight: 32, flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 4, paddingBottom: 4 }}>
          {strip === "reply" && replyTo ? (
            <>
              <Txt variant="caption" tone="ink2" numberOfLines={1} style={{ flex: 1 }}>
                {`Replying to ${replyTo.author === "owner" ? "yourself" : PARTICIPANT_DEFAULTS[replyTo.author].displayName}: ${snippet(replyTo.text || "a document", 48)}`}
              </Txt>
              <IconButton icon="x" label="Cancel reply" iconSize={14} box={32} onPress={onClearReply} />
            </>
          ) : null}
          {strip === "hint" ? (
            <Txt variant="caption" tone="ink2">
              {slashHint}
            </Txt>
          ) : null}
          {strip === "offline" ? (
            <>
              <Icon name="offline" size={16} color={t.c.warning} />
              <Txt variant="caption" tone="ink2">
                You're offline. This sends when you're back.
              </Txt>
            </>
          ) : null}
          {strip === "sharing" && sharing ? (
            <>
              <Txt variant="caption" tone="ink2" numberOfLines={1} style={{ flex: 1 }}>
                {`Sharing ${snippet(sharing.name, 40)}…`}
              </Txt>
              <TextButton label="Cancel" accessibilityLabel="Cancel sharing" onPress={() => sharing.abort.abort()} />
            </>
          ) : null}
        </View>
      ) : null}
      <View
        testID={aside ? "composer-aside" : "composer-box"}
        style={{
          minHeight: 44,
          borderRadius: radius.composer,
          // Armed (14.1): hollow, on the ground, with a 1 px ink 2 edge: three cues at once, so no single missed one can cause a wrong send.
          backgroundColor: aside ? t.c.ground : t.c.s1,
          borderWidth: 1,
          borderColor: aside ? t.c.ink2 : focused ? t.c.accentLine : t.c.line2,
          overflow: "hidden",
          // Dark web: a soft lift under the dock (decoration; light mode has the border and no shadow, V7 fix 7).
          ...(Platform.OS === "web" && t.isDark && !aside ? ({ boxShadow: "0 8px 24px rgba(0, 0, 0, 0.25)" } as object) : null),
        }}
      >
        {aside ? (
          <View testID="aside-strip" accessibilityLiveRegion="polite" style={{ minHeight: 32, flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 12, paddingRight: 4, borderBottomWidth: 1, borderBottomColor: t.c.hairline }}>
            <Icon name="lock" size={14} color={t.c.ink2} />
            <Txt variant="caption" weight={600} tone="ink2">
              {ASIDE_COPY.word}
            </Txt>
            <Txt variant="caption" tone="ink3" style={{ flex: 1 }}>
              {asideStripLine({ nameTyped, offline: state.connection !== "online" })}
            </Txt>
            <TextButton testID="aside-turn-off" label={ASIDE_COPY.turnOff} accessibilityLabel="Turn off aside" onPress={() => toggleAside(false)} />
          </View>
        ) : askNames ? (
          <View testID="ask-strip" style={{ minHeight: 32, flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 12, paddingRight: 8, borderBottomWidth: 1, borderBottomColor: t.c.hairline }}>
            <Icon name="users" size={14} color={t.c.ink2} />
            <Txt variant="caption" weight={600} tone="ink2">
              {BLIND_COPY.askEveryone}
            </Txt>
            <Txt variant="caption" tone="ink3" numberOfLines={1} style={{ flex: 1 }}>
              {askNames}
            </Txt>
            <Pressable
              testID="blind-toggle-row"
              accessibilityRole="switch"
              accessibilityLabel={BLIND_COPY.blind}
              accessibilityHint={BLIND_COPY.blindHint}
              accessibilityState={{ checked: blind }}
              onPress={() => {
                haptics.selection();
                setBlind((value) => !value);
              }}
              style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 4 }}
            >
              <Txt variant="caption" weight={600} tone="ink2">
                {BLIND_COPY.blind}
              </Txt>
              <Switch
                testID="blind-switch"
                accessible={false}
                pointerEvents="none"
                value={blind}
                trackColor={{ true: t.c.primary, false: t.c.s3 }}
                thumbColor={t.isDark && blind ? t.c.ground : undefined}
                ios_backgroundColor={t.c.s3}
                style={{ transform: [{ scale: 0.8 }] }}
              />
            </Pressable>
          </View>
        ) : null}
        <View style={{ position: "relative" }}>
        <View style={{ position: "absolute", left: 6, bottom: 7, height: 30, flexDirection: "row", alignItems: "center", gap: 6, zIndex: 1 }}>
        <View ref={plusRef} collapsable={false}>
          <IconButton
            icon="plus"
            label={aside ? ASIDE_COPY.plusOff : "More: make a document, ask everyone, mention, ping, invite"}
            active={menuOpen}
            disabled={aside}
            iconSize={20}
            box={32}
            onPress={openPlus}
          />
        </View>
        {/* The aside toggle (14.1): directly right of plus, at the far end from Send. A mode chip with the lock; on, indigo on an indigo tint. */}
        <PressableScale
          testID="aside-toggle"
          accessibilityRole="switch"
          accessibilityLabel={ASIDE_COPY.toggleLabel}
          accessibilityHint={ASIDE_COPY.toggleHint}
          accessibilityState={{ checked: aside }}
          onPress={() => toggleAside(!aside)}
          minHit={44}
          visualSize={{ width: 36, height: 26 }}
          style={{ width: 36, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: aside ? t.c.accentTint : "transparent", borderWidth: 1, borderColor: aside ? t.c.accentLine : t.c.line2 }}
        >
          <Icon name="lock" size={14} color={aside ? t.c.accent : t.c.ink3} />
        </PressableScale>
        </View>
        <TextInput
          ref={input}
          value={text}
          onChangeText={(v) => {
            // Typing usually happens at the end; onSelectionChange corrects mid-text edits right after.
            const grewAtEnd = caret >= text.length;
            update(v);
            if (grewAtEnd) setCaret(v.length);
          }}
          {...(pendingCaret.current !== null ? { selection: { start: pendingCaret.current, end: pendingCaret.current } } : {})}
          onSelectionChange={(e) => {
            pendingCaret.current = null;
            setCaret(e.nativeEvent.selection.end);
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          multiline
          placeholder={aside ? ASIDE_COPY.placeholder(state.roomName) : `Message ${state.roomName}`}
          placeholderTextColor={t.c.ink3}
          accessibilityLabel={aside ? ASIDE_COPY.field(state.roomName) : "Message the room"}
          selectionColor={t.c.selection}
          cursorColor={t.c.ink1}
          keyboardAppearance={t.isDark ? "dark" : "light"}
          maxFontSizeMultiplier={1.3}
          onContentSizeChange={Platform.OS === "web" ? undefined : (e) => setHeight(Math.min(maxHeight, Math.max(LINE, e.nativeEvent.contentSize.height)))}
          onKeyPress={(e: TextInputKeyPressEvent) => {
            const ne = e.nativeEvent as { key: string; shiftKey?: boolean };
            // Esc turns Aside off when the field has focus and no menu is open (14.1).
            if (Platform.OS === "web" && ne.key === "Escape" && aside && !menuOpen) {
              e.preventDefault();
              toggleAside(false);
              return;
            }
            if (Platform.OS === "web" && ne.key === "Enter" && !ne.shiftKey) {
              e.preventDefault();
              doSend();
            }
          }}
          style={{
            alignSelf: "stretch",
            minHeight: 36,
            ...(Platform.OS === "web" ? ({ fieldSizing: "content" } as object) : { height: Math.max(36, height + 14) }),
            maxHeight: maxHeight + 14,
            paddingTop: 11,
            paddingBottom: 3,
            paddingHorizontal: 14,
            // The tool row sits under the text (two rows); the plus, the chip and Send keep their order before and after the field.
            marginBottom: TOOL_ROW,
            fontFamily: FIELD_TYPE.fontFamily,
            fontSize: FIELD_TYPE.fontSize,
            lineHeight: LINE,
            letterSpacing: FIELD_TYPE.letterSpacing,
            color: t.c.ink1,
            ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {}),
          }}
        />
        {aside ? (
          // A worded button, not an arrow: nothing about it looks like sending to the room (14.1).
          <PressableScale
            testID="send"
            accessibilityLabel={ASIDE_COPY.send}
            accessibilityState={{ disabled: !send.canSend }}
            disabled={!send.canSend}
            onPress={doSend}
            style={{ height: size.send, paddingHorizontal: 12, borderRadius: radius.button, backgroundColor: send.canSend ? t.c.primary : t.c.s2, alignItems: "center", justifyContent: "center", position: "absolute", right: 7, bottom: 7 }}
            minHit={44}
            visualSize={{ height: size.send }}
            dimWhenDisabled={false}
          >
            <Txt variant="labelStrong" color={send.canSend ? t.c.onPrimary : t.c.ink4} numberOfLines={1}>
              {ASIDE_COPY.send}
            </Txt>
          </PressableScale>
        ) : (
          <PressableScale
            testID="send"
            accessibilityLabel="Send"
            accessibilityState={{ disabled: !send.canSend }}
            disabled={!send.canSend}
            onPress={doSend}
            style={{ width: size.send, height: size.send, borderRadius: size.send / 2, backgroundColor: send.canSend ? t.c.primary : t.c.s2, alignItems: "center", justifyContent: "center", position: "absolute", right: 7, bottom: 7 }}
            minHit={44}
            visualSize={{ width: size.send, height: size.send }}
            dimWhenDisabled={false}
          >
            <Icon name="arrow-up" size={17} color={send.canSend ? t.c.onPrimary : t.c.ink4} />
          </PressableScale>
        )}
        </View>
      </View>
    </View>
  );
});
