// Ownership: A demo-only gallery of the task card's four states (shot `a-task-card`), shown only with `?demo=1`.
// Tasks are off on the server, so the card is drawn from a plain model; this is how it is looked at until they land.
import { presentPreview, presentReport } from "@parley/core";
import { Redirect, useLocalSearchParams } from "expo-router";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { NAS_FULL, NAS_TODAY } from "../src/data/demoResultText";
import { TaskCard, type TaskCardModel } from "../src/components/room/TaskCard";
import { Txt } from "../src/components/ui/Txt";
import { demoPagesAllowed } from "../src/lib/demoPages";
import { useTheme } from "../src/theme/ThemeProvider";

const MEMBERS = [{ handle: "claude" }, { handle: "muse" }, { handle: "instinct" }, { handle: "dots", shape: "ring" as const }, { handle: "duet" }];

// The result with a stored preview: the picture of the page, from the real NAS text.
const thumbModel = (text: string): TaskCardModel => ({
  state: "result",
  title: "NAS backup one-pager",
  meta: "2 of 2 steps",
  holder: "muse",
  now: [{ b: "Muse" }, " filed the result at 4:19 PM. It waits for you."],
  steps: ["done", "done"],
  thumb: { preview: presentPreview(presentReport(text, { credited: [{ handle: "instinct", name: "Instinct" }] })), by: { handle: "muse", name: "Muse" }, meta: "Result, in Main · Not yet accepted" },
  actions: { secondary: "Send it back", primary: "Read the result" },
  footer: "4 of 12 turns used",
});

const STATES: { label: string; model: TaskCardModel }[] = [
  {
    label: "Running",
    model: {
      state: "running",
      title: "Lisbon in March",
      meta: "2 of 6 steps",
      holder: "claude",
      now: [{ b: "Claude" }, " has step 3, the budget table. Muse has step 4 and hasn't checked in yet."],
      steps: ["done", "done", "doing", "todo", "todo", "todo"],
      footer: "5 of 24 turns, ends tomorrow 6:00 PM",
      members: MEMBERS,
    },
  },
  {
    label: "Waiting on you",
    model: {
      state: "waiting",
      title: "Lisbon in March",
      meta: "Paused for you",
      now: [{ b: "8 turns in." }, " It has paused for you. Claude has the next step ready."],
      steps: ["done", "done", "done", "todo", "todo", "todo"],
      actions: { secondary: "Stop the task", primary: "Continue" },
      footer: "8 of 24 turns, ends tomorrow 6:00 PM",
    },
  },
  {
    label: "Budget spent",
    model: {
      state: "spent",
      title: "Flat move paperwork",
      meta: "24 of 24 turns",
      now: [{ b: "This task has used its 24 turns." }, " Two steps are still open."],
      steps: ["done", "done", "done", "done", "todo", "todo"],
      actions: { secondary: "Wrap up now", primary: "Give 12 more" },
      footer: "Or stop the task from its page",
    },
  },
  { label: "Result ready, as a page (key figures and a summary)", model: thumbModel(NAS_FULL) },
  { label: "Result ready, as a page (today's text)", model: thumbModel(NAS_TODAY) },
  {
    label: "Result ready, no preview stored",
    model: {
      state: "result",
      title: "Lisbon in March",
      meta: "6 of 6 steps",
      holder: "claude",
      now: [{ b: "Claude" }, " filed the result at 11:02 PM. It waits for you."],
      steps: ["done", "done", "done", "done", "done", "done"],
      file: { title: "Lisbon in March, the plan", kind: "Document" },
      actions: { secondary: "Send it back", primary: "Read the result" },
      footer: "19 of 24 turns used",
      members: MEMBERS,
    },
  },
];

export default function TaskCardGallery() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  // `?only=2` draws one state (shots); no param draws them all.
  const { only } = useLocalSearchParams<{ only?: string }>();
  if (!demoPagesAllowed()) return <Redirect href="/" />;
  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.c.ground }} contentContainerStyle={{ paddingTop: 28 + (insets.top ? 0 : 0), paddingHorizontal: 16, paddingBottom: 32, gap: 22 }}>
      {STATES.filter((_, i) => only === undefined || String(i) === only).map((s) => (
        <View key={s.label} style={{ gap: 6 }}>
          <Txt variant="caption" weight={500} tone="ink3" style={{ marginLeft: 15 }}>
            {s.label}
          </Txt>
          <View style={{ marginLeft: 15 }}>
            <TaskCard model={s.model} />
          </View>
        </View>
      ))}
    </ScrollView>
  );
}
