// Ownership: In-thread artifact card — the one card: a 36 px header (kind icon in ink 3, the title, meta at
// the right) over a hairline, then the kind's body: image, video and PDF first page flush under the header; audio is a player
// row; CSV, code and notes show their first lines; a file with no body is the header alone; documents and unknown kinds say
// one sentence. Then a footer in `caption` ink 3 ("audio, 3.2 MB", "memo, draft 2") with provenance last ("filed by you").
import { buildArtifactCardViewModel } from "@parley/core";
import { useEffect, type ReactNode } from "react";
import { Platform, View } from "react-native";
import { useRoomActions, useRoomSelector } from "../../data/RoomContext";
import { useKeepFromAgents, useTasksBackend } from "../../data/tasks/TasksContext";
import { canKeepFromAgents, KEEP_LABEL, KEPT_MARK, KEPT_TOAST, UNKEEP_LABEL, UNKEPT_TOAST } from "../../room/keepFromAgents";
import { AppMenu } from "../ui/AppMenu";
import { useUi } from "../ui/UiProvider";
import {
  artifactPreview,
  cardPreviewRows,
  codeLanguage,
  draftLabel,
  fileFooter,
  fileSentence,
  footerLabel,
  parseBlocks,
  previewKindFor,
  usesFileFooter,
  type PreviewKind,
} from "../../room/artifactPreview";
import { useTheme } from "../../theme/ThemeProvider";
import { radius } from "../../theme/theme";
import { formatDuration } from "../../lib/format";
import { Icon, type AnyIconName } from "../icons/Icon";
import { AudioPreview } from "../previews/AudioPreview";
import { ImagePreview } from "../previews/ImagePreview";
import { MEDIA_INSET, PREVIEW_ERROR } from "../previews/media";
import { PdfPreview } from "../previews/PdfPreview";
import { StopPress } from "../previews/StopPress";
import { CodePreview, CsvPreview, MarkdownPreview } from "../previews/TextPreviews";
import { VideoPreview } from "../previews/VideoPreview";
import { Card, CardBody, CardFooter, CardHeader, Hairline } from "../ui/Card";
import { Txt } from "../ui/Txt";
import { ArtifactLink } from "./ArtifactLink";

/** Provenance after the footer, never in a margin (V4 §9.6a). */
export const FILED_BY_YOU = "filed by you";

export function ArtifactCard({ artifactId }: { artifactId: string }) {
  const t = useTheme();
  // Only this artifact's parts of the room: a streamed chunk elsewhere leaves the card alone.
  const actions = useRoomActions();
  const ui = useUi();
  const a = useRoomSelector((v) => v.state.artifacts[artifactId]);
  const keepable = Boolean(useTasksBackend()) && a !== undefined && canKeepFromAgents(a.kind);
  const keep = useKeepFromAgents(artifactId, keepable, a?.ownerOnly);
  const versions = useRoomSelector((v) => v.state.versions[artifactId]);
  const current = versions?.find((v) => v.n === a?.currentVersion) ?? versions?.[0];
  const currentId = current?.id ?? null;
  const content = useRoomSelector((v) => (currentId ? v.state.content[currentId] : undefined));
  const contentFailed = useRoomSelector((v) => (currentId ? Boolean(v.state.contentFailed[currentId]) : false));

  useEffect(() => {
    if (a && !versions) actions.ensureArtifact(artifactId);
  }, [a, versions, actions, artifactId]);

  if (!a) {
    return <View style={{ height: 76, borderRadius: radius.card, backgroundColor: t.c.s1, borderWidth: 1, borderColor: t.c.hairline }} accessibilityLabel="Loading document" />;
  }
  const kind = previewKindFor(a.kind);
  // The summary's preview is live (a saved waveform arrives here); the version list is fetched once.
  const preview = a.preview ?? current?.preview ?? null;
  const vm = buildArtifactCardViewModel({
    artifact: a,
    latestVersion: current ? { ...current, kind: a.kind, artifactId, sha256: "0".repeat(64) } : null,
    ...(a.kind === "blocks" && content ? { blocksJsonText: content } : {}),
    isPinned: a.pinOrder !== null,
  });
  const n = current?.n ?? a.currentVersion;
  const failed = contentFailed;
  const textFailed = failed && content === undefined;
  const rows = cardPreviewRows(a.kind, content, a.ticks ?? {});
  const doc = a.kind === "blocks" ? parseBlocks(content) : null;
  const lang = kind === "code" ? codeLanguage(a.kind, a.title) : null;
  const base = usesFileFooter(a.kind, preview)
    ? fileFooter(a.kind, n, preview)
    : lang
      ? `${lang}, ${draftLabel(n)}`
      : footerLabel(a.kind, n, doc, a.slug);
  const footer = [base, vm.isPinned ? "pinned" : null, a.filedBy === "owner" ? FILED_BY_YOU : null, keep.kept ? KEPT_MARK.toLowerCase() : null].filter(Boolean).join(", ");
  const progress = vm.checklistProgress;
  // Live rooms fetch the version list after the card mounts: the box (and the player row) is drawn from the summary's
  // preview at once, so nothing jumps when the version id arrives.
  const versionId = current?.id ?? null;
  const media = kind === "image" || kind === "video" || kind === "pdf";

  const lede = (() => {
    if (textFailed) return PREVIEW_ERROR;
    if (kind === "blocks") {
      const l = artifactPreview(a.kind, content, { ticks: a.ticks ?? {} });
      return l === "Loading…" || (progress && rows.length && l.endsWith(" done")) ? null : l;
    }
    if (kind === "link") return artifactPreview(a.kind, content, { url: current?.url ?? null });
    if (kind === "sentence") return fileSentence(a.kind, preview);
    return null;
  })();

  const icon: AnyIconName = KIND_ICON[kind];
  const meta = kind === "audio" ? (preview?.durationMs ? formatDuration(preview.durationMs) : "") : kind === "code" ? [lang, `v${n}`].filter(Boolean).join(", ") : kind === "pdf" ? footer.split(", ").slice(0, 2).join(", ") : kind === "csv" ? "" : `v${n}`;
  // Code and audio say their meta in the header (6.7); the footer returns only to say who filed or pinned them.
  const showFooter = !(kind === "code" || kind === "audio") || a.filedBy === "owner" || vm.isPinned || Boolean(progress) || Boolean(keep.kept);

  return (
    <ArtifactLink artifactId={artifactId} label={`Open ${vm.title}, ${footer}`}>
      <Card testID={`card-${kind}`}>
        <CardHeader
          icon={icon}
          title={vm.title}
          meta={meta || undefined}
          textHidden={WEB}
          {...(keepable && keep.kept !== null
            ? {
                right: (
                  <Control>
                    <AppMenu
                      items={[{ id: "keep", title: keep.kept ? UNKEEP_LABEL : KEEP_LABEL, icon: "shield" }]}
                      onSelect={() => {
                        keep.set(!keep.kept).then(
                          (now) => ui.toast(now ? KEPT_TOAST : UNKEPT_TOAST),
                          (e: unknown) => ui.toast(e instanceof Error ? e.message : "That did not save. Try again."),
                        );
                      }}
                      accessibilityLabel={`${vm.title}: actions`}
                      hitSlop={7}
                    >
                      <View style={{ width: 30, height: 30, alignItems: "center", justifyContent: "center" }}>
                        <Icon name="more" size={16} color={t.c.ink3} />
                      </View>
                    </AppMenu>
                  </Control>
                ),
              }
            : null)}
        />
        {media ? (
          <View style={{ paddingTop: MEDIA_INSET, paddingHorizontal: MEDIA_INSET }} {...(WEB && kind !== "video" ? QUIET : null)}>
            {/* Keyed by version: a new draft mounts a fresh preview (its own link, its own first page). */}
            {kind === "image" ? <ImagePreview key={versionId ?? "none"} versionId={versionId} preview={preview} title={a.title} /> : null}
            {kind === "video" ? <VideoPreview key={versionId ?? "none"} artifactId={artifactId} versionId={versionId} title={a.title} author={a.author} preview={preview} /> : null}
            {kind === "pdf" ? <PdfPreview key={versionId ?? "none"} versionId={versionId} preview={preview} title={a.title} /> : null}
          </View>
        ) : null}
        {kind === "audio" ? (
          <CardBody style={{ paddingVertical: 10 }}>
            <AudioPreview key={versionId ?? "none"} artifactId={artifactId} versionId={versionId} title={a.title} author={a.author} preview={preview} />
          </CardBody>
        ) : null}
        <Quiet>
          {!textFailed && content !== undefined && kind === "csv" ? <CsvPreview content={content} /> : null}
          {!textFailed && content !== undefined && kind === "code" ? <CodePreview kind={a.kind} content={content} /> : null}
          {lede || (!textFailed && content !== undefined && kind === "markdown") || rows.length ? (
            <CardBody style={{ gap: 6 }}>
              {lede ? (
                <Txt variant={kind === "link" ? "caption" : "callout"} tone={kind === "link" ? "ink3" : "ink2"} numberOfLines={kind === "sentence" || kind === "link" ? 3 : 2}>
                  {lede}
                </Txt>
              ) : null}
              {!textFailed && content !== undefined && kind === "markdown" ? <MarkdownPreview content={content} title={a.title} /> : null}
              {rows.map((r, i) => (
                <View key={i} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 4 }}>
                  {r.done !== undefined ? (
                    <View style={{ width: 16, height: 16, borderRadius: 8, alignItems: "center", justifyContent: "center", ...(r.done ? { backgroundColor: t.c.ink3 } : { borderWidth: 1.5, borderColor: t.c.line2 }) }}>
                      {r.done ? <Check size={10} color={t.c.s1} /> : null}
                    </View>
                  ) : null}
                  <Txt variant="callout" numberOfLines={1} style={{ flex: 1 }} tone={r.done ? "ink3" : "ink1"}>
                    {r.text}
                  </Txt>
                </View>
              ))}
            </CardBody>
          ) : null}
          {showFooter ? <Hairline /> : null}
          {showFooter ? (
          <CardFooter>
            <Txt testID="card-footer" variant="caption" tone="ink3" numberOfLines={1} style={{ flex: 1 }}>
              {footer}
            </Txt>
            {progress ? (
              <Txt variant="caption" tone="ink3" tabularNums accessibilityLabel={`${progress.done} of ${progress.total} done`}>
                {`${progress.done} of ${progress.total} done`}
              </Txt>
            ) : null}
          </CardFooter>
          ) : null}
        </Quiet>
      </Card>
    </ArtifactLink>
  );
}

const WEB = Platform.OS === "web";
const QUIET = { "aria-hidden": true } as const;

/**
 * Web (NEST): a control of the card's own (the keep menu) takes pointers above the open target, which lies under the card.
 * iPhone: as it was, inside the open link, where native presses nest safely.
 */
function Control({ children }: { children: ReactNode }) {
  return WEB ? <StopPress>{children}</StopPress> : <>{children}</>;
}

/**
 * Web: what the open target's label stands for, kept from screen readers so the card still reads as one "Open …" item, as it
 * did inside the old button. iPhone: as it was (the open link is one accessible element already).
 */
function Quiet({ children }: { children: ReactNode }) {
  return WEB ? <View {...QUIET}>{children}</View> : <>{children}</>;
}

const KIND_ICON: Record<PreviewKind, AnyIconName> = {
  blocks: "file-text",
  image: "image",
  audio: "audio",
  video: "video",
  pdf: "file-text",
  csv: "table",
  code: "file-code",
  markdown: "file-text",
  link: "link",
  sentence: "file",
};

function Check({ size, color }: { size: number; color: string }) {
  return <Icon name="check" size={size} color={color} stroke={2} />;
}
