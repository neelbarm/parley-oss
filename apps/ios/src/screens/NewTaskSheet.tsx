// Ownership: The create sheet (iPhone form): the goal in the owner's words, one row per agent in the room with its
// reach sentence (a switch and who leads), Ends and Budget, "More" for Check with me, the meaning sentence rewritten as the settings
// change, and one capsule, "Start the task". Create and Start are two acts; if Start fails the retry starts the same draft, never a
// second one. Tasks that are off show one calm sentence instead of a form.
// FINISH: a work task may carry the owner's finish line, "Done when": up to 5 short lines added one at a time, sent trimmed with blanks left out,
// and not sent at all when the owner wrote none. A council has none here (its verdict is the answer).
import { PARTICIPANT_DEFAULTS, TASK_COPY, TASK_LIMITS, inspectUntrustedText, taskCreateMeaning, taskFill, taskLineOk, type AgentHandle } from "@parley/core";
import { useRouter } from "expo-router";
import { useMemo, useRef, useState } from "react";
import { Platform, Switch, TextInput, View } from "react-native";
import { Icon } from "../components/icons/Icon";
import { RoundCheck } from "../components/rooms/MemberRows";
import { SeatRow } from "../components/identity/SeatRow";
import { Button, IconButton, TextButton } from "../components/ui/Buttons";
import { Dot } from "../components/ui/Dot";
import { PressableScale } from "../components/ui/PressableScale";
import { Segments } from "../components/ui/Segment";
import { Group, Sheet } from "../components/ui/Sheet";
import { Txt } from "../components/ui/Txt";
import { useUi } from "../components/ui/UiProvider";
import { useRoom } from "../data/RoomContext";
import { useTasksBackend, useTasksEnabled } from "../data/tasks/TasksContext";
import type { TaskDraft } from "../data/tasks/types";
import { haptics } from "../lib/haptics";
import { stripMarkdownForPreview } from "../lib/stripMarkdown";
import { COUNCIL_COPY } from "../room/councilWords";
import { dotOfSeat, peopleSentence, seatFor, agentStatus } from "../room/agentStatus";
import { CHECK_CHOICES, createMeaning, ENDS_CHOICES, newClientId, TURN_CHOICES, titleFromGoal } from "../room/taskWords";
import { useTheme } from "../theme/ThemeProvider";
import { hueFor, radius, type } from "../theme/theme";

const GOAL_COUNTER_AT = 800;

function Choice<T extends string | number | null>({ label, items, value, onChange, testID, disabled }: { label: string; items: { label: string; value: T }[]; value: T; onChange: (v: T) => void; testID?: string; disabled?: boolean }) {
  const t = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <Txt variant="caption" tone="ink2">
        {label}
      </Txt>
      <View testID={testID} accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {items.map((it) => {
          const on = it.value === value;
          return (
            <PressableScale
              key={String(it.value)}
              accessibilityRole="radio"
              accessibilityState={{ checked: on, disabled: Boolean(disabled) }}
              accessibilityLabel={`${label}: ${it.label}`}
              disabled={disabled}
              dimWhenDisabled={false}
              onPress={() => {
                haptics.selection();
                onChange(it.value);
              }}
              visualSize={{ height: 32 }}
              style={{ height: 32, paddingHorizontal: 12, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: on ? t.c.ink1 : t.c.s2, opacity: disabled && !on ? 0.5 : 1 }}
            >
              <Txt variant="label" color={on ? t.c.ground : t.c.ink1}>
                {it.label}
              </Txt>
            </PressableScale>
          );
        })}
      </View>
    </View>
  );
}

export function NewTaskSheet({ from }: { from?: string | null }) {
  const t = useTheme();
  const router = useRouter();
  const ui = useUi();
  const backend = useTasksBackend();
  const on = useTasksEnabled();
  const { state } = useRoom();
  const source = from ? state.messages.find((m) => m.id === from) : undefined;
  const makerName = state.maker === "host" ? "Host" : PARTICIPANT_DEFAULTS[state.maker].displayName;

  // Agents in this room (Host is built in and takes no turns in a task).
  const rows = useMemo(() => state.agents.filter((a) => a.handle !== "host" && state.members.includes(a.handle as never)), [state.agents, state.members]);
  const free = (h: string) => {
    const a = rows.find((r) => r.handle === h);
    return Boolean(a) && !a!.paused;
  };
  // A goal made from a message is its words as plain text: no markdown marks, no hidden characters (the server refuses those).
  // Work together (a board of steps) or a Council (three rounds, a fixed number of turns).
  const [kind, setKind] = useState<"work" | "council">("work");
  const council = kind === "council";
  const [askEach, setAskEach] = useState(false);
  const [goal, setGoal] = useState(() => stripMarkdownForPreview(source?.text ?? "").slice(0, TASK_LIMITS.goalChars));
  const [chosen, setChosen] = useState<string[]>(() => rows.filter((r) => !r.paused).slice(0, 2).map((r) => r.handle));
  const [lead, setLead] = useState<string | null>(null);
  const [turns, setTurns] = useState<number>(TASK_LIMITS.turnsDefault);
  const [ends, setEnds] = useState<number>(TASK_LIMITS.deadlineDefaultMs);
  const [check, setCheck] = useState<number | null>(TASK_LIMITS.checkpointDefault);
  const [more, setMore] = useState(false);
  const [doneWhen, setDoneWhen] = useState<string[]>([]);
  const [focusLine, setFocusLine] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The same draft, started again if only Start failed. Once it exists the form is locked, so what Start starts is what is on screen.
  const draft = useRef<{ taskId: string; createId: string; startId: string } | null>(null);
  const [drafted, setDrafted] = useState(false);
  const inFlight = useRef(false);

  const members = chosen.filter(free);
  const leader = lead && members.includes(lead) ? lead : members[0];
  const doneLines = council ? [] : doneWhen.map((l) => l.trim()).filter((l) => l.length > 0);
  const doneHidden = !council && doneWhen.some((l) => inspectUntrustedText(l).hasControlChars);
  const doneOk = doneLines.length <= TASK_LIMITS.doneWhenMax && doneLines.every((l) => l.length <= TASK_LIMITS.doneWhenChars && taskLineOk(l));
  const valid = goal.trim().length > 0 && members.length >= TASK_LIMITS.membersMin && doneOk;
  const web = Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {};

  if (!backend || !on) {
    return (
      <Sheet title="New task">
        <Txt variant="body" tone="ink2" testID="tasks-off">
          Tasks are off. You can turn them on in Settings, under Agents can.
        </Txt>
        <Button label="Open Settings" onPress={() => router.replace("/settings")} />
      </Sheet>
    );
  }

  const toggle = (h: string) => {
    if (drafted) return;
    haptics.selection();
    setChosen((c) => (c.includes(h) ? c.filter((x) => x !== h) : [...c, h]));
  };

  const submit = async () => {
    // A ref, not state: Return and a tap in the same tick both see it.
    if (!valid || inFlight.current || !leader) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      if (!draft.current) {
        const body: TaskDraft = { type: kind, ...(council ? { askEachRound: askEach } : {}), title: titleFromGoal(goal), goal: goal.trim(), members: members.map((participant) => ({ participant })), lead: leader, turnsMax: turns, checkpointEvery: check, deadlineMs: ends, ...(doneLines.length > 0 ? { doneWhen: doneLines } : {}) };
        const createId = newClientId("create");
        const made = await backend.create(body, state.roomId, createId);
        draft.current = { taskId: made.taskId, createId, startId: newClientId("start") };
        setDrafted(true);
      }
      await backend.start(draft.current.taskId, draft.current.startId);
      haptics.success();
      router.back();
      ui.toast("Task started");
    } catch (e) {
      inFlight.current = false;
      setBusy(false);
      setError(e instanceof Error && e.message ? e.message : "That did not work. Check the connection and try again.");
    }
  };

  return (
    <Sheet
      title="New task"
      subtitle={council ? "Ask one question of two or more agents." : "Give a job to two or more agents."}
      hideDone
      footer={
        <View style={{ gap: 10 }}>
          {error ? (
            <Txt variant="caption" tone="danger" testID="task-create-error">
              {error}
            </Txt>
          ) : null}
          {drafted ? (
            <Txt variant="caption" tone="ink2" testID="task-locked">
              The task is made as it was. Start it again, or Cancel to change it.
            </Txt>
          ) : null}
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button label="Cancel" align="grow" onPress={() => router.back()} />
            <Button label={council ? COUNCIL_COPY.start : "Start the task"} kind="primary" align="grow" busy={busy} disabled={!valid} onPress={() => void submit()} />
          </View>
        </View>
      }
    >
      <Segments
        testID="task-kind"
        items={[
          { key: "work", label: COUNCIL_COPY.kindWork },
          { key: "council", label: COUNCIL_COPY.kindCouncil },
        ]}
        value={kind}
        onChange={(k) => !drafted && setKind(k)}
      />
      {council ? (
        <Txt variant="callout" tone="ink2" testID="council-explain">
          {COUNCIL_COPY.explain}
        </Txt>
      ) : null}
      <View style={{ gap: 6 }}>
        <Txt variant="caption" tone="ink2">
          {council ? COUNCIL_COPY.question : "What should they do?"}
        </Txt>
        <TextInput
          value={goal}
          onChangeText={setGoal}
          multiline
          editable={!drafted}
          maxLength={TASK_LIMITS.goalChars}
          placeholder={council ? TASK_COPY.create.councilPlaceholder : "Say it in your own words"}
          placeholderTextColor={t.c.ink3}
          accessibilityLabel={council ? COUNCIL_COPY.question : "The goal"}
          selectionColor={t.c.ink1}
          keyboardAppearance={t.isDark ? "dark" : "light"}
          style={{ ...type.body, color: t.c.ink1, minHeight: 76, maxHeight: 220, padding: 12, borderRadius: radius.card, borderWidth: 1, borderColor: t.c.line2, backgroundColor: t.c.s1, textAlignVertical: "top", ...web }}
        />
        {goal.length >= GOAL_COUNTER_AT ? (
          <Txt variant="caption" tone="ink3" tabularNums align="right">{`${goal.length}/${TASK_LIMITS.goalChars}`}</Txt>
        ) : null}
      </View>

      <Group
        title={council ? COUNCIL_COPY.members : "Who works on it"}
        footer={council ? (members.length < TASK_LIMITS.membersMin ? COUNCIL_COPY.membersHint : "The chair gives the verdict.") : members.length < TASK_LIMITS.membersMin ? "Pick at least two. The first one leads and files the result." : "The lead files the result."}
      >
        {rows.length === 0 ? (
          <Txt variant="body" tone="ink2" style={{ paddingVertical: 12 }}>
            No agents are in this room yet.
          </Txt>
        ) : null}
        {rows.map((a, i) => {
          const name = PARTICIPANT_DEFAULTS[a.handle as AgentHandle].displayName;
          const isOn = members.includes(a.handle);
          const paused = a.paused;
          const sentence = paused ? "Paused by you. Unpause it to add it." : agentStatus(a) === "new" ? "Not set up yet." : peopleSentence(a, state.live, state.hostEnabled, makerName);
          const leads = isOn && leader === a.handle;
          return (
            <SeatRow
              key={a.handle}
              last={i === rows.length - 1}
              name={name}
              sentence={sentence}
              accessibilityLabel={`${name}. ${sentence}`}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: isOn }}
              {...(paused || drafted ? {} : { onPress: () => toggle(a.handle) })}
              seat={<Dot color={hueFor(t, a.handle)} shape={dotOfSeat(seatFor(a, [], state.hostEnabled)).shape} />}
              action={
                <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                  {isOn ? (
                    leads ? (
                      <Txt variant="caption" tone="ink2" testID={`leads-${a.handle}`}>
                        {council ? COUNCIL_COPY.chair : "Leads"}
                      </Txt>
                    ) : (
                      <TextButton label={council ? COUNCIL_COPY.makeChair : "Make lead"} quiet disabled={drafted} accessibilityLabel={council ? `${name} chairs` : `${name} leads`} onPress={() => setLead(a.handle)} />
                    )
                  ) : null}
                  <View style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center", opacity: paused ? 0.4 : 1 }}>
                    <RoundCheck on={isOn} />
                  </View>
                </View>
              }
            />
          );
        })}
      </Group>

      {council ? null : (
        <View testID="done-when">
          <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", paddingBottom: 6, borderBottomWidth: 1, borderBottomColor: t.c.hairline }}>
            <Txt variant="labelStrong" tone="ink2" accessibilityRole="header">
              {TASK_COPY.finish.heading}
            </Txt>
            <Txt variant="caption" tone="ink3">
              Optional
            </Txt>
          </View>
          {doneWhen.map((line, i) => (
            <View key={i} style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48, borderBottomWidth: 1, borderBottomColor: t.c.hairline }}>
              <Txt variant="label" tone="ink3" tabularNums style={{ width: 12, textAlign: "right" }}>
                {String(i + 1)}
              </Txt>
              <TextInput
                value={line}
                onChangeText={(v) => setDoneWhen((ls) => ls.map((x, j) => (j === i ? v : x)))}
                editable={!drafted}
                autoFocus={focusLine === i}
                maxLength={TASK_LIMITS.doneWhenChars}
                placeholder={TASK_COPY.finish.linePlaceholder}
                placeholderTextColor={t.c.ink3}
                accessibilityLabel={`${TASK_COPY.finish.heading}, line ${i + 1}`}
                returnKeyType={i + 1 < TASK_LIMITS.doneWhenMax ? "next" : "done"}
                // Next adds a line only from a written line with room for another; otherwise return puts the keyboard away.
                blurOnSubmit={!(doneWhen.length < TASK_LIMITS.doneWhenMax && line.trim().length > 0)}
                onSubmitEditing={() => {
                  if (doneWhen.length < TASK_LIMITS.doneWhenMax && line.trim().length > 0) {
                    setFocusLine(doneWhen.length);
                    setDoneWhen((ls) => [...ls, ""]);
                  }
                }}
                selectionColor={t.c.ink1}
                keyboardAppearance={t.isDark ? "dark" : "light"}
                style={{ ...type.body, flex: 1, color: t.c.ink1, paddingVertical: 12, ...web }}
              />
              <IconButton icon="x" label={taskFill(TASK_COPY.finish.removeLine, { n: i + 1 })} iconSize={16} box={36} disabled={drafted} onPress={() => setDoneWhen((ls) => ls.filter((_, j) => j !== i))} />
            </View>
          ))}
          {doneWhen.length < TASK_LIMITS.doneWhenMax ? (
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={TASK_COPY.finish.addLine}
              accessibilityState={{ disabled: drafted }}
              disabled={drafted}
              dimWhenDisabled={false}
              onPress={() => {
                haptics.selection();
                setFocusLine(doneWhen.length);
                setDoneWhen((ls) => [...ls, ""]);
              }}
              pressedStyle={{ opacity: 0.6 }}
              style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44 }}
            >
              <Icon name="plus" size={16} color={t.c.ink2} />
              <Txt variant="label" tone="ink2">
                {TASK_COPY.finish.addLine}
              </Txt>
            </PressableScale>
          ) : null}
          {doneHidden ? (
            <Txt variant="caption" tone="danger" testID="done-when-hidden">
              A line has hidden characters. Type it as plain text.
            </Txt>
          ) : null}
          <Txt variant="caption" tone="ink3" style={{ marginTop: doneWhen.length < TASK_LIMITS.doneWhenMax ? 0 : 10 }}>
            {TASK_COPY.finish.createHint}
          </Txt>
        </View>
      )}

      <View style={{ gap: 16 }}>
        <Choice label="Ends" items={ENDS_CHOICES.map((e) => ({ label: e.label, value: e.ms }))} value={ends} onChange={setEnds} testID="choice-ends" disabled={drafted} />
        {council ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44 }}>
            <View style={{ flex: 1, gap: 2 }}>
              <Txt variant="body">{COUNCIL_COPY.askEach}</Txt>
              <Txt variant="caption" tone="ink2">
                {COUNCIL_COPY.askEachHint}
              </Txt>
            </View>
            <Switch accessibilityLabel={COUNCIL_COPY.askEach} disabled={drafted} value={askEach} onValueChange={setAskEach} trackColor={{ true: t.c.ink1, false: t.c.s2 }} thumbColor={t.isDark && askEach ? t.c.ground : undefined} ios_backgroundColor={t.c.s2} {...({ activeThumbColor: t.isDark ? t.c.ground : t.c.s1 } as object)} />
          </View>
        ) : (
          <>
            <Choice label="Budget" items={TURN_CHOICES.map((n) => ({ label: `${n} turns`, value: n }))} value={turns} onChange={setTurns} testID="choice-budget" disabled={drafted} />
            {more ? <Choice label="Check with me" items={CHECK_CHOICES} value={check} onChange={setCheck} testID="choice-check" disabled={drafted} /> : <TextButton label="More" quiet onPress={() => setMore(true)} />}
          </>
        )}
      </View>
      {/* In the page, not the footer: the footer stays two buttons, so no label is ever cut under it. */}
      <Txt variant="caption" tone="ink2" testID="task-meaning">
        {council ? taskCreateMeaning(turns, check, { count: Math.max(members.length, 2) }) : createMeaning(turns, check)}
      </Txt>
    </Sheet>
  );
}
