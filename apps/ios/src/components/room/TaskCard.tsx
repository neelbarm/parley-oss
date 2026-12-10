// Ownership: The task card: one card per task, patched in place. A header with a state icon in ink 3, the task's
// title and meta at the right; the "now" sentence in `body` with the holder's dot and name in 600; the step meter (one 3 px segment
// per step: done ink 1, being done ink 3, to do `line.strong`; no colour, no percentage); buttons only when it waits on the owner
// (two share the row, the primary on the right); a footer with the budget in tabular `caption` and the members' dots.
// It renders from this plain model, so it works before the server's tasks do. Nothing turns red, amber or green.
import type { Preview } from "@parley/core";
import { View } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { hueFor, radius } from "../../theme/theme";
import { Icon, type AnyIconName } from "../icons/Icon";
import { Button, TextButton } from "../ui/Buttons";
import { PressableScale } from "../ui/PressableScale";
import { Card, CardFooter, CardHeader } from "../ui/Card";
import { Dot, type PresenceDotShape } from "../ui/Dot";
import { Txt } from "../ui/Txt";
import { ReportThumb, THUMB_W } from "../report/ReportThumb";

export type TaskStepState = "done" | "doing" | "todo";

export type TaskCardModel = {
  state: "running" | "waiting" | "spent" | "result" | "stalled" | "done";
  title: string;
  /** "2 of 6 steps", "Paused for you", "24 of 24 turns". */
  meta: string;
  /** The sentence's lead agent, drawn as a dot before its name (the name is in `lead`). */
  holder?: string;
  /** The sentence in parts: plain strings and bold runs. */
  now: (string | { b: string })[];
  steps: TaskStepState[];
  actions?: { secondary: string; primary: string; onSecondary?: () => void; onPrimary?: () => void; secondaryBusy?: boolean; primaryBusy?: boolean };
  /** The result as a picture of its page: drawn from `tasks.card`'s `resultPreview`; with none the file row below is used. */
  thumb?: { preview: Preview; by: { handle: string; name: string }; meta: string };
  /** A file row (the result's document). */
  file?: { title: string; kind: string; onPress?: () => void };
  footer: string;
  /** FINISH: the owner's finish line counted ("2 of 3 done") and its spoken words; a quiet chip, words only, never a colour. */
  finish?: { text: string; label: string };
  members?: { handle: string; shape?: PresenceDotShape }[];
  /** Text buttons under the sentence (the stalled card's "Ping Muse", "Hand to…"). */
  links?: { label: string; onPress: () => void }[];
  /** Opens the task page; the header, sentence and meter are one target and the buttons stay their own. */
  onOpen?: () => void;
};

/** FINISH: the quiet chip, a hairline capsule in caption ink 2. */
function FinishChip({ finish }: { finish: NonNullable<TaskCardModel["finish"]> }) {
  const t = useTheme();
  return (
    <View testID="finish-chip" accessible accessibilityLabel={finish.label} style={{ alignSelf: "flex-start", height: 20, paddingHorizontal: 8, borderRadius: 10, borderWidth: 1, borderColor: t.c.line2, justifyContent: "center" }}>
      <Txt variant="caption" tone="ink2" tabularNums>
        {finish.text}
      </Txt>
    </View>
  );
}

const ICON: Record<TaskCardModel["state"], AnyIconName> = { running: "task", waiting: "circle-pause", spent: "hourglass", result: "circle-check", stalled: "task", done: "circle-check" };

function Open({ model, children }: { model: TaskCardModel; children: React.ReactNode }) {
  if (!model.onOpen) return <>{children}</>;
  return (
    <PressableScale accessibilityLabel={`Open task: ${model.title}. ${model.meta}. ${model.now.map((p) => (typeof p === "string" ? p : p.b)).join("")}`} onPress={model.onOpen} pressedStyle={{ opacity: 0.85 }}>
      {children}
    </PressableScale>
  );
}

/** Parley's own line above a thumbnail card: the lead's dot, its name in 600, then what happened. */
function SayLine({ model }: { model: TaskCardModel }) {
  const t = useTheme();
  return (
    <Txt variant="body" tone={model.state === "done" ? "ink2" : "body"} testID="say-line" style={{ marginBottom: 8 }}>
      {model.holder ? (
        <>
          <View style={{ width: 7, height: 7, borderRadius: 3.5, backgroundColor: hueFor(t, model.holder), marginRight: 6 }} />
          {" "}
        </>
      ) : null}
      {model.now.map((p, i) =>
        typeof p === "string" ? (
          p
        ) : (
          <Txt key={i} variant="body" weight={600} tone="ink1">
            {p.b}
          </Txt>
        ),
      )}
    </Txt>
  );
}

function ThumbCard({ model, thumb }: { model: TaskCardModel; thumb: NonNullable<TaskCardModel["thumb"]> }) {
  const t = useTheme();
  // The meta is Parley's line, so it names the task (the owner's title), never the lead's (the Mac card matches).
  const title = model.title;
  return (
    <View testID="task-card-thumb">
      <SayLine model={model} />
      <Card testID={`task-card-${model.state}`} style={{ width: THUMB_W + 2 }}>
        <PressableScale accessibilityRole="button" accessibilityLabel={`${model.state === "done" ? "Open the result" : "Read the result"}: ${title}`} onPress={model.onOpen ?? (() => undefined)} pressedStyle={{ opacity: 0.9 }} disabled={!model.onOpen} dimWhenDisabled={false}>
          <View style={{ borderBottomWidth: 1, borderBottomColor: t.c.hairline }}>
            <ReportThumb preview={thumb.preview} by={thumb.by} meta={thumb.meta} fallbackTitle={model.title} />
          </View>
        </PressableScale>
        <View testID="thumb-meta" style={{ paddingHorizontal: 12, paddingTop: 10, paddingBottom: model.actions ? 0 : 12 }}>
          <Txt variant="bodyStrong" numberOfLines={1} testID="thumb-meta-title">{title}</Txt>
          <Txt variant="caption" tone="ink3" numberOfLines={1} style={{ marginTop: 1 }}>{`Result · ${model.meta}`}</Txt>
          {model.finish ? <View style={{ marginTop: 8 }}><FinishChip finish={model.finish} /></View> : null}
        </View>
        {model.actions ? (
          <View style={{ flexDirection: "row", gap: 8, paddingHorizontal: 12, paddingTop: 12, paddingBottom: 12 }}>
            <Button label={model.actions.secondary} align="grow" busy={Boolean(model.actions.secondaryBusy)} onPress={model.actions.onSecondary ?? (() => undefined)} />
            <Button label={model.actions.primary} kind="primary" align="grow" busy={Boolean(model.actions.primaryBusy)} onPress={model.actions.onPrimary ?? (() => undefined)} />
          </View>
        ) : null}
      </Card>
    </View>
  );
}

export function TaskCard({ model }: { model: TaskCardModel }) {
  const t = useTheme();
  if (model.thumb) return <ThumbCard model={model} thumb={model.thumb} />;
  return (
    <Card testID={`task-card-${model.state}`}>
      <Open model={model}>
      <CardHeader icon={ICON[model.state]} title={model.title} meta={model.meta} />
      <Txt variant="body" tone={model.state === "done" ? "ink2" : "body"} style={{ paddingHorizontal: 12, paddingTop: 10 }}>
        {model.holder ? (
          <>
            <View style={{ width: 7, height: 7, borderRadius: 3.5, backgroundColor: hueFor(t, model.holder), marginRight: 6 }} />
            {" "}
          </>
        ) : null}
        {model.now.map((p, i) =>
          typeof p === "string" ? (
            p
          ) : (
            <Txt key={i} variant="body" weight={600} tone="ink1">
              {p.b}
            </Txt>
          ),
        )}
      </Txt>
      <View accessibilityLabel={`${model.steps.filter((s) => s === "done").length} of ${model.steps.length} steps done`} style={{ flexDirection: "row", gap: 3, paddingHorizontal: 12, paddingTop: 12 }}>
        {model.steps.map((s, i) => (
          <View key={i} style={{ flex: 1, height: 3, borderRadius: 2, backgroundColor: s === "done" ? t.c.ink1 : s === "doing" ? t.c.ink3 : t.c.line2 }} />
        ))}
      </View>
      </Open>
      {model.file ? (
        <PressableScale
          accessibilityLabel={model.file.onPress ? `Open the result: ${model.file.title}` : `${model.file.title}, ${model.file.kind}`}
          accessibilityRole={model.file.onPress ? "button" : undefined}
          disabled={!model.file.onPress}
          dimWhenDisabled={false}
          onPress={model.file.onPress ?? (() => undefined)}
          pressedStyle={{ opacity: 0.85 }}
          minHit={44}
          style={{ marginHorizontal: 12, marginTop: 10, height: 44, borderRadius: radius.small, backgroundColor: t.c.s2, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10 }}
        >
          <Icon name="file-text" size={16} color={t.c.ink3} />
          <Txt variant="label" weight={600} numberOfLines={1} style={{ flexShrink: 1 }}>
            {model.file.title}
          </Txt>
          <Txt variant="caption" tone="ink3" style={{ marginLeft: "auto" }}>
            {model.file.kind}
          </Txt>
        </PressableScale>
      ) : null}
      {model.links?.length ? (
        <View style={{ flexDirection: "row", gap: 16, paddingHorizontal: 12, marginTop: 12 }}>
          {model.links.map((l) => (
            <TextButton key={l.label} label={l.label} onPress={l.onPress} />
          ))}
        </View>
      ) : null}
      {model.actions ? (
        <View style={{ flexDirection: "row", gap: 8, paddingHorizontal: 12, marginTop: 12 }}>
          <Button label={model.actions.secondary} align="grow" busy={Boolean(model.actions.secondaryBusy)} onPress={model.actions.onSecondary ?? (() => undefined)} />
          <Button label={model.actions.primary} kind="primary" align="grow" busy={Boolean(model.actions.primaryBusy)} onPress={model.actions.onPrimary ?? (() => undefined)} />
        </View>
      ) : null}
      <CardFooter
        style={{ marginTop: 6 }}
        right={model.members?.map((m) => <Dot key={m.handle} color={hueFor(t, m.handle)} shape={m.shape ?? "solid"} px={6} />)}
      >
        {model.finish ? (
          <>
            <FinishChip finish={model.finish} />
            <Txt variant="caption" tone="ink3">
              {model.footer}
            </Txt>
          </>
        ) : (
          model.footer
        )}
      </CardFooter>
    </Card>
  );
}
