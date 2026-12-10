// Ownership: Typeset renderers for the block catalog inside the artifact viewer: `read` paragraphs, `headline` h2,
// tables as `callout` tabular figures with a `caption` head over hairlines (first column 500), 20 px round checklist boxes with
// a "2 of 5" count, callouts as labelled asides (no tints), link lists and drafts on hairlines.
// Checklist ticks: the box fills ink 3 and the label eases to ink 3; one success haptic when the list completes.
import { inspectUntrustedText, TASK_COPY, type Block, type BlocksArtifact } from "@parley/core";
import * as Clipboard from "expo-clipboard";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { ScrollView, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { haptics } from "../../lib/haptics";
import { useLinkOpener } from "../../lib/useLinkOpener";
import { useMotionPrefs, useTheme } from "../../theme/ThemeProvider";
import { durations, easing, radius } from "../../theme/theme";
import { Icon } from "../icons/Icon";
import { AgentMarkdown } from "../markdown/AgentMarkdown";
import { HeadlineFigure, FactChips } from "../report/FigureBand";
import { EndRule, ReportBody, useReport } from "../report/ReportView";
import { serif, tooBigToArrange } from "../report/serif";
import { formatClock } from "../../lib/format";
import { PressableScale } from "../ui/PressableScale";
import { Txt } from "../ui/Txt";
import { useUi } from "../ui/UiProvider";

type ChecklistItem = Extract<Block, { type: "checklist" }>["items"][number];

/** A document h2: `headline`, with an optional count on the right. */
export function SectionLabel({ text, right }: { text: string; right?: ReactNode }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 22, marginTop: 10 }}>
      <Txt variant="headline" accessibilityRole="header" style={{ flex: 1 }}>
        {text}
      </Txt>
      {right}
    </View>
  );
}

function CheckRow({ item, done, onToggle }: { item: ChecklistItem; done: boolean; onToggle: (done: boolean) => void }) {
  const t = useTheme();
  const { reduceMotion } = useMotionPrefs();
  const v = useSharedValue(done ? 1 : 0);
  useEffect(() => {
    v.value = reduceMotion ? (done ? 1 : 0) : withTiming(done ? 1 : 0, { duration: durations.fast, easing: Easing.bezier(...easing.out) });
  }, [done, reduceMotion, v]);
  const check = useAnimatedStyle(() => ({ opacity: v.value, transform: [{ scale: 0.6 + 0.4 * v.value }] }));
  return (
    <PressableScale
      accessibilityRole="checkbox"
      accessibilityState={{ checked: done }}
      accessibilityLabel={item.text}
      onPress={() => onToggle(!done)}
      style={{ flexDirection: "row", alignItems: "flex-start", gap: 12, paddingVertical: 6, minHeight: 44 }}
    >
      <View style={{ width: 20, height: 20, borderRadius: 10, marginTop: 1, alignItems: "center", justifyContent: "center", ...(done ? { backgroundColor: t.c.ink3 } : { borderWidth: 1.5, borderColor: t.c.line2 }) }}>
        <Animated.View style={check}>
          <Icon name="check" size={12} color={t.c.ground} stroke={2.2} />
        </Animated.View>
      </View>
      <Txt variant="body" tone={done ? "ink3" : "ink1"} style={{ flex: 1 }}>
        {item.text}
      </Txt>
    </PressableScale>
  );
}

function doneOf(items: ChecklistItem[], ticks: Record<string, boolean>): number {
  return items.filter((i) => (i.id in ticks ? Boolean(ticks[i.id]) : Boolean(i.done))).length;
}

function Progress({ items, ticks }: { items: ChecklistItem[]; ticks: Record<string, boolean> }) {
  const done = doneOf(items, ticks);
  return (
    <Txt variant="caption" tone="ink3" tabularNums accessibilityLabel={`${done} of ${items.length} done`} testID="checklist-progress">
      {`${done} of ${items.length}`}
    </Txt>
  );
}

function Checklist({ items, ticks, onTick, labelled }: { items: ChecklistItem[]; ticks: Record<string, boolean>; onTick: (id: string, done: boolean) => void; labelled?: boolean }) {
  const isDone = (i: ChecklistItem) => (i.id in ticks ? Boolean(ticks[i.id]) : Boolean(i.done));
  const doneCount = doneOf(items, ticks);
  const prev = useRef(doneCount);
  useEffect(() => {
    if (doneCount === items.length && prev.current < items.length) haptics.success();
    prev.current = doneCount;
  }, [doneCount, items.length]);
  return (
    <View>
      {labelled ? null : (
        <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
          <Progress items={items} ticks={ticks} />
        </View>
      )}
      <View style={{ marginTop: labelled ? 0 : 4 }}>
        {items.map((item) => (
          <CheckRow key={item.id} item={item} done={isDone(item)} onToggle={(d) => onTick(item.id, d)} />
        ))}
      </View>
    </View>
  );
}

export function Table({ headers, rows, numeric }: { headers: string[]; rows: string[][]; /** Columns of numbers draw right-aligned (the csv viewer). */ numeric?: boolean[] }) {
  const t = useTheme();
  const wide = headers.length > 3;
  const W = wide ? 150 : undefined;
  const cell = (ci: number) => (W ? { width: W } : ci === 0 ? { flex: 1.1 } : { flex: 1 });
  const body = (
    <View style={{ minWidth: "100%" }}>
      <View style={{ flexDirection: "row", paddingTop: 0, paddingBottom: 6 }}>
        {headers.map((h, i) => (
          <View key={i} style={[cell(i), { paddingRight: 12 }]}>
            <Txt variant="caption" weight={500} tone="ink3" style={numeric?.[i] ? { textAlign: "right" } : null}>
              {h}
            </Txt>
          </View>
        ))}
      </View>
      {rows.map((r, ri) => {
        const diverges = r.length > 2 && new Set(r.slice(1).map((c) => c.trim().toLowerCase())).size > 1;
        return (
          <View key={ri} style={{ flexDirection: "row", paddingVertical: 8, borderTopWidth: 1, borderTopColor: t.c.hairline }}>
            {r.map((c, ci) => (
              <View key={ci} style={[cell(ci), { paddingRight: 12 }]}>
                <Txt variant="callout" tabularNums tone={ci === 0 ? "ink1" : "body"} weight={ci === 0 ? 500 : undefined} style={numeric?.[ci] ? { textAlign: "right" } : null}>
                  {c}
                </Txt>
                {diverges && ci === 0 ? (
                  <Txt variant="caption" tone="ink3">
                    answers differ
                  </Txt>
                ) : null}
              </View>
            ))}
          </View>
        );
      })}
    </View>
  );
  return wide ? (
    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
      {body}
    </ScrollView>
  ) : (
    body
  );
}

/**
 * The lead's text on a stored result card (`report` blocks): consecutive blocks are one text, parsed by core and drawn by the
 * report components, so it reads as it did in the reader (lede and figures on the ground here; the viewer's own header is the title).
 */
function ReportRun({ blocks, acceptedAt, leadName }: { blocks: Extract<Block, { type: "report" }>[]; acceptedAt?: number | null; leadName: string | null }) {
  const text = blocks.map((b) => b.text).join("\n");
  const credited = blocks[0]?.credited ?? [];
  const t = useTheme();
  const report = useReport(text, credited);
  const heavy = useMemo(() => tooBigToArrange(report), [report]);
  const [headline, ...chips] = report.figures;
  // Parley's line, from the card's own record (only an accepted task's card holds `report` blocks; the time is when Parley wrote it).
  const byline = acceptedAt != null ? (
    <Txt variant="label" tone="ink3" testID="report-accepted">{`Accepted by you, ${formatClock(acceptedAt)}`}</Txt>
  ) : null;
  if (heavy) {
    // Over the page budget (serif.ts): the text as written, one native text, nothing dropped.
    return (
      <View testID="report-run" style={{ gap: 14 }}>
        {byline}
        <Txt variant="read" tone="body" selectable testID="report-as-written">{inspectUntrustedText(text).displayPlainText}</Txt>
        {leadName ? <EndRule name={leadName} marginTop={10} /> : null}
      </View>
    );
  }
  return (
    <View testID="report-run" style={{ gap: 14 }}>
      {byline}
      {report.title ? <Txt accessibilityRole="header" style={[serif(28, 32, -0.4), { color: t.c.ink1 }]}>{report.title}</Txt> : null}
      {report.lede ? <Txt variant="lede" tone="body">{report.lede}</Txt> : null}
      {headline ? <HeadlineFigure figure={headline} /> : null}
      {chips.length ? <FactChips figures={chips} /> : null}
      <View style={{ marginTop: -14 }}>
        <ReportBody report={report} />
      </View>
      {leadName ? <EndRule name={leadName} marginTop={18} /> : null}
    </View>
  );
}

/** The lead's name from Parley's own "Written by Muse." block just before a report run (the composer writes it), or null. */
function leadNameOf(b: Block | undefined): string | null {
  if (b?.type !== "text") return null;
  const [head = "", tail = ""] = TASK_COPY.result.byLead.split("{name}");
  if (!b.text.startsWith(head) || !b.text.endsWith(tail)) return null;
  const name = b.text.slice(head.length, b.text.length - tail.length).trim();
  return name.length > 0 && name.length <= 40 ? name : null;
}

const CALLOUT_LABEL = { info: "note", tip: "tip", warn: "worth knowing", danger: "careful" } as const;

export function BlocksView({
  doc,
  ticks,
  onTick,
  acceptedAt,
}: {
  doc: BlocksArtifact;
  ticks: Record<string, boolean>;
  onTick: (id: string, done: boolean) => void;
  /** A task's result card: when Parley wrote it on Accept (the lead's `report` run shows "Accepted by you, 4:31 PM"). */
  acceptedAt?: number | null;
}) {
  const t = useTheme();
  const open = useLinkOpener();
  const ui = useUi();
  return (
    <View style={{ gap: 14 }}>
      {doc.blocks.map((b, i) => {
        const prev = doc.blocks[i - 1];
        const next = doc.blocks[i + 1];
        switch (b.type) {
          case "heading":
            return b.level === 1 ? (
              <Txt key={i} variant="display" accessibilityRole="header" style={{ marginTop: 2 }}>
                {b.text}
              </Txt>
            ) : (
              // A label directly over a checklist carries its count and meter on the right (§9.7).
              <SectionLabel key={i} text={b.text} right={next?.type === "checklist" ? <Progress items={next.items} ticks={ticks} /> : undefined} />
            );
          case "text":
            return <AgentMarkdown key={i} text={b.text} onLink={open} selectable document />;
          case "checklist":
            return <Checklist key={i} items={b.items} ticks={ticks} onTick={onTick} labelled={prev?.type === "heading" && prev.level !== 1} />;
          case "table":
            return <Table key={i} headers={b.headers} rows={b.rows} />;
          case "callout":
            return (
              <View key={i} style={{ backgroundColor: t.c.s2, borderRadius: radius.small, paddingVertical: 8, paddingHorizontal: 10, gap: 2 }}>
                <Txt variant="caption" tone="ink3">
                  {b.title ? `${CALLOUT_LABEL[b.tone ?? "info"]}, ${b.title}` : CALLOUT_LABEL[b.tone ?? "info"]}
                </Txt>
                <Txt variant="callout" tone="body">
                  {b.text}
                </Txt>
              </View>
            );
          case "report": {
            // The first block of a run draws the whole run; the rest are part of it.
            if (prev?.type === "report") return null;
            const run: Extract<Block, { type: "report" }>[] = [];
            for (let j = i; doc.blocks[j]?.type === "report"; j += 1) run.push(doc.blocks[j] as Extract<Block, { type: "report" }>);
            return <ReportRun key={i} blocks={run} acceptedAt={acceptedAt ?? null} leadName={leadNameOf(prev)} />;
          }
          case "link_list":
            return (
              <View key={i} style={{ borderTopWidth: 1, borderBottomWidth: 1, borderColor: t.c.hairline }}>
                {b.items.map((l, li) => (
                  <PressableScale
                    key={li}
                    accessibilityRole="link"
                    accessibilityLabel={`${l.label}, ${l.url}`}
                    onPress={() => open(l.url)}
                    style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10, borderTopWidth: li ? 1 : 0, borderTopColor: t.c.hairline }}
                  >
                    <View style={{ flex: 1 }}>
                      <Txt variant="body">
                        {l.label}
                      </Txt>
                      <Txt variant="caption" tone="ink3" numberOfLines={1}>
                        {l.url}
                      </Txt>
                    </View>
                    <Icon name="external" size={16} color={t.c.ink3} />
                  </PressableScale>
                ))}
              </View>
            );
          case "draft":
            return (
              <View key={i} style={{ gap: 10, borderTopWidth: 1, borderBottomWidth: 1, borderColor: t.c.hairline, paddingVertical: 12 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                  <Txt variant="caption" tone="ink3" style={{ flex: 1 }} numberOfLines={1}>
                    {`draft${b.recipient ? ` to ${b.recipient}` : ""}${b.subject ? `, ${b.subject}` : ""}`}
                  </Txt>
                  <PressableScale
                    accessibilityLabel="Copy draft"
                    onPress={() => {
                      void Clipboard.setStringAsync(b.text);
                      ui.toast("Draft copied");
                    }}
                    style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 28, paddingHorizontal: 12, borderRadius: radius.small, backgroundColor: t.c.s3 }}
                    minHit={44}
                    visualSize={{ height: 28, width: 80 }}
                  >
                    <Icon name="copy" size={14} color={t.c.ink2} />
                    <Txt variant="labelStrong">
                      Copy
                    </Txt>
                  </PressableScale>
                </View>
                <Txt variant="read" tone="body" selectable>
                  {b.text}
                </Txt>
              </View>
            );
        }
      })}
    </View>
  );
}
