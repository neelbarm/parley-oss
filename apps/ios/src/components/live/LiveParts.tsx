// Ownership: The small parts every live object shares: the author's dot, the 2 px "new" line,
// the notice row with Mark seen, the 6-second undo sentence, a dashed proposal with its two buttons, the waiting sentence under a node,
// and a swipe row. In V6 an agent is a dot and a name, new is a line and the word "New", a proposal is dashed and says who suggests it;
// colour is never the only carrier. Everything an agent wrote is drawn as plain text here: no markdown, no links.
import { liveName, PING_FIXED_TEXT, type ParticipantHandle } from "@parley/core";
import * as Clipboard from "expo-clipboard";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, PanResponder, View } from "react-native";
import { Button, TextButton } from "../ui/Buttons";
import { Dot } from "../ui/Dot";
import { PressableScale } from "../ui/PressableScale";
import { Txt } from "../ui/Txt";
import { useUi } from "../ui/UiProvider";
import { useTheme } from "../../theme/ThemeProvider";
import { hueFor, radius } from "../../theme/theme";
import type { LiveRequestRow } from "../../data/live/types";
import { waitingSentence } from "../../live/words";
import { Avatar } from "../ui/Avatar";

/** The author's bare dot; yours is no dot at all, but the slot is kept so rows line up. */
export function Mark({ author, px = 7 }: { author: ParticipantHandle; px?: number }) {
  const t = useTheme();
  if (author === "owner") return <View style={{ width: px, height: px }} />;
  return <Dot color={hueFor(t, author)} px={px} />;
}

/** A 2 px line in the author's colour down the left edge: new since the owner looked. The word "New" always travels with it. */
export function NewLine({ author }: { author: ParticipantHandle }) {
  const t = useTheme();
  return <View pointerEvents="none" style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 2, borderRadius: 1, backgroundColor: hueFor(t, author) }} />;
}

/** The 6 px owner dot at the right end of a node the owner reworded or placed (6.4). */
export function OwnerDot() {
  const t = useTheme();
  return <View accessibilityElementsHidden importantForAccessibility="no" style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: t.c.ink1, opacity: 0.9 }} />;
}

/** The notice row under the bar: the marks of who changed things, one clause, and Mark seen. */
export function NoticeRow({ authors, text, onMarkSeen, busy, showMarkSeen = true }: { authors: ParticipantHandle[]; text: string; onMarkSeen: () => void; busy?: boolean; showMarkSeen?: boolean }) {
  const t = useTheme();
  return (
    <View testID="live-notice" accessibilityRole="summary" accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44, paddingVertical: 6, paddingHorizontal: 16, borderBottomWidth: 1, borderBottomColor: t.c.hairline }}>
      <View style={{ flexDirection: "row", gap: 3 }}>
        {authors.map((a) => (
          <Dot key={a} color={hueFor(t, a)} px={7} />
        ))}
      </View>
      <Txt variant="callout" tone="ink2" style={{ flex: 1 }} numberOfLines={3}>
        {text}
      </Txt>
      {showMarkSeen ? <TextButton testID="mark-seen" label="Mark seen" disabled={busy} onPress={onMarkSeen} /> : null}
    </View>
  );
}

/** The owner's words that did not land: the sentence says why, the words stay, and the owner can copy them or add them as new. */
export function KeptNotice({ kept, onAddAsNew, onDismiss, busy }: { kept: { text: string; reason: string }; onAddAsNew: () => void; onDismiss: () => void; busy?: boolean }) {
  const t = useTheme();
  const ui = useUi();
  return (
    <View testID="kept-words" accessibilityLiveRegion="polite" style={{ gap: 8, paddingHorizontal: 16, paddingVertical: 12, borderTopWidth: 1, borderTopColor: t.c.hairline, backgroundColor: t.c.ground }}>
      <Txt variant="callout" tone="ink2">
        {kept.reason}
      </Txt>
      <Txt testID="kept-text" variant="body">
        {kept.text}
      </Txt>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
        <TextButton
          testID="kept-copy"
          label="Copy"
          onPress={async () => {
            await Clipboard.setStringAsync(kept.text);
            ui.toast("Copied.");
          }}
        />
        <TextButton testID="kept-add" label="Add as new" disabled={busy} onPress={onAddAsNew} />
        <TextButton testID="kept-dismiss" quiet label="Dismiss" onPress={onDismiss} />
      </View>
    </View>
  );
}

/** "Removed. Undo": one sentence for six seconds. It is a sentence, so it is not glass and not a toast. */
export function UndoSentence({ text, onUndo, onGone, busy }: { text: string; onUndo: () => void; onGone: () => void; busy?: boolean }) {
  const t = useTheme();
  const gone = useRef(onGone);
  gone.current = onGone;
  useEffect(() => {
    const id = setTimeout(() => gone.current(), 6000);
    return () => clearTimeout(id);
  }, [text]);
  return (
    <View testID="undo-sentence" accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44, paddingHorizontal: 16, borderTopWidth: 1, borderTopColor: t.c.hairline, backgroundColor: t.c.ground }}>
      <Txt variant="callout" tone="ink2" style={{ flex: 1 }}>
        {text}
      </Txt>
      <TextButton testID="undo-button" label="Undo" disabled={busy} onPress={onUndo} />
    </View>
  );
}

/**
 * A proposal against one thing (6.3, 13.0): dashed, in ink 4, the proposer's dot and "Instinct suggests", the proposed words as plain text, the owner's
 * note, then the pair: "Keep mine" when the words are the owner's, "Reject" otherwise, and Accept. Never changes the tree until the owner answers.
 */
export function ProposalInline({ proposer, line, note, hisWords, onAccept, onReject, busy, indent = 14 }: { proposer: ParticipantHandle; line: string; note: string | null; hisWords: boolean; onAccept: () => void; onReject: () => void; busy?: boolean; indent?: number }) {
  const t = useTheme();
  return (
    <View testID="proposal-inline" accessible accessibilityLabel={`${liveName(proposer)} suggests: ${line}`} accessibilityActions={[{ name: "accept", label: "Accept" }, { name: "reject", label: hisWords ? "Keep mine" : "Reject" }]} onAccessibilityAction={(e) => (e.nativeEvent.actionName === "accept" ? onAccept() : onReject())} style={{ marginLeft: indent, marginRight: 16, marginTop: 4, marginBottom: 6, padding: 12, gap: 6, borderWidth: 1, borderStyle: "dashed", borderColor: t.c.ink4, borderRadius: radius.card }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Avatar handle={proposer} px={18} />
        <Txt variant="label" tone="ink2">
          {liveName(proposer)} suggests
        </Txt>
      </View>
      <Txt variant="body">{line}</Txt>
      {note ? (
        <Txt variant="caption" tone="ink3">
          {note}
        </Txt>
      ) : null}
      <View style={{ flexDirection: "row", gap: 8, marginTop: 2 }}>
        <Button testID="proposal-reject" small label={hisWords ? "Keep mine" : "Reject"} disabled={busy} onPress={onReject} />
        <Button testID="proposal-accept" small kind="primary" label="Accept" disabled={busy} onPress={onAccept} />
      </View>
    </View>
  );
}

/** The sentence under a node while an agent has been asked (13.9): the agent's dot, the sentence, a Ping chip and Cancel. */
export function WaitingLine({ req, nodeText, onCancel, busy, indent = 16 }: { req: LiveRequestRow; nodeText: string | null; onCancel: () => void; busy?: boolean; indent?: number }) {
  const t = useTheme();
  const ui = useUi();
  const who = liveName(req.target as ParticipantHandle);
  const expired = req.status === "expired";
  return (
    <View testID="waiting-line" style={{ marginLeft: indent, marginRight: 16, marginTop: 4, marginBottom: 8, gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
        <View style={{ paddingTop: 6 }}>
          <Avatar handle={req.target} px={18} />
        </View>
        <Txt variant="callout" tone="ink2" style={{ flex: 1 }}>
          {waitingSentence(req, nodeText)}
        </Txt>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 14, paddingLeft: 15 }}>
        {expired ? null : (
          <PressableScale
            testID="ping-chip"
            accessibilityLabel={`Ping ${who}`}
            onPress={async () => {
              await Clipboard.setStringAsync(PING_FIXED_TEXT);
              ui.toast(`Ping copied. Paste it to ${who}.`);
            }}
            visualSize={{ height: 28 }}
            style={{ height: 28, paddingHorizontal: 12, borderRadius: radius.small, backgroundColor: t.c.s3, justifyContent: "center" }}
          >
            <Txt variant="labelStrong">Ping {who}</Txt>
          </PressableScale>
        )}
        <TextButton testID="waiting-cancel" quiet label={expired ? "Dismiss" : "Cancel"} disabled={busy} onPress={onCancel} />
      </View>
    </View>
  );
}

/** What a swipe does at the end of its travel (pure, so it is tested without a gesture). */
export function swipeAction(dx: number, threshold = 72): "right" | "left" | null {
  if (dx >= threshold) return "right";
  if (dx <= -threshold) return "left";
  return null;
}

/**
 * A row that follows a horizontal swipe and fires one of two actions past 72 px, then springs back (the actions also live in the row's
 * menu and keys: a swipe is never the only way). Vertical scrolling is left to the list.
 */
export function SwipeRow({ children, onSwipeRight, onSwipeLeft, rightLabel, leftLabel, disabled }: { children: ReactNode; onSwipeRight?: () => void; onSwipeLeft?: () => void; rightLabel?: string; leftLabel?: string; disabled?: boolean }) {
  const t = useTheme();
  const x = useRef(new Animated.Value(0)).current;
  const [dx, setDx] = useState(0);
  const handlers = useRef({ onSwipeRight, onSwipeLeft });
  handlers.current = { onSwipeRight, onSwipeLeft };
  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.6,
      onPanResponderMove: (_e, g) => {
        const allowed = (g.dx > 0 && handlers.current.onSwipeRight) || (g.dx < 0 && handlers.current.onSwipeLeft) ? g.dx : 0;
        x.setValue(Math.max(-120, Math.min(120, allowed)));
        setDx(allowed);
      },
      onPanResponderRelease: (_e, g) => {
        const what = swipeAction(g.dx);
        Animated.spring(x, { toValue: 0, useNativeDriver: false, bounciness: 0 }).start();
        setDx(0);
        if (what === "right") handlers.current.onSwipeRight?.();
        else if (what === "left") handlers.current.onSwipeLeft?.();
      },
      onPanResponderTerminate: () => {
        Animated.spring(x, { toValue: 0, useNativeDriver: false, bounciness: 0 }).start();
        setDx(0);
      },
    }),
  ).current;
  if (disabled || (!onSwipeRight && !onSwipeLeft)) return <>{children}</>;
  return (
    <View style={{ overflow: "hidden" }}>
      {dx !== 0 ? (
        <View pointerEvents="none" style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0, flexDirection: "row", alignItems: "center", justifyContent: dx > 0 ? "flex-start" : "flex-end", paddingHorizontal: 16, backgroundColor: t.c.s2 }}>
          <Txt variant="labelStrong" tone="ink2">
            {dx > 0 ? rightLabel : leftLabel}
          </Txt>
        </View>
      ) : null}
      <Animated.View style={{ transform: [{ translateX: x }], backgroundColor: t.c.ground }} {...pan.panHandlers}>
        {children}
      </Animated.View>
    </View>
  );
}

/** The six-dot grip of the selected row (13.1: a drag has a handle, and a menu, keys and a swipe reach the same move). Press and drag; `onMove` follows the finger, `onEnd(null)` is a cancel. */
/** The latest grip's handlers: a jest host cannot drive a PanResponder, so tests move a lifted row through these. */
export const gripHandlers: { current: { onMove: (dy: number) => void; onEnd: (dy: number | null) => void } | null } = { current: null };

export function DragGrip({ label, onMove, onEnd }: { label: string; onMove: (dy: number) => void; onEnd: (dy: number | null) => void }) {
  const t = useTheme();
  const h = useRef({ onMove, onEnd });
  h.current = { onMove, onEnd };
  gripHandlers.current = h.current;
  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => h.current.onMove(0),
      onPanResponderMove: (_e, g) => h.current.onMove(g.dy),
      onPanResponderRelease: (_e, g) => h.current.onEnd(g.dy),
      onPanResponderTerminate: () => h.current.onEnd(null),
    }),
  ).current;
  return (
    <View testID="drag-grip" accessible accessibilityRole="adjustable" accessibilityLabel={label} accessibilityHint="Drag to move. Move to… in the menu does the same." {...pan.panHandlers} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center", cursor: "grab" } as never}>
      <View style={{ flexDirection: "row", gap: 3 }}>
        {[0, 1].map((c) => (
          <View key={c} style={{ gap: 3 }}>
            {[0, 1, 2].map((r) => (
              <View key={r} style={{ width: 3, height: 3, borderRadius: 1.5, backgroundColor: t.c.ink3 }} />
            ))}
          </View>
        ))}
      </View>
    </View>
  );
}

/** The 2 px insertion line with a 6 px dot at its left end that marks where a drop lands (13.1), or a dashed outline round the node it would go into. */
export function DropMark({ top, left, height, into }: { top: number; left: number; height: number; into: boolean }) {
  const t = useTheme();
  if (into) return <View pointerEvents="none" testID="drop-into" style={{ position: "absolute", top, left: 8, right: 8, height, borderWidth: 1.5, borderStyle: "dashed", borderColor: t.c.ink1, borderRadius: 8 }} />;
  return (
    <View pointerEvents="none" testID="drop-line" style={{ position: "absolute", top: top - 1, left, right: 12, height: 2, backgroundColor: t.c.ink1, borderRadius: 1 }}>
      <View style={{ position: "absolute", left: -3, top: -2, width: 6, height: 6, borderRadius: 3, backgroundColor: t.c.ink1 }} />
    </View>
  );
}
