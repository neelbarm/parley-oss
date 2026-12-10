// Ownership: Artifact viewer — a pushed screen under a glass navigation bar (Close, the name in `headline`, More)
// and, where there is something to step through, a glass dock with a version control. The document is a byline (the author's
// dot and name, "Document, in Main"), the title in `display`, and `read` paragraphs on the ground, in a column the screen minus
// 40. Version switch, pin, copy, share and undo live behind More (v3). Unsupported kinds are one calm sentence and are never
// rendered or run.
import { buildArtifactCardViewModel, MAX_PINS } from "@parley/core";
import * as Clipboard from "expo-clipboard";
import { Link, Redirect, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Platform, ScrollView, Share, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "../../src/components/icons/Icon";
import { Dot } from "../../src/components/ui/Dot";
import { Bar } from "../../src/components/ui/Bar";
import { IconButton } from "../../src/components/ui/Buttons";
import { CodeBlock } from "../../src/components/markdown/CodeBlock";
import { CsvBody, JsonBody } from "../../src/components/report/ArtifactBodies";
import { splitLede } from "../../src/components/report/artifactReader";
import { Hero } from "../../src/components/report/Hero";
import { AgentMarkdown } from "../../src/components/markdown/AgentMarkdown";
import { AppMenu } from "../../src/components/ui/AppMenu";
import { Button, TextButton } from "../../src/components/ui/Buttons";
import { PressableScale } from "../../src/components/ui/PressableScale";
import { Txt } from "../../src/components/ui/Txt";
import { useUi } from "../../src/components/ui/UiProvider";
import { BlocksView } from "../../src/components/viewer/Blocks";
import { dropLeadingTitleBlocks, dropLeadingTitleMarkdown } from "../../src/room/viewerTitle";
import { RequireRoom } from "../../src/components/RequireRoom";
import { useRoom } from "../../src/data/RoomContext";
import { useRoomsMaybe } from "../../src/data/RoomsContext";
import { useKeepFromAgents, useTasksBackend } from "../../src/data/tasks/TasksContext";
import { canKeepFromAgents, KEEP_LABEL, KEPT_MARK, KEPT_TOAST, UNKEEP_LABEL, UNKEPT_TOAST } from "../../src/room/keepFromAgents";
import { haptics } from "../../src/lib/haptics";
import { useLinkOpener } from "../../src/lib/useLinkOpener";
import { markViewerOpenEnd } from "../../src/lib/viewerTiming";
import { formatClock } from "../../src/lib/format";
import { draftLabel, fileFooter, footerLabel, isFileKind, isRenderedKind, needsTextContent, parseBlocks, parseCsv, unsupportedKindCopy } from "../../src/room/artifactPreview";
import { FileViewer } from "../../src/components/viewer/FileViewer";
import { useTheme } from "../../src/theme/ThemeProvider";
import { hueFor, radius } from "../../src/theme/theme";
import { useRouter } from "expo-router";
import { Enter } from "../../src/components/ui/Enter";
import { SuggestionBanner, SuggestionDock, SuggestionList, useSuggestionReview, WrittenNotice, type Written } from "../../src/components/suggest/Suggestions";
import { useMarkOpened, useOpenSuggestions, useSuggestBackend } from "../../src/data/suggest/SuggestContext";
import { invalidateShelf } from "../../src/data/placesData";
export { RouteError as ErrorBoundary } from "../../src/components/RoomBoundary";

export default function ArtifactRoute() {
  return (
    <RequireRoom>
      <ArtifactGate />
    </RequireRoom>
  );
}

/** A map, board or list has its own screen: a link to one (a shelf row, a card, a shared address) lands there. */
function ArtifactGate() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { state } = useRoom();
  const kind = state.artifacts[id]?.kind;
  if (kind === "map" || kind === "board" || kind === "list") return <Redirect href={{ pathname: "/live/[id]", params: { id } } as never} />;
  return <ArtifactViewer />;
}

function ArtifactViewer() {
  const t = useTheme();
  const ui = useUi();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const open = useLinkOpener();
  const { id, room } = useLocalSearchParams<{ id: string; room?: string }>();
  const { state, actions } = useRoom();
  const a = state.artifacts[id];
  const versions = state.versions[id];
  const [viewN, setViewN] = useState<number | null>(null);
  const rooms = useRoomsMaybe();
  const keepable = Boolean(useTasksBackend()) && a !== undefined && canKeepFromAgents(a.kind);
  const keep = useKeepFromAgents(id, keepable, a?.ownerOnly);
  const close = () => (router.canGoBack() ? router.back() : router.replace("/"));
  // Opened from Playground, a reload or a shared link: the object's room must become current. Playground opens it before
  // pushing; otherwise this does, when it is one of the owner's rooms.
  const otherRoom = room && state.roomId !== room ? room : null;
  const roomsReady = !rooms || rooms.rooms.status === "ready";
  const canOpenRoom = otherRoom !== null && roomsReady && Boolean(rooms?.actions.canOpen(otherRoom));
  useEffect(() => {
    if (otherRoom && canOpenRoom) rooms?.actions.open(otherRoom);
  }, [otherRoom, canOpenRoom, rooms]);

  useEffect(() => {
    if (a && !versions) actions.ensureArtifact(id);
  }, [a, versions, actions, id]);

  // Suggested edits: only a text document of the owner's own making can be suggested to, never a task's result card.
  // The kinds the server takes a content proposal on (`AGENT_TEXT_KINDS`): blocks too.
  const suggestable = a !== undefined && !a.resultCardOf && (a.kind === "markdown" || a.kind === "blocks" || a.kind === "code" || a.kind === "csv" || a.kind === "json");
  const suggestBackend = useSuggestBackend();
  const openSuggestions = useOpenSuggestions(id, suggestable);
  const [reviewing, setReviewing] = useState(false);
  const [written, setWritten] = useState<(Written & { content?: string }) | null>(null);
  const [undoing, setUndoing] = useState(false);
  const proposal = openSuggestions?.[0] ?? null;
  const review = useSuggestionReview({
    backend: suggestBackend,
    proposal: reviewing ? proposal : null,
    headVersion: a?.currentVersion ?? 0,
    onWritten: (w) => {
      // The demo room has no server to read the new version back from, so it is written here from what the demo backend returned.
      let version = w.version;
      if (w.content !== undefined && actions.demoAddVersion && a) version = actions.demoAddVersion(id, w.content, "owner");
      setWritten({ ...w, version });
      setReviewing(false);
      setViewN(null);
      invalidateShelf();
    },
  });
  useMarkOpened(id, a !== undefined, invalidateShelf);
  const shownN = viewN ?? a?.currentVersion ?? 1;
  const version = versions?.find((v) => v.n === shownN);
  const content = version ? state.content[version.id] : undefined;
  useEffect(() => {
    if (version && content === undefined && needsTextContent(version.kind)) void actions.loadContent(version.id);
  }, [version, content, actions]);

  const vm = useMemo(
    () =>
      a
        ? buildArtifactCardViewModel({
            artifact: a,
            latestVersion: version ? { ...version, kind: a.kind, artifactId: id, sha256: "0".repeat(64) } : null,
            ...(a.kind === "blocks" && content ? { blocksJsonText: content } : {}),
            isPinned: a.pinOrder !== null,
          })
        : null,
    [a, version, content, id],
  );

  const closeButton = <IconButton icon="x" label="Close" iconSize={20} onPress={close} />;
  const gone = (
    <View style={{ flex: 1, padding: 28, paddingTop: insets.top + 16, backgroundColor: t.c.s1 }}>
      <View style={{ alignItems: "flex-end" }}>{closeButton}</View>
      <View style={{ flex: 1, justifyContent: "center" }}>
        <Txt variant="body" tone="ink2">
          This document isn't in the room anymore.
        </Txt>
      </View>
    </View>
  );

  // A room the owner can't open (archived, not the owner's, or the list says no): say so rather than wait forever.
  if (otherRoom && roomsReady && !canOpenRoom) return gone;
  // The object's own room is becoming current: wait for it rather than say it is gone, with Close always there.
  if (room && (state.roomId !== room || (state.status === "loading" && !a))) {
    return (
      <View testID="viewer-waiting" style={{ flex: 1, padding: 28, paddingTop: insets.top + 16, backgroundColor: t.c.s1 }}>
        <View style={{ alignItems: "flex-end" }}>{closeButton}</View>
      </View>
    );
  }

  if (!a || !vm) return gone;

  const pinnedCount = Object.values(state.artifacts).filter((x) => x.pinOrder !== null).length;
  const sortedVersions = [...(versions ?? [])].sort((x, y) => y.n - x.n);
  const copyText = a.kind === "link" ? (version?.url ?? "") : (content ?? "");
  const doc = a.kind === "blocks" ? parseBlocks(content) : null;
  // Markdown, json and csv open in the editorial reader (the hero, the serif); the other kinds keep the plain header.
  const editorial = a.kind === "markdown" || a.kind === "json" || a.kind === "csv";
  const mdParts = a.kind === "markdown" && content !== undefined ? splitLede(dropLeadingTitleMarkdown(content, a.title)) : null;
  const csvRows = a.kind === "csv" && content !== undefined ? parseCsv(content) : null;

  const menu = [
    ...(sortedVersions.length > 1
      ? [{ id: "versions", title: `Version ${shownN}`, icon: "clock" as const, children: sortedVersions.map((v) => ({ id: `v:${v.n}`, title: v.n === a.currentVersion ? `${draftLabel(v.n)}, current` : draftLabel(v.n), checked: v.n === shownN })) }]
      : []),
    { id: "pin", title: vm.isPinned ? "Unpin" : "Pin to the top", icon: "pin" as const, disabled: !vm.isPinned && pinnedCount >= MAX_PINS },
    ...(keepable && keep.kept !== null ? [{ id: "keep", title: keep.kept ? UNKEEP_LABEL : KEEP_LABEL, icon: "shield" as const }] : []),
    { id: "copy", title: "Copy", icon: "copy" as const, disabled: !copyText },
    { id: "share", title: "Share…", icon: "share" as const, disabled: !copyText },
    ...(state.supports.undoVersion && a.currentVersion > 1 ? [{ id: "undo", title: `Go back to the ${draftLabel(a.currentVersion - 1)}`, icon: "undo" as const }] : []),
  ];

  const onMenu = async (mid: string) => {
    if (mid.startsWith("v:")) {
      const n = Number(mid.slice(2));
      setViewN(n === a.currentVersion ? null : n);
    } else if (mid === "pin") {
      if (vm.isPinned) {
        actions.unpin(id);
        ui.toast("Unpinned");
      } else {
        const ok = await actions.pin(id);
        haptics.pin();
        ui.toast(ok ? "Pinned to Library" : `Up to ${MAX_PINS} pins`);
      }
    } else if (mid === "keep") {
      try {
        const now = await keep.set(!keep.kept);
        ui.toast(now ? KEPT_TOAST : UNKEPT_TOAST);
      } catch (e) {
        ui.toast(e instanceof Error ? e.message : "That did not save. Try again.");
      }
    } else if (mid === "copy") {
      await Clipboard.setStringAsync(copyText);
      ui.toast("Copied");
    } else if (mid === "share") {
      const ok = await ui.confirm({
        title: "Share outside Parley?",
        message: `“${a.title}” will leave the app through the share sheet.`,
        confirmLabel: "Share",
      });
      if (ok) void Share.share({ title: a.title, message: copyText }).catch(() => undefined);
    } else if (mid === "undo") {
      actions.undoVersion(id);
      setViewN(null);
      ui.toast(`Back to the ${draftLabel(a.currentVersion - 1)}`);
    }
  };

  const undoWritten = async () => {
    if (!suggestBackend || !written || undoing) return;
    setUndoing(true);
    try {
      // The document's own room: `artifacts.revert` refuses a room the artifact is not in.
      const r = await suggestBackend.undo(a.roomId, id);
      if (r.content !== undefined && actions.demoAddVersion) actions.demoAddVersion(id, r.content, "owner");
      setWritten(null);
      setViewN(null);
      invalidateShelf();
      ui.toast(`Version ${r.currentVersion} written: the text of version ${r.restoredVersion}`);
    } catch (e) {
      ui.toast(e instanceof Error && e.message ? e.message : "That did not undo. Try again.");
    } finally {
      setUndoing(false);
    }
  };
  // Undo is offered only while the head is still the version the write made: after that, Go back (a new version too) does the job.
  const canUndoWritten = written !== null && written.version !== null && written.version === a.currentVersion;

  const body = (() => {
    if (reviewing && proposal) return <SuggestionList review={review} proposal={proposal} more={(openSuggestions ?? []).slice(1)} />;
    if (isFileKind(a.kind) && version) {
      return (
        <FileViewer
          key={version.id}
          artifactId={id}
          versionId={version.id}
          kind={a.kind}
          title={a.title}
          author={a.author}
          preview={version.n === a.currentVersion ? (a.preview ?? version.preview) : version.preview}
        />
      );
    }
    if (!isRenderedKind(a.kind)) {
      const calm = unsupportedKindCopy(a.kind);
      return (
        <View style={{ gap: 12 }}>
          <Txt variant="body" tone="ink2">
            {calm.body}
          </Txt>
          {calm.copySource ? (
            <PressableScale
              accessibilityLabel="Copy source"
              disabled={!content}
              onPress={() => {
                void Clipboard.setStringAsync(content ?? "");
                ui.toast("Source copied");
              }}
              style={{ alignSelf: "flex-start", height: 44, paddingHorizontal: 18, borderRadius: 22, backgroundColor: t.c.s2, flexDirection: "row", alignItems: "center", gap: 8 }}
            >
              <Icon name="copy" size={16} color={t.c.ink1} />
              <Txt variant="button" style={{ fontSize: 14 }}>
                Copy source
              </Txt>
            </PressableScale>
          ) : null}
        </View>
      );
    }
    if (a.kind === "link") {
      const url = version?.url ?? "";
      const host = (() => {
        try {
          return new URL(url).host;
        } catch {
          return "";
        }
      })();
      return (
        <View style={{ gap: 12 }}>
          <Txt variant="label">
            {host || "Link"}
          </Txt>
          <Txt variant="code" selectable tone="ink2">
            {url}
          </Txt>
          <Button label="Open in browser" icon="external" onPress={() => open(url)} />
          <Txt variant="caption" tone="ink3">
            Links never open inside Parley. You'll confirm the address first.
          </Txt>
        </View>
      );
    }
    if (content === undefined && version && state.contentFailed[version.id]) {
      return (
        <View style={{ gap: 6 }}>
          <Txt variant="body" tone="ink2">
            This draft didn't load.
          </Txt>
          <TextButton label="Try again" onPress={() => void actions.loadContent(version.id)} style={{ alignSelf: "flex-start" }} />
        </View>
      );
    }
    if (content === undefined) {
      return (
        <Txt variant="caption" tone="ink3" accessibilityLabel="Loading">
          Setting the document…
        </Txt>
      );
    }
    switch (a.kind) {
      case "blocks":
        return doc ? (
          <BlocksView
            doc={dropLeadingTitleBlocks(doc, a.title)}
            ticks={a.ticks ?? {}}
            onTick={(item, done) => actions.tick(id, item, done)}
            // A task's result card is written once, on Accept: its first version's time is when the owner accepted it.
            acceptedAt={a.resultCardOf ? (sortedVersions[sortedVersions.length - 1]?.createdAt ?? version?.createdAt ?? null) : null}
          />
        ) : (
          <Txt variant="body" tone="ink2">
            This document didn't validate, so it isn't shown.
          </Txt>
        );
      case "markdown":
        return <AgentMarkdown text={mdParts ? mdParts.rest : dropLeadingTitleMarkdown(content, a.title)} onLink={open} selectable document editorial author={a.author} />;
      case "code":
        return <CodeBlock code={content} info={a.title} all meta={`v${shownN}`} />;
      case "json":
        return <JsonBody source={content} />;
      case "csv":
        return <CsvBody rows={csvRows ?? []} />;
      default:
        return null;
    }
  })();

  const when = version ? formatClock(version.createdAt) : null;
  const capsBase = isFileKind(a.kind) ? fileFooter(a.kind, shownN, version?.preview ?? a.preview) : footerLabel(a.kind, shownN, doc, a.slug);
  const caps = `${capsBase}${when ? `, ${when}` : ""}`;
  const keptMark = keep.kept ? (
    <View testID="kept-mark" accessibilityLabel={KEPT_MARK} style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 8 }}>
      <Icon name="shield" size={14} color={t.c.ink3} />
      <Txt variant="caption" tone="ink3">
        {KEPT_MARK}
      </Txt>
    </View>
  ) : null;
  const header = (
    <View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 20 }}>
        <Dot color={hueFor(t, a.author)} px={6} />
        <Txt variant="label" weight={500} tone="ink2">
          {a.resultCardOf ? "Parley" : a.author === "owner" ? "You" : vm.authorLabel}
        </Txt>
        <Txt variant="label" weight={400} tone="ink3" numberOfLines={1} style={{ flex: 1 }}>
          {caps}
        </Txt>
      </View>
      <Txt variant="display" accessibilityRole="header" style={{ marginTop: 8 }}>
        {vm.title}
      </Txt>
      {editorial ? null : keptMark}
    </View>
  );
  const topInset = Platform.OS === "ios" ? 8 : insets.top;
  const hero = editorial ? (
    <Hero
      hero={{
        by: { handle: a.author, name: a.resultCardOf ? "Parley" : a.author === "owner" ? "You" : vm.authorLabel },
        meta: caps,
        title: vm.title,
        extraTop: topInset + 44 - 14,
        ...(mdParts?.lede ? { lede: mdParts.lede } : {}),
        ...(csvRows && csvRows[0] ? { chips: [{ label: "Rows", amount: { figure: String(Math.max(0, csvRows.length - 1)) } }, { label: "Columns", amount: { figure: String(csvRows[0].length) } }] } : {}),
      }}
    />
  ) : null;

  return (
    <View style={{ flex: 1, backgroundColor: t.c.ground }} onLayout={markViewerOpenEnd}>
      <ScrollView
        maximumZoomScale={3}
        minimumZoomScale={1}
        bouncesZoom
        contentContainerStyle={{ paddingHorizontal: editorial ? 0 : 20, paddingTop: editorial ? 0 : topInset + 44 + 14, paddingBottom: insets.bottom + 40 + (sortedVersions.length > 1 || reviewing ? 56 : 0), gap: editorial ? 0 : 16 }}
      >
        {hero ?? (Platform.OS === "ios" ? <Link.AppleZoomTarget>{header}</Link.AppleZoomTarget> : header)}
        <View style={editorial ? { paddingHorizontal: 20, paddingTop: 22, gap: 16 } : { gap: 16 }}>
        {editorial ? keptMark : null}
        {viewN !== null ? (
          <Enter kind="fade" style={{ flexDirection: "row", alignItems: "baseline", gap: 12 }}>
            <Txt variant="callout" tone="ink2">{`You're reading the ${draftLabel(viewN)}.`}</Txt>
            <TextButton label="Latest" onPress={() => setViewN(null)} />
          </Enter>
        ) : null}
        {written ? <WrittenNotice w={written} canUndo={canUndoWritten} busy={undoing} onUndo={() => void undoWritten()} onClose={() => setWritten(null)} /> : null}
        {!reviewing && viewN === null && proposal && !written ? <SuggestionBanner proposals={openSuggestions ?? []} onReview={() => setReviewing(true)} /> : null}
        {reviewing ? (
          <TextButton testID="suggestions-close" label="Back to the document" quiet onPress={() => setReviewing(false)} style={{ alignSelf: "flex-start" }} />
        ) : null}
        {vm.hasControlChars ? (
          <Txt variant="caption" tone="ink2">
            Hidden control characters were removed from this document.
          </Txt>
        ) : null}
        <Enter kind="fade">{body}</Enter>
        </View>
      </ScrollView>
      <Bar edge="top" style={{ position: "absolute", top: 0, left: 0, right: 0, paddingTop: topInset }}>
        <View style={{ height: 44, flexDirection: "row", alignItems: "center", paddingHorizontal: 8, gap: 2 }}>
          {closeButton}
          <Txt variant="headline" numberOfLines={1} style={{ flex: 1, paddingLeft: 6 }}>
            {vm.title}
          </Txt>
          <AppMenu items={menu} onSelect={(mid) => void onMenu(mid)} accessibilityLabel="Artifact actions">
            <View style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
              <Icon name="more" size={20} color={t.c.ink2} />
            </View>
          </AppMenu>
        </View>
      </Bar>
      {reviewing && proposal ? <SuggestionDock review={review} proposal={proposal} /> : null}
      {!reviewing && sortedVersions.length > 1 ? (
        <Bar edge="bottom" style={{ position: "absolute", left: 0, right: 0, bottom: 0, paddingBottom: Math.max(insets.bottom, 32) + 6 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingTop: 8 }}>
            <AppMenu items={menu.slice(0, 1)} onSelect={(mid) => void onMenu(mid)} accessibilityLabel="Version">
              <View style={{ height: 36, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, borderRadius: radius.button, backgroundColor: t.c.s1, borderWidth: 1, borderColor: t.c.line2 }}>
                <Icon name="history" size={16} color={t.c.ink2} />
                <Txt variant="label" tone="ink1">{`Version ${shownN}`}</Txt>
                <Txt variant="caption" tone="ink3" tabularNums>{`of ${a.currentVersion}${when ? `, ${when}` : ""}`}</Txt>
              </View>
            </AppMenu>
            <View style={{ flex: 1 }} />
            <IconButton icon="copy" label="Copy" raised disabled={!copyText} onPress={() => void onMenu("copy")} />
          </View>
        </Bar>
      ) : null}
    </View>
  );
}
