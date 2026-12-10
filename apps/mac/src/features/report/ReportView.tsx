// Ownership: the arranged result page (direction 4) — the dark hero, sticky section chips, the Arranged line with its
// "As written" toggle, display face section heads, tiles, ledger, tables, the end rule, then Parley's slot (the board card). Everything the
// parse derives is flat on the ground (outline and display face is the lead; fill, elevation and Inter is Parley). Lead text goes through
// typed blocks only: never a markdown or HTML renderer, never a link.
import { TASK_COPY, taskFill, type RBlock, type Section } from "@parley/core";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Dot } from "../../ui/Dot";
import { FactChips, FigureBand, type BandFigure } from "./FigureBand";
import { Ledger } from "./Ledger";
import { Points } from "./Points";
import { Spans } from "./Spans";
import { arrange, countWords, creditName, darkHeroVars, headedSections, sectionId, type Credited } from "./reportModel";

export type ReportLayout = "narrow" | "panel" | "full";
export type ByLine = { handle: string; name: string };

const P = TASK_COPY.present;
const QUOTED = TASK_COPY.result.quotedLine;

/** The hero: one dark surface in both themes. `mini` is the thumbnail's copy of it (no heading level, no live regions). */
export function ReportHero({
  by,
  status,
  title,
  lede,
  figures,
  chips,
  mini,
}: {
  by: ByLine;
  status: ReactNode;
  title: string;
  lede?: string | undefined;
  figures: readonly BandFigure[];
  /** Fact chips with no headline figure (a table's row and column count). */
  chips?: readonly BandFigure[];
  mini?: boolean;
}) {
  const Title = mini ? "p" : "h1";
  return (
    <header className="rd-hero" style={darkHeroVars()}>
      <p className="rd-by">
        <Dot handle={by.handle} />
        <b>{by.name}</b>
        <span>{status}</span>
      </p>
      <Title className="rd-title">{title}</Title>
      {lede ? <p className="rd-lede">{lede}</p> : null}
      <FigureBand figures={figures} />
      {chips ? <FactChips figures={chips} /> : null}
    </header>
  );
}

function Para({ block }: { block: Extract<RBlock, { type: "para" }> }) {
  return (
    <p className={`rd-para ${block.quoted ? "is-quoted" : ""}`}>
      {block.quoted ? QUOTED : null}
      <Spans spans={block.spans} />
    </p>
  );
}

function TableBlock({ block }: { block: Extract<RBlock, { type: "table" }> }) {
  return (
    <div className="rd-table">
      <table className="bt">
        <thead>
          <tr>
            {block.headers.map((h, i) => (
              <th key={i} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {block.rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j} className="tabular">
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ReportBlocks({ blocks }: { blocks: readonly RBlock[] }) {
  return (
    <>
      {blocks.map((b, i) => {
        switch (b.type) {
          case "para":
            return <Para key={i} block={b} />;
          case "points":
            return <Points key={i} block={b} />;
          case "ledger":
            return <Ledger key={i} block={b} />;
          case "table":
            return <TableBlock key={i} block={b} />;
          case "code":
            return (
              <pre key={i} className="rd-codeblock">
                {b.text}
              </pre>
            );
        }
      })}
    </>
  );
}

function SectionBody({ section, index, credited }: { section: Section; index: number; credited: Credited }) {
  const h = section.heading;
  const count = countWords(section);
  return (
    <section className="rd-sec" id={h ? sectionId(index) : undefined} aria-label={h?.text}>
      {h ? (
        <>
          <h2>{h.text}</h2>
          <p className="rd-sub">
            {h.unit ? <span>{h.unit}</span> : null}
            {count ? <span>{count}</span> : null}
            {h.credit ? (
              <span className="rd-credit">
                from <Dot handle={h.credit.handle} small /> <b>{creditName(h.credit.handle, h.credit.words, credited)}</b>
              </span>
            ) : null}
          </p>
        </>
      ) : null}
      <ReportBlocks blocks={section.blocks} />
    </section>
  );
}

export type ReportViewProps = {
  text: string;
  credited: Credited;
  by: ByLine;
  /** The byline's words after the name ("Result, in Main · Not yet accepted"). */
  status: ReactNode;
  layout: ReportLayout;
  /** The task's title: used when the lead wrote none. */
  fallbackTitle: string;
  /** Parley's own card (the board), drawn after the end rule. When given, "From the board" is the last section chip. */
  board?: ReactNode;
};

export function ReportView({ text, credited, by, status, layout, fallbackTitle, board }: ReportViewProps) {
  const { report, arranged } = useMemo(() => arrange(text, credited), [text, credited]);
  const [written, setWritten] = useState(false);
  const showWritten = written && arranged;
  const headed = useMemo(() => headedSections(report), [report]);
  const [current, setCurrent] = useState(0);
  const rootRef = useRef<HTMLElement>(null);
  const title = report.title ?? fallbackTitle;

  // The current chip follows the scroll where the browser can say so (jsdom cannot: the first chip stays current).
  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof IntersectionObserver === "undefined" || showWritten) return;
    const secs = headed.map(({ index }) => root.querySelector<HTMLElement>(`#${sectionId(index)}`)).filter((e): e is HTMLElement => e !== null);
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          const at = secs.indexOf(e.target as HTMLElement);
          if (at >= 0) setCurrent(at);
        }
      },
      { rootMargin: "-56px 0px -60% 0px" },
    );
    secs.forEach((s) => io.observe(s));
    return () => io.disconnect();
  }, [headed, showWritten]);

  const go = (id: string, at: number) => {
    setCurrent(at);
    // An explicit "smooth" in script is not overridden by the reduced-motion `scroll-behavior` rule in base.css, so ask here.
    const still = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    rootRef.current?.querySelector<HTMLElement>(`#${id}`)?.scrollIntoView?.({ block: "start", behavior: still ? "auto" : "smooth" });
  };

  const chipsShown = arranged && !showWritten && headed.length > 1;
  const bodyKey = `${headed.length}`;
  // Full reader, exactly two headed sections and nothing before them: side by side, the board under the second.
  const twoCols = layout === "full" && arranged && !showWritten && headed.length === 2 && report.sections.length === 2;
  const end = (
    <>
      <div className="rd-end">{taskFill(P.endOfText, { name: by.name })}</div>
      {board ? (
        <div className="rd-board" id="rd-board">
          {board}
        </div>
      ) : null}
    </>
  );

  return (
    <article ref={rootRef} className={`rd rd-${layout}`} data-layout={layout} data-testid="report-view">
      <ReportHero by={by} status={status} title={title} lede={arranged && !showWritten ? report.lede : undefined} figures={arranged && !showWritten ? report.figures : []} />

      {chipsShown ? (
        <nav className="rd-jump" aria-label="Sections">
          <div className="rd-jump-in">
            {headed.map(({ section, index }, at) => (
              <button key={index} type="button" className={`rd-jumpchip ${at === current ? "is-on" : ""}`} aria-current={at === current ? "true" : undefined} onClick={() => go(sectionId(index), at)}>
                {section.heading!.text}
              </button>
            ))}
            {board ? (
              <button type="button" className="rd-jumpchip" onClick={() => go("rd-board", headed.length)}>
                <i className="rd-sq" aria-hidden="true" />
                {P.fromBoard}
              </button>
            ) : null}
          </div>
        </nav>
      ) : null}

      {arranged ? (
        <p className="rd-arr">
          <span>{taskFill(P.arranged, { name: by.name })}</span>
          <button type="button" className="rd-toggle" onClick={() => setWritten((w) => !w)}>
            {showWritten ? P.arrangedView : P.asWritten}
          </button>
        </p>
      ) : null}

      <div className="rd-body" key={bodyKey}>
        <div className="rd-lead">
          {showWritten ? (
            <pre className="rd-written">{text}</pre>
          ) : twoCols ? (
            <div className="rd-cols">
              <div className="rd-col">
                <SectionBody section={report.sections[0]!} index={0} credited={credited} />
              </div>
              <div className="rd-col">
                <SectionBody section={report.sections[1]!} index={1} credited={credited} />
                {end}
              </div>
            </div>
          ) : (
            report.sections.map((s, i) => <SectionBody key={i} section={s} index={i} credited={credited} />)
          )}
        </div>
        {twoCols ? null : end}
      </div>
    </article>
  );
}
