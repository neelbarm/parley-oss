// Ownership: the file card in the thread — one card anatomy for every kind: a 32 px header (kind icon, title,
// meta, at most one icon button), the kind's body, and a footer only when there is something to say. Clicking the card opens the
// viewer; the title is the keyboard and screen-reader way in. Previews of tables and code are hidden from assistive tech.
import { COPY, extractChecklistProgress } from "@parley/core";
import { useMemo, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { toast } from "sonner";
import type { ArtifactKind } from "../../data/types";
import { useBackend, useRoom } from "../../data/RoomContext";
import { useUi } from "../../app/uiStore";
import { Count, Meter } from "../../ui/Count";
import { Icon } from "../../ui/icons";
import { reportExcerpt } from "../report/reportModel";
import { ContextMenu, isContextMenuKey, anchorFor, type ContextMenuAnchor } from "../../ui/ContextMenu";
import { KeptMark, useKeepToggle } from "../tasks/keepFromAgents";
import { LiveCard } from "../live/LiveCard";
import { isLiveKind } from "../live/liveModel";
import { CardFooter, CardHeader } from "./Card";
import { addedLineIndexes, codeLanguage, codeText, CodeLines, splitLines } from "./CodeLines";
import { openArtifactWithTransition } from "./openArtifact";
import { kindIcon, kindLabel } from "./kinds";
import { formatMediaTime, mediaPlayback, useMediaPlayback } from "./mediaPlayback";
import { useArtifactContent } from "./useArtifactContent";
import { formatPreviewBytes, officeKindSentence, previewCategoryForKind } from "./previews/kindMap";
import { ImagePreview } from "./previews/ImagePreview";
import { AudioPreview } from "./previews/AudioPreview";
import { VideoPreview } from "./previews/VideoPreview";
import { PdfPreview } from "./previews/PdfPreview";
import { csvRowCount, CsvMiniPreview, MarkdownCardPreview, UntrustedHtmlSentence } from "./previews/TextPreviews";

/** Lines a code card shows before "Show all N lines". */
export const CODE_CARD_LINES = 12;

export function draftOrdinal(n: number): string {
  if (n <= 1) return "first draft";
  if (n === 2) return "second draft";
  if (n === 3) return "third draft";
  return `draft ${n}`;
}

export function cardKindWord(kind: ArtifactKind, title: string): string {
  if (kind === "blocks") return /memo/i.test(title) ? "memo" : /today/i.test(title) ? "brief" : "document";
  return kindLabel(kind).toLowerCase();
}

export function capitalize(s: string): string {
  return s ? s[0]!.toUpperCase() + s.slice(1) : s;
}

export function linkHost(url: string | null | undefined): string {
  if (!url) return "";
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

/** The first prose of a block document: text, callouts and checklist items, as plain lines. */
function blocksLede(text: string | null): string[] {
  if (!text) return [];
  try {
    const parsed = JSON.parse(text) as { blocks?: Array<{ type: string; text?: string; items?: Array<{ text?: string }> }> };
    const out: string[] = [];
    for (const b of parsed.blocks ?? []) {
      // The lead's text on a result card: its lede (or first paragraph), as plain words.
      if (b.type === "report" && b.text) out.push(reportExcerpt(b.text));
      if ((b.type === "text" || b.type === "callout") && b.text) out.push(b.text.replace(/[*_`#>]/g, "").trim());
      if (b.type === "checklist") for (const i of b.items ?? []) if (i.text) out.push(i.text);
      if (out.length >= 3) break;
    }
    return out.slice(0, 3);
  } catch {
    return [];
  }
}

/** Clicks on the card open it, except clicks on a control inside it (play, seek, copy, a video's bar). */
function fromControl(e: MouseEvent<HTMLElement>): boolean {
  const target = e.target as HTMLElement | null;
  const hit = target?.closest("button, a, input, video, [role=slider]");
  return Boolean(hit && !hit.classList.contains("artifact-card-open"));
}

/** A map, board or list draws itself from its stored shape; everything else is a file or document card. */
export function ArtifactCard({ artifactId }: { artifactId: string }) {
  const a = useRoom((s) => s.artifacts[artifactId]);
  if (a && isLiveKind(a.kind)) return <LiveCard a={a} />;
  return <FileArtifactCard artifactId={artifactId} />;
}

function FileArtifactCard({ artifactId }: { artifactId: string }) {
  const backend = useBackend();
  const a = useRoom((s) => s.artifacts[artifactId]);
  const active = useUi((u) => u.openArtifactId === artifactId);
  const { detail, text } = useArtifactContent(a ? artifactId : null);
  const category = a ? previewCategoryForKind(a.kind) : "file";
  const isCode = category === "code";
  const prevN = a && isCode && a.currentVersion > 1 ? a.currentVersion - 1 : null;
  const prev = useArtifactContent(prevN !== null ? artifactId : null, prevN);
  const [measuredPages, setMeasuredPages] = useState<number | null>(null);
  const keepToggle = useKeepToggle(a ? artifactId : null, a?.kind ?? null, a?.ownerOnly);
  const [menu, setMenu] = useState<ContextMenuAnchor | null>(null);
  const playingThis = useMediaPlayback((s) => s.active?.artifactId === artifactId && s.active.kind === "audio");

  const code = useMemo(() => {
    if (!a || !isCode || text === null) return null;
    const shown = codeText(a.kind, text);
    return {
      lines: splitLines(shown),
      added: prevN !== null && prev.text !== null ? addedLineIndexes(codeText(a.kind, prev.text), shown) : new Set<number>(),
      raw: shown,
    };
  }, [a, isCode, text, prevN, prev.text]);

  if (!a) {
    return (
      <div className="c-card artifact-card is-missing" role="note">
        <div className="c-head">
          <Icon name="file" size={16} className="c-kind" />
          <span className="c-title artifact-title">Document unavailable</span>
        </div>
      </div>
    );
  }

  const open = () => openArtifactWithTransition(artifactId);
  const currentVersion = detail?.versions.find((v) => v.n === a.currentVersion) ?? detail?.versions[0] ?? null;
  const versionId = currentVersion?.id ?? null;
  const preview = currentVersion?.preview ?? a.preview ?? null;
  const bytes = preview?.bytes ?? currentVersion?.size ?? 0;
  const size = formatPreviewBytes(bytes);
  const pages = preview?.pageCount ?? measuredPages;
  const durationSec = preview?.durationMs && preview.durationMs > 0 ? preview.durationMs / 1000 : 0;
  const progress = a.kind === "blocks" ? extractChecklistProgress(text ?? undefined, a.ticks) : null;
  const kindWord = cardKindWord(a.kind, a.title);
  const openLabel = `Open ${kindLabel(a.kind)} ${a.title}`;

  const meta = ((): string => {
    switch (category) {
      case "code":
        return `${codeLanguage(a.kind, a.title, text)}, v${a.currentVersion}`;
      case "blocks":
      case "markdown":
        return `${capitalize(kindWord)}, v${a.currentVersion}`;
      case "link":
        return linkHost(currentVersion?.url);
      case "pdf":
        return pages ? `PDF, ${pages} ${pages === 1 ? "page" : "pages"}` : "PDF";
      case "audio":
      case "video":
        return durationSec > 0 ? formatMediaTime(durationSec) : size;
      case "office":
        return officeKindSentence(a.title, bytes).replace(/\.$/, "");
      case "image":
      case "file":
        return size || capitalize(kindWord);
      default:
        return "";
    }
  })();

  const copyCode = () => {
    if (!code) return;
    void navigator.clipboard?.writeText(code.raw).then(
      () => toast("Copied"),
      () => toast.error("Couldn't copy"),
    );
  };

  const title = (
    <button type="button" className="artifact-card-open" onClick={open} aria-label={openLabel}>
      <span className="artifact-title" style={{ viewTransitionName: active ? "none" : `art-title-${artifactId}` }}>
        {a.title}
      </span>
    </button>
  );

  const header = (
    <CardHeader
      icon={kindIcon(a.kind, text)}
      title={title}
      meta={meta}
      action={
        isCode && code ? (
          <button type="button" className="icon-btn icon-btn-compact c-hover-action" aria-label={`Copy ${a.title}`} onClick={copyCode}>
            <Icon name="copy" size={14} />
          </button>
        ) : undefined
      }
    />
  );

  // Footer: only what the header can't say (who filed it, checklist progress, a table's size, more code).
  const footParts: ReactNode[] = [];
  if (keepToggle.keep) footParts.push(<KeptMark key="kept" />);
  if (a.filedBy === "owner") footParts.push(<span key="filed" className="artifact-filed">{COPY.attribution.filedByYou}</span>);
  if (progress && progress.total > 0) {
    footParts.push(
      <span key="progress" className="artifact-progress">
        <Count value={progress.done} total={progress.total} suffix=" done" />
        <Meter done={progress.done} total={progress.total} segments={Math.min(progress.total, 12)} />
      </span>,
    );
  }
  if (category === "csv" && text) {
    const rows = csvRowCount(text);
    footParts.push(<span key="rows" className="tabular">{`${rows} ${rows === 1 ? "row" : "rows"}`}</span>);
  }
  if (code && code.lines.length > CODE_CARD_LINES) {
    footParts.push(
      <button key="all" type="button" className="link-btn quiet c-foot-link" onClick={open}>
        Show all {code.lines.length} lines
      </button>,
    );
  }
  const footer = footParts.length > 0 ? <CardFooter className="artifact-foot">{footParts}</CardFooter> : null;

  const body = ((): ReactNode => {
    switch (category) {
      case "code":
        return code ? (
          <div className="c-body is-flush artifact-card-preview" aria-hidden="true">
            <CodeLines lines={code.lines} added={code.added} limit={CODE_CARD_LINES} className="is-card" />
          </div>
        ) : null;
      case "csv":
        return text ? (
          <div className="c-body is-flush artifact-card-preview preview-csv" aria-hidden="true">
            <CsvMiniPreview text={text} />
          </div>
        ) : null;
      case "blocks": {
        const lede = blocksLede(text);
        return lede.length > 0 ? (
          <div className="c-body artifact-lede">
            {lede.map((l, i) => (
              <span key={i} className="preview-md-line">
                {l}
              </span>
            ))}
          </div>
        ) : null;
      }
      case "markdown":
        return text ? (
          <div className="c-body artifact-lede">
            <MarkdownCardPreview text={text} />
          </div>
        ) : null;
      case "html":
        return (
          <div className="c-body artifact-sentence">
            <UntrustedHtmlSentence kind={a.kind} />
          </div>
        );
      case "image":
        return (
          <div className="c-body is-flush artifact-media-wrap">
            <ImagePreview versionId={versionId} title={a.title} width={preview?.width} height={preview?.height} />
          </div>
        );
      case "pdf":
        return (
          <div className="c-body is-flush artifact-media-wrap is-pdf">
            <PdfPreview versionId={versionId} title={a.title} onPageCount={setMeasuredPages} />
          </div>
        );
      case "audio":
        return (
          <div className="c-body artifact-audio">
            <AudioPreview
              artifactId={artifactId}
              versionId={versionId}
              title={a.title}
              author={a.author}
              durationMs={preview?.durationMs}
              waveform={preview?.waveform}
              sizeBytes={bytes || null}
              compact
            />
          </div>
        );
      case "video":
        return (
          <div className="c-body is-flush artifact-media-wrap">
            <VideoPreview
              artifactId={artifactId}
              versionId={versionId}
              title={a.title}
              author={a.author}
              width={preview?.width}
              height={preview?.height}
              durationMs={preview?.durationMs}
            />
          </div>
        );
      default:
        return null;
    }
  })();

  const onCardClick = (e: MouseEvent<HTMLDivElement>) => {
    if (fromControl(e)) return;
    if (window.getSelection()?.toString()) return;
    if ((e.target as HTMLElement).closest(".artifact-card-open")) return;
    open();
  };

  // Audio cards take Space to play and the arrows to seek, as a group (their controls can't nest in a button).
  const onAudioKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target && target.closest("button, [role=slider]")) return;
    if (e.key === " ") {
      e.preventDefault();
      if (versionId) {
        void mediaPlayback.toggleAudio(backend, {
          artifactId,
          versionId,
          title: a.title,
          author: a.author,
          durationSec,
          hasWaveform: Boolean(preview?.waveform && preview.waveform.length === 48),
          sizeBytes: bytes || null,
        });
      }
    } else if (e.key === "ArrowLeft" && playingThis) {
      e.preventDefault();
      mediaPlayback.seekBy(artifactId, -5);
    } else if (e.key === "ArrowRight" && playingThis) {
      e.preventDefault();
      mediaPlayback.seekBy(artifactId, 5);
    }
  };

  const audio = category === "audio";
  return (
    <div
      className={`c-card artifact-card is-${category} hue-${a.author} ${body ? "" : "is-bare"}`}
      data-active={active}
      data-kind={a.kind}
      onClick={onCardClick}
      onContextMenu={
        keepToggle.offered
          ? (e) => {
              e.preventDefault();
              setMenu({ x: e.clientX, y: e.clientY });
            }
          : undefined
      }
      onKeyDown={
        keepToggle.offered && !audio
          ? (e) => {
              if (isContextMenuKey(e)) {
                e.preventDefault();
                setMenu(anchorFor(e.currentTarget));
              }
            }
          : undefined
      }
      {...(audio ? { role: "group", tabIndex: 0, onKeyDown: onAudioKeyDown, "aria-label": `${a.title}, audio` } : {})}
    >
      {header}
      {body}
      {footer}
      {menu ? (
        <ContextMenu
          anchor={menu}
          label={`${a.title} options`}
          onClose={() => setMenu(null)}
          items={[
            { label: "Open", icon: "arrow-up-right", onSelect: open },
            ...(keepToggle.known ? [{ label: keepToggle.label, icon: "eye-off" as const, onSelect: keepToggle.toggle }] : []),
          ]}
        />
      ) : null}
    </div>
  );
}
