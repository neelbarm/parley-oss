// Ownership: The report reader: the lead's text arranged by core's `presentReport` and drawn by fixed components
// (never markup, never a link, never a view per text span), or "As written" (the filed bytes, line breaks kept, in `read`). Hero, sticky
// section chips, the Arranged line with its toggle, serif section heads with unit, count and credit, tiles, ledger and Pick, then the end
// rule and whatever Parley adds under it (`after`, the board card). Accept is bound to `text`, so both views count: both are drawn from it.
import { inspectUntrustedText, presentReport, TASK_COPY, taskFill, type Report, type RBlock, type Section } from "@parley/core";
import { useCallback, useMemo, useRef, useState } from "react";
import { Platform, ScrollView, View, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { withAlpha } from "../ui/Dot";
import { useTheme } from "../../theme/ThemeProvider";
import { radius } from "../../theme/theme";
import { CodeLines } from "../markdown/CodeBlock";
import { PressableScale } from "../ui/PressableScale";
import { Txt } from "../ui/Txt";
import { Table } from "../viewer/Blocks";
import { Hero, type HeroModel } from "./Hero";
import { Ledger } from "./Ledger";
import { Points } from "./Points";
import { SpanText } from "./Spans";
import { tooBigToArrange } from "./serif";
import { Avatar } from "../ui/Avatar";

export type Credited = { handle: string; name: string };

export function creditedKey(c: readonly Credited[]): string {
  return c.map((x) => `${x.handle}:${x.name}`).join("|");
}

/** The report for a text. Stable per (text, credited); the parse is pure, so a re-render never changes the page. */
export function useReport(text: string, credited: readonly Credited[]): Report {
  const key = creditedKey(credited);
  return useMemo(() => presentReport(text, { credited }), [text, key]);
}

function paraCount(section: Section): string | null {
  const b = section.blocks;
  if (b.length === 1 && b[0]!.type === "points") return `${b[0]!.items.length} ${b[0]!.items.length === 1 ? "point" : "points"}`;
  return null;
}

function SectionSub({ section }: { section: Section }) {
  const h = section.heading!;
  const count = paraCount(section);
  const credit = h.credit ? /^from\s+(.+)$/i.exec(h.credit.words) : null;
  if (!h.unit && !count && !h.credit) return null;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
      {h.unit ? <Txt variant="label" tone="ink3">{h.unit}</Txt> : null}
      {h.unit && count ? <Txt variant="label" tone="ink4">·</Txt> : null}
      {count ? <Txt variant="label" tone="ink3">{count}</Txt> : null}
      {(h.unit || count) && h.credit ? <Txt variant="label" tone="ink4">·</Txt> : null}
      {h.credit ? (
        <View testID="credit" accessible accessibilityLabel={h.credit.words} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Txt variant="label" tone="ink3" importantForAccessibility="no">{credit ? "from" : h.credit.words}</Txt>
          <Avatar handle={h.credit.handle} px={16} />
          {credit ? <Txt variant="label" weight={500} tone="ink2" importantForAccessibility="no">{credit[1]}</Txt> : null}
        </View>
      ) : null}
    </View>
  );
}

function Block({ b }: { b: RBlock }) {
  const t = useTheme();
  switch (b.type) {
    case "para":
      return b.quoted ? (
        <View testID="quoted-para" style={{ borderLeftWidth: 2, borderLeftColor: t.c.line2, paddingLeft: 12 }}>
          <SpanText spans={b.spans} variant="read" />
        </View>
      ) : (
        <SpanText spans={b.spans} variant="read" />
      );
    case "points":
      return <Points block={b} />;
    case "ledger":
      return <Ledger block={b} />;
    case "table":
      return (
        <View style={{ borderRadius: radius.card, borderWidth: 1, borderColor: t.c.line2, padding: 14 }}>
          <Table headers={b.headers} rows={b.rows} />
        </View>
      );
    case "code":
      // The lead's code is the lead's: an outline like a tile, never Parley's code card (its header and Copy button are a card and a control).
      return (
        <View testID="report-code" style={{ borderRadius: radius.card, borderWidth: 1, borderColor: t.c.line2, paddingVertical: 4 }}>
          <CodeLines code={b.text} info="" />
        </View>
      );
  }
}

/** The arranged sections (no hero): used by the reader and by a stored card's `report` blocks in the viewer. */
export function ReportBody({ report, onSectionLayout }: { report: Report; onSectionLayout?: (i: number, y: number) => void }) {
  const ink1 = useTheme().c.ink1;
  return (
    <>
      {report.sections.map((s, i) => (
        <View key={i} testID={s.heading ? "report-section" : undefined} onLayout={onSectionLayout ? (e: LayoutChangeEvent) => onSectionLayout(i, e.nativeEvent.layout.y) : undefined} style={{ marginTop: s.heading ? 24 : i === 0 ? 18 : 10, gap: 8 }}>
          {s.heading ? (
            // v7: the section's name as a small sans label, its unit, count and credit beside it; the serif is the title's and the points'.
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <Txt accessibilityRole="header" variant="labelStrong" style={{ color: ink1, fontSize: 14 }}>{s.heading.text}</Txt>
              <SectionSub section={s} />
            </View>
          ) : null}
          <View style={{ gap: 10, marginTop: s.heading ? 2 : 0 }}>
            {s.blocks.map((b, j) => (
              <Block key={j} b={b} />
            ))}
          </View>
        </View>
      ))}
    </>
  );
}

/** The end rule: a hairline with "End of Muse's text" at its centre. Everything under it is Parley's. */
export function EndRule({ name, marginTop = 32 }: { name: string; marginTop?: number }) {
  const t = useTheme();
  const words = taskFill(TASK_COPY.present.endOfText, { name });
  return (
    <View testID="end-rule" accessibilityRole="text" accessibilityLabel={words} style={{ flexDirection: "row", alignItems: "center", gap: 10, marginTop }}>
      <View style={{ height: 1, flex: 1, backgroundColor: t.c.line2 }} />
      <Txt variant="caption" tone="ink3" importantForAccessibility="no">{words}</Txt>
      <View style={{ height: 1, flex: 1, backgroundColor: t.c.line2 }} />
    </View>
  );
}

function ParleySquare() {
  const t = useTheme();
  return <View style={{ width: 9, height: 9, borderRadius: 2.5, borderWidth: 1.5, borderColor: t.c.ink2 }} />;
}

export type ReportViewProps = {
  text: string;
  credited: readonly Credited[];
  lead: Credited;
  /** "Result, in Main · Not yet accepted" */
  meta: string;
  fallbackTitle: string;
  /** Parley's part, under the end rule (the board card). */
  after?: React.ReactNode;
  contentBottom?: number;
  testID?: string;
};

export function ReportView({ text, credited, lead, meta, fallbackTitle, after, contentBottom = 24, testID }: ReportViewProps) {
  const t = useTheme();
  const report = useReport(text, credited);
  const [toggled, setWritten] = useState(false);
  // Over the page budget the text is drawn as written, in one native text, and cannot be toggled (nothing is lost; serif.ts).
  const heavy = useMemo(() => tooBigToArrange(report), [report]);
  const written = toggled || heavy;
  const [current, setCurrent] = useState(0);
  const ref = useRef<{ scrollTo: (o: { y: number; animated?: boolean }) => void } | null>(null);
  const bodyY = useRef(0);
  const ys = useRef<Record<number, number>>({});
  const afterY = useRef(0);
  /** The sticky tab header's height, measured (one row, two rows, or none when the page is plain). */
  const headerH = useRef(0);
  const heads = report.sections.map((s, i) => ({ s, i })).filter((x) => x.s.heading);
  const chips = [...heads.map((h) => ({ key: `s${h.i}`, label: h.s.heading!.text, at: () => bodyY.current + (ys.current[h.i] ?? 0) })), ...(after ? [{ key: "board", label: TASK_COPY.present.fromBoard, at: () => bodyY.current + afterY.current, board: true }] : [])];
  const showChips = heads.length >= 2 && !written;
  const title = report.title ?? fallbackTitle;
  const hero: HeroModel = {
    by: { handle: lead.handle, name: lead.name },
    meta,
    title,
    ...(!written && report.lede ? { lede: report.lede } : {}),
    ...(!written && report.figures.length ? { figures: report.figures } : {}),
  };

  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const y = e.nativeEvent.contentOffset.y + headerH.current + 20; // under the sticky header (measured) and a little air
      let at = 0;
      chips.forEach((c, i) => {
        if (c.at() <= y) at = i;
      });
      setCurrent((p) => (p === at ? p : at));
    },
      [chips.length],
  );

  const arranged = !report.plain && !heavy;
  // v7: two rows held at the top as one sticky header. The tab row is the view toggle,
  // Arranged | As written (the one toggle as before: a press switches to the other view, its label names that view), the current one
  // ruled 2 px. Under it, while arranged, the section jumps and From the board as a chip row that scrolls sideways (16 px sides, a fade
  // at the right edge), the section in view in the active pill. Same controls, labels and test IDs.
  const strip = showChips || arranged;
  if (!strip) headerH.current = 0;
  const viewTab = (on: boolean) => ({ height: 44, paddingHorizontal: 10, justifyContent: "center" as const, borderBottomWidth: 2, borderBottomColor: on ? t.c.ink1 : "transparent" });
  return (
    <ScrollView ref={ref as never} testID={testID} stickyHeaderIndices={strip ? [1] : []} onScroll={onScroll} scrollEventThrottle={32} style={{ flex: 1, backgroundColor: t.c.ground }} contentContainerStyle={{ paddingBottom: contentBottom }}>
      <Hero hero={hero} />
      {strip ? (
        <View testID="reader-tabs" onLayout={(e: LayoutChangeEvent) => { headerH.current = e.nativeEvent.layout.height; }} style={{ backgroundColor: t.c.ground, borderBottomWidth: 1, borderBottomColor: t.c.hairline }}>
          {arranged ? (
            <View style={{ height: 45, flexDirection: "row", alignItems: "stretch", paddingHorizontal: 6, borderBottomWidth: showChips ? 1 : 0, borderBottomColor: t.c.hairline }}>
              {/* Two tabs: the current one is a plain selected tab (no handler, so a tap on it changes nothing); the other is the
                  toggle, with the test ID and label the one toggle always had. */}
              {([false, true] as const).map((view) => {
                const on = view === written;
                const label = view ? TASK_COPY.present.asWritten : TASK_COPY.present.arrangedView;
                const inner = <Txt variant="label" weight={on ? 600 : 500} tone={on ? "ink1" : "ink3"} numberOfLines={1}>{label}</Txt>;
                return on ? (
                  <View key={label} testID="view-tab-current" accessible accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{ selected: true }} style={viewTab(true)}>
                    {inner}
                  </View>
                ) : (
                  <PressableScale key={label} accessibilityRole="button" testID="as-written-toggle" accessibilityLabel={label} onPress={() => setWritten((w) => !w)} minHit={44} visualSize={{ height: 44 }} style={viewTab(false)}>
                    {inner}
                  </PressableScale>
                );
              })}
            </View>
          ) : null}
          {showChips ? (
            <View testID="section-chips" style={{ height: 44 }}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }} contentContainerStyle={{ alignItems: "center", gap: 6, paddingHorizontal: 16 }}>
                {chips.map((c, i) => (
                  <PressableScale
                    key={c.key}
                    accessibilityRole="button"
                    accessibilityLabel={`Go to ${c.label}`}
                    accessibilityState={{ selected: i === current }}
                    onPress={() => ref.current?.scrollTo({ y: Math.max(0, c.at() - headerH.current - 2), animated: true })}
                    visualSize={{ height: 28 }}
                    style={{ height: 28, paddingHorizontal: 10, borderRadius: radius.chip, flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1, borderColor: i === current ? "transparent" : t.c.line2, backgroundColor: i === current ? t.c.accentTint : "transparent" }}
                  >
                    {"board" in c ? <ParleySquare /> : null}
                    <Txt variant="label" color={i === current ? t.c.accent : t.c.ink2} numberOfLines={1}>{c.label}</Txt>
                  </PressableScale>
                ))}
              </ScrollView>
              {Platform.OS === "web" ? (
                // The right-edge fade says the row scrolls (decoration; the chips stay whole under it).
                <View pointerEvents="none" style={{ position: "absolute", top: 0, right: 0, bottom: 0, width: 28, ...({ backgroundImage: `linear-gradient(90deg, ${withAlpha(t.c.ground, 0)}, ${t.c.ground})` } as object) }} />
              ) : null}
            </View>
          ) : null}
        </View>
      ) : (
        <View />
      )}
      {arranged ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginHorizontal: 16, marginTop: 14 }}>
          <Txt variant="caption" tone="ink3" style={{ flex: 1 }}>{taskFill(TASK_COPY.present.arranged, { name: lead.name })}</Txt>
        </View>
      ) : null}
      <View testID="report-body" onLayout={(e) => (bodyY.current = e.nativeEvent.layout.y)} style={{ paddingHorizontal: 16, paddingBottom: 28 }}>
        {written ? (
          <Txt variant="read" tone="body" selectable testID="as-written-text" style={{ marginTop: 20 }}>{inspectUntrustedText(text).displayPlainText}</Txt>
        ) : (
          <ReportBody report={report} onSectionLayout={(i, y) => (ys.current[i] = y)} />
        )}
        {after ? (
          <View onLayout={(e) => (afterY.current = e.nativeEvent.layout.y)}>
            <EndRule name={lead.name} />
            <View style={{ marginTop: 16 }}>{after}</View>
          </View>
        ) : null}
      </View>
    </ScrollView>
  );
}
