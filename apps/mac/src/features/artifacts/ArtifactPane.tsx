// Ownership: the side pane — solid ground with a hairline on its left; a 52 px header (kind icon, title in
// headline, meta in caption, Copy, Download, More, Close); the viewer; a 44 px footer with the version stepper ("Version 2 by
// Instinct, 10:37 PM" and two chevrons). Esc closes it.
import { Menu } from "@base-ui/react/menu";
import { COPY, MAX_PINS, PARTICIPANT_DEFAULTS, type ParticipantHandle } from "@parley/core";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useBackend, useRoom } from "../../data/RoomContext";
import { saveTextFile } from "../../platform/native";
import { IconButton, Segmented } from "../../ui/controls";
import { Dot } from "../../ui/Dot";
import { Icon } from "../../ui/icons";
import { formatClock } from "../../ui/time";
import { Markdown } from "../room/Markdown";
import { capitalize, cardKindWord } from "./ArtifactCard";
import { BlocksView, DocByline, hasReportBlocks, reportLead } from "./Blocks";
import { DocHero } from "../report/DocHero";
import { CardLoading } from "./Card";
import { addedLineIndexes, codeLanguage, codeText } from "./CodeLines";
import { kindIcon, NATIVE_KINDS } from "./kinds";
import { openArtifactWithTransition } from "./openArtifact";
import { KeptMark, useKeepToggle } from "../tasks/keepFromAgents";
import { useCrossRoomItem, useCrossRoomPinCount } from "./crossRoom";
import { SuggestionsView, WrittenCapsule, useSuggestions } from "./Suggestions";
import { VersionSwitcher } from "./VersionSwitcher";
import { useArtifactContent } from "./useArtifactContent";
import { CodeView, CsvView, ImageViewer, JsonView, LaterVersionState, OfficeViewer, PdfReaderViewer } from "./Viewers";
import { AudioPreview } from "./previews/AudioPreview";
import { VideoPreview } from "./previews/VideoPreview";
import { formatMediaTime } from "./mediaPlayback";

function extFor(kind: string, title: string): string {
  if (/\.[a-z0-9]{1,5}$/i.test(title)) return title;
  const ext = kind === "markdown" ? "md" : kind === "json" ? "json" : kind === "csv" ? "csv" : kind === "blocks" ? "json" : "txt";
  return `${title}.${ext}`;
}

function nameOf(handle: ParticipantHandle | string): string {
  return (PARTICIPANT_DEFAULTS as Record<string, { displayName: string } | undefined>)[handle]?.displayName ?? capitalize(String(handle));
}

export function ArtifactPane({ artifactId }: { artifactId: string }) {
  const backend = useBackend();
  const roomSummary = useRoom((s) => s.artifacts[artifactId]);
  const roomPinned = useRoom((s) => s.pins.includes(artifactId));
  const roomPinCount = useRoom((s) => s.pins.length);
  const roomName = useRoom((s) => s.roomName);
  const participants = useRoom((s) => s.participants);
  // An object from another room (opened from Playground): its summary and pins come from its own room.
  const elsewhere = useCrossRoomItem(roomSummary ? null : artifactId);
  const elsewherePinCount = useCrossRoomPinCount(elsewhere?.roomId ?? null);
  const pinned = roomSummary ? roomPinned : Boolean(elsewhere?.pinned);
  const pinCount = roomSummary ? roomPinCount : elsewherePinCount;
  const [viewN, setViewN] = useState<number | null>(null);
  const [lens, setLens] = useState<"suggestions" | "document">("suggestions");
  const keepSummary = roomSummary ?? elsewhere?.artifact;
  const keepToggle = useKeepToggle(artifactId, keepSummary?.kind ?? null, keepSummary?.ownerOnly);
  const { detail, text, blocks, loading, error } = useArtifactContent(artifactId, viewN);
  const summary = roomSummary ?? elsewhere?.artifact ?? detail?.artifact;
  const current = summary?.currentVersion ?? 1;
  const shownN = viewN ?? current;
  const isCode = summary?.kind === "code" || summary?.kind === "json";
  const prevN = isCode && shownN > 1 ? shownN - 1 : null;
  const prev = useArtifactContent(prevN !== null ? artifactId : null, prevN);
  const added = useMemo(() => {
    if (!isCode || text === null || prev.text === null || !summary) return undefined;
    return addedLineIndexes(codeText(summary.kind, prev.text), codeText(summary.kind, text));
  }, [isCode, text, prev.text, summary]);

  // B10: an agent's open suggestions on this document (its own version in view only: an older version is read-only).
  const sg = useSuggestions(artifactId, summary?.kind, current, Boolean(summary) && (viewN === null || viewN === current));
  useEffect(() => setViewN(null), [artifactId]);
  useEffect(() => setLens("suggestions"), [artifactId]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector("[role=dialog],[role=menu]")) openArtifactWithTransition(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!summary) {
    return (
      <aside className="artifact-pane" aria-label="Artifact">
        <header className="pane-head">
          <Icon name="file" size={16} className="pane-kind" />
          <span className="pane-title">{loading ? "Opening…" : "Unavailable"}</span>
          <span className="pane-spacer" />
          <IconButton icon="x" label="Close" shortcut="Esc" onClick={() => openArtifactWithTransition(null)} />
        </header>
        <div className="pane-body">
          {loading ? <CardLoading label="Opening document" /> : <p className="pane-note">This document isn't available.</p>}
        </div>
      </aside>
    );
  }

  const version = detail?.versions.find((v) => v.n === shownN) ?? null;
  const older = detail?.versions.find((v) => v.n === shownN - 1) ?? null;
  const newer = detail?.versions.find((v) => v.n === shownN + 1) ?? null;
  const undoTo = detail?.versions.find((v) => v.n === current - 1) ?? null;
  const exportText = text ?? version?.url ?? "";
  const kindWord = cardKindWord(summary.kind, summary.title);
  const preview = version?.preview ?? summary.preview ?? null;
  const madeBy = version?.madeBy ?? summary.author;

  const meta = (() => {
    switch (summary.kind) {
      case "code":
      case "json":
        return codeLanguage(summary.kind, summary.title, text);
      case "pdf":
        return preview?.pageCount ? `PDF, ${preview.pageCount} ${preview.pageCount === 1 ? "page" : "pages"}` : "PDF";
      case "image":
        return preview?.width && preview.height ? `${preview.width} × ${preview.height}` : "Image";
      case "audio":
      case "video":
        return preview?.durationMs ? formatMediaTime(preview.durationMs / 1000) : capitalize(kindWord);
      default:
        return capitalize(kindWord);
    }
  })();

  const togglePin = async () => {
    try {
      if (pinned) await backend.unpin(artifactId);
      else await backend.pin(artifactId);
      toast(pinned ? "Unpinned" : "Pinned to the sidebar");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't change the pin");
    }
  };
  const copy = () =>
    void navigator.clipboard?.writeText(exportText).then(
      () => toast("Copied"),
      () => toast.error("Couldn't copy"),
    );
  const download = () => void saveTextFile(extFor(summary.kind, summary.title), text ?? "").then((ok) => ok && toast("Saved"));
  const docLike = summary.kind === "blocks" || summary.kind === "markdown";

  const body = (() => {
    if (error) return <p className="pane-note" role="alert">{error}</p>;
    if (!NATIVE_KINDS.has(summary.kind)) return <LaterVersionState kind={summary.kind} url={version?.url ?? null} />;
    switch (summary.kind) {
      case "image":
        return (
          <ImageViewer
            versionId={version?.id ?? null}
            title={summary.title}
            width={preview?.width}
            height={preview?.height}
            bytes={preview?.bytes ?? version?.size}
          />
        );
      case "audio":
        return (
          <div className="viewer-audio">
            <AudioPreview
              artifactId={artifactId}
              versionId={version?.id ?? null}
              title={summary.title}
              author={summary.author}
              durationMs={preview?.durationMs}
              waveform={preview?.waveform}
              sizeBytes={preview?.bytes ?? version?.size ?? null}
              compact={false}
            />
          </div>
        );
      case "video":
        return (
          <VideoPreview
            artifactId={artifactId}
            versionId={version?.id ?? null}
            title={summary.title}
            author={summary.author}
            width={preview?.width}
            height={preview?.height}
            durationMs={preview?.durationMs}
            viewer
          />
        );
      case "pdf":
        return (
          <PdfReaderViewer versionId={version?.id ?? null} title={summary.title} initialPageCount={preview?.pageCount} bytes={preview?.bytes ?? version?.size} />
        );
      case "office":
        return <OfficeViewer title={summary.title} bytes={preview?.bytes ?? version?.size} />;
    }
    if (loading && text === null) return <CardLoading label="Opening document" />;
    if (text === null) return null;
    // Suggestions waiting on this document read inside the same page: the hero, then the changes one by one.
    if (sg.proposal && lens === "suggestions" && (viewN === null || viewN === current))
      return (
        <article className="doc-view is-paged is-suggest">
          <DocHero author={summary.author} where={`${capitalize(kindWord)}, in ${roomName}`} title={summary.title} />
          <SuggestionsView s={sg} headVersion={current} />
        </article>
      );
    switch (summary.kind) {
      case "blocks":
        // A result card with the lead's text in `report` blocks draws its own hero (byline and title included).
        if (blocks && hasReportBlocks(blocks))
          return (
            <article className="doc-view is-report">
              <BlocksView
                doc={blocks}
                ticks={summary.ticks}
                onTick={(id, done) => void backend.tick(artifactId, id, done).catch(() => toast.error("Couldn't save that tick"))}
                report={{ by: reportLead(blocks, participants) ?? { handle: "host", name: "The lead" }, status: `Result, in ${roomName} · Accepted by you, ${formatClock(summary.createdAt)}`, fallbackTitle: summary.title }}
              />
            </article>
          );
        return (
          <article className="doc-view">
            <DocByline author={summary.author} {...(summary.resultCardOf ? { label: "Parley" } : {})} where={`${capitalize(kindWord)}, in ${roomName}`} />
            <h1 className="doc-title">{summary.title}</h1>
            {blocks ? (
              <BlocksView doc={blocks} ticks={summary.ticks} onTick={(id, done) => void backend.tick(artifactId, id, done).catch(() => toast.error("Couldn't save that tick"))} />
            ) : (
              <p className="pane-note">This document doesn't match the block format, so it's shown as text.</p>
            )}
          </article>
        );
      case "markdown":
        // Documents read like pages: the title-only hero, then the safe-markdown tree with display headings.
        return (
          <article className="doc-view is-paged">
            <DocHero author={summary.author} where={`${capitalize(kindWord)}, in ${roomName}`} title={summary.title} />
            <Markdown text={text} className="pane-md doc-prose" />
          </article>
        );
      case "code":
        return (
          <>
            <DocHero author={summary.author} where={`${capitalize(kindWord)}, in ${roomName}`} title={summary.title} />
            <CodeView text={text} title={summary.title} added={added} />
          </>
        );
      case "json":
        return (
          <>
            <DocHero author={summary.author} where={`${capitalize(kindWord)}, in ${roomName}`} title={summary.title} />
            <JsonView text={text} added={added} />
          </>
        );
      default:
        return <CsvView text={text} hero={{ author: summary.author, where: `${capitalize(kindWord)}, in ${roomName}`, title: summary.title }} />;
    }
  })();

  return (
    <aside className="artifact-pane" aria-labelledby="pane-title" data-kind={summary.kind}>
      <header className="pane-head">
        <Icon name={kindIcon(summary.kind, text)} size={16} className="pane-kind" />
        <h2 id="pane-title" className="pane-title" style={{ viewTransitionName: `art-title-${artifactId}` }}>
          {summary.title}
        </h2>
        <span className="pane-meta tabular">{meta}</span>
        <span className="pane-spacer" />
        <IconButton icon="copy" label="Copy" disabled={!exportText} onClick={copy} />
        <IconButton icon="download" label="Download" disabled={!text} onClick={download} />
        <Menu.Root>
          <Menu.Trigger className="icon-btn" aria-label="Artifact actions">
            <Icon name="more" size={16} />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner className="positioner" side="bottom" align="end" sideOffset={6}>
              <Menu.Popup className="menu-surface">
                <Menu.Item className="menu-row" onClick={() => void togglePin()} disabled={!pinned && pinCount >= MAX_PINS}>
                  <Icon name="pin" size={16} />
                  {pinned ? "Unpin" : pinCount >= MAX_PINS ? "Pin (4 of 4 used)" : "Pin"}
                </Menu.Item>
                {keepToggle.offered && keepToggle.known ? (
                  <Menu.Item className="menu-row" onClick={keepToggle.toggle}>
                    <Icon name="eye-off" size={16} />
                    {keepToggle.label}
                  </Menu.Item>
                ) : null}
                {/* `artifacts.revert` writes head minus one again as a new version. Never on a result card: that is Parley's record. */}
                {undoTo && !summary.resultCardOf && summary.kind !== "map" && summary.kind !== "board" && summary.kind !== "list" ? (
                  <Menu.Item
                    className="menu-row"
                    onClick={() =>
                      void backend.revertArtifact(artifactId).then(
                        (ok) => {
                          setViewN(null);
                          if (ok) toast(`Restored v${undoTo.n} as v${current + 1}`);
                          else toast.error("Couldn't restore");
                        },
                        (e: unknown) => toast.error(`Couldn't restore. ${e instanceof Error && e.message ? e.message : "Try again."}`),
                      )
                    }
                  >
                    <Icon name="undo" size={16} /> Undo to v{undoTo.n}
                  </Menu.Item>
                ) : null}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
        <IconButton icon="x" label="Close" shortcut="Esc" onClick={() => openArtifactWithTransition(null)} />
      </header>

      {viewN !== null && viewN !== current ? (
        <p className="pane-notice" role="status">
          Viewing version {viewN} of {current}.{" "}
          <button type="button" className="link-btn" onClick={() => setViewN(null)}>
            Back to latest
          </button>
        </p>
      ) : null}
      {keepToggle.keep ? (
        <p className="pane-notice pane-kept" role="status">
          <KeptMark /> <span>Agents in the room can't read this.</span>
        </p>
      ) : null}
      {summary.hasControlChars ? <p className="pane-notice">Hidden control characters were stripped from this title.</p> : null}
      {sg.proposal && (viewN === null || viewN === current) ? (
        <div className="sg-lens">
          <Segmented<"suggestions" | "document">
            label="Show"
            value={lens}
            onChange={setLens}
            options={[
              { value: "suggestions", label: sg.diff ? `Suggestions, ${sg.diff.items.length}` : "Suggestions" },
              { value: "document", label: "Document" },
            ]}
          />
        </div>
      ) : null}
      <WrittenCapsule s={sg} />

      <div className={`pane-body is-${summary.kind} ${docLike ? "is-doc" : ""}`}>{body}</div>

      <footer className="pane-foot">
        <Dot handle={madeBy} />
        {detail && detail.versions.length > 1 ? (
          <VersionSwitcher versions={detail.versions} shown={shownN} head={current} {...(summary.resultCardOf ? { byLabel: "Parley" } : {})} onPick={(n) => setViewN(n === current ? null : n)} />
        ) : (
          <span className="pane-version tabular">Version {shownN}</span>
        )}
        <span className="pane-version-by tabular">
          by {summary.resultCardOf ? "Parley" : madeBy === "owner" ? "you" : nameOf(madeBy)}
          {/* Known only for a version the owner wrote here: the server keeps no "accepted by" on a document version. */}
          {sg.acceptedVersion === shownN && madeBy !== "owner" ? ", accepted by you" : ""}
          {version ? `, ${formatClock(version.createdAt)}` : ""}
          {summary.filedBy === "owner" ? `, ${COPY.attribution.filedByYou}` : ""}
        </span>
        <IconButton icon="chevron-left" label="Earlier version" disabled={!older} onClick={() => older && setViewN(older.n)} />
        <IconButton icon="chevron-right" label="Later version" disabled={!newer} onClick={() => newer && setViewN(newer.n === current ? null : newer.n)} />
      </footer>
    </aside>
  );
}
