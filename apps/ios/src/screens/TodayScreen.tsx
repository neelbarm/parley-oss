// Ownership: Today — the date under the title, the brief (Instinct's latest rundown: a header with its
// dot, then the text in `lede`), Needs you (what waits on the owner's word in Main: connection calls with Review, open questions with
// their options), Due today (checkbox rows) and the three desks. "This week", "Add something" and real desk keepers wait for
// `today.get` (WEB6). Nothing here moves by itself.
import { COPY, PARTICIPANT_DEFAULTS, questionSentence } from "@parley/core";
import { stripMarkdownForPreview } from "../lib/stripMarkdown";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { Icon } from "../components/icons/Icon";
import { EmptyState } from "../components/places/EmptyState";
import { PlacePage, RoundButton } from "../components/places/PlacePage";
import { ArgumentLines, argumentLinesOf, CUT_SHORT_SENTENCE, requestIsWhole } from "../components/room/PendingCard";
import { groupTime } from "../components/room/Messages";
import { dateline } from "../components/room/TopBar";
import { Button, TextButton } from "../components/ui/Buttons";
import { Card, ListCard } from "../components/ui/Card";
import { PressableScale } from "../components/ui/PressableScale";
import { Txt } from "../components/ui/Txt";
import { useRoom } from "../data/RoomContext";
import { useRooms, useRoomsMaybe } from "../data/RoomsContext";
import { isMain, MAIN_KEY } from "../data/rooms";
import { useTodayData } from "../data/todayData";
import { useTasksNeeding } from "../data/tasks/TasksContext";
import type { TaskNeedingRow } from "../data/tasks/types";
import { taskHref } from "../room/taskHref";
import { HANDS_TO, nameOf } from "../room/taskWords";
import { useOwnerActionBusy, useOwnerActionRunner } from "../room/useTaskActs";
import { describePendingAction, toolCallSentence, toolCardView } from "../room/pendingActions";
import { questionState } from "../room/questions";
import { clampSentences, RUNDOWN_MAX_SENTENCES } from "../places/today";
import { haptics } from "../lib/haptics";
import { useTheme } from "../theme/ThemeProvider";
import { Avatar } from "../components/ui/Avatar";

/** Opens Main with words in its composer (the owner sends them): the way to ask Instinct for the rundown. */
export function useAskInMain() {
  const router = useRouter();
  const { rooms, actions } = useRooms();
  return useCallback(
    (draft: string) => {
      const main = rooms.rooms.find(isMain);
      const id = main?.id ?? rooms.mainId;
      if (!id) return;
      actions.appendDraft(MAIN_KEY, draft);
      actions.open(id);
      router.push({ pathname: "/room/[id]", params: { id } });
    },
    [rooms.rooms, rooms.mainId, actions, router],
  );
}

/** A section label (v7): `labelStrong` ink 3, a right-aligned `caption` ink 3 note, 8 above the grouped card under it, 22 below the last. */
export function SectionLabel({ title, note, noteLabel, first, count, testID }: { title: string; note?: string; noteLabel?: string; first?: boolean; count?: number; testID?: string }) {
  const t = useTheme();
  return (
    <View testID={testID} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: first ? 0 : 22, marginBottom: 8, paddingHorizontal: 2 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Txt variant="labelStrong" tone="ink3" accessibilityRole="header">
          {title}
        </Txt>
        {count ? (
          // The count pill (indigo tint); the rows themselves are the count a screen reader hears.
          <View aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ minWidth: 18, height: 18, paddingHorizontal: 5, borderRadius: 9, alignItems: "center", justifyContent: "center", backgroundColor: t.c.accentTint }}>
            <Txt variant="micro" color={t.c.accent} tabularNums>{String(count)}</Txt>
          </View>
        ) : null}
      </View>
      {note ? (
        <Txt variant="caption" tone="ink3" tabularNums accessibilityLabel={noteLabel}>
          {note}
        </Txt>
      ) : null}
    </View>
  );
}

function Rundown() {
  const t = useTheme();
  const router = useRouter();
  const today = useTodayData();
  const { rundown } = today;
  if (!rundown) return null;
  // Up to four sentences; the whole note is in Main. The first two are ink 1, the rest may drop to ink 2 (8.4).
  const text = clampSentences(stripMarkdownForPreview(rundown.text) || rundown.text, RUNDOWN_MAX_SENTENCES);
  const parts = text.match(/[^.!?]+[.!?]+(\s+|$)/g) ?? [text];
  const lead = parts.slice(0, 2).join("");
  const rest = parts.slice(2).join("");
  return (
    <Card testID="rundown" style={{ marginTop: 16 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 7, height: 36, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: t.c.hairline }}>
        <Avatar handle={"instinct"} px={18} />
        <Txt variant="labelStrong">Instinct</Txt>
        <Txt variant="caption" tone="ink3" numberOfLines={1} style={{ flex: 1 }}>
          {`the rundown, ${groupTime(rundown.createdAt)}`}
        </Txt>
      </View>
      <View style={{ padding: 12, paddingTop: 11 }}>
        <Txt testID="rundown-slip" variant="lede" accessibilityLabel={text} style={{ letterSpacing: -0.24 }}>
          {lead}
          {rest ? (
            <Txt variant="lede" tone="ink3">
              {rest}
            </Txt>
          ) : null}
        </Txt>
        {today.hasBrief && today.briefId ? (
          <View style={{ marginTop: 12 }}>
            <Button small icon="arrow-up-right" label="Open the brief" onPress={() => router.push({ pathname: "/artifact/[id]", params: { id: today.briefId! } })} />
          </View>
        ) : null}
      </View>
    </Card>
  );
}

/** One thing waiting on the owner's word, as the Needs you row shows it (8.4). */
type NeedRow =
  | { kind: "tool"; id: string; agent: string; sentence: string; meta: string; payload: string; action: import("../data/types").PendingActionView }
  | { kind: "question"; id: string; agent: string; sentence: string; meta: string; question: import("../data/types").QuestionView };

function useNeeds(): NeedRow[] {
  const { state } = useRoom();
  const rows: NeedRow[] = [];
  for (const a of state.pendingActions) {
    const m = describePendingAction(a);
    if (m.kind !== "tool") continue;
    rows.push({ kind: "tool", id: a.id, agent: a.proposedBy, sentence: toolCallSentence(PARTICIPANT_DEFAULTS[a.proposedBy].displayName, m.tool, m.connectorName)+".", meta: `in ${state.roomName}, ${groupTime(a.createdAt)}`, payload: a.payload, action: a });
  }
  for (const msg of state.messages) {
    const q = msg.question;
    if (!q) continue;
    const st = questionState(q, state.members);
    if (st.kind !== "open") continue;
    rows.push({ kind: "question", id: msg.id, agent: q.agent, sentence: questionSentence(q.agent, q.text), meta: `in ${state.roomName}, ${st.footer.replace("Question, o", "o")}`, question: q });
  }
  return rows;
}

/** A sentence with the agent's name in 600 (8.4). */
function Sentence({ text, agent }: { text: string; agent: string }) {
  const name = PARTICIPANT_DEFAULTS[agent as keyof typeof PARTICIPANT_DEFAULTS]?.displayName ?? "";
  const at = name ? text.indexOf(name) : -1;
  if (at < 0) return <Txt variant="body">{text}</Txt>;
  return (
    <Txt variant="body">
      {text.slice(0, at)}
      <Txt variant="body" weight={600}>
        {name}
      </Txt>
      {text.slice(at + name.length)}
    </Txt>
  );
}

function NeedItem({ row, open, onToggle }: { row: NeedRow; open: boolean; onToggle: () => void }) {
  const t = useTheme();
  const { actions, state } = useRoom();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const lines = row.kind === "tool" ? argumentLinesOf(row.payload) : [];
  const complete = requestIsWhole(lines);
  const offline = state.connection !== "online";
  // Run it only when what is shown is exactly what runs: every line whole, the request readable, not expired.
  const runnable = row.kind === "tool" && complete && !offline && toolCardView(row.action).runnable && row.action.expiresAt > Date.now();
  const run = (decision: "approve" | "dismiss") => {
    if (row.kind !== "tool" || busy || (decision === "approve" && !runnable)) return;
    setBusy(true);
    haptics.light();
    void actions.resolvePendingAction(row.action, decision).finally(() => setBusy(false));
  };
  return (
    <View testID={`need-${row.id}`} style={{ borderBottomWidth: 1, borderBottomColor: t.c.hairline }}>
      {/* The whole row is the target (8.4): it opens in place and the chevron turns. */}
      <PressableScale accessibilityRole="button" accessibilityLabel={row.sentence} accessibilityState={{ expanded: open }} onPress={onToggle} minHit={44} pressedStyle={{ backgroundColor: t.c.pressed }} style={{ flexDirection: "row", gap: 10, paddingVertical: 11, paddingHorizontal: 12 }}>
        <View style={{ marginTop: 0 }}>
          <Avatar handle={row.agent} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Sentence text={row.sentence} agent={row.agent} />
          <Txt variant="label" weight={400} tone="ink3">
            {row.kind === "tool" && open && complete ? `${row.meta}. This is exactly what it will send.` : row.meta}
          </Txt>
        </View>
        <View style={{ alignSelf: "center", transform: [{ rotate: open ? "90deg" : "0deg" }] }}>
          <Icon name="chevron-right" size={16} color={t.c.ink3} />
        </View>
      </PressableScale>
      {open ? (
        <View style={{ paddingLeft: 44, paddingRight: 12, paddingBottom: 12, gap: 8 }}>
          {row.kind === "tool" ? (
            <>
              <Card style={{ borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4 }}>
                <ArgumentLines lines={lines} labelWidth={72} />
              </Card>
              {!complete ? (
                <Txt variant="caption" tone="ink2">
                  {CUT_SHORT_SENTENCE}
                </Txt>
              ) : null}
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Button small kind="primary" label="Run it" disabled={busy || !runnable} onPress={() => run("approve")} />
                <Button small label="Not now" disabled={busy} onPress={() => run("dismiss")} />
              </View>
            </>
          ) : (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {row.question.options.map((o, i) => (
                <Button key={`${i}:${o}`} small label={o} disabled={busy || offline} onPress={() => { setBusy(true); void actions.answerQuestion(row.question, { option: i }).finally(() => setBusy(false)); }} />
              ))}
              <Button small kind="ghost" label="Reply" onPress={() => router.push({ pathname: "/room/[id]", params: { id: state.roomKey } })} />
            </View>
          )}
        </View>
      ) : null}
    </View>
  );
}

/** A task that needs the owner (14.12): one row per task, led by the agent it names, or by the task glyph when no agent is named. */
function TaskNeedItem({ row, open, onToggle }: { row: TaskNeedingRow; open: boolean; onToggle: () => void }) {
  const t = useTheme();
  const router = useRouter();
  const roomsCtx = useRoomsMaybe();
  const act = useOwnerActionRunner(row.taskId);
  const busyOf = useOwnerActionBusy(row.taskId);
  // The server's sentence names an agent first when one is at fault or has filed; its mark leads the row.
  const lead = Object.keys(PARTICIPANT_DEFAULTS).find((h) => row.sentence.startsWith(PARTICIPANT_DEFAULTS[h as keyof typeof PARTICIPANT_DEFAULTS].displayName)) ?? row.participant;
  const roomName = roomsCtx?.rooms.rooms.find((r) => r.id === row.roomId)?.name ?? "a room";
  // The task page reads the current room (who is paused, how each member is reached), so the task's room is opened first.
  const go = (q: Record<string, string> = {}) => {
    roomsCtx?.actions.open(row.roomId);
    router.push(taskHref(row.taskId, q));
  };
  const doAct = (id: "continue" | "give-turns" | "give-writes" | "wrap-up") => void act(id);
  const handTo = { label: "Hand to…", primary: true, run: () => go({ hand: "1" }) };
  // The same buttons the page and the card give for the same pause: Hand to… leads when nobody holds the next step.
  const buttons: { label: string; primary?: boolean; busy?: boolean; run: () => void }[] =
    row.kind === "result"
      ? [{ label: "Read the result", primary: true, run: () => go() }]
      : row.kind === "stalled"
        ? [{ label: `Ping ${nameOf(row.participant)}`, primary: true, run: () => go({ ping: "1" }) }, { label: "Hand to…", run: () => go({ hand: "1" }) }]
        : row.waitReason === "budget_turns"
          ? [{ label: "Give 12 more", primary: true, busy: busyOf("give-turns"), run: () => doAct("give-turns") }, { label: "Wrap up now", busy: busyOf("wrap-up"), run: () => doAct("wrap-up") }]
          : row.waitReason === "budget_writes"
            ? [{ label: "Give 6 more", primary: true, busy: busyOf("give-writes"), run: () => doAct("give-writes") }, { label: "Wrap up now", busy: busyOf("wrap-up"), run: () => doAct("wrap-up") }]
            : row.waitReason !== null && HANDS_TO.has(row.waitReason)
              ? [handTo, { label: "Continue", busy: busyOf("continue"), run: () => doAct("continue") }]
              : [{ label: "Continue", primary: true, busy: busyOf("continue"), run: () => doAct("continue") }, { label: "Open the task", run: () => go() }];
  return (
    <View testID={`need-task-${row.taskId}`} style={{ borderBottomWidth: 1, borderBottomColor: t.c.hairline }}>
      <PressableScale accessibilityRole="button" accessibilityLabel={row.sentence} accessibilityState={{ expanded: open }} onPress={onToggle} minHit={44} pressedStyle={{ backgroundColor: t.c.pressed }} style={{ flexDirection: "row", alignItems: "flex-start", gap: 10, paddingVertical: 11, paddingHorizontal: 12 }}>
        <View style={{ width: 22, alignItems: "center" }}>{lead ? <Avatar handle={lead} /> : <Icon name="task" size={16} color={t.c.ink3} />}</View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Sentence text={row.sentence} agent={lead ?? ""} />
          <Txt variant="label" weight={400} tone="ink3">
            {`Task in ${roomName}, ${groupTime(row.at)}`}
          </Txt>
        </View>
        <View style={{ alignSelf: "center", transform: [{ rotate: open ? "90deg" : "0deg" }] }}>
          <Icon name="chevron-right" size={16} color={t.c.ink3} />
        </View>
      </PressableScale>
      {open ? (
        <View style={{ paddingLeft: 44, paddingRight: 12, paddingBottom: 12, flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {buttons.map((b) => (
            <Button key={b.label} small kind={b.primary ? "primary" : "secondary"} label={b.label} busy={Boolean(b.busy)} onPress={b.run} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

const NEEDS_SHOWN = 3;

function NeedsYou() {
  const calls = useNeeds();
  const taskRows = useTasksNeeding();
  const [openId, setOpenId] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const rows: { key: string; call?: NeedRow; task?: TaskNeedingRow }[] = [...calls.map((r) => ({ key: r.id, call: r })), ...taskRows.map((r) => ({ key: `task:${r.taskId}`, task: r }))];
  if (rows.length === 0) return null;
  const shown = all ? rows : rows.slice(0, NEEDS_SHOWN);
  return (
    <View testID="needs-you">
      <SectionLabel title="Needs you" note="waiting on your word" count={rows.length} />
      <ListCard>
      {shown.map((r) =>
        r.task ? (
          <TaskNeedItem key={r.key} row={r.task} open={openId === r.key} onToggle={() => setOpenId((o) => (o === r.key ? null : r.key))} />
        ) : (
          <NeedItem key={r.key} row={r.call!} open={openId === r.key} onToggle={() => setOpenId((o) => (o === r.key ? null : r.key))} />
        ),
      )}
      {rows.length > NEEDS_SHOWN && !all ? (
        <View style={{ height: 44, justifyContent: "center", paddingLeft: 44 }}>
          <TextButton quiet label={`Show all ${rows.length}`} onPress={() => setAll(true)} />
        </View>
      ) : null}
      </ListCard>
    </View>
  );
}

function Box({ done, label, onPress }: { done: boolean; label: string; onPress: () => void }) {
  const t = useTheme();
  return (
    <PressableScale
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked: done }}
      onPress={onPress}
      minHit={44}
      visualSize={{ width: 18, height: 18 }}
      style={{ width: 18, height: 18, borderRadius: 6, alignItems: "center", justifyContent: "center", ...(done ? { backgroundColor: t.c.ink3 } : { borderWidth: 1.5, borderColor: t.c.line3 }) }}
    >
      {done ? <Icon name="check" size={12} color={t.c.ground} stroke={2.2} /> : null}
    </PressableScale>
  );
}

function DueToday() {
  const t = useTheme();
  const today = useTodayData();
  if (!today.dueReady) return null;
  const total = today.due.length;
  const open = today.openCount;
  return (
    <View testID="due-today">
      <SectionLabel title="Due today" note={total > 0 ? `${total - open} of ${total}` : undefined} noteLabel={total > 0 ? `${total - open} of ${total} done` : undefined} />
      <ListCard>
      <View accessibilityRole="list">
        {total === 0 ? (
          <Txt testID="nothing-due" variant="callout" tone="ink3" style={{ paddingVertical: 12, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: t.c.hairline }}>
            {COPY.places.empty.todayNothingDue}
          </Txt>
        ) : (
          today.due.map((row) => (
            <View key={row.id} testID={`due-${row.id}`} style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: t.c.hairline }}>
              <Box done={row.done} label={row.text} onPress={() => { haptics.selection(); today.tick(row.id, !row.done); }} />
              <Txt variant="body" tone={row.done ? "ink3" : "ink1"} numberOfLines={1} style={{ flex: 1 }}>
                {row.text}
              </Txt>
              <Txt variant="caption" tone="ink4" tabularNums>
                {row.done ? "done" : "today"}
              </Txt>
            </View>
          ))
        )}
      </View>
      </ListCard>
    </View>
  );
}

export function TodayScreen() {
  const t = useTheme();
  const { rooms, actions } = useRooms();
  const today = useTodayData();
  const ask = useAskInMain();
  const router = useRouter();
  // Today reads Main: make it the current room while this place is on screen (no read of its own).
  useFocusEffect(
    useCallback(() => {
      if (rooms.currentKey !== MAIN_KEY) actions.open(MAIN_KEY);
    }, [rooms.currentKey, actions]),
  );
  const noRundown = today.known && !today.rundown;
  return (
    <PlacePage
      testID="place-today"
      title="Today"
      line={dateline(Date.now())}
      // Find, as in the mock: searches what the rooms have made (Playground's find).
      right={<RoundButton icon="search" label="Find" onPress={() => router.navigate({ pathname: "/playground", params: { find: "1" } })} />}
    >
      {today.rundown ? <Rundown /> : null}
      {noRundown ? <View style={{ marginTop: 16 }}><EmptyState testID="empty-today" title={COPY.places.empty.today.title} sentence={COPY.places.empty.today.sentence} action={COPY.places.empty.today.action} onAction={() => ask("@Instinct Can I have today's rundown?")} /></View> : null}
      <NeedsYou />
      {today.rundown || today.hasBrief ? <DueToday /> : null}
      {/* No desk has a keeper yet: one quiet line instead of three "Nobody keeps…" rows (8.4). */}
      <View testID="desks">
        <SectionLabel title="Desks" />
        <Card>
          <PressableScale accessibilityRole="button" accessibilityLabel="Desks are off. Set them up in Agents." onPress={() => router.navigate("/agents")} minHit={44} pressedStyle={{ backgroundColor: t.c.pressed }} style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12 }}>
            <Txt variant="callout" tone="ink3" style={{ flex: 1 }}>
              Desks are off. Set them up in Agents.
            </Txt>
            <Icon name="chevron-right" size={16} color={t.c.ink3} />
          </PressableScale>
        </Card>
      </View>
    </PlacePage>
  );
}
