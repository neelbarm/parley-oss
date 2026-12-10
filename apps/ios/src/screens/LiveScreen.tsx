// Ownership: A map, board or list opened. A pushed screen: back, the title and "a board in
// Wealth", then (a board) its Board and Outline segments, Changes (the clock) and More; the notice row ("3 changes since 9:10 PM", Mark seen); the
// Loose tray and suggestions; the body; the 6-second undo sentence; and the dock, whose field adds to what is in view ("Add a card to Doing"). In
// the past the dock becomes the version stepper and every way to change the object goes (removed, not disabled). Keys work on the web
// (Tab, Return, Space, Delete, arrows, ⌥ arrows, [ ] and ⌘Z). All agent text is plain text; ids never reach the screen.
import { liveOutline } from "@parley/core";
import { useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LooseBar, LooseSheet, LooseTray, PastBar, ChangesSheet, PlacePicker, ProposalReview, VersionDock, AskField, type PickerSpec } from "../components/live/LiveOverlays";
import { KeptNotice, NoticeRow, UndoSentence, WaitingLine } from "../components/live/LiveParts";
import { BoardView, ListView, OutlineView, reviewProposals, runNodeAction, type LiveUi } from "../components/live/LiveRows";
import { MapView } from "../components/live/MapView";
import { Bar } from "../components/ui/Bar";
import { AppMenu } from "../components/ui/AppMenu";
import { IconButton } from "../components/ui/Buttons";
import { Icon } from "../components/icons/Icon";
import { PressableScale } from "../components/ui/PressableScale";
import { Segments } from "../components/ui/Segment";
import { Txt } from "../components/ui/Txt";
import type { MenuItem } from "../components/ui/UiProvider";
import { invalidateShelf } from "../data/placesData";
import { useKeepFromAgents } from "../data/tasks/TasksContext";
import { canKeepFromAgents, KEEP_LABEL, KEPT_TOAST, UNKEEP_LABEL, UNKEPT_TOAST } from "../room/keepFromAgents";
import { useUi } from "../components/ui/UiProvider";
import { haptics } from "../lib/haptics";
import { readItem, writeItem } from "../lib/storage";
import { currentColumn, dockParent, nodeById, opIndent, opOutdent, opShift, opShiftColumn } from "../live/model";
import { MAP_MAX_NODES, mapModeKey, parseMapMode, type MapMode } from "../live/mapView";
import { useLiveController, type LiveController } from "../live/useLiveController";
import { kindCaption, noticeOf, proposalItems } from "../live/words";
import { useTheme } from "../theme/ThemeProvider";
import { radius, space, type, hueFor } from "../theme/theme";

const web = Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {};
type Overlay = { kind: "changes" } | { kind: "review" } | { kind: "loose" } | { kind: "picker"; spec: PickerSpec } | { kind: "ask"; nodeId: string | null } | null;
type KeyEvent = { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean; preventDefault?: () => void; target?: { tagName?: string } };

/** What the dock's field says it adds to: "Add a thought under Route", "Add a card to Doing", "Add a row to This week". */
export function dockLabel(c: LiveController, selectedId: string | null, columnId: string | null): string {
  const doc = c.doc!;
  const parent = dockParent(doc, selectedId, columnId);
  const name = nodeById(doc, parent)?.text;
  if (doc.kind === "map") return name ? `Add a thought under ${name}` : "Add a thought";
  if (doc.kind === "board") return name ? `Add a card to ${name}` : "Add a card";
  return name ? `Add a row to ${name}` : "Add a row";
}

/** `?overlay=review|changes`, `?past=N`, `?mode=outline` and `?mode=map` open a state from the address (QA shots and links). */
export type LiveFlags = { overlay?: "review" | "changes"; past?: number; outline?: boolean; map?: boolean };

export function LiveScreen({ id, flags = {} }: { id: string; flags?: LiveFlags }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const ui = useUi();
  const c = useLiveController(id);
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [mode, setMode] = useState<"board" | "outline">(flags.outline ? "outline" : "board");
  // A map opens on its Outline; the choice the owner made last time (kept per map) replaces that, and the address replaces both.
  const [mapMode, setMapModeState] = useState<MapMode>(flags.map && !flags.outline ? "map" : "outline");
  const setMapMode = (m: MapMode) => {
    setMapModeState(m);
    void writeItem(mapModeKey(id), m).catch(() => undefined);
  };
  useEffect(() => {
    if (flags.map || flags.outline) return;
    let live = true;
    void readItem(mapModeKey(id))
      .then((v) => {
        const m = parseMapMode(v);
        if (live && m) setMapModeState(m);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [id, flags.map, flags.outline]);
  const applied = useRef(false);
  const [columnId, setColumnId] = useState<string | null>(null);
  const [text, setText] = useState("");
  const view = c.view;
  const kept = useKeepFromAgents(id, Boolean(view), view?.artifact.ownerOnly);

  const liveUi: LiveUi = useMemo(
    () => ({
      pickMoveUnder: (nid) => setOverlay({ kind: "picker", spec: { kind: "move-under", id: nid } }),
      pickMoveTo: (nid) => setOverlay({ kind: "picker", spec: { kind: "move-to", id: nid } }),
      askAbout: (nid) => setOverlay({ kind: "ask", nodeId: nid }),
    }),
    [],
  );

  useEffect(() => {
    if (applied.current || !c.view) return;
    applied.current = true;
    if (flags.overlay) setOverlay({ kind: flags.overlay });
    if (flags.past !== undefined && Number.isFinite(flags.past)) void c.enterPast(flags.past);
  }, [c.view]);
  // Leaving an object the owner looked at or changed: the shelf draws its new shape next time.
  useEffect(() => () => invalidateShelf(), []);
  // A board opens on the column that holds the selection.
  useEffect(() => {
    const doc = c.doc;
    if (!doc || doc.kind !== "board" || !c.selected) return;
    const n = nodeById(doc, c.selected);
    if (n?.parentId) setColumnId(n.parentId);
  }, [c.doc, c.selected]);

  if (view === undefined) {
    return (
      <View testID="live-loading" style={{ flex: 1, backgroundColor: t.c.ground, paddingTop: insets.top + 60, paddingHorizontal: 16, gap: 10 }}>
        {[100, 92, 60].map((w) => (
          <View key={w} style={{ height: 8, width: `${w}%`, borderRadius: 4, backgroundColor: t.c.s2 }} />
        ))}
      </View>
    );
  }
  if (view === null || !c.doc || !c.head) {
    return (
      <View testID="live-missing" style={{ flex: 1, backgroundColor: t.c.ground, paddingTop: insets.top + 12, paddingHorizontal: 16, gap: 8 }}>
        <IconButton icon="chevron-left" label="Back" iconSize={24} active onPress={() => (router.canGoBack() ? router.back() : router.replace("/playground"))} />
        <Txt variant="bodyStrong">This is not here any more.</Txt>
        <Txt variant="callout" tone="ink3" style={{ maxWidth: 320 }}>
          It may have been removed, or it belongs to a room you can no longer see.
        </Txt>
      </View>
    );
  }

  const doc = c.doc;
  const kind = doc.kind;
  const notice = !c.readOnly ? noticeOf(view, c.since) : null;
  const rows = liveOutline(doc, { collapsed: c.collapsed }).rows;
  const visible = new Set(rows.map((r) => r.id));
  // A map too large to stay smooth is offered as its Outline alone (WEB11).
  const mapOffered = kind === "map" && doc.nodes.length <= MAP_MAX_NODES;
  const drawnMap = mapOffered && mapMode === "map";
  // The outline shows a one-node suggestion under its row; the drawn map has no rows, so every suggestion goes to the Review line.
  const review = c.readOnly ? [] : reviewProposals(view, drawnMap ? new Set<string>() : visible);
  const outlineMode = (kind === "map" && !drawnMap) || (kind === "board" && mode === "outline");
  const shownColumn = kind === "board" ? currentColumn(doc, columnId, new Set(c.readOnly ? [] : doc.unseen)) : null;
  const dock = dockLabel(c, c.selected, shownColumn);
  const busyAdd = c.busy("add", `${dockParent(doc, c.selected, shownColumn) ?? ""}|${text.trim()}`);

  const submit = async () => {
    const t2 = text.trim();
    if (!t2 || c.readOnly) return;
    const parent = dockParent(doc, c.selected, shownColumn);
    if (parent === null && kind === "board") {
      ui.toast("Add a column first: it is in More.");
      return;
    }
    const got = await c.add(parent, t2);
    if (got) {
      setText("");
      haptics.success();
    }
  };

  const goBack = () => (router.canGoBack() ? router.back() : router.replace("/playground"));

  // ------------------------------------------------------------------------ keys (web, and any hardware keyboard)
  const onKey = (e: KeyEvent) => {
    const tag = e.target?.tagName?.toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    const meta = Boolean(e.metaKey || e.ctrlKey);
    const stop = () => e.preventDefault?.();
    const key = e.key;
    if (meta && key.toLowerCase() === "z") {
      stop();
      void c.doUndo();
      return;
    }
    if (key === "[" && !meta) {
      stop();
      void c.enterPast((c.pastVersion ?? c.head!.version) - 1);
      return;
    }
    if (key === "]" && !meta) {
      stop();
      void c.enterPast((c.pastVersion ?? c.head!.version) + 1);
      return;
    }
    if (key === "Escape") {
      if (c.readOnly) c.backToNow();
      else if (c.draft) c.setDraft(null);
      else if (overlay) setOverlay(null);
      else c.select(null);
      return;
    }
    const at = rows.findIndex((r) => r.id === c.selected);
    if (key === "ArrowDown" || key === "ArrowUp") {
      if (e.altKey && !c.readOnly && c.selected) {
        stop();
        const op = opShift(doc, c.selected, key === "ArrowUp" ? -1 : 1);
        if (op) void c.move(op);
        return;
      }
      stop();
      const next = at < 0 ? (key === "ArrowDown" ? 0 : rows.length - 1) : Math.min(rows.length - 1, Math.max(0, at + (key === "ArrowDown" ? 1 : -1)));
      if (rows[next]) {
        c.select(rows[next]!.id);
        c.focusRow(rows[next]!.id);
      }
      return;
    }
    const cur = at >= 0 ? rows[at]! : null;
    const node = cur ? nodeById(doc, cur.id) : undefined;
    if (key === "ArrowLeft" || key === "ArrowRight") {
      stop();
      if (!cur || !node) return;
      if (e.altKey && !c.readOnly) {
        const op = kind === "board" ? opShiftColumn(doc, node.id, key === "ArrowLeft" ? -1 : 1) : kind === "map" ? (key === "ArrowLeft" ? opOutdent(doc, node.id) : opIndent(doc, node.id)) : null;
        if (op) void c.move(op);
        return;
      }
      if (key === "ArrowLeft") {
        if (cur.childCount > 0 && !cur.collapsed) c.toggleCollapse(cur.id);
        else if (cur.parentId) c.select(cur.parentId);
      } else if (cur.collapsed) c.toggleCollapse(cur.id);
      else if (cur.childCount > 0) c.select(rows[at + 1]?.id ?? cur.id);
      return;
    }
    if (c.readOnly) return;
    if (meta && (key === "]" || key === "[") && node) {
      stop();
      const op = key === "]" ? opIndent(doc, node.id) : opOutdent(doc, node.id);
      if (op) void c.move(op);
      return;
    }
    if (meta && key === "Enter") {
      stop();
      liveUi.askAbout(node ? node.id : null);
      return;
    }
    if (!node || !cur) {
      if (key === "Enter" || key === "Tab") {
        stop();
        c.setDraft({ parentId: null });
      }
      return;
    }
    if (key === "Tab" && !e.shiftKey) {
      stop();
      runNodeAction(c, liveUi, node, "child");
    } else if (key === "Tab" && e.shiftKey) {
      stop();
      const op = opOutdent(doc, node.id);
      if (op) void c.move(op);
    } else if (key === "Enter") {
      stop();
      runNodeAction(c, liveUi, node, cur.container ? "child" : "sibling");
    } else if (key === " " || key === "F2" || key === "e") {
      stop();
      if (kind === "list" && key === " ") {
        if (node.done !== undefined) void c.tick(node.id, !node.done);
      } else runNodeAction(c, liveUi, node, "edit");
    } else if (key === "Delete" || key === "Backspace") {
      stop();
      // The row is about to go: hand selection and focus to a neighbour so the next key still lands (not a descendant of what goes).
      const after = rows.slice(at + 1).find((r) => r.depth <= cur.depth);
      const neighbour = after ?? (at > 0 ? rows[at - 1] : undefined);
      runNodeAction(c, liveUi, node, "remove");
      if (neighbour) {
        c.select(neighbour.id);
        c.focusRow(neighbour.id);
      }
    } else if (key === "m" || key === "M") {
      stop();
      runNodeAction(c, liveUi, node, kind === "map" ? "move-under" : "move-to");
    }
  };

  // ------------------------------------------------------------------------ header and More
  const moreItems: MenuItem[] = [
    ...(kind === "board" ? [{ id: "add-column", title: "Add a column", icon: "plus" as const }] : []),
    ...(kind === "list" ? [{ id: "add-section", title: "Add a section", icon: "plus" as const }] : []),
    { id: "ask-about", title: "Ask about it", icon: "chat" as const },
    {
      id: "ask",
      title: "Ask an agent to expand",
      icon: "at" as const,
      children: (["muse", "instinct", "duet"] as const).map((a) => ({ id: `ask:${a}:expand`, title: a === "muse" ? "Ask Muse" : a === "instinct" ? "Ask Instinct" : "Ask Duet" })),
    },
    ...(kind === "map" && rows.some((r) => r.childCount > 0) ? [{ id: "collapse-all", title: c.collapsed.size > 0 ? "Expand all" : "Collapse all", icon: "chevrons-up-down" as const }] : []),
    ...(canKeepFromAgents(kind) && kept.kept !== null ? [{ id: "keep", title: kept.kept ? UNKEEP_LABEL : KEEP_LABEL, icon: "shield" as const, separatorBefore: true }] : []),
  ];
  const onMore = (mid: string) => {
    if (mid === "add-column") c.setDraft({ parentId: null });
    else if (mid === "add-section") c.setDraft({ parentId: null, section: true });
    else if (mid === "ask-about") setOverlay({ kind: "ask", nodeId: null });
    else if (mid.startsWith("ask:")) {
      const [, who] = mid.split(":") as [string, string];
      void c.ask(null, who, "expand");
    } else if (mid === "collapse-all") {
      const branches = rows.filter((r) => r.childCount > 0).map((r) => r.id);
      if (c.collapsed.size > 0) [...c.collapsed].forEach((x) => c.toggleCollapse(x));
      else branches.forEach((x) => c.toggleCollapse(x));
    } else if (mid === "keep") void kept.set(!kept.kept).then((v) => ui.toast(v ? KEPT_TOAST : UNKEPT_TOAST));
  };
  const wholeRequests = c.requests.filter((r) => r.nodeId === null && (r.status === "open" || r.status === "expired"));

  return (
    <View testID="live-screen" style={{ flex: 1, backgroundColor: t.c.ground }}>
      <Bar edge="top" testID="live-bar" style={{ paddingTop: insets.top }}>
        <View style={{ height: space.navBar, flexDirection: "row", alignItems: "center", paddingLeft: 4, paddingRight: 8, gap: 2 }}>
          <IconButton icon="chevron-left" label="Back" iconSize={24} active onPress={goBack} />
          <View style={{ flex: 1, justifyContent: "center", minHeight: 44 }}>
            <Txt testID="live-title" variant="headline" accessibilityRole="header" numberOfLines={1}>
              {view.artifact.title}
            </Txt>
            <Txt variant="caption" tone="ink3" numberOfLines={1}>
              {kindCaption(kind, view.artifact.roomName)}
              {kept.kept ? ". Kept from agents" : ""}
            </Txt>
          </View>
          <IconButton testID="open-changes-top" icon="history" label="Changes" onPress={() => setOverlay({ kind: "changes" })} />
          {c.readOnly ? null : (
            <AppMenu accessibilityLabel="More" items={moreItems} onSelect={onMore}>
              <View testID="live-more" style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
                <Icon name="more" size={20} color={t.c.ink2} />
              </View>
            </AppMenu>
          )}
        </View>
        {mapOffered ? (
          <View style={{ paddingHorizontal: 12, paddingBottom: 6 }}>
            <Segments
              testID="map-mode"
              items={[
                { key: "map", label: "Map", hint: "Draws the map as a tree to pinch and pan. The Outline reads the same map as a list, and is the one for VoiceOver." },
                { key: "outline", label: "Outline", hint: "The map as a list." },
              ]}
              value={mapMode}
              onChange={setMapMode}
            />
          </View>
        ) : null}
        {kind === "board" ? (
          <View style={{ paddingHorizontal: 12, paddingBottom: 6 }}>
            <Segments
              testID="board-mode"
              items={[
                { key: "board", label: "Board" },
                { key: "outline", label: "Outline" },
              ]}
              value={mode}
              onChange={setMode}
            />
          </View>
        ) : null}
      </Bar>

      {c.readOnly ? <PastBar c={c} /> : notice ? <NoticeRow authors={notice.authors} text={notice.text} busy={c.busy("seen", "all")} showMarkSeen={notice.count > 0 || view.doc.unseen.length > 0} onMarkSeen={() => void c.markSeenAll()} /> : null}

      <View testID="live-keys" style={{ flex: 1 }} {...({ onKeyDown: onKey } as object)}>
        {drawnMap ? (
          // The drawn map keeps the screen: what sits above it is one line each (Loose opens as a sheet), never a clipped tray.
          <View testID="map-strip">
            {c.readOnly || view.doc.loose.length === 0 ? null : <LooseBar c={c} onOpen={() => setOverlay({ kind: "loose" })} />}
            {review.length > 0 ? <ReviewLine compact review={review} doc={view.doc} onPress={() => setOverlay({ kind: "review" })} /> : null}
            {c.readOnly
              ? null
              : wholeRequests.map((r) => (
                  <View key={r.requestId} style={{ marginTop: 8 }}>
                    <RequestWhole c={c} req={r} />
                  </View>
                ))}
          </View>
        ) : (
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 24 }} style={{ flex: 1 }}>
            <LooseTray c={c} onReattach={(nid) => setOverlay({ kind: "picker", spec: { kind: "reattach", ids: [nid] } })} />
            {review.length > 0 ? <ReviewLine review={review} doc={view.doc} onPress={() => setOverlay({ kind: "review" })} /> : null}
            {c.readOnly
              ? null
              : wholeRequests.map((r) => (
                  <View key={r.requestId} style={{ marginTop: 8 }}>
                    <RequestWhole c={c} req={r} />
                  </View>
                ))}
            <View style={{ paddingTop: 8 }}>
              {kind === "list" ? <ListView c={c} ui={liveUi} /> : outlineMode ? <OutlineView c={c} ui={liveUi} /> : <BoardView c={c} ui={liveUi} columnId={shownColumn} setColumnId={setColumnId} />}
            </View>
            {kind === "map" && rows.length === 0 && !c.readOnly ? (
              <View style={{ paddingHorizontal: 16, paddingTop: 12 }}>
                <AppMenu accessibilityLabel="Ask an agent to start" items={(["muse", "instinct", "duet"] as const).map((a) => ({ id: `ask:${a}:expand`, title: a === "muse" ? "Ask Muse" : a === "instinct" ? "Ask Instinct" : "Ask Duet" }))} onSelect={(mid) => void c.ask(null, mid.split(":")[1]!, "expand")}>
                  <View testID="ask-start" style={{ height: 44, paddingHorizontal: 14, borderRadius: radius.button, backgroundColor: t.c.s3, alignItems: "center", justifyContent: "center", alignSelf: "flex-start" }}>
                    <Txt variant="button">Ask an agent to start</Txt>
                  </View>
                </AppMenu>
              </View>
            ) : null}
          </ScrollView>
        )}
        {drawnMap ? <MapView c={c} ui={liveUi} /> : null}

        {c.kept && !c.readOnly ? <KeptNotice kept={c.kept} onAddAsNew={() => void c.addKept()} onDismiss={() => c.setKept(null)} busy={c.busy("add", `${c.kept.parentId ?? ""}|${c.kept.text}${c.kept.section ? "|s" : ""}`)} /> : null}
        {c.undo && !c.readOnly ? <UndoSentence text={`${c.undo.text}`} busy={c.busy("undo")} onUndo={() => void c.doUndo(c.undo!)} onGone={() => c.setUndo(null)} /> : null}

        <Bar edge="bottom" testID="live-dock" style={{ paddingBottom: Math.max(insets.bottom, 8) }}>
          {c.readOnly ? (
            <VersionDock c={c} onChanges={() => setOverlay({ kind: "changes" })} />
          ) : (
            <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 8 }}>
                <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44, borderRadius: radius.button, borderWidth: 1, borderColor: t.c.line2, paddingLeft: 12, paddingRight: 4, backgroundColor: t.c.ground }}>
                  <Icon name="plus" size={18} color={t.c.ink3} />
                  <TextInput
                    testID="dock-field"
                    value={text}
                    onChangeText={setText}
                    placeholder={dock}
                    placeholderTextColor={t.c.ink3}
                    accessibilityLabel={dock}
                    returnKeyType="send"
                    blurOnSubmit={false}
                    onSubmitEditing={() => void submit()}
                    selectionColor={t.c.selection}
                    keyboardAppearance={t.isDark ? "dark" : "light"}
                    style={{ flex: 1, ...type.body, color: t.c.ink1, paddingVertical: 10, ...web }}
                  />
                  <PressableScale testID="dock-send" accessibilityRole="button" accessibilityLabel="Add" accessibilityState={{ disabled: text.trim().length === 0, busy: busyAdd }} disabled={text.trim().length === 0 || busyAdd} dimWhenDisabled={false} onPress={() => void submit()} visualSize={{ width: 36, height: 36 }} style={{ width: 36, height: 36, borderRadius: radius.small, alignItems: "center", justifyContent: "center", backgroundColor: text.trim().length ? t.c.primary : t.c.s3 }}>
                    <Icon name="arrow-up" size={18} color={text.trim().length ? t.c.onPrimary : t.c.ink4} />
                  </PressableScale>
                </View>
              </View>
            </KeyboardAvoidingView>
          )}
        </Bar>
      </View>

      {overlay?.kind === "changes" ? <ChangesSheet c={c} onClose={() => setOverlay(null)} onReview={() => setOverlay({ kind: "review" })} /> : null}
      {overlay?.kind === "loose" ? (
        <LooseSheet c={c} onClose={() => setOverlay(null)} onReattach={(nid) => setOverlay({ kind: "picker", spec: { kind: "reattach", ids: [nid] } })} />
      ) : null}
      {overlay?.kind === "review" ? <ProposalReview c={c} proposals={c.view!.proposals} onClose={() => setOverlay(null)} /> : null}
      {overlay?.kind === "picker" ? <PlacePicker c={c} spec={overlay.spec} onClose={() => setOverlay(null)} /> : null}
      {overlay?.kind === "ask" ? <AskField c={c} nodeId={overlay.nodeId} onClose={() => setOverlay(null)} /> : null}
    </View>
  );
}

/** A request about the whole object: its waiting sentence sits above the body. */
function RequestWhole({ c, req }: { c: LiveController; req: LiveController["requests"][number] }) {
  return <WaitingLine req={req} nodeText={null} indent={16} busy={c.busy("cancel", req.requestId)} onCancel={() => void c.cancelRequest(req)} />;
}


/** "3 suggestions from Muse. Review": one line above the body. Dashed in the outline (a proposal's edge); on the drawn map a row like Loose's. */
export function suggestionsLine(review: ReturnType<typeof reviewProposals>, doc: Parameters<typeof proposalItems>[1]): string {
  const n = review.reduce((sum, p) => sum + Math.max(1, proposalItems(p.ops, doc).length), 0);
  const names = [...new Set(review.map((p) => (p.author === "muse" ? "Muse" : p.author === "instinct" ? "Instinct" : p.author === "duet" ? "Duet" : p.author === "dots" ? "Dots" : "Host")))];
  return `${n} ${n === 1 ? "suggestion" : "suggestions"} from ${names.join(" and ")}`;
}

function ReviewLine({ review, doc, onPress, compact = false }: { review: ReturnType<typeof reviewProposals>; doc: Parameters<typeof proposalItems>[1]; onPress: () => void; compact?: boolean }) {
  const t = useTheme();
  const words = suggestionsLine(review, doc);
  if (compact) {
    return (
      <PressableScale testID="review-suggestions" accessibilityRole="button" accessibilityLabel={`${words}. Review`} onPress={onPress} visualSize={{ height: 44 }} style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, borderBottomWidth: 1, borderBottomColor: t.c.hairline }}>
        <View style={{ flexDirection: "row", gap: 3 }}>
          {[...new Set(review.map((p) => p.author))].map((a) => (
            <View key={a} style={{ width: 8, height: 8, borderRadius: 4, borderWidth: 1, borderStyle: "dashed", borderColor: hueFor(t, a) }} />
          ))}
        </View>
        <Txt variant="label" tone="ink2" numberOfLines={1} style={{ flex: 1 }}>
          {words}
        </Txt>
        <Txt variant="labelStrong">Review</Txt>
      </PressableScale>
    );
  }
  return (
    <PressableScale testID="review-suggestions" accessibilityRole="button" accessibilityLabel={`${review.length === 1 ? "1 suggestion" : `${review.length} suggestions`}. Review`} onPress={onPress} visualSize={{ height: 48 }} style={{ marginHorizontal: 16, marginTop: 12, minHeight: 48, borderRadius: radius.card, borderWidth: 1, borderStyle: "dashed", borderColor: t.c.ink4, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12 }}>
      <Txt variant="body" style={{ flex: 1 }}>
        {words}
      </Txt>
      <Txt variant="labelStrong">Review</Txt>
    </PressableScale>
  );
}
