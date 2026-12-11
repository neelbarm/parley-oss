// Ownership: The task page: the goal and the budget, the board (the owner's edits: reword, tick, skip, add,
// Hand to…), the paused block with the buttons its reason allows, the result in review (Accept, Send it back), the thread between the
// agents, and the log (paged, refusals only as a count). Everything an agent wrote is plain text or safe markdown, and its links go
// through the confirm; ids never reach the screen.
import { inspectUntrustedText, TASK_COPY, TASK_LIMITS, taskFill, taskSendBackPrefill, taskTextOk, type AgentHandle, type TaskStep } from "@parley/core";
import { useRouter } from "expo-router";
import * as Clipboard from "expo-clipboard";
import { useEffect, useMemo, useRef, useState } from "react";
import { Platform, ScrollView, TextInput, View } from "react-native";
import { Icon } from "../components/icons/Icon";
import { FinishLine } from "../components/report/FinishLine";
import { ResultReader } from "../components/report/ResultReader";
import { CouncilPicks, CouncilRounds } from "../components/tasks/CouncilPage";
import { AgentMarkdown } from "../components/markdown/AgentMarkdown";
import { ActorMark, BudgetMeter, NoteLine, StepBox, stepMeta } from "../components/tasks/TaskParts";
import { TaskOverlay } from "../components/tasks/TaskOverlay";
import { AppMenu } from "../components/ui/AppMenu";
import { Button, IconButton, TextButton } from "../components/ui/Buttons";
import { Dot } from "../components/ui/Dot";
import { PressableScale } from "../components/ui/PressableScale";
import { Segments } from "../components/ui/Segment";
import { Sheet } from "../components/ui/Sheet";
import { Txt } from "../components/ui/Txt";
import { useUi, type MenuItem } from "../components/ui/UiProvider";
import { useRoom } from "../data/RoomContext";
import { useRoomsMaybe } from "../data/RoomsContext";
import { useTaskPage, useTasksBackend, useTasksEnabled } from "../data/tasks/TasksContext";
import type { TaskBoardEdit, TaskLogRow, TaskPage, TaskThreadRow, TaskTicketView, TaskView } from "../data/tasks/types";
import { formatClock } from "../lib/format";
import { haptics } from "../lib/haptics";
import { useLinkOpener } from "../lib/useLinkOpener";
import {
  budgetSentence,
  creditedInReview,
  doneCount,
  reachOf,
  type Reach,
  isActive,
  isEnded,
  nameOf,
  pausedButtons,
  resultSections,
  reviewButtons,
  stepNo,
  THREAD_LOG_KINDS,
  whenWords,
  type OwnerActionId,
} from "../room/taskWords";
import { closeSentence } from "../room/councilWords";
import { useOwnerActionBusy, useOwnerActionRunner, useTaskActs } from "../room/useTaskActs";
import { useTheme } from "../theme/ThemeProvider";
import { hueFor, radius, type } from "../theme/theme";
import { Avatar } from "../components/ui/Avatar";

type Tab = "board" | "thread" | "log";
type Overlay = { kind: "ping"; participant: string } | { kind: "hand"; stepId: string | null } | null;
type Flags = { sendBack?: boolean; ping?: boolean; hand?: boolean };

const web = Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {};

function Rule({ children, right }: { children: string; right?: string }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", paddingBottom: 6, borderBottomWidth: 1, borderBottomColor: t.c.hairline }}>
      <Txt variant="labelStrong" tone="ink2" accessibilityRole="header">
        {children}
      </Txt>
      {right ? (
        <Txt variant="caption" tone="ink3" tabularNums>
          {right}
        </Txt>
      ) : null}
    </View>
  );
}

function Field({ value, onChange, placeholder, label, onSubmit, autoFocus, multiline, testID }: { value: string; onChange: (v: string) => void; placeholder: string; label: string; onSubmit?: () => void; autoFocus?: boolean; multiline?: boolean; testID?: string }) {
  const t = useTheme();
  return (
    <TextInput
      testID={testID}
      value={value}
      onChangeText={onChange}
      placeholder={placeholder}
      placeholderTextColor={t.c.ink3}
      accessibilityLabel={label}
      autoFocus={autoFocus ?? false}
      multiline={multiline ?? false}
      onSubmitEditing={onSubmit}
      returnKeyType="done"
      selectionColor={t.c.ink1}
      keyboardAppearance={t.isDark ? "dark" : "light"}
      style={{ ...type.body, color: t.c.ink1, minHeight: 44, paddingHorizontal: 12, paddingVertical: 10, borderRadius: radius.card, borderWidth: 1, borderColor: t.c.line2, backgroundColor: t.c.s1, ...(multiline ? { minHeight: 88, textAlignVertical: "top" as const } : null), ...web }}
    />
  );
}

export function TaskScreen({ id, flags = {} }: { id: string; flags?: Flags }) {
  const { state } = useRoom();
  const rooms = useRoomsMaybe();
  const backend = useTasksBackend();
  const page = useTaskPage(id);
  const { run, busy } = useTaskActs(id);
  const act = useOwnerActionRunner(id);
  const actBusy = useOwnerActionBusy(id);
  const router = useRouter();
  const open = useLinkOpener();
  const ui = useUi();
  const [tab, setTab] = useState<Tab>("board");
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [sendBack, setSendBack] = useState(Boolean(flags.sendBack));
  // The result in review opens as the reader; the board, thread and log stay one menu tap away.
  const [boardView, setBoardView] = useState(false);
  const [readerNote, setReaderNote] = useState("");
  const [olderLog, setOlderLog] = useState<TaskLogRow[]>([]);
  const [olderThread, setOlderThread] = useState<TaskThreadRow[]>([]);
  const [moreLog, setMoreLog] = useState<boolean | null>(null);
  const [moreThread, setMoreThread] = useState<boolean | null>(null);
  const applied = useRef(false);
  // "It has been 40 minutes" moves on its own: the clock ticks each minute while the page is open.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const task = page?.task;
  const members = task?.members ?? [];
  const waitingTickets = page?.tickets ?? [];

  // Deep links from a card or Today: open the Ping or Hand to… sheet once, for the member the task waits on (the longest-stalled ticket).
  useEffect(() => {
    if (!page || applied.current) return;
    applied.current = true;
    const stalledFirst = [...page.tickets].sort((a, b) => b.stallStage - a.stallStage);
    if (flags.ping) {
      const k = stalledFirst[0];
      if (k) setOverlay({ kind: "ping", participant: k.participant });
    } else if (flags.hand) setOverlay({ kind: "hand", stepId: stalledFirst.find((k) => k.stepId)?.stepId ?? null });
  }, [page, flags.ping, flags.hand]);

  // The owner opened the page: stamp it once for each change, so the "changed" mark clears (a quiet task is never rewritten).
  const changed = page?.task.changed === true;
  const stamped = useRef<number | null>(null);
  const updatedAt = page?.task.updatedAt ?? 0;
  useEffect(() => {
    if (!backend || !changed || stamped.current === updatedAt) return;
    stamped.current = updatedAt;
    void backend.markSeen(id);
  }, [backend, id, changed, updatedAt]);

  // FINISH: Send it back starts with what is not met and not checked (the owner's words only, core's rule); the owner's own words are never replaced.
  const prefill = task?.status === "review" ? taskSendBackPrefill(task.doneWhen, task.result?.checks) : "";
  useEffect(() => {
    if (sendBack && prefill) setReaderNote((n) => (n.trim() ? n : prefill));
  }, [sendBack, prefill]);

  if (page === undefined) {
    return (
      <Sheet title="Task">
        <Txt variant="body" tone="ink3" accessibilityLabel="Loading">
          Opening the task…
        </Txt>
      </Sheet>
    );
  }
  if (page === null || !task || !backend) {
    return (
      <Sheet title="Task">
        <Txt variant="body" tone="ink2" testID="task-gone">
          This task isn't here anymore.
        </Txt>
      </Sheet>
    );
  }

  const roomName = rooms?.rooms.rooms.find((r) => r.id === task.roomId)?.name ?? state.roomName ?? "this room";
  const dateline = `a ${task.council ? "council" : "task"} in ${roomName}, ${task.status === "running" ? waitingLine(task, waitingTickets) : task.status === "waiting_owner" ? "paused for you" : task.status === "review" ? "waiting for you to read the result" : task.status}`;
  const active = task.status === "running" || task.status === "waiting_owner";
  const agentMode = (h: string) => state.agents.find((a) => a.handle === h)?.mode ?? "connected";
  // How each member is reached comes from the server's `memberInfo` (its mode and usual gap); the room's agent row is the fallback.
  const reach = (h: string): Reach => reachOf(page.memberInfo?.find((m) => m.participant === h), agentMode(h) !== "connected");
  const pingOnly = (h: string) => reach(h).pingOnly;

  const edit = (edits: TaskBoardEdit[], done?: string, opts: { confirm?: () => Promise<boolean> } = {}) => run("edit", (b, c) => b.editBoard(id, edits, c), done, { target: JSON.stringify(edits), ...opts });
  const logRows = mergeLog(olderLog, page.log);
  const threadRows = mergeThread(olderThread, page.thread);

  const loadOlderLog = async () => {
    const first = logRows[0];
    if (!first) return;
    const p = await backend.olderPage(id, { beforeN: first.n }).catch(() => null);
    if (!p) return;
    setOlderLog((o) => [...p.log, ...o]);
    setMoreLog(p.logHasMore);
  };
  const loadOlderThread = async () => {
    const first = threadRows[0];
    if (!first) return;
    const p = await backend.olderPage(id, { beforeSeq: first.seq }).catch(() => null);
    if (!p) return;
    setOlderThread((o) => [...p.thread, ...o]);
    setMoreThread(p.threadHasMore);
  };

  const council = task.council ?? null;
  // The owner's council acts. The basis can be set until the task ends; Close round asks first and says who will be named absent.
  const setBasis = (turn: number | null) => run("basis", (b, c) => b.setCouncilBasis(id, turn, c), turn === null ? "Basis cleared" : "Marked as the basis", { target: String(turn) });
  const closeRound = (phase: number) =>
    run("close-round", (b, c) => b.closeCouncilRound(id, c), "Round closed", {
      target: String(phase),
      confirm: () => ui.confirm({ title: `Close round ${phase} now?`, message: closeSentence(task), confirmLabel: `Close round ${phase}` }),
    });
  const filed = task.status === "review" ? task.result : null;
  if (filed && !boardView) {
    // Who took part: the lead and every member with a landed turn in the pages we hold (a credit is only a claim checked for "took part").
    const credited = creditedInReview({ members: members.map((m) => m.participant), lead: filed.by, thread: threadRows, log: logRows, server: filed.credited });
    return (
      <ResultReader
        title={task.title}
        lead={{ handle: filed.by, name: nameOf(filed.by) }}
        text={filed.content}
        credited={credited}
        meta={`${council ? "Verdict" : "Result"}, in ${roomName} · Not yet accepted`}
        {...(council ? { council: <CouncilPicks task={task} log={logRows} thread={threadRows} onBasis={(n) => void setBasis(n)} canMark busy={busy("basis", "null") || logRows.some((r) => busy("basis", String(r.n)))} /> } : {})}
        sections={resultSections(task, filed.at)}
        releases={page.releaseOnAccept ?? []}
        onClose={() => (router.canGoBack() ? router.back() : router.replace("/"))}
        menu={[{ id: "board", title: council ? "Rounds, thread and log" : "Board, thread and log", icon: "board" }]}
        onMenu={() => setBoardView(true)}
        takeOverLabel={reviewButtons()[2]!.label}
        takeOverBusy={actBusy("take-over")}
        onTakeOver={() => void act("take-over")}
        acceptLabel={reviewButtons()[0]!.label}
        sendBackLabel={reviewButtons()[1]!.label}
        acceptBusy={busy("accept", filed.contentHash)}
        onAccept={() => filed.content && void run("accept", (b, c) => b.acceptResult(id, filed.contentHash, c, page.releaseHash), "Accepted", { target: filed.contentHash })}
        sendBackOpen={sendBack}
        onSendBackOpen={setSendBack}
        {...(task.doneWhen?.length ? { doneWhen: task.doneWhen, checks: filed.checks ?? [] } : {})}
        note={readerNote}
        onNote={setReaderNote}
        sendBusy={busy("sendback", readerNote.trim())}
        onSend={() => void run("sendback", (b, c) => b.sendBack(id, readerNote.trim() || null, c), "Sent back", { target: readerNote.trim() }).then((ok) => ok && (setReaderNote(""), setSendBack(false)))}
      />
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <Sheet
        title={task.title}
        subtitle={dateline}
        {...(tab === "thread" && (active || task.status === "review") ? { footer: <Dock taskId={id} members={members.map((m) => m.participant)} /> } : {})}
      >
        <Segments
          testID="task-tabs"
          items={[
            { key: "board", label: council ? "Rounds" : "Board" },
            { key: "thread", label: "Thread" },
            { key: "log", label: "Log" },
          ]}
          value={tab}
          onChange={setTab}
        />
        {tab === "board" && council ? (
          <CouncilRounds
            task={task}
            page={page}
            logRows={logRows}
            threadRows={threadRows}
            now={now}
            act={act}
            actBusy={actBusy}
            onClose={(phase) => void closeRound(phase)}
            closing={busy("close-round", String(council.phase))}
            onBasis={(n) => void setBasis(n)}
            basisBusy={logRows.some((r) => busy("basis", String(r.n))) || busy("basis", "null")}
            onPing={(h) => setOverlay({ kind: "ping", participant: h })}
            pingable={pingOnly}
            onReader={() => setBoardView(false)}
            onOpenResult={() => task.resultArtifactId && router.push({ pathname: "/artifact/[id]", params: { id: task.resultArtifactId } })}
          />
        ) : tab === "board" ? (
          <Board
            task={task}
            page={page}
            now={now}
            active={active}
            sendBack={sendBack}
            onSendBack={setSendBack}
            edit={edit}
            act={act}
            onOverlay={setOverlay}
            pingOnly={pingOnly}
            reach={reach}
            open={open}
            busy={busy}
            actBusy={actBusy}
            onReader={() => setBoardView(false)}
            onOpenResult={() => task.resultArtifactId && router.push({ pathname: "/artifact/[id]", params: { id: task.resultArtifactId } })}
            onAccept={() => task.result?.content && run("accept", (b, c) => b.acceptResult(id, task.result!.contentHash, c, page.releaseHash), "Accepted", { target: task.result.contentHash })}
            onSend={(note) => run("sendback", (b, c) => b.sendBack(id, note || null, c), "Sent back", { target: note }).then((ok) => (ok && setSendBack(false), ok))}
          />
        ) : tab === "thread" ? (
          <Thread rows={threadRows} log={logRows} hasMore={moreThread ?? page.threadHasMore} onMore={() => void loadOlderThread()} open={open} />
        ) : (
          <Log task={task} rows={logRows} refused={page.refusedCount} hasMore={moreLog ?? page.logHasMore} onMore={() => void loadOlderLog()} />
        )}
      </Sheet>
      {overlay?.kind === "ping" ? (
        <PingOverlay taskId={id} task={task} participant={overlay.participant} hasTicket={waitingTickets.some((k) => k.participant === overlay.participant)} pingOnly={pingOnly(overlay.participant)} onClose={() => setOverlay(null)} />
      ) : null}
      {overlay?.kind === "hand" ? (
        <HandOverlay
          task={task}
          stepId={overlay.stepId}
          isPaused={(h) => Boolean(state.agents.find((a) => a.handle === h)?.paused)}
          reach={reach}
          busy={(h) => busy("hand", `${overlay.stepId ?? ""}:${h}`)}
          onClose={() => setOverlay(null)}
          onPick={(h) =>
            run("hand", (b, c) => b.reassign(id, h, overlay.stepId, c), `Handed to ${nameOf(h)}`, { target: `${overlay.stepId ?? ""}:${h}` }).then((ok) => {
              if (ok) setOverlay(null);
            })
          }
        />
      ) : null}
    </View>
  );
}

function waitingLine(task: TaskView, tickets: TaskTicketView[]): string {
  const k = [...tickets].sort((a, b) => b.stallStage - a.stallStage)[0];
  return k ? `waiting on ${nameOf(k.participant)}` : "running";
}

function mergeLog(older: TaskLogRow[], current: TaskLogRow[]): TaskLogRow[] {
  const seen = new Set(current.map((r) => r.n));
  return [...older.filter((r) => !seen.has(r.n)), ...current].sort((a, b) => a.n - b.n);
}
function mergeThread(older: TaskThreadRow[], current: TaskThreadRow[]): TaskThreadRow[] {
  const seen = new Set(current.map((r) => r.seq));
  return [...older.filter((r) => !seen.has(r.seq)), ...current].sort((a, b) => a.seq - b.seq);
}

// ---------------------------------------------------------------------------------------------- the board

function Board({
  task,
  page,
  now,
  active,
  sendBack,
  onSendBack,
  edit,
  act,
  onOverlay,
  pingOnly,
  reach,
  open,
  busy,
  actBusy,
  onOpenResult,
  onReader,
  onAccept,
  onSend,
}: {
  task: TaskView;
  page: TaskPage;
  now: number;
  active: boolean;
  sendBack: boolean;
  onSendBack: (v: boolean) => void;
  edit: (edits: TaskBoardEdit[], done?: string, opts?: { confirm?: () => Promise<boolean> }) => Promise<boolean>;
  act: (id: OwnerActionId) => Promise<boolean>;
  onOverlay: (o: Overlay) => void;
  pingOnly: (h: string) => boolean;
  reach: (h: string) => Reach;
  open: (url: string) => void;
  busy: (op: string, target?: string) => boolean;
  actBusy: (id: OwnerActionId) => boolean;
  onOpenResult: () => void;
  onReader: () => void;
  onAccept: () => void;
  onSend: (note: string) => Promise<boolean>;
}) {
  const t = useTheme();
  const ui = useUi();
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState("");
  const [note, setNote] = useState("");
  // FINISH: the board view's Send it back starts the same way as the reader's.
  const prefill = task.status === "review" ? taskSendBackPrefill(task.doneWhen, task.result?.checks) : "";
  useEffect(() => {
    if (sendBack && prefill) setNote((n) => (n.trim() ? n : prefill));
  }, [sendBack, prefill]);
  const counted = task.steps.filter((s) => s.status !== "skipped");
  const stalledIds = new Set(page.tickets.filter((k) => k.stallStage >= 2 || pingOnly(k.participant)).map((k) => k.stepId));
  const lead = nameOf(task.lead);

  const hand = (stepId: string | null) => onOverlay({ kind: "hand", stepId });
  const menuFor = (): MenuItem[] => [
    { id: "tick", title: "Mark done", icon: "check" },
    { id: "reword", title: "Reword…", icon: "pencil" },
    { id: "hand", title: "Hand to…", icon: "arrow-up-right" },
    { id: "skip", title: "Skip the step", icon: "x", separatorBefore: true },
  ];
  const pick = async (s: TaskStep, id: string) => {
    if (id === "tick") await edit([{ op: "tick", stepId: s.id }]);
    else if (id === "reword") {
      setEditing(s.id);
      setDraft(s.text);
    } else if (id === "hand") hand(s.id);
    else if (id === "skip") {
      // Every way to skip (the step's menu, the wait line) asks first and then skips at once: nothing waits on a timer that a closed page could drop.
      await edit([{ op: "skip", stepId: s.id }], "Skipped", {
        confirm: () => ui.confirm({ title: `Skip step ${stepNo(s.id)}?`, message: "It stays on the board, struck through, and nobody will work on it.", confirmLabel: "Skip the step" }),
      });
    }
  };

  const block = blockFor(task, page, now);
  const ended = isEnded(task.status);
  const buttons = task.status === "waiting_owner" ? pausedButtons(task.waitReason) : [];

  return (
    <View style={{ gap: 22 }}>
      <View style={{ gap: 6 }}>
        <Txt variant="read" testID="task-goal">
          {task.goal}
        </Txt>
        <Txt variant="caption" tone="ink2">{`Your words at ${formatClock(task.createdAt)}. ${lead} leads.`}</Txt>
      </View>

      {block ? (
        <View testID="task-block" accessibilityRole="alert" style={{ gap: 10, paddingTop: 14, borderTopWidth: task.status === "waiting_owner" || task.status === "review" ? 1.5 : 1, borderTopColor: task.status === "waiting_owner" || task.status === "review" ? t.c.line2 : t.c.hairline }}>
          <Txt variant={ended ? "headline" : "title"} accessibilityRole="header">
            {block.title}
          </Txt>
          {block.sentence ? (
            <Txt variant="callout" tone="ink2">
              {block.sentence}
            </Txt>
          ) : null}
          {ended && task.resultArtifactId ? <Button label="Open the result" align="start" onPress={onOpenResult} /> : null}
          {task.status === "review" && task.result ? <Button label="Read the result" align="start" onPress={onReader} /> : null}
          {buttons.length ? (
            <View style={{ gap: 10 }}>
              {buttons.filter((b) => b.primary).map((b) => (
                <Button key={b.id} label={b.label} kind="primary" align="stretch" busy={actBusy(b.id)} onPress={() => (b.id === "hand-to" ? hand(null) : void act(b.id))} />
              ))}
              <View style={{ flexDirection: "row", gap: 18, flexWrap: "wrap" }}>
                {buttons.filter((b) => !b.primary).map((b) => (
                  <TextButton key={b.id} label={b.label} disabled={actBusy(b.id)} onPress={() => (b.id === "hand-to" ? hand(null) : void act(b.id))} />
                ))}
              </View>
            </View>
          ) : null}
        </View>
      ) : null}

      <View style={{ gap: 8 }} testID="task-budget">
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <BudgetMeter used={task.budget.turnsUsed} max={task.budget.turnsMax} />
          <Txt variant="label" tone="ink2" tabularNums>{`${task.budget.turnsUsed}/${task.budget.turnsMax}`}</Txt>
        </View>
        <Txt variant="callout" tone="ink2">
          {budgetSentence(task, now)}
        </Txt>
      </View>

      <View>
        <Rule right={`${doneCount(task.steps)} of ${counted.length} done`}>Steps</Rule>
        {task.steps.length === 0 ? (
          <Txt variant="body" tone="ink3" style={{ paddingVertical: 14 }}>
            No steps yet. The agents add them as they go, or you can.
          </Txt>
        ) : null}
        {task.steps.map((s, i) => {
          const tickets = page.tickets.filter((k) => k.stepId === s.id);
          const editable = active && s.status !== "done" && s.status !== "skipped";
          const stalled = stalledIds.has(s.id);
          const meta = stepMeta(s, stalled);
          const rowBody = (
            <View style={{ flex: 1, paddingVertical: 10, gap: 2 }}>
              <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
                <Txt variant="body" tone={s.status === "skipped" || s.status === "done" ? "ink3" : "ink1"} style={[{ flex: 1 }, s.status === "skipped" ? { textDecorationLine: "line-through" } : null]}>
                  {s.text}
                </Txt>
                {meta ? (
                  <Txt variant="caption" tone="ink3" style={{ paddingTop: 3 }}>
                    {meta}
                  </Txt>
                ) : null}
                <View style={{ paddingTop: 7, width: 7 }}>{s.owner && s.owner !== "owner" ? <Dot color={hueFor(t, s.owner)} /> : s.owner === "owner" ? <Dot color={t.c.ink1} /> : <Dot color={t.c.ink3} shape="ring" />}</View>
              </View>
              <NoteLine step={s} />
            </View>
          );
          return (
            <View key={s.id} testID={`step-${s.id}`} style={{ borderBottomWidth: i === task.steps.length - 1 && !active ? 0 : 1, borderBottomColor: t.c.hairline }}>
              {editing === s.id ? (
                <View style={{ paddingVertical: 10, gap: 8 }}>
                  <Field value={draft} onChange={setDraft} placeholder="Reword the step" label={`Reword step ${stepNo(s.id)}`} autoFocus onSubmit={() => void edit([{ op: "reword", stepId: s.id, text: draft.trim() }]).then((ok) => ok && setEditing(null))} />
                  <View style={{ flexDirection: "row", gap: 18 }}>
                    <TextButton label="Save" disabled={!draft.trim() || busy("edit", JSON.stringify([{ op: "reword", stepId: s.id, text: draft.trim() }]))} onPress={() => void edit([{ op: "reword", stepId: s.id, text: draft.trim() }]).then((ok) => ok && setEditing(null))} />
                    <TextButton label="Cancel" quiet onPress={() => setEditing(null)} />
                  </View>
                </View>
              ) : (
                <View style={{ flexDirection: "row", alignItems: "flex-start", minHeight: 48 }}>
                  <View style={{ marginTop: 2 }}>
                    <StepBox step={s} disabled={!editable || busy("edit", JSON.stringify([{ op: "tick", stepId: s.id }]))} onToggle={() => void edit([{ op: "tick", stepId: s.id }])} />
                  </View>
                  {editable ? (
                    <AppMenu items={menuFor()} onSelect={(m) => void pick(s, m)} accessibilityLabel={`Step ${stepNo(s.id)}: ${s.text}`} style={{ flex: 1 }}>
                      {rowBody}
                    </AppMenu>
                  ) : (
                    rowBody
                  )}
                </View>
              )}
              {tickets.map((k) => (
                <WaitLine key={k.id} ticket={k} now={now} reach={reach(k.participant)} active={active} onPing={() => onOverlay({ kind: "ping", participant: k.participant })} onHand={() => hand(s.id)} onSkip={() => void pick(s, "skip")} />
              ))}
            </View>
          );
        })}
        {page.tickets.filter((k) => !k.stepId).map((k) => (
          <WaitLine key={k.id} ticket={k} now={now} reach={reach(k.participant)} active={active} onPing={() => onOverlay({ kind: "ping", participant: k.participant })} onHand={() => hand(null)} onSkip={() => undefined} />
        ))}
        {active && task.steps.length < TASK_LIMITS.stepsMax ? (
          adding ? (
            <View style={{ paddingVertical: 10, gap: 8 }}>
              <Field value={added} onChange={setAdded} placeholder="What needs doing" label="New step" autoFocus onSubmit={() => void edit([{ op: "add", text: added.trim() }]).then((ok) => ok && (setAdded(""), setAdding(false)))} />
              <View style={{ flexDirection: "row", gap: 18 }}>
                <TextButton label="Add" disabled={!added.trim() || busy("edit", JSON.stringify([{ op: "add", text: added.trim() }]))} onPress={() => void edit([{ op: "add", text: added.trim() }]).then((ok) => ok && (setAdded(""), setAdding(false)))} />
                <TextButton label="Cancel" quiet onPress={() => setAdding(false)} />
              </View>
            </View>
          ) : (
            <PressableScale accessibilityLabel="Add a step" onPress={() => setAdding(true)} style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 48 }}>
              <View style={{ width: 28, alignItems: "center" }}>
                <Icon name="plus" size={16} color={t.c.ink3} />
              </View>
              <Txt variant="body" tone="ink3">
                Add a step
              </Txt>
            </PressableScale>
          )
        ) : null}
      </View>

      {task.status === "review" && task.result ? (
        <ResultSheet task={task} page={page} open={open} sendBack={sendBack} note={note} onNote={setNote} onSendBack={onSendBack} onAccept={onAccept} onSend={() => void onSend(note.trim()).then((ok) => ok && setNote(""))} actBusy={actBusy} act={act} busy={busy} />
      ) : null}
    </View>
  );
}

function blockFor(task: TaskView, page: TaskPage, now: number): { title: string; sentence: string | null } | null {
  void now;
  void page;
  const open = task.steps.filter((s) => s.status !== "done" && s.status !== "skipped").length;
  if (task.status === "waiting_owner") {
    const spent = task.waitReason === "budget_turns" || task.waitReason === "budget_writes";
    return { title: task.waitTitle ?? TASK_COPY.card.nobody, sentence: spent && open > 0 ? `${open} ${open === 1 ? "step is" : "steps are"} still open.` : null };
  }
  if (task.status === "review") return { title: `${nameOf(task.result?.by ?? task.lead)} filed the result.`, sentence: "It waits for you to read it." };
  if (task.status === "done") return { title: "Done.", sentence: task.endReason === "taken_over" ? "You took it from here. The board shows what was done." : "You accepted the result." };
  if (task.status === "stopped") return { title: "Stopped.", sentence: "You stopped this task. What was done stays on the board." };
  if (task.status === "expired") return { title: "Ended at the deadline.", sentence: taskFill(TASK_COPY.card.expired, { done: doneCount(task.steps), total: task.steps.filter((s) => s.status !== "skipped").length }) };
  return null;
}

/** The sentence under a step whose turn is waiting on somebody (14.6): waiting, stalled with its three controls, or Ping-only. */
function WaitLine({ ticket, now, reach, active, onPing, onHand, onSkip }: { ticket: TaskTicketView; now: number; reach: Reach; active: boolean; onPing: () => void; onHand: () => void; onSkip: () => void }) {
  const name = nameOf(ticket.participant);
  const pingOnly = reach.pingOnly;
  const stalled = ticket.stallStage >= 2 || pingOnly;
  const mins = Math.max(1, Math.round((now - ticket.createdAt) / 60_000));
  const long = mins < 90 ? `${mins} minutes` : `${Math.round(mins / 60)} hours`;
  // The usual gap is the member's own (from the server); a member with no history yet gets no promise.
  const usual = reach.gap ? ` ${taskFill(TASK_COPY.waiting.usualGap, { gap: reach.gap })}` : "";
  const since = taskFill(TASK_COPY.waiting.since, { name, time: formatClock(ticket.createdAt) });
  const sentence = pingOnly ? taskFill(TASK_COPY.waiting.pingOnly, { name }) : stalled ? `${since} It has been ${long}.${usual}` : `${since}${usual}`;
  return (
    <View testID={`wait-${ticket.participant}`} style={{ paddingLeft: 44, paddingBottom: 12, gap: 8 }}>
      <Txt variant="caption" tone="ink2">
        {sentence}
      </Txt>
      {stalled && active ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
          <Button small kind="ghost" label={`Ping ${name}`} icon="arrow-up-right" onPress={onPing} />
          {pingOnly ? <TextButton label={TASK_COPY.actions.pasteReply} onPress={onPing} /> : null}
          <TextButton label={TASK_COPY.actions.handTo} onPress={onHand} />
          {ticket.stepId ? <TextButton label={TASK_COPY.actions.skipStep} quiet onPress={onSkip} /> : null}
        </View>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------- the result (14.8)

function ResultSheet({ task, page, open, sendBack, note, onNote, onSendBack, onAccept, onSend, act, actBusy, busy }: { task: TaskView; page: TaskPage; open: (u: string) => void; sendBack: boolean; note: string; onNote: (v: string) => void; onSendBack: (v: boolean) => void; onAccept: () => void; onSend: () => void; act: (id: OwnerActionId) => Promise<boolean>; actBusy: (id: OwnerActionId) => boolean; busy: (op: string, target?: string) => boolean }) {
  const t = useTheme();
  const result = task.result!;
  const sec = resultSections(task, result.at);
  const by = nameOf(result.by);
  const buttons = reviewButtons();
  const small = (s: string) => (
    <Txt variant="labelStrong" tone="ink2" style={{ textTransform: "uppercase", letterSpacing: 0.6, fontSize: 11 }}>
      {s}
    </Txt>
  );
  return (
    <View testID="task-result" style={{ gap: 16 }}>
      <Rule>Result</Rule>
      <View style={{ gap: 10 }}>
        <Txt variant="caption" tone="ink2">{`Written by ${by} at ${formatClock(result.at)}. Not yet accepted.`}</Txt>
        {result.content ? <AgentMarkdown text={result.content} onLink={open} document author={result.by as AgentHandle} /> : <Txt variant="body" tone="ink2">{TASK_COPY.result.noResult}</Txt>}
      </View>
      <View style={{ gap: 14, paddingTop: 4 }}>
        <View style={{ gap: 6 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" }}>
            {small("What was done")}
            <Txt variant="caption" tone="ink3">written by Parley from the board</Txt>
          </View>
          {sec.done.length === 0 ? <Txt variant="callout" tone="ink2">{TASK_COPY.result.noneDone}</Txt> : null}
          {sec.done.map((d) => (
            <View key={d.step} style={{ flexDirection: "row", gap: 10, paddingVertical: 4 }}>
              <View style={{ paddingTop: 6, width: 7 }}>{d.owner && d.owner !== "owner" ? <Dot color={hueFor(t, d.owner)} /> : <Dot color={t.c.ink3} />}</View>
              <View style={{ flex: 1 }}>
                <Txt variant="callout">{d.text}</Txt>
                {d.note ? <Txt variant="caption" tone="ink2">{`${nameOf(d.noteBy)}: ${d.note}`}</Txt> : null}
              </View>
              <Txt variant="caption" tone="ink3" tabularNums>{`step ${d.step}`}</Txt>
            </View>
          ))}
        </View>
        <View style={{ gap: 6 }}>
          {small("Left open")}
          {sec.open.length === 0 ? <Txt variant="callout" tone="ink2">{TASK_COPY.result.nothingOpen}</Txt> : null}
          {sec.open.map((d) => (
            <Txt key={d.step} variant="callout">{`Step ${d.step}, ${d.text} (${d.state}).`}</Txt>
          ))}
        </View>
        <View style={{ gap: 6 }}>
          {small("Budget")}
          <Txt variant="callout" tone="ink2">
            {sec.budget}
          </Txt>
        </View>
      </View>
      <View style={{ gap: 10 }}>
        <Txt variant="caption" tone="ink2">{`${by} wrote the result. Parley wrote the sections under it from the board. Accepting files it; nothing is sent anywhere.`}</Txt>
        <FinishLine doneWhen={task.doneWhen} checks={result.checks} byName={by} />
        {sendBack ? (
          <View style={{ gap: 8 }} testID="send-back-field">
            <Field value={note} onChange={onNote} placeholder={`One line for ${by}`} label="Note for the lead" multiline />
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Button label="Cancel" align="grow" onPress={() => onSendBack(false)} />
              <Button label="Send it back" kind="primary" align="grow" busy={busy("sendback", note.trim())} onPress={onSend} />
            </View>
          </View>
        ) : (
          <View style={{ gap: 10 }}>
            {(page.releaseOnAccept ?? []).length > 0 ? (
              <View testID="release-list" style={{ gap: 6 }}>
                <Txt variant="caption" tone="ink2">
                  Accepting also shares these with the room:
                </Txt>
                {page.releaseOnAccept!.map((r) => (
                  <View key={r.artifactId} testID={`release-${r.artifactId}`} accessible accessibilityLabel={`${r.title}, ${r.kind}, by ${nameOf(r.author)}`} style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 32 }}>
                    <Avatar handle={r.author} px={18} />
                    <Txt variant="body" style={{ flex: 1 }} numberOfLines={1}>
                      {r.title}
                    </Txt>
                    <Txt variant="caption" tone="ink3">
                      {r.kind}
                    </Txt>
                  </View>
                ))}
              </View>
            ) : null}
            <Button label={buttons[0]!.label} kind="primary" align="stretch" disabled={!result.content} busy={busy("accept", result.contentHash)} onPress={onAccept} />
            {!result.content ? (
              <Txt variant="caption" tone="ink2" testID="accept-needs-text">
                You can accept it once its text has loaded.
              </Txt>
            ) : null}
            <Button label={buttons[1]!.label} align="stretch" onPress={() => onSendBack(true)} />
            <TextButton label={buttons[2]!.label} disabled={actBusy("take-over")} onPress={() => void act("take-over")} />
          </View>
        )}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------------------------- the thread (14.5)

function Thread({ rows, log, hasMore, onMore, open }: { rows: TaskThreadRow[]; log: TaskLogRow[]; hasMore: boolean; onMore: () => void; open: (u: string) => void }) {
  const t = useTheme();
  // A turn's outcome ("Duet handed step 4 to Muse.") sits under its own slip (the server pairs them). Parley's other one-sentence
  // lines (a pause, a stall) sit between the slips in time order; a log row that a slip already carries is not drawn twice.
  type Item = { at: number; key: string; slip?: TaskThreadRow; line?: TaskLogRow };
  const items = useMemo<Item[]>(() => {
    const slipIds = new Set(rows.map((r) => r.id));
    const lines: Item[] = log.filter((r) => THREAD_LOG_KINDS.has(r.kind) && !(r.messageId && slipIds.has(r.messageId))).map((r) => ({ at: r.createdAt, key: `l${r.n}`, line: r }));
    const slips: Item[] = rows.map((r) => ({ at: r.createdAt, key: `m${r.seq}`, slip: r }));
    return [...lines, ...slips].sort((a, b) => a.at - b.at || a.key.localeCompare(b.key));
  }, [rows, log]);
  return (
    <View style={{ gap: 14 }} testID="task-thread">
      {hasMore ? <TextButton label="Earlier messages" quiet onPress={onMore} /> : null}
      {items.length === 0 ? (
        <Txt variant="body" tone="ink3">
          Nothing has been said in this task yet.
        </Txt>
      ) : null}
      {items.map((it) =>
        it.slip ? (
          <Slip key={it.key} row={it.slip} open={open} />
        ) : it.line ? (
          <View key={it.key} style={{ flexDirection: "row", alignItems: "flex-start", gap: 8, paddingLeft: 15 }}>
            <View style={{ paddingTop: 5 }}>
              <ActorMark actor={it.line.kind === "handoff" || it.line.kind === "mention" ? (it.line.to ?? it.line.actor) : it.line.actor} px={7} />
            </View>
            <Txt variant="caption" tone="ink2" style={{ flex: 1, maxWidth: 520 }} testID="thread-line">
              {it.line.sentence}
            </Txt>
          </View>
        ) : null,
      )}
      <View style={{ height: 1, backgroundColor: t.c.hairline, opacity: 0 }} />
    </View>
  );
}

function Slip({ row, open }: { row: TaskThreadRow; open: (u: string) => void }) {
  const t = useTheme();
  const own = row.author === "owner";
  return (
    <View testID="thread-slip" style={{ gap: 4, alignItems: own ? "flex-end" : "flex-start" }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 20 }}>
        <Dot color={own ? t.c.ink1 : hueFor(t, row.author)} />
        <Txt variant="labelStrong">{nameOf(row.author)}</Txt>
        {row.to ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            <Txt variant="caption" tone="ink2">
              to
            </Txt>
            <Avatar handle={row.to} px={16} />
            <Txt variant="caption" weight={500} tone="ink2">
              {nameOf(row.to)}
            </Txt>
          </View>
        ) : null}
        <Txt variant="caption" tone="ink3" tabularNums>
          {formatClock(row.createdAt)}
        </Txt>
      </View>
      <View style={own ? { maxWidth: "88%", backgroundColor: t.c.s3, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 8 } : { paddingLeft: 15, maxWidth: "94%" }}>
        {own ? <Txt variant="body">{row.text}</Txt> : <AgentMarkdown text={row.text} onLink={open} author={row.author as AgentHandle} />}
      </View>
      {row.outcome ? (
        <Txt variant="caption" tone="ink2" testID="thread-outcome" style={{ paddingLeft: own ? 0 : 15, maxWidth: "94%" }}>
          {row.outcome}
        </Txt>
      ) : null}
    </View>
  );
}

function Dock({ taskId, members }: { taskId: string; members: string[] }) {
  const t = useTheme();
  const { run, busy } = useTaskActs(taskId);
  const [text, setText] = useState("");
  const [to, setTo] = useState<string | null>(null);
  const body = text.trim();
  const sending = busy("post", `${to ?? ""}:${body}`);
  // Return and the arrow are one act: the second press finds the first still in flight and does nothing.
  const send = async () => {
    if (!body || sending) return;
    const ok = await run("post", (b, c) => b.post(taskId, body, to, c), undefined, { target: `${to ?? ""}:${body}` });
    if (ok) setText("");
  };
  const items: MenuItem[] = [{ id: "all", title: "Everyone in the task", checked: to === null }, ...members.map((m) => ({ id: m, title: nameOf(m), checked: to === m }))];
  return (
    <View style={{ gap: 6 }}>
      <AppMenu items={items} onSelect={(id) => setTo(id === "all" ? null : id)} accessibilityLabel="Who the message is to" style={{ alignSelf: "flex-start" }} hitSlop={10}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 24 }}>
          <Txt variant="caption" tone="ink2">{`To ${to ? nameOf(to) : "everyone"}`}</Txt>
          <Icon name="chevron-down" size={12} color={t.c.ink3} />
        </View>
      </AppMenu>
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Field value={text} onChange={setText} placeholder="Message the task" label="Message the task" onSubmit={() => void send()} multiline={false} />
        </View>
        <IconButton icon="arrow-up" label="Send to the task" active={Boolean(body)} disabled={!body || sending} onPress={() => void send()} />
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------------------------- the log (14.10)

function Log({ task, rows, refused, hasMore, onMore }: { task: TaskView; rows: TaskLogRow[]; refused: number; hasMore: boolean; onMore: () => void }) {
  const t = useTheme();
  const head = `${task.budget.turnsUsed} of ${task.budget.turnsMax} turns used${refused > 0 ? `, ${refused} turned away` : ""}.`;
  return (
    <View testID="task-log">
      <Rule>Log</Rule>
      <Txt variant="caption" tone="ink2" style={{ paddingTop: 8, paddingBottom: 4 }} testID="log-head">
        {head}
      </Txt>
      {hasMore ? <TextButton label="Earlier entries" quiet onPress={onMore} style={{ paddingVertical: 8 }} /> : null}
      {rows.map((r, i) => (
        <View key={r.n} testID={`log-${r.n}`} style={{ flexDirection: "row", gap: 10, paddingVertical: 10, borderBottomWidth: i === rows.length - 1 ? 0 : 1, borderBottomColor: t.c.hairline }}>
          <Txt variant="caption" tone="ink3" tabularNums style={{ width: 52 }}>
            {formatClock(r.createdAt)}
          </Txt>
          <View style={{ paddingTop: 6, width: 10 }}>
            <ActorMark actor={r.actor} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Txt variant="callout">{r.sentence}</Txt>
            {r.text ? (
              <Txt variant="caption" tone="ink2" testID={`log-quote-${r.n}`}>{`“${r.text}”`}</Txt>
            ) : null}
          </View>
        </View>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------- Ping and Hand to…

function PingOverlay({ taskId, task, participant, hasTicket, pingOnly, onClose }: { taskId: string; task: TaskView; participant: string; hasTicket: boolean; pingOnly: boolean; onClose: () => void }) {
  const t = useTheme();
  const ui = useUi();
  const { backend, run, busy } = useTaskActs(taskId);
  // Paste files a turn, which the server refuses while tasks are off (agents' turns are frozen then); copying the ping still works.
  const tasksOn = useTasksEnabled();
  const name = nameOf(participant);
  const [text, setText] = useState<string | null>(null);
  const [reply, setReply] = useState("");
  useEffect(() => {
    let live = true;
    void backend?.pingText(taskId, participant).then((r) => live && setText(r?.text ?? ""), () => live && setText(""));
    return () => {
      live = false;
    };
  }, [backend, taskId, participant]);
  // What the owner copies and what the owner files is exactly what is on screen: nothing is stripped on the way. Hidden characters are refused, in words.
  const pingHidden = text ? inspectUntrustedText(text).hasControlChars : false;
  const copy = async () => {
    if (!text || pingHidden) return;
    await Clipboard.setStringAsync(text);
    haptics.success();
    ui.toast("Copied. Nothing was sent.");
    // A member that does check in has its wait started again (logged "You nudged …"); Dots never checks in, so there is nothing to restart.
    if (!pingOnly && hasTicket) void run("nudge", (b, c) => b.nudge(taskId, participant, c), undefined, { target: participant });
  };
  const replyHidden = reply.trim().length > 0 && !taskTextOk(reply);
  const post = async () => {
    if (!reply.trim() || replyHidden) return;
    const ok = await run("paste", (b, c) => b.paste(taskId, participant, reply, c), `Filed as ${PARTICIPANT_NAME(participant)} reply, pasted by you`, { target: `${participant}:${reply}` });
    if (ok) onClose();
  };
  return (
    <TaskOverlay title={`Ping ${name}`} subtitle={task.title} onClose={onClose} testID="ping-overlay">
      <Txt variant="callout" tone="ink2">
        {taskFill(TASK_COPY.waiting.pingSheet, { name })}
      </Txt>
      <View style={{ backgroundColor: t.c.ground, borderRadius: radius.card, borderWidth: 1, borderColor: t.c.hairline, maxHeight: 180 }}>
        <ScrollView testID="ping-scroll" nestedScrollEnabled style={{ maxHeight: 180 }} contentContainerStyle={{ padding: 12 }}>
          <Txt variant="codeInline" tone="ink2" selectable testID="ping-text">
            {text === null ? "Writing it…" : text || "There is nothing to carry right now."}
          </Txt>
        </ScrollView>
      </View>
      {pingHidden ? (
        <Txt variant="caption" tone="danger" testID="ping-hidden">
          This text has hidden characters, so it can't be copied.
        </Txt>
      ) : null}
      <Button label={TASK_COPY.actions.copyPing} kind="primary" align="stretch" disabled={!text || pingHidden} onPress={() => void copy()} />
      {hasTicket && tasksOn ? (
        <View style={{ gap: 8 }}>
          <Txt variant="labelStrong">{TASK_COPY.actions.pasteReply}</Txt>
          <Field value={reply} onChange={setReply} placeholder={`Paste ${name}'s reply here`} label={`${name}'s reply`} multiline testID="paste-field" />
          {replyHidden ? (
            <Txt variant="caption" tone="danger" testID="paste-hidden">
              This has hidden characters. Paste it as plain text.
            </Txt>
          ) : null}
          <Button label={`File it as ${name}'s reply`} align="stretch" disabled={!reply.trim() || replyHidden} busy={busy("paste", `${participant}:${reply}`)} onPress={() => void post()} />
          <Txt variant="caption" tone="ink3">
            {taskFill(TASK_COPY.waiting.pastedByYou, { name })}
          </Txt>
        </View>
      ) : hasTicket ? (
        <Txt variant="caption" tone="ink2" testID="paste-off">
          Tasks are switched off, so a pasted reply can't be filed. Turn them on in Settings.
        </Txt>
      ) : null}
    </TaskOverlay>
  );
}

const PARTICIPANT_NAME = (h: string) => `${nameOf(h)}'s`;

function HandOverlay({ task, stepId, isPaused, reach, busy, onPick, onClose }: { task: TaskView; stepId: string | null; isPaused: (h: string) => boolean; reach: (h: string) => Reach; busy: (h: string) => boolean; onPick: (h: string) => void; onClose: () => void }) {
  const t = useTheme();
  return (
    <TaskOverlay title={stepId ? taskFill(TASK_COPY.actions.handStepTo, { step: stepNo(stepId) }) : "Hand the work to"} subtitle={task.title} onClose={onClose} testID="hand-overlay">
      <View>
        {task.members.map((m, i) => {
          const paused = isPaused(m.participant);
          const r = reach(m.participant);
          const words = paused ? "Paused by you" : r.pingOnly ? "Reached by Ping" : r.gap ? `Checks in ${r.gap}` : "Checks in on its own";
          const working = busy(m.participant);
          return (
            <PressableScale
              key={m.participant}
              accessibilityRole="button"
              accessibilityLabel={`${nameOf(m.participant)}. ${words}`}
              accessibilityState={{ disabled: paused || working, busy: working }}
              disabled={paused || working}
              onPress={() => onPick(m.participant)}
              style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 54, borderBottomWidth: i === task.members.length - 1 ? 0 : 1, borderBottomColor: t.c.hairline, opacity: paused ? 0.5 : 1 }}
            >
              <Avatar handle={m.participant} px={18} />
              <View style={{ flex: 1 }}>
                <Txt variant="bodyStrong">{nameOf(m.participant)}</Txt>
                <Txt variant="label" weight={400} tone="ink2">
                  {words}
                </Txt>
              </View>
            </PressableScale>
          );
        })}
      </View>
    </TaskOverlay>
  );
}

export { isActive, isEnded, whenWords };
