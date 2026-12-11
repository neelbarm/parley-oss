// Ownership: Messages in the room (v7 Graphite+). An agent's message is a flat row: a 22 px
// tinted square avatar, its name, the time, then text straight on the ground at the text column (avatar 22 + gap 10 = 32 from the
// gutter); cards hang at the same indent, 10 under the text. Yours is the only filled message: `#17181C`, radius 12, no border, the
// neutral "Y" tile and "You" in its header, its text on the same column as the agents'. No bubbles, no glass, no tinted rows.
// Files, code and cards are cards under the text, never inside it. Long speech clamps at 14 lines behind "Show all". Unsent
// messages go to 60% with one caption line; the floor is the header alone with a pulsing dot. VoiceOver reads a group as one element.
import { prepareProse } from "../../lib/prepareProse";
import {
  buildSlipQuote,
  clampSlipText,
  PARTICIPANT_DEFAULTS,
  REACTION_LABELS,
  slipDeliveryState,
  slipDeliveryView,
  splitMarkdownSegments,
  COPY,
  type AgentHandle,
  type OutboxItem,
  type ParticipantHandle,
  type ReactionGlyph,
} from "@parley/core";
import * as Clipboard from "expo-clipboard";
import { memo, useMemo, useRef, useState, type ComponentRef, type ReactElement, type ReactNode } from "react";
import { Platform, Pressable, useWindowDimensions, View, type ViewStyle } from "react-native";
import type { FeedMessage, LiveRow } from "../../data/types";
import { shallowEqual, useRoom, useRoomActions, useRoomSelector } from "../../data/RoomContext";
import { formatShortTime } from "../../lib/format";
import { haptics } from "../../lib/haptics";
import { stripMarkdownForPreview } from "../../lib/stripMarkdown";
import { openPing } from "../../lib/ping";
import { useLinkOpener } from "../../lib/useLinkOpener";
import { useLiveEnabled } from "../../data/live/LiveContext";
import { buildMessageMenu, codeOf, HIDE_CONFIRM, MAKE_FROM_THIS_LABEL, pressLine } from "../../room/messageMenu";
import { capsulesOf, ownGlyphs, PICKER_GLYPHS } from "../../room/reactions";
import { ASIDE_COPY } from "../../room/asideWords";
import { answerNoteOf } from "../../room/blindView";
import { BLIND_COPY } from "../../room/blindWords";
import { quoteLabelForCard } from "../../room/questions";
import { useFlash, useThreadNav } from "../../room/threadNav";
import { canWithdraw, WITHDRAW_CONFIRM } from "../../room/withdraw";
import { groupHeadLabel, groupLabel, shownTextOf, type SlipGroupItem, type SlipRow } from "../../room/timeline";
import { Icon, type AnyIconName } from "../icons/Icon";
import { HitArea, slopFor } from "../ui/HitArea";
import { useCanHover, useTheme } from "../../theme/ThemeProvider";
import { hueFor, radius, size, space } from "../../theme/theme";
import { CodeBlock } from "../markdown/CodeBlock";
import { hideOpenMarkers } from "../markdown/hideOpenMarkers";
import { OwnerInline } from "../markdown/InlineText";
import { ProseMarkdown } from "../markdown/ProseMarkdown";
import { StreamingText } from "../markdown/StreamingText";
import { TextButton } from "../ui/Buttons";
import { Avatar } from "../ui/Avatar";
import { Enter } from "../ui/Enter";
import { Txt } from "../ui/Txt";
import { elev, useUi } from "../ui/UiProvider";
import { ArtifactCard } from "./ArtifactCard";
import { TaskRoomCard } from "./TaskRoomCard";
import { useTasksEnabled } from "../../data/tasks/TasksContext";
import { useTaskNav } from "../../room/taskNav";
import { QuestionCard } from "./QuestionCard";
import { ReactionCapsules } from "./Reactions";
import { PICKER_CELL, ReactionPickerCapsule } from "./ReactionPicker";

export type MessageHandlers = { onReply: (m: FeedMessage) => void; onMake?: (m: FeedMessage) => void };

/** Your message is at 60% while sending (6.1, from core's `slipDeliveryView`). */
export const OUTBOX_OPACITY = { sending: slipDeliveryView("sending").fillOpacity } as const;

const isWeb = Platform.OS === "web";

/** A message on a phone: no iOS callout, no text selection before the long-press (the menu carries Copy). */
const NO_CALLOUT = { WebkitTouchCallout: "none", userSelect: "none" } as unknown as ViewStyle;

/** One time per group on the header, in the system's clock style ("9:14 AM", "09:14"). */
export function groupTime(ts: number): string {
  return formatShortTime(ts);
}

/** Roughly how many characters of `body` fit on one line of this width (for the 14-line clamp). */
function charsPerLine(width: number, scale: number): number {
  return Math.max(12, Math.floor(width / (15 * 0.5 * Math.max(1, scale))));
}

// ---------------------------------------------------------------- words

/** The quoted message as a quote (6.8, polish): a 2 px rule in the speaker's colour (a strong hairline inside your bubble), the name in `caption` ink 3, then two lines of ink 2. No filled box. */
function quoteOf(messages: readonly FeedMessage[], asks: Parameters<typeof shownTextOf>[1], replyTo: string): { id: string; author: ParticipantHandle; name: string; text: string; aside: boolean } | null {
  const target = messages.find((m) => m.id === replyTo || String(m.seq) === replyTo);
  if (!target) return null;
  const card = target.question;
  // One line of their words, plain: the inset never shows markdown markers.
  const words = card ? card.text : stripMarkdownForPreview(shownTextOf(target, asks)) || "a document";
  const q = buildSlipQuote({ ...target, text: words });
  const name = card ? quoteLabelForCard(card) : q.author === "owner" ? COPY.slips.youName : PARTICIPANT_DEFAULTS[q.author].displayName;
  return { id: target.id, author: q.author, name, text: q.text, aside: target.aside === true };
}

function QuoteInset({ replyTo, ownerBubble }: { replyTo: string; ownerBubble: boolean }) {
  const t = useTheme();
  const q = useRoomSelector((v) => quoteOf(v.state.messages, v.state.asks, replyTo), shallowEqual);
  const nav = useThreadNav();
  if (!q) return null;
  const target = q;
  if (q.aside) {
    // A quote of an aside is drawn for the owner only (14.1): a line edge, the lock and one fixed sentence, then two clamped lines of the aside.
    return (
      <Pressable
        testID="slip-quote"
        accessibilityRole="button"
        accessibilityLabel={`Quoted: ${ASIDE_COPY.quoteLabel} ${q.text}`}
        accessibilityHint="Goes to the original"
        onPress={() => nav.scrollToMessage(target.id)}
        style={{ borderWidth: 1, borderColor: t.c.line2, borderRadius: radius.chip, paddingHorizontal: 10, paddingVertical: 6, marginBottom: 8, alignSelf: "stretch" }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 2 }}>
          <Icon name="lock" size={14} color={t.c.ink3} />
          <Txt variant="caption" tone="ink3" style={{ flex: 1 }}>
            {ASIDE_COPY.quoteLabel}
          </Txt>
        </View>
        <Txt variant="callout" tone="ink2" numberOfLines={2}>
          {q.text}
        </Txt>
      </Pressable>
    );
  }
  return (
    <Pressable
      testID="slip-quote"
      accessibilityRole="button"
      accessibilityLabel={`Quoted: ${q.name}. ${q.text}`}
      accessibilityHint="Goes to the original"
      onPress={() => nav.scrollToMessage(target.id)}
      style={{ borderLeftWidth: 2, borderLeftColor: ownerBubble ? t.c.line2 : hueFor(t, q.author), paddingLeft: 10, paddingVertical: 2, marginBottom: 8, alignSelf: "stretch" }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 2 }}>
        {/* In your own bubble the speaker's dot is replaced by the name alone: no colour inside your bubble. */}
                <Txt variant="caption" tone="ink3">
          {q.name}
        </Txt>
      </View>
      <Txt variant="callout" tone="ink2" numberOfLines={2}>
        {q.text}
      </Txt>
    </Pressable>
  );
}

type WordsProps = { text: string; owner: boolean; maxWidth: number; scale: number };

/** The words of one message, clamped at 14 lines (core `clampSlipText`), agents as safe markdown, yours as plain text. */
function SlipWords({ text, owner, maxWidth, scale }: WordsProps) {
  const open = useLinkOpener();
  const [expanded, setExpanded] = useState(false);
  const clamp = useMemo(() => clampSlipText(text, "iphone", charsPerLine(maxWidth, scale)), [text, maxWidth, scale]);
  // A clamp can cut inside `**bold**`: the open marker is hidden rather than drawn.
  const visible = expanded || !clamp.clamped ? text : `${hideOpenMarkers(clamp.visibleText).replace(/[\s.,;:]+$/, "")}…`;
  return (
    <>
      {owner ? (
        <Txt variant="body" tone="ink1">
          <OwnerInline text={visible} onLink={open} />
        </Txt>
      ) : (
        <ProseMarkdown markdown={prepareProse(visible)} onLink={open} />
      )}
      {clamp.clamped ? (
        <View style={{ alignSelf: "flex-start", minHeight: size.hit, justifyContent: "center", marginTop: -8, marginBottom: -12 }}>
          <TextButton
            testID="slip-show-all"
            quiet
            label={expanded ? COPY.slips.showLess : COPY.slips.showAll}
            onPress={() => {
              haptics.selection();
              setExpanded((v) => !v);
            }}
          />
        </View>
      ) : null}
    </>
  );
}

/** Widths every message in the thread shares: your text's width inside the filled row (the gutters, the text column's indent, and the
 * row's 10 px left and 12 px right insets) and the agents' column. */
export function useThreadWidths(): { own: number; column: number; scale: number } {
  const { width, fontScale } = useWindowDimensions();
  return useMemo(() => ({ own: Math.min(space.ownMax, width - space.gutter * 2 - space.textIndent - 22), column: width - space.gutter * 2 - space.textIndent, scale: fontScale || 1 }), [width, fontScale]);
}

/** v7 fix round: the filled row sits inside the gutters (its edges on the avatar column and the cards' right edge); its own 10 px inset. */
const OWN_PAD = 10;

/** Your message: a `#17181C` fill, radius 12, no border, the full column wide; its text on the agents' text column. */
export function OwnBubble({ children, opacity, flash, testID, head }: { children: ReactNode; opacity?: number; flash?: boolean; testID?: string; /** The group's first message carries the "Y" tile, "You" and the time. */ head?: { time: string | null } | null }) {
  const t = useTheme();
  return (
    <View
      testID={testID ?? "slip"}
      style={{
        alignSelf: "stretch",
        backgroundColor: flash ? t.c.selected : t.c.own,
        borderRadius: radius.bubble,
        paddingTop: head ? 8 : 9,
        paddingBottom: 10,
        paddingLeft: OWN_PAD + space.textIndent,
        paddingRight: 12,
        ...(opacity !== undefined && opacity !== 1 ? { opacity } : null),
      }}
    >
      {head ? (
        <View {...(isWeb ? { "aria-hidden": true as const } : null)} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ flexDirection: "row", alignItems: "center", gap: 10, height: 22, marginLeft: -space.textIndent, marginBottom: space.headerToText }}>
          <Avatar handle="owner" />
          <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
            <Txt variant="labelStrong" style={{ fontSize: 14, lineHeight: 20 }}>
              {COPY.slips.youName}
            </Txt>
            {head.time ? (
              <Txt variant="caption" tone="ink4" tabularNums style={{ fontSize: 11.5 }}>
                {head.time}
              </Txt>
            ) : null}
          </View>
        </View>
      ) : null}
      {children}
    </View>
  );
}

/**
 * A sent aside (14.1): hollow (no fill), a 1 px line edge, small even corners (8, against the bubble's 16), the lock and the word "Aside" as its
 * first line, then the owner's words in body ink 1. Under it, where a read receipt would be, the fixed line. No status colour: it differs by shape and words.
 */
export function AsideNote({ children, opacity, flash, testID }: { children: ReactNode; opacity?: number; flash?: boolean; testID?: string }) {
  const t = useTheme();
  return (
    <View testID={testID ?? "aside-note"} style={{ alignSelf: "flex-end", maxWidth: space.ownMax, ...(opacity !== undefined && opacity !== 1 ? { opacity } : null) }}>
      <View
        testID="aside-box"
        style={{
          alignSelf: "flex-end",
          borderWidth: 1,
          borderColor: flash ? t.c.ink3 : t.c.line2,
          borderRadius: radius.small,
          paddingVertical: 8,
          paddingHorizontal: 12,
          gap: 2,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Icon name="lock" size={14} color={t.c.ink2} />
          <Txt variant="caption" weight={600} tone="ink2">
            {ASIDE_COPY.word}
          </Txt>
        </View>
        {children}
      </View>
      <Txt variant="caption" tone="ink3" align="right" style={{ marginTop: 6 }}>
        {ASIDE_COPY.notSent}
      </Txt>
    </View>
  );
}

// ---------------------------------------------------------------- long-press menu and the web React button

/**
 * Long-press (350 ms) opens the press layer (9.5): the thread dims, the message stays at full strength, one line says who and
 * when, and one menu holds the five glyphs over Copy, Reply, Make and Hide (Withdraw while nobody has read your message). On the
 * web a hover or focus also shows the hover bar, whose React button swaps for the picker overlay. The group head carries the same glyphs as VoiceOver custom actions.
 */
/** The cell the arrow keys reach from `index` (the bar is one tab stop): one step, stopping at the ends; Home and End jump. */
export function nextHoverCell(index: number, key: string, count: number): number | null {
  if (key === "ArrowRight") return Math.min(count - 1, index + 1);
  if (key === "ArrowLeft") return Math.max(0, index - 1);
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}

type HoverCellProps = {
  testID: string;
  icon: AnyIconName;
  label: string;
  onPress: () => void;
  onHover: (on: boolean) => void;
  onFocusChange: (on: boolean) => void;
  /** The bar's one tab stop (More). The others take focus from the arrow keys only. */
  stop: boolean;
  cellRef: (node: unknown) => void;
  onArrow: (key: string) => boolean;
};

/** One cell of the web hover bar (9.5): a 26 px icon button with a 16 px icon, `state.hover` while hovered. */
function HoverCell({ testID, icon, label, onPress, onHover, onFocusChange, stop, cellRef, onArrow }: HoverCellProps) {
  const t = useTheme();
  const [over, setOver] = useState(false);
  return (
    <Pressable
      ref={cellRef as never}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      focusable={stop}
      {...({
        onKeyDown: (e: { key: string; preventDefault?: () => void }) => {
          if (onArrow(e.key)) e.preventDefault?.();
        },
      } as object)}
      onHoverIn={() => {
        setOver(true);
        onHover(true);
      }}
      onHoverOut={() => {
        setOver(false);
        onHover(false);
      }}
      onFocus={() => onFocusChange(true)}
      onBlur={() => onFocusChange(false)}
      style={{ width: 26, height: 26, borderRadius: radius.small, alignItems: "center", justifyContent: "center", backgroundColor: over ? t.c.hover : "transparent" }}
    >
      <Icon name={icon} size={16} color={over ? t.c.ink1 : t.c.ink2} />
      <HitArea slop={slopFor(44, null, 26)} />
    </Pressable>
  );
}

function WithMenu({ message, onReply, onMake, children, side }: { message: FeedMessage; onReply: (m: FeedMessage) => void; onMake?: ((m: FeedMessage) => void) | undefined; children: ReactNode; side: "left" | "right" }) {
  const t = useTheme();
  // Primitives only: the agents list and cursors are rebuilt on every streamed chunk.
  const actions = useRoomActions();
  const mode = useRoomSelector((v) => v.state.agents.find((a) => a.handle === message.author)?.mode ?? null);
  const withdrawable = useRoomSelector((v) => canWithdraw(message, v.state.cursors));
  const ui = useUi();
  const ref = useRef<ComponentRef<typeof View>>(null);
  const reactRef = useRef<ComponentRef<typeof View>>(null);
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [picking, setPicking] = useState(false);
  const tasksOn = useTasksEnabled();
  const taskNav = useTaskNav();
  const liveOn = useLiveEnabled();
  const { items } = buildMessageMenu(message, mode, withdrawable, Boolean(onMake), tasksOn, liveOn);

  const hide = () => {
    void ui.confirm(withdrawable ? WITHDRAW_CONFIRM : HIDE_CONFIRM).then(async (ok) => {
      if (!ok) return;
      try {
        await actions.hideMessage(message.id);
        ui.toast(withdrawable ? "Withdrawn" : "Hidden from this room");
      } catch (err) {
        ui.toast(err instanceof Error ? err.message : "Couldn't hide that message. Try again.");
      }
    });
  };
  const onSelect = (id: string) => {
    if (id === "copy") {
      void Clipboard.setStringAsync(message.text);
      ui.toast("Copied");
    } else if (id === "copy-code") {
      void Clipboard.setStringAsync(codeOf(message.text) ?? "");
      ui.toast("Code copied");
    } else if (id === "reply") onReply(message);
    else if (id === "make") onMake?.(message);
    else if (id === "task") taskNav.newTask(message.id);
    else if (id === "map") taskNav.newMap?.(message.id);
    else if (id === "ping") void openPing(message.author as AgentHandle);
    else if (id === "hide") hide();
  };
  const pick = (g: ReactionGlyph) => {
    haptics.selection();
    actions.react(message.id, g);
  };
  const openPress = () => {
    haptics.selection();
    ref.current?.measureInWindow((x, y, width, height) =>
      ui.openPress({ anchor: { x, y, width, height }, side, line: pressLine(message), lifted: children, active: ownGlyphs(message), onPick: pick, items, onSelect, ...(message.aside ? { noGlyphs: true } : {}) }),
    );
  };
  const openPicker = () => {
    setPicking(true);
    reactRef.current?.measureInWindow((x, y, width, height) =>
      ui.openPopover({
        anchor: { x, y, width, height },
        bare: true,
        replace: true,
        width: PICKER_CELL.width * PICKER_GLYPHS.length + 8,
        label: "React",
        content: (
          <ReactionPickerCapsule
            glyphs={PICKER_GLYPHS}
            active={ownGlyphs(message)}
            onPick={(g) => {
              ui.closePopover();
              setPicking(false);
              pick(g);
            }}
          />
        ),
        onClose: () => setPicking(false),
      }),
    );
  };
  const web = Platform.OS === "web";
  // The hover bar is for a pointer that can hover; a phone gets the long-press menu (it carries the same five actions) and no
  // hidden cells that would take a tap (design review must 1).
  const canHover = useCanHover();
  const bar = web && canHover;
  const cells = useRef<(unknown)[]>([]);
  const showReact = bar && (hover || focus || picking);
  // Right-click opens the same menu as a long-press (web).
  const contextMenu = web
    ? {
        onContextMenu: (e: { preventDefault?: () => void }) => {
          e.preventDefault?.();
          openPress();
        },
      }
    : null;
  return (
    // Your message fills the column (v7); an aside keeps its own shape on the right.
    <View style={{ alignSelf: side === "right" ? (message.aside ? "flex-end" : "stretch") : "flex-start", maxWidth: "100%" }}>
      {bar && hover && side === "left" ? <View pointerEvents="none" style={{ position: "absolute", top: -8, bottom: -8, left: -12, right: -12, borderRadius: radius.small, backgroundColor: t.c.hover }} /> : null}
      <Pressable
        ref={ref}
        onLongPress={openPress}
        delayLongPress={350}
        onHoverIn={() => setHover(true)}
        onHoverOut={() => setHover(false)}
        // The group's one element carries the words; the slip itself is not a separate tab stop on the web.
        {...(web ? { focusable: false } : null)}
        // A phone: no iOS callout or selection before the 350 ms long-press (risk 15). A mouse keeps selectable text.
        {...(web && !canHover ? { style: NO_CALLOUT } : null)}
        accessibilityHint="Long-press for actions"
        accessibilityActions={[{ name: "longpress", label: "Actions" }]}
        onAccessibilityAction={openPress}
        {...contextMenu}
      >
        {children}
      </Pressable>
      {bar ? (
        <View
          ref={reactRef}
          testID="hover-bar"
          pointerEvents={showReact ? "auto" : "box-none"}
          // The hover bar (9.5): surface overlay, `elevation.overlay`, radius 8, padding 2, 26 px icon buttons with 16 px icons, at the
          // row's top right (your own: top left), overlapping its top edge by 20. Names are the accessible labels.
          style={{ position: "absolute", top: -20, ...(side === "right" ? { left: -4 } : { right: -4 }), opacity: showReact ? 1 : 0 }}
        >
          <View style={{ backgroundColor: t.c.overlay, borderRadius: radius.small, padding: 2, flexDirection: "row", alignItems: "center", gap: 2, ...elev(t.c.elev.overlay, t.c.line2) }}>
            {[
              { id: "copy", icon: "copy" as const, label: "Copy", run: () => onSelect("copy") },
              { id: "reply", icon: "reply" as const, label: "Reply", run: () => onSelect("reply") },
              ...(message.aside ? [] : [{ id: "react", icon: "react" as const, label: "React", run: openPicker }]),
              ...(onMake && !message.aside ? [{ id: "make", icon: "make" as const, label: MAKE_FROM_THIS_LABEL, run: () => onSelect("make") }] : []),
              { id: "more", icon: "more" as const, label: "More actions", run: openPress },
            ].map((cell, i, all) => (
              <HoverCell
                key={cell.id}
                testID={cell.id === "react" ? "react-button" : cell.id === "more" ? "more-button" : `hover-${cell.id}`}
                icon={cell.icon}
                label={cell.label}
                onPress={cell.run}
                onHover={setHover}
                onFocusChange={setFocus}
                stop={cell.id === "more"}
                cellRef={(node) => {
                  cells.current[i] = node;
                }}
                onArrow={(key) => {
                  const to = nextHoverCell(i, key, all.length);
                  if (to === null) return false;
                  (cells.current[to] as { focus?: () => void } | undefined)?.focus?.();
                  return true;
                }}
              />
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------- header

/** The header: the 22 px avatar, 10 apart, the name 14/600 ink 1, the time 11.5 in ink 4; 22 px high. "Has the floor" breathes the tile. */
export function NameLine({ handle, note, time, shape = "solid" }: { handle: ParticipantHandle; note: string | null; time: string | null; shape?: "solid" | "pulse" }) {
  const meta = [note, time].filter(Boolean).join(", ");
  return (
    <View testID="name-line" style={{ flexDirection: "row", alignItems: "center", gap: 10, height: 22 }}>
      <Avatar handle={handle} pulse={shape === "pulse"} />
      <Txt variant="labelStrong" style={{ fontSize: 14, lineHeight: 20, marginRight: -3 }}>
        {PARTICIPANT_DEFAULTS[handle].displayName}
      </Txt>
      {meta ? (
        <Txt variant="caption" tone="ink4" tabularNums numberOfLines={1} style={{ flexShrink: 1, fontSize: 11.5 }}>
          {meta}
        </Txt>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------- a group

/** A text run, a card under it, or the row's reactions (which carry their own 8). */
type Piece = { kind: "slip" | "sheet" | "extra"; key: string; el: ReactElement };

function piecesFor(row: SlipRow, side: "left" | "right", ctx: { widths: { own: number; column: number; scale: number }; onReply: (m: FeedMessage) => void; onMake?: ((m: FeedMessage) => void) | undefined; /** Your group's first message: its header. */ ownHead?: { time: string | null } | null }): Piece[] {
  const { message } = row;
  const owner = message.author === "owner";
  const out: Piece[] = [];
  const indent = owner ? 0 : space.textIndent;
  if (owner && message.aside) {
    // An aside is its own kind of row, never a bubble: the hollow note (14.1). Reply is the only thing it can quote.
    out.push({
      kind: "slip",
      key: `${row.key}:aside`,
      el: (
        <WithMenu message={message} onReply={ctx.onReply} side={side}>
          <AsideBody messageId={message.id}>
            {message.replyTo ? <QuoteInset replyTo={message.replyTo} ownerBubble /> : null}
            <SlipWords text={row.shownText.trim()} owner maxWidth={ctx.widths.own} scale={ctx.widths.scale} />
          </AsideBody>
        </WithMenu>
      ),
    });
    return out;
  }
  if (row.slip.hasSlip) {
    // Code is a card (6.7): it attaches under the words, so a message splits into runs.
    const segments = owner ? [{ type: "prose" as const, text: row.shownText }] : splitMarkdownSegments(row.shownText);
    const proseIdx = segments.map((s, i) => (s.type === "prose" && s.text.trim() ? i : -1)).filter((i) => i >= 0);
    segments.forEach((s, i) => {
      if (s.type === "code") {
        out.push({
          kind: "sheet",
          key: `${row.key}:code:${i}`,
          el: (
            <View style={{ alignSelf: "stretch", marginLeft: indent }}>
              <CodeBlock code={s.code} info={s.info} closed={s.closed} />
            </View>
          ),
        });
        return;
      }
      if (!s.text.trim()) return;
      const first = i === proseIdx[0];
      out.push({
        kind: "slip",
        key: `${row.key}:p:${i}`,
        el: (
          <WithMenu message={message} onReply={ctx.onReply} onMake={ctx.onMake} side={side}>
            <MessageBody messageId={message.id} owner={owner} head={first ? (ctx.ownHead ?? null) : null}>
              {first && message.replyTo ? <QuoteInset replyTo={message.replyTo} ownerBubble={owner} /> : null}
              <SlipWords text={s.text.trim()} owner={owner} maxWidth={owner ? ctx.widths.own : ctx.widths.column} scale={ctx.widths.scale} />
            </MessageBody>
          </WithMenu>
        ),
      });
    });
  }
  // A question card is a card of its own, drawn from `question`; the message's text is only the plain line old clients read.
  if (message.question) {
    out.push({
      kind: "sheet",
      key: `${row.key}:question`,
      el: (
        <View style={{ alignSelf: "stretch", marginLeft: indent }}>
          <QuestionCard messageId={message.id} question={message.question} />
        </View>
      ),
    });
  }
  if (message.topic === "task" && message.author === "owner") {
    out.push({
      kind: "sheet",
      key: `${row.key}:task`,
      el: (
        <View style={{ alignSelf: "stretch", marginLeft: indent }}>
          <TaskRoomCard messageId={message.id} fallback={message.text} />
        </View>
      ),
    });
  }
  if (message.artifactId) {
    out.push({
      kind: "sheet",
      key: `${row.key}:card`,
      el: (
        <View style={{ alignSelf: "stretch", marginLeft: indent }}>
          <ArtifactCard artifactId={message.artifactId} />
        </View>
      ),
    });
  }
  if (!owner && message.askId) {
    // An answer to a blind ask: sealed from the other agents until the ask closes, then numbered in arrival order (14.2). Under the words, as
    // a piece of its own, so the basis button stays an element VoiceOver can reach (the head of a group is one element on iPhone).
    out.push({ kind: "sheet", key: `${row.key}:answer-note`, el: <AnswerNote message={message} /> });
  }
  return out;
}

/** An agent's words sit straight on the ground (indented 15); yours are the bubble. A tapped quote washes the row with `state.selected`. */
function MessageBody({ messageId, owner, head, children }: { messageId: string; owner: boolean; head?: { time: string | null } | null; children: ReactNode }) {
  const t = useTheme();
  const flashing = useFlash(messageId);
  if (owner) return <OwnBubble flash={flashing} head={head}>{children}</OwnBubble>;
  return (
    <View testID="slip" style={{ marginLeft: space.textIndent, borderRadius: radius.small, backgroundColor: flashing ? t.c.selected : "transparent" }}>
      {children}
    </View>
  );
}

function AnswerNote({ message }: { message: FeedMessage }) {
  const t = useTheme();
  const { state, actions } = useRoom();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ask = state.asks.find((a) => a.id === message.askId);
  const note = ask ? answerNoteOf(ask, message.id, message.sealed === true) : null;
  if (!ask || !note) return null;
  const closed = ask.closedAt != null;
  const isBasis = ask.primaryAnswerId === message.id;
  const set = async (to: string | null) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await actions.setBasis(ask.id, to);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't do that. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={{ marginLeft: space.textIndent, gap: 4, marginBottom: 4 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }} accessible accessibilityLabel={note.spoken}>
        <Icon name={note.kind === "sealed" ? "lock" : isBasis ? "check" : "quote"} size={13} color={t.c.ink2} />
        <Txt variant="caption" tone="ink2" tabularNums>
          {note.text}
        </Txt>
        {isBasis ? (
          <Txt variant="caption" tone="ink1" weight={600}>
            {BLIND_COPY.basisBadge}
          </Txt>
        ) : null}
      </View>
      {isBasis ? (
        <Txt variant="caption" tone="ink3">
          {BLIND_COPY.basisNote}
        </Txt>
      ) : null}
      {closed ? (
        <View style={{ alignSelf: "flex-start" }}>
          <TextButton quiet label={isBasis ? BLIND_COPY.basisClear : BLIND_COPY.basisMark} disabled={busy} onPress={() => void set(isBasis ? null : message.id)} />
        </View>
      ) : null}
      {error ? (
        <Txt variant="caption" tone="ink2" accessibilityRole="alert">
          {error}
        </Txt>
      ) : null}
    </View>
  );
}

function AsideBody({ messageId, children }: { messageId: string; children: ReactNode }) {
  const flashing = useFlash(messageId);
  return <AsideNote flash={flashing}>{children}</AsideNote>;
}

type GroupProps = { group: SlipGroupItem; animateIn: boolean; handlers: MessageHandlers };

/**
 * One speaker group. The header and first message form one accessibility element whose label is the whole group
 * ("Instinct, 9:14. Fly Tuesday…"); later messages are hidden from assistive tech (their words are in that label), and
 * attached cards stay their own elements, next in order.
 */
export const SlipGroupView = memo(function SlipGroupView({ group, animateIn, handlers }: GroupProps) {
  const actions = useRoomActions();
  const ui = useUi();
  const widths = useThreadWidths();
  const side = group.isOwner ? "right" : "left";
  const time = groupTime(group.time);
  const label = groupLabel(group, time);
  const last = group.rows[group.rows.length - 1]!.message;

  const pieces: { piece: Piece; row: SlipRow }[] = [];
  for (const [ri, row] of group.rows.entries()) {
    // Your group's first message carries the "Y" tile, "You" and the time (an agent's group has its name line above instead).
    const ownHead = group.isOwner && ri === 0 && !group.continues ? { time } : null;
    for (const piece of piecesFor(row, side, { widths, onReply: handlers.onReply, onMake: handlers.onMake, ownHead })) pieces.push({ piece, row });
    // Reactions hang under the message they react to, not after the whole group.
    if (capsulesOf(row.message).length) {
      pieces.push({ row, piece: { kind: "extra", key: `${row.key}:re`, el: <ReactionCapsules message={row.message} side={side} /> } });
    }
  }
  const firstSlip = pieces.findIndex((p) => p.piece.kind === "slip");
  // The labelled element: header + first message (or the header alone when the group is only cards).
  const headEnd = firstSlip === -1 ? 0 : firstSlip;

  const gapBefore = (i: number): number => {
    if (i === 0) return group.showNameLine ? space.headerToText : 0;
    const prev = pieces[i - 1]!.piece;
    const cur = pieces[i]!.piece;
    if (cur.kind === "extra") return 0;
    return cur.kind !== "slip" || prev.kind !== "slip" ? (group.isOwner ? space.groupGap : space.textToCard) : space.groupGap;
  };

  const web = Platform.OS === "web";
  // On the web the group is a labelled region ("Instinct, 9:14") whose messages are read in order, so links and "Show all"
  // stay reachable (a hidden subtree with focusable children is unreachable to VoiceOver in Safari). On iPhone the head is
  // one element whose label is the whole group, with the copy, reply and glyph actions on it.
  const webHead = { role: "group" as const, "aria-label": groupHeadLabel(group, time) };
  const a11yHead = {
    accessible: true,
    accessibilityLabel: label,
    // The five glyphs are custom actions too, so the long-press is never required.
    accessibilityActions: [
      { name: "copy", label: "Copy" },
      { name: "reply", label: "Reply" },
      // An aside takes no reaction: nobody else sees it, and the glyphs are for the room.
      ...(last.aside ? [] : PICKER_GLYPHS.map((g) => ({ name: `react:${g}`, label: `React: ${REACTION_LABELS[g]}` }))),
    ],
    onAccessibilityAction: (e: { nativeEvent: { actionName: string } }) => {
      const name = e.nativeEvent.actionName;
      if (name.startsWith("react:")) actions.react(last.id, name.slice(6) as ReactionGlyph);
      else if (e.nativeEvent.actionName === "copy") {
        void Clipboard.setStringAsync(last.text);
        ui.toast("Copied");
      } else if (e.nativeEvent.actionName === "reply") handlers.onReply(last);
    },
  };
  const hidden = { accessibilityElementsHidden: true, importantForAccessibility: "no-hide-descendants" as const };

  const headPieces = firstSlip === -1 ? [] : pieces.slice(0, headEnd + 1);
  const tailPieces = firstSlip === -1 ? pieces : pieces.slice(headEnd + 1);
  const renderPiece = (p: { piece: Piece; row: SlipRow }, i: number) => {
    const speech = p.piece.kind === "slip";
    // iPhone: messages after the head are read through the head's label; cards are elements of their own.
    const hide = !web && speech && i > headEnd;
    return (
      <View key={p.piece.key} style={{ marginTop: gapBefore(i), alignItems: side === "right" ? "flex-end" : "stretch" }} {...(hide ? hidden : null)}>
        {p.piece.el}
      </View>
    );
  };

  return (
    <Enter kind="rise" animate={animateIn} accessibilityLiveRegion={animateIn ? "polite" : "none"} style={{ marginTop: group.continues ? space.textToCard : space.messageGap, alignItems: side === "right" ? "flex-end" : "stretch" }} testID={`group-${group.author}`}>
      {/* A piece with no header and no words (cards that continue a group) has nothing to read but its cards. */}
      {group.showNameLine || headPieces.length ? (
        <View {...(web ? webHead : a11yHead)} testID="slip-group-head" style={{ alignSelf: "stretch", alignItems: side === "right" ? "flex-end" : "stretch" }}>
          {/* The header is in the region's label on the web; nothing interactive is ever hidden. */}
          {group.showNameLine ? (
            <View {...(web ? { "aria-hidden": true as const } : null)} style={{ alignSelf: "stretch" }}>
              <NameLine handle={group.author} note={group.provenance} time={time} />
            </View>
          ) : null}
          {headPieces.map((p, i) => renderPiece(p, i))}
        </View>
      ) : null}
      {tailPieces.map((p, i) => renderPiece(p, i + headPieces.length))}
    </Enter>
  );
});

// ---------------------------------------------------------------- single-message entry points (tests, previews)

function singleGroup(message: FeedMessage, shownText: string): SlipGroupItem {
  const isOwner = message.author === "owner";
  const hasSlip = shownText.trim().length > 0;
  return {
    kind: "group",
    key: `group:${message.id}`,
    groupKey: `group:${message.id}`,
    author: message.author,
    isOwner,
    showNameLine: !isOwner,
    time: message.createdAt,
    provenance: message.via === "paste" ? "pasted by you" : null,
    continues: false,
    rows: [{ key: message.id, message, shownText, slip: { key: message.id, message, hasSlip, role: hasSlip ? "single" : null, corners: null, tightGap: false } as SlipRow["slip"] }],
  };
}

type SingleProps = { message: FeedMessage; group?: unknown; animateIn: boolean; handlers: MessageHandlers };

/** One of your messages as a one-message group. */
export function OwnerMessage({ message, animateIn, handlers }: SingleProps) {
  const { state } = useRoom();
  return <SlipGroupView group={singleGroup(message, shownTextOf(message, state.asks))} animateIn={animateIn} handlers={handlers} />;
}

/** One agent message as a one-message group (the thread itself renders `SlipGroupView` from the timeline). */
export function AgentMessage({ message, live, animateIn, handlers }: SingleProps & { live?: LiveRow | null }) {
  if (live) return <LiveSlip row={live} animateIn={animateIn} />;
  return <SlipGroupView group={singleGroup(message, message.text)} animateIn={animateIn} handlers={handlers} />;
}

// ---------------------------------------------------------------- your unsent messages

/** What VoiceOver says for an unsent message, since sending / queued is otherwise only a look. */
export function outboxLabel(text: string, failed: boolean, held: boolean, aside = false): string {
  return `${aside ? "Your aside" : "You"}, ${held ? (failed ? "not sent" : "queued") : "sending"}: ${text}`;
}

type OutboxProps = { item: OutboxItem; tightGap: boolean; role?: unknown; corners?: unknown };

/** Sending and queued: 60%; queued says so in one caption. Failed: full opacity, an alert icon and "Didn't send." in danger ink, Try again, Discard. */
export function OutboxMessage({ item, tightGap }: OutboxProps) {
  const t = useTheme();
  const actions = useRoomActions();
  const online = useRoomSelector((v) => v.state.connection === "online");
  const widths = useThreadWidths();
  const view = slipDeliveryView(slipDeliveryState(item.status === "failed" ? "failed" : "pending", online));
  const failed = view.state === "failed";
  const held = view.dashedOutline;
  return (
    <Enter kind="rise" layout style={{ marginTop: tightGap ? space.groupGap : space.messageGap, alignItems: "flex-end" }}>
      <View
        // Web: a region named for its state, the words read inside it (links and "Show all" stay reachable).
        {...(Platform.OS === "web" ? { role: "group" as const, "aria-label": outboxLabel("", failed, held, item.aside === true).replace(/: $/, "") } : { accessible: true, accessibilityLabel: outboxLabel(item.text, failed, held, item.aside === true) })}
        testID="outbox-line"
        style={{ alignSelf: item.aside ? "flex-end" : "stretch", maxWidth: item.aside ? widths.own : undefined }}
      >
        {item.aside ? (
          // A queued aside stays an aside: the hollow note at 60%, like any line waiting to go.
          <AsideNote testID={held ? "slip-unsent" : "slip-sending"} opacity={failed ? 1 : OUTBOX_OPACITY.sending}>
            <SlipWords text={item.text} owner maxWidth={widths.own} scale={widths.scale} />
          </AsideNote>
        ) : (
          <OwnBubble testID={held ? "slip-unsent" : "slip-sending"} opacity={failed ? 1 : OUTBOX_OPACITY.sending} head={tightGap ? null : { time: null }}>
            <SlipWords text={item.text} owner maxWidth={widths.own} scale={widths.scale} />
          </OwnBubble>
        )}
      </View>
      {view.sentence ? (
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 12, marginTop: 6 }} accessibilityLiveRegion="polite">
          {failed ? <Icon name="alert" size={14} color={t.c.danger} /> : null}
          <Txt variant="caption" tone={failed ? "danger" : "ink3"} style={failed ? { marginLeft: -6 } : null}>
            {view.sentence}
          </Txt>
          {view.actions.includes("retry") ? (
            <TextButton
              testID="slip-retry"
              label={COPY.slips.delivery.retry}
              accessibilityLabel="Try again"
              onPress={() => {
                haptics.light();
                actions.retry(item.clientId);
              }}
            />
          ) : null}
          {view.actions.includes("discard") ? <TextButton testID="slip-discard" quiet label={COPY.slips.delivery.discard} accessibilityLabel="Discard unsent message" onPress={() => actions.dismissOutbox(item.clientId)} /> : null}
        </View>
      ) : null}
    </Enter>
  );
}

// ---------------------------------------------------------------- the floor and streaming

/** "has the floor": the header alone, the dot pulsing, "has the floor" in `caption` ink 3 where the time goes (6.2). */
export function FloorSlip({ handle, label }: { handle: ParticipantHandle; label: string | null }) {
  const name = PARTICIPANT_DEFAULTS[handle].displayName;
  const verb = label ? label.replace(/^\s*/, "") : "has the floor";
  return (
    <View testID="floor-slip" accessible accessibilityLabel={`${name} ${verb}`} accessibilityLiveRegion="polite" style={{ alignSelf: "stretch" }}>
      <View {...(isWeb ? { "aria-hidden": true as const } : null)}>
        <NameLine handle={handle} note={null} time={verb} shape="pulse" />
      </View>
    </View>
  );
}

/** Floor → streaming → final: the header, then text as it arrives with a caret; the time appears when the turn ends. */
export function LiveSlip({ row, animateIn = true }: { row: LiveRow; animateIn?: boolean }) {
  if (row.phase === "thinking") {
    return (
      <Enter kind="fade" animate={animateIn} layout style={{ marginTop: space.messageGap }}>
        <FloorSlip handle={row.author} label={row.label} />
      </Enter>
    );
  }
  return (
    <Enter kind="fade" layout style={{ marginTop: space.messageGap }} accessibilityLiveRegion="none">
      <NameLine handle={row.author} note={null} time={null} shape="pulse" />
      <View testID="slip-streaming" style={{ marginTop: space.headerToText, marginLeft: space.textIndent }}>
        <StreamingText text={row.text} />
      </View>
    </Enter>
  );
}
