// Ownership: The blind ask's card in the room. While the answers are sealed it is the roll-call: who is in and who is out,
// with Close the ask now, which first says who it would leave absent. Once closed it names the absent agents and since when the room reads the
// answers, then offers the verdict by the Maker's name. A filed verdict is a flat card under Parley's own head: positions, the basis, the absent
// agents and the disagreement. Everything an agent wrote comes out as plain text beside a rule, never inside a Parley sentence or a filled box.
import { askQuietSeats, PARTICIPANT_DEFAULTS, type AgentHandle } from "@parley/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { useRoom } from "../../data/RoomContext";
import type { AskDetail, AskView } from "../../data/types";
import { haptics } from "../../lib/haptics";
import { blindView, verdictCardOf } from "../../room/blindView";
import { BLIND_COPY } from "../../room/blindWords";
import { TaskNavContext } from "../../room/taskNav";
import { useTheme } from "../../theme/ThemeProvider";
import { radius, space } from "../../theme/theme";
import { Icon } from "../icons/Icon";
import { Button, TextButton } from "../ui/Buttons";
import { Txt } from "../ui/Txt";
import { PingLine, quietPingsOf } from "./RollCall";
import { QuietLine, useQuietClock } from "./QuietLine";
import { useContext } from "react";
import { Avatar } from "../ui/Avatar";

/** The agent the verdict is asked of, and named on the button. Host is not an agent that writes it, so Duet stands in; sent explicitly. */
export function verdictTarget(maker: string): AgentHandle {
  return maker === "muse" ? "muse" : "duet";
}

export function useAskDetail(askId: string, on: boolean): AskDetail | null {
  const { actions } = useRoom();
  const [detail, setDetail] = useState<AskDetail | null>(null);
  const watch = useRef(actions.watchAsk);
  watch.current = actions.watchAsk;
  useEffect(() => {
    if (!on) return;
    return watch.current(askId, setDetail);
  }, [askId, on]);
  return detail;
}

export function VerdictAsk({ ask, detail, name, target }: { ask: AskView; detail: AskDetail | null; name: string; target: AgentHandle }) {
  const { actions, state } = useRoom();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const offline = state.connection !== "online";
  const req = detail?.verdictRequest ?? null;
  const expired = req && (req.status === "expired" || req.status === "cancelled");
  const askIt = async () => {
    if (busy || offline) return;
    setBusy(true);
    setError(null);
    haptics.light();
    try {
      await actions.requestVerdict(ask.id, expired ? req.target : target);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't do that. Try again.");
    } finally {
      setBusy(false);
    }
  };
  if (req && (req.status === "open" || req.status === "fulfilled")) {
    return (
      <Txt variant="callout" tone="ink2" testID="verdict-waiting">
        {`Asked ${PARTICIPANT_DEFAULTS[req.target].displayName} for the verdict. It can take a while.`}
      </Txt>
    );
  }
  return (
    <View style={{ gap: 4, alignItems: "flex-start" }}>
      {expired ? (
        <Txt variant="callout" tone="ink2" testID="verdict-expired">
          {`${PARTICIPANT_DEFAULTS[req.target].displayName} did not write the verdict in time.`}
        </Txt>
      ) : null}
      <TextButton
        testID="ask-verdict"
        label={expired ? `Ask ${PARTICIPANT_DEFAULTS[req.target].displayName} again` : `Ask ${name} for the verdict`}
        disabled={busy || offline}
        onPress={() => void askIt()}
      />
      {error ? (
        <Txt variant="callout" tone="ink2" testID="verdict-error" accessibilityRole="alert">
          {error}
        </Txt>
      ) : null}
    </View>
  );
}

const CLAMP = 600;

function Quoted({ children, testID }: { children: string; testID?: string }) {
  const t = useTheme();
  return (
    <View style={{ borderLeftWidth: 2, borderLeftColor: t.c.line2, paddingLeft: 12 }}>
      <Txt variant="callout" selectable testID={testID} numberOfLines={12}>
        {children.length > CLAMP ? `${children.slice(0, CLAMP)}…` : children}
      </Txt>
    </View>
  );
}

export function VerdictCard({ ask, detail }: { ask: AskView; detail: AskDetail | null }) {
  const t = useTheme();
  const nav = useContext(TaskNavContext);
  const { state, actions } = useRoom();
  const id = ask.verdictArtifactId!;
  const versions = state.versions[id];
  const latest = versions && versions.length ? [...versions].sort((a, b) => b.n - a.n)[0] : null;
  const text = latest ? (state.content[latest.id] ?? null) : null;
  useEffect(() => {
    actions.ensureArtifact(id);
  }, [id]);
  useEffect(() => {
    if (latest && text == null) void actions.loadContent(latest.id);
  }, [latest?.id, text == null]);
  const card = useMemo(() => verdictCardOf({ ask, answers: detail?.answers ?? [], artifactText: text }), [ask, detail, text]);
  return (
    <View testID="verdict-card" style={{ gap: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: t.c.hairline }} accessibilityLabel={`Verdict. ${card.chairLine ?? ""}`}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Icon name="shield" size={16} color={t.c.ink1} />
        <Txt variant="labelStrong" accessibilityRole="header">
          Verdict
        </Txt>
        {card.chairLine ? (
          <Txt variant="caption" tone="ink3">
            {card.chairLine}
          </Txt>
        ) : null}
      </View>
      {card.positions.length ? (
        <View style={{ gap: 10 }}>
          <Txt variant="labelStrong">Positions</Txt>
          {card.positions.map((p) => (
            <View key={p.handle} testID={`position-${p.handle}`} style={{ gap: 4 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Avatar handle={p.handle} px={18} />
                <Txt variant="callout" weight={600}>
                  {p.name}
                </Txt>
                <Txt variant="caption" tone="ink3" tabularNums>
                  {`Answer ${p.n}`}
                </Txt>
                {p.basis ? (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                    <Icon name="check" size={13} color={t.c.ink2} />
                    <Txt variant="caption" tone="ink2" weight={600}>
                      {BLIND_COPY.basisBadge}
                    </Txt>
                  </View>
                ) : null}
              </View>
              <Quoted>{p.line}</Quoted>
            </View>
          ))}
        </View>
      ) : null}
      {card.absentSentence ? (
        <Txt variant="callout" tone="ink2">
          {card.absentSentence}
        </Txt>
      ) : null}
      <View style={{ gap: 6 }}>
        <Txt variant="labelStrong">Where we still disagree</Txt>
        {card.disagreement ? (
          <Quoted testID="disagreement-text">{card.disagreement}</Quoted>
        ) : card.missingLine ? (
          <Txt variant="callout" tone="ink2">
            {card.missingLine}
          </Txt>
        ) : (
          <Txt variant="callout" tone="ink3">
            Reading the verdict…
          </Txt>
        )}
      </View>
      <View style={{ alignSelf: "flex-start" }}>
        <TextButton label="Open the verdict" onPress={() => nav.openArtifact(id)} />
      </View>
    </View>
  );
}

export function BlindAskCard({ ask, onCompare, comparing }: { ask: AskView; onCompare?: (askId: string) => void; comparing?: boolean }) {
  const t = useTheme();
  const { state, actions } = useRoom();
  const [closing, setClosing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const thinking = state.live.map((l) => l.author).filter((a): a is AgentHandle => a !== "owner" && a !== "host");
  const modeOf = (h: AgentHandle) => state.agents.find((a) => a.handle === h)?.mode;
  const pingOnly = ask.targets.filter((h) => modeOf(h) !== undefined && modeOf(h) !== "connected");
  const vm = blindView(ask, { thinking, pingOnly });
  const isClosed = vm.phase === "closed";
  // QUIET: the clock ticks only while the ask is open and a seat is still out. The one close action below names who will be absent.
  const now = useQuietClock(!isClosed && ask.targets.some((h) => !ask.answers[h]) ? ask.createdAt : null);
  const quiet = askQuietSeats(ask, now);
  // While seats are quiet the one close sits in the quiet line's group, beside Ping ("Close without Instinct and Dots").
  const closeInLine = !isClosed && vm.canClose && quiet.length > 0;
  const detail = useAskDetail(ask.id, isClosed);
  const offline = state.connection !== "online";
  const name = PARTICIPANT_DEFAULTS[verdictTarget(state.maker)].displayName;
  const busyComparing = comparing || state.live.some((l) => l.topic === `compare:${ask.id}`);

  const doClose = async () => {
    if (closing) return;
    setClosing(true);
    setError(null);
    haptics.light();
    try {
      await actions.closeAsk(ask.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't do that. Try again.");
    } finally {
      setClosing(false);
    }
  };

  return (
    // v7: a card at the text column — a 36 px header (lock, "Blind ask", the count and a segmented meter), one 36 px
    // roll-call row per agent (avatar, name, state at the right), then the sentences and actions in the body.
    <View testID="blind-card" style={{ marginTop: 8, marginLeft: space.textIndent, backgroundColor: t.c.s1, borderRadius: radius.card, borderWidth: 1, borderColor: t.c.hairline, overflow: "hidden" }} accessibilityLabel={`Blind ask, ${vm.head}`}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 7, height: 36, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: t.c.hairline }}>
        <Icon name={isClosed ? "check" : "lock"} size={14} color={t.c.ink3} />
        <Txt variant="labelStrong">{BLIND_COPY.head}</Txt>
        <Txt variant="caption" tone="ink3" tabularNums numberOfLines={1} style={{ flex: 1 }}>
          {vm.head}
        </Txt>
        <View {...{ "aria-hidden": true }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ flexDirection: "row", gap: 2 }}>
          {vm.seats.map((s) => (
            <View key={s.handle} style={{ width: 14, height: 4, borderRadius: 2, backgroundColor: s.state === "in" ? t.c.success : t.c.s3 }} />
          ))}
        </View>
      </View>
      <View>
        {vm.seats.map((s, i) => (
          <View key={s.handle} testID={`seat-${s.handle}`} accessible accessibilityLabel={s.spoken} style={{ flexDirection: "row", alignItems: "center", gap: 9, minHeight: 36, paddingHorizontal: 12, borderTopWidth: i === 0 ? 0 : 1, borderTopColor: t.c.hairline }}>
            <Avatar handle={s.handle} px={18} pulse={s.state === "writing"} dim={s.state === "absent"} />
            <Txt variant="callout" weight={500} tone={s.state === "absent" ? "ink3" : s.state === "in" ? "ink1" : "ink2"} style={{ flex: 1 }}>
              {s.name}
            </Txt>
            <Txt variant="caption" tone="ink3" tabularNums>
              {s.visible}
            </Txt>
            {s.state === "in" ? <Icon name="circle-check" size={14} color={t.c.success} /> : null}
          </View>
        ))}
      </View>
      <View style={{ gap: 10, padding: 12, borderTopWidth: 1, borderTopColor: t.c.hairline }}>
      {vm.sealedLine ? (
        <Txt variant="caption" tone="ink3">
          {vm.sealedLine}
        </Txt>
      ) : null}
      {vm.absentSentence ? (
        <Txt variant="callout" tone="ink2" testID="absent-line">
          {vm.absentSentence}
        </Txt>
      ) : null}
      {vm.openedLine ? (
        <Txt variant="caption" tone="ink3">
          {vm.openedLine}
        </Txt>
      ) : null}
      {/* QUIET: the line, Ping and the close are one group, the sealed sentence above it and the close's consequence right under it. */}
      {!isClosed ? (
        <QuietLine
          quiet={quiet}
          pings={quietPingsOf(quiet, state.agents)}
          offline={offline}
          closing={closing}
          {...(closeInLine ? { onClose: () => void doClose(), closeTestID: "close-ask" } : {})}
        />
      ) : null}
      {/* Close the ask now needs no confirmation (14.2): its consequence is the sentence beside it, which names who will be absent. */}
      {!isClosed && vm.canClose && !closeInLine ? (
        <View style={{ alignSelf: "flex-start" }}>
          <Button small testID="close-ask" label={BLIND_COPY.closeNow} disabled={closing || offline} onPress={() => void doClose()} />
        </View>
      ) : null}
      {!isClosed && vm.closeSentence && (vm.canClose || vm.willBeAbsent.length === 0) ? (
        <Txt variant="callout" tone="ink2" testID="close-sentence">
          {vm.closeSentence}
        </Txt>
      ) : null}
      {error ? (
        <Txt variant="callout" tone="ink2" accessibilityRole="alert" testID="close-error">
          {error}
        </Txt>
      ) : null}
      {offline && !isClosed ? (
        <Txt variant="caption" tone="ink3">
          You're offline. Try again when you're back.
        </Txt>
      ) : null}
      {!isClosed
        ? vm.seats
            .filter((s) => s.ping)
            .map((s) => (
              <View key={s.handle}>
                <PingLine handle={s.handle} askId={ask.id} />
              </View>
            ))
        : null}
      {isClosed && vm.answered >= 2 && state.supports.make && !busyComparing && !ask.compareArtifactId && onCompare ? (
        <View style={{ alignSelf: "flex-start" }}>
          <TextButton label={BLIND_COPY.compare} disabled={offline} onPress={() => onCompare(ask.id)} />
        </View>
      ) : null}
      {isClosed && ask.verdictArtifactId ? <VerdictCard ask={ask} detail={detail} /> : null}
      {isClosed && vm.canVerdict ? <VerdictAsk ask={ask} detail={detail} name={name} target={verdictTarget(state.maker)} /> : null}
      </View>
    </View>
  );
}
