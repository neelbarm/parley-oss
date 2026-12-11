// Ownership: A card Host (or an agent) proposed (backend pending actions), drawn as the v6 approval. Never raw
// JSON: a connection request opens straight to the argument lines (`describeArguments`: a humanised label and its value, one per
// leaf, nothing truncated), with "Run it" as the one primary and "Not now"; there is no blind Allow. Details (closed) names the
// action and the connector. The sentence "This is exactly what it will send." appears only while every line is shown in full.
// A suggestion (ping, ask, draft) is the proposer's dot and one sentence, the proposed words as a quote block, and text buttons.
// Approving only unlocks the next step: a ping opens the prepared Messages line, an ask or a draft goes into the composer.
// Nothing is sent for the owner.
import { describeArguments, inspectUntrustedText, PARTICIPANT_DEFAULTS, type ArgumentLine } from "@parley/core";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { AccessibilityInfo, findNodeHandle, ScrollView, View } from "react-native";
import { useRoom } from "../../data/RoomContext";
import { useRoomsMaybe } from "../../data/RoomsContext";
import { draftKeyOf, OFFLINE_TRY_AGAIN } from "../../data/rooms";
import type { PendingActionView } from "../../data/types";
import { formatShortTime } from "../../lib/format";
import { haptics } from "../../lib/haptics";
import { openPing } from "../../lib/ping";
import { describePendingAction, humanToolAction, toolCallSentence, toolCardView, type PendingCardModel } from "../../room/pendingActions";
import { possessive } from "../../room/usePasteReply";
import { useTheme } from "../../theme/ThemeProvider";
import { radius, space } from "../../theme/theme";
import { Icon } from "../icons/Icon";
import { Button, TextButton } from "../ui/Buttons";
import { Card, CardDetails, Hairline } from "../ui/Card";
import { Txt } from "../ui/Txt";
import { useUi } from "../ui/UiProvider";
import { Avatar } from "../ui/Avatar";

/** Messages opens only for a tap that was answered this quickly; a slower approval never opens it on its own. */
export const OPEN_MESSAGES_WITHIN_MS = 5000;

/** Proposed text is untrusted: plain text only, control and bidi characters removed. */
function plain(text: string): string {
  return inspectUntrustedText(text).displayPlainText;
}

export function cardCopy(model: PendingCardModel, proposer: string): { prompt: string; quote: string | null; approve: string | null } {
  switch (model.kind) {
    case "ping": {
      const name = PARTICIPANT_DEFAULTS[model.target].displayName;
      return { prompt: `${proposer} suggests pinging ${name}.`, quote: model.reason ? plain(model.reason) : null, approve: "Open Messages" };
    }
    case "ask":
      return { prompt: `${proposer} suggests asking everyone:`, quote: plain(model.question), approve: "Put in the composer" };
    case "post":
      return { prompt: `${proposer} drafted a message for you:`, quote: plain(model.text), approve: "Put in the composer" };
    case "tool":
      return { prompt: toolCallSentence(proposer, plain(model.tool), plain(model.connectorName)), quote: null, approve: "Run it" };
    case "unsupported":
      return { prompt: `${proposer} proposed something Parley can't do from here.`, quote: null, approve: null };
  }
}

export function PendingCard({ action, onSeed }: { action: PendingActionView; onSeed: (text: string) => void }) {
  return action.type === "mcp_tool_call" ? <ToolRequestCard action={action} /> : <SuggestionCard action={action} onSeed={onSeed} />;
}

/** The tallest the request block gets before it scrolls. */
export const ARGS_SHEET_MAX_HEIGHT = 260;

/** The lines of a request as the approval and the Today review show them: the label in ink 3 (72 wide), the value in ink 1. */
export function ArgumentLines({ lines, labelWidth = 96 }: { lines: ArgumentLine[]; labelWidth?: number }) {
  const t = useTheme();
  return (
    <View>
      {lines.map((l, i) => (
        <View key={`${l.label}-${i}`} style={{ flexDirection: "row", gap: 12, paddingVertical: 5, ...(i > 0 ? { borderTopWidth: 1, borderTopColor: t.c.hairline } : null) }}>
          <Txt variant="label" weight={400} tone="ink3" style={{ width: labelWidth }}>
            {l.label}
          </Txt>
          <Txt variant={l.mono ? "codeInline" : "label"} weight={l.mono ? undefined : 400} tone="ink1" style={{ flex: 1, minWidth: 0 }}>
            {plain(l.value)}
          </Txt>
        </View>
      ))}
    </View>
  );
}

/** Pulls the arguments out of the stored payload (a plain object; anything else is no arguments). */
export function argumentLinesOf(payload: string): ArgumentLine[] {
  try {
    const p = JSON.parse(payload) as { args?: unknown };
    return describeArguments(p.args ?? {});
  } catch {
    return [];
  }
}

/**
 * The request as plain lines in a quote block (surface 2, radius 8). When it is taller than the block it says so and reports
 * "seen all" only once the owner has scrolled to the end of the lines as they are now, or has pressed "Show the full request" (which
 * lays everything out, so a screen reader reads it in order). The report follows the layout: if the lines grow past the block
 * later (Dynamic Type, a width change) it goes back to "not seen". Until it is measured it reports nothing: "Run it" stays off
 * (fails closed).
 */
function ArgsSheet({ lines, label, onSeen }: { lines: ArgumentLine[]; label: string; onSeen: (seen: boolean) => void }) {
  const t = useTheme();
  const textRef = useRef<ComponentRef<typeof View>>(null);
  const [box, setBox] = useState(0);
  const [content, setContent] = useState(0);
  // The content height at which the owner reached the end; a taller or shorter layout is a different text to have read.
  const [reachedFor, setReachedFor] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(false);
  const measured = box > 0 && content > 0;
  const overflow = measured && content > box + 1;
  const seen = expanded || (measured && (!overflow || reachedFor === content));
  const report = useRef(onSeen);
  report.current = onSeen;
  useEffect(() => {
    report.current(seen);
  }, [seen]);
  useEffect(() => {
    if (!expanded) return;
    const node = textRef.current ? findNodeHandle(textRef.current) : null;
    if (node) AccessibilityInfo.setAccessibilityFocus(node);
  }, [expanded]);
  const total = lines.length;
  const spoken = lines.map((l) => `${l.label}: ${plain(l.value)}`).join(". ");
  const block = { backgroundColor: t.c.s2, borderRadius: radius.small, paddingVertical: 4, paddingHorizontal: 10 } as const;
  return (
    <View style={{ gap: 6 }}>
      {expanded ? (
        <View ref={textRef} testID="args-sheet-full" accessible accessibilityLabel={`${label}. ${spoken}`} style={block}>
          <ArgumentLines lines={lines} />
        </View>
      ) : (
        <ScrollView
          testID="args-sheet"
          nestedScrollEnabled
          scrollEventThrottle={32}
          accessibilityLabel={label}
          onLayout={(e) => setBox(e.nativeEvent.layout.height)}
          onContentSizeChange={(_w, h) => setContent(h)}
          onScroll={(e) => {
            const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
            if (contentOffset.y + layoutMeasurement.height >= contentSize.height - 2) setReachedFor(contentSize.height);
          }}
          style={{ maxHeight: ARGS_SHEET_MAX_HEIGHT, ...block }}
          contentContainerStyle={{}}
        >
          <ArgumentLines lines={lines} />
        </ScrollView>
      )}
      {overflow && !expanded ? (
        <>
          <Txt variant="caption" tone="ink3">
            {`Scroll to see all ${total} lines.`}
          </Txt>
          <TextButton label="Show the full request" onPress={() => setExpanded(true)} />
        </>
      ) : null}
    </View>
  );
}

/** Run it needs every line shown whole: a cut line, or one with hidden characters removed, is not what would be sent. */
export const CUT_SHORT_SENTENCE = "Part of this request is cut short here, so Parley won't run it.";
export function requestIsWhole(lines: readonly ArgumentLine[]): boolean {
  return !lines.some((l) => l.truncated || l.hidden);
}

/** A connection request: proposer, tool and connection, the full request, "Run it" and "Not now". Expired: one sentence. */
export function ToolRequestCard({ action: live }: { action: PendingActionView }) {
  const t = useTheme();
  const ui = useUi();
  const { state, actions } = useRoom();
  // The card shows, and approval binds to, the payload it first rendered. A later update to the same card can't change
  // what the owner approves (the bridge hashes this payload and the server re-checks it).
  const [action] = useState(live);
  const [busy, setBusy] = useState(false);
  const [seenAll, setSeenAll] = useState(false);
  // Details is open for a connection call: the tool's real name is on screen next to its plain sentence.
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [expired, setExpired] = useState(() => Date.now() >= live.expiresAt);
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );
  // A quiet room doesn't rebuild its rows, so the card ends itself when it runs out.
  useEffect(() => {
    const left = action.expiresAt - Date.now();
    if (left <= 0) {
      setExpired(true);
      return;
    }
    const id = setTimeout(() => setExpired(true), Math.min(left, 2_147_000_000));
    return () => clearTimeout(id);
  }, [action.expiresAt]);
  const model = describePendingAction(action);
  const proposer = PARTICIPANT_DEFAULTS[action.proposedBy].displayName;
  const offline = state.connection !== "online";
  const toolId = model.kind === "tool" ? plain(model.tool) : "this";
  const toolName = model.kind === "tool" ? humanToolAction(plain(model.tool), plain(model.connectorName)) : "this";

  if (model.kind !== "tool") return <SuggestionCard action={action} onSeed={() => undefined} />;
  const copy = cardCopy(model, proposer);
  const view = toolCardView(action);

  const resolve = (decision: "approve" | "dismiss") => {
    if (busy || (decision === "approve" && (offline || !view.runnable || !seenAll || !requestIsWhole(argumentLinesOf(action.payload))))) return;
    setBusy(true);
    haptics.light();
    actions
      .resolvePendingAction(action, decision)
      .then((status) => {
        if (decision === "dismiss") return;
        if (status !== "approved") {
          if (mounted.current) setExpired(true);
          ui.toast("That request expired.");
          return;
        }
        ui.toast("Running it.");
      })
      .catch((e: unknown) => ui.toast(e instanceof Error ? e.message : "Couldn't do that. Try again."))
      .finally(() => {
        if (mounted.current) setBusy(false);
      });
  };

  const lines = argumentLinesOf(action.payload);
  const complete = requestIsWhole(lines);

  if (expired) {
    return (
      <View style={{ marginTop: space.textToCard }} accessibilityRole="text">
        <Card>
          <View style={{ padding: space.cardPad, gap: 6 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Icon name="shield" size={16} color={t.c.ink2} />
              <Txt variant="bodyStrong" tone="ink2" style={{ flex: 1 }}>
                {`${possessive(proposer)} request to ${toolName} expired.`}
              </Txt>
            </View>
          </View>
          <Hairline />
          <View style={{ minHeight: 32, justifyContent: "center", paddingHorizontal: space.cardPad }}>
            <Txt variant="caption" tone="ink3">
              Expired
            </Txt>
          </View>
        </Card>
      </View>
    );
  }

  const runDisabled = busy || offline || !complete || !seenAll;
  const details = [
    { key: "Action", value: toolId, mono: true },
    { key: "Connector", value: model.kind === "tool" ? plain(model.connectorName) : "" },
    { key: "Applies to", value: "This one request" },
  ];
  return (
    <View style={{ marginTop: space.messageGap, opacity: busy ? 0.6 : 1 }}>
      {/* Duet's request is its message: the header (dot, name, time), then the card hung at the text indent (6.2). */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, height: 20, marginBottom: space.textToCard }}>
        <Avatar handle={action.proposedBy} px={18} />
        <Txt variant="labelStrong">{proposer}</Txt>
        <Txt variant="caption" tone="ink3" tabularNums>
          {formatShortTime(action.createdAt)}
        </Txt>
      </View>
      <Card testID="approval-card" style={{ marginLeft: space.textIndent }}>
        <View style={{ padding: space.cardPad, gap: 10 }}>
          <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
            <View style={{ marginTop: 3 }}>
              <Icon name="shield" size={16} color={t.c.ink2} />
            </View>
            <Txt variant="bodyStrong" style={{ flex: 1 }}>
              {copy.prompt}
            </Txt>
          </View>
          <ArgsSheet lines={lines} label="What it would send" onSeen={setSeenAll} />
          {view.problem ? (
            <Txt variant="caption" tone="ink2">
              {view.problem}
            </Txt>
          ) : !complete ? (
            <Txt variant="caption" tone="ink2">
              {CUT_SHORT_SENTENCE}
            </Txt>
          ) : view.runnable ? (
            <Txt variant="caption" tone="ink3">
              This is exactly what it will send.
            </Txt>
          ) : null}
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button label="Not now" kind="secondary" align="grow" accessibilityLabel={`Not now, ${possessive(proposer)} request`} disabled={busy} onPress={() => resolve("dismiss")} />
            {view.runnable ? (
              <Button
                label="Run it"
                kind="primary"
                align="grow"
                accessibilityLabel="Run it"
                accessibilityHint={!complete ? CUT_SHORT_SENTENCE : seenAll ? undefined : "Read the whole request first."}
                disabled={runDisabled}
                onPress={() => resolve("approve")}
              />
            ) : null}
          </View>
          {view.runnable && offline ? (
            <Txt variant="caption" tone="ink3">
              {OFFLINE_TRY_AGAIN}
            </Txt>
          ) : null}
        </View>
        <CardDetails lines={details} open={detailsOpen} onToggle={setDetailsOpen} />
      </Card>
    </View>
  );
}

function SuggestionCard({ action, onSeed }: { action: PendingActionView; onSeed: (text: string) => void }) {
  const t = useTheme();
  const ui = useUi();
  const { state, actions } = useRoom();
  const rooms = useRoomsMaybe();
  const [busy, setBusy] = useState(false);
  const model = describePendingAction(action);
  const proposer = PARTICIPANT_DEFAULTS[action.proposedBy].displayName;
  const copy = cardCopy(model, proposer);
  const offline = state.connection !== "online";
  const roomKey = draftKeyOf(state);
  // An approval is only as good as the tap behind it: nothing here may outlive a leaving screen unnoticed.
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  const resolve = (decision: "approve" | "dismiss") => {
    if (busy || (decision === "approve" && offline)) return;
    setBusy(true);
    haptics.light();
    const tappedAt = Date.now();
    actions
      .resolvePendingAction(action, decision)
      .then((status) => {
        if (decision === "dismiss") return;
        if (status !== "approved") {
          ui.toast("That suggestion expired.");
          return;
        }
        // Approving only unlocks the next step; nothing is sent or posted for the owner.
        if (model.kind === "ping") {
          // Never open Messages later than the owner's tap, or from another room: the card is gone once approved.
          const same = !rooms || rooms.actions.currentKey() === roomKey;
          if (same && Date.now() - tappedAt < OPEN_MESSAGES_WITHIN_MS) void openPing(model.target);
          else ui.toast(`Approved. Nothing opened. Ping ${PARTICIPANT_DEFAULTS[model.target].displayName} from the + menu when you're ready.`);
        }
        // The text the owner saw is the text the owner gets: cleaned, not raw.
        else if (model.kind === "ask") onSeed(`@everyone ${plain(model.question).trim()}`);
        else if (model.kind === "post") onSeed(plain(model.text).trim());
      })
      .catch((e: unknown) => ui.toast(e instanceof Error ? e.message : "Couldn't do that. Try again."))
      .finally(() => {
        if (mounted.current) setBusy(false);
      });
  };

  return (
    <View style={{ marginTop: space.messageGap, gap: 6, opacity: busy ? 0.6 : 1 }} accessibilityLabel={`${copy.prompt}${copy.quote ? ` ${copy.quote}` : ""}`}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        {action.proposedBy === "owner" ? null : <Avatar handle={action.proposedBy} px={18} />}
        <Txt variant="callout" tone="ink2" style={{ flex: 1 }}>
          {copy.prompt}
        </Txt>
      </View>
      {copy.quote ? (
        <View style={{ marginLeft: space.textIndent, backgroundColor: t.c.s2, borderRadius: radius.small, paddingVertical: 8, paddingHorizontal: 10 }}>
          <Txt variant="callout" tone="ink2" selectable={false}>
            {copy.quote}
          </Txt>
        </View>
      ) : null}
      <View style={{ flexDirection: "row", gap: 16, paddingLeft: space.textIndent, marginTop: 2 }}>
        {copy.approve ? <TextButton label={copy.approve} disabled={offline} onPress={() => resolve("approve")} /> : null}
        <TextButton quiet={Boolean(copy.approve)} label="Dismiss" accessibilityLabel={`Dismiss ${possessive(proposer)} suggestion`} onPress={() => resolve("dismiss")} />
      </View>
      {copy.approve && offline ? (
        <Txt variant="caption" tone="ink3" style={{ paddingLeft: space.textIndent }}>
          {OFFLINE_TRY_AGAIN}
        </Txt>
      ) : null}
    </View>
  );
}
