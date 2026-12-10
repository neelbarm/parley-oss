// Ownership: The drawn map on the phone and web (WEB11): core's tidy layout, left to right, on one plane that
// pan, pinch and a double-tap move. One finger drags, two pinch, a double-tap on the ground fits the whole tree, a tap on a node selects
// it and opens the same menu the outline's rows have (a finger's tap is found by hit-testing in the gesture layer, so it never waits on
// a browser's click; a mouse click and VoiceOver come through the node's own press). The plane moves by one transform written straight to the element, never through
// React state, so a pan re-renders nothing; past 300 nodes only those near the screen are drawn (redrawn when a gesture ends or the view
// has travelled half a screen). Nodes are outlined boxes on the ground (never a fill for an agent's words), with the author's dot and,
// when new, the 2 px line and the word "New"; a selected node has a 2 px ring 2 px off it. All node text is plain text. It opens fitted
// when the tree stays legible, else on the root and its first level; the controls (zoom out, Fit, zoom in) float in a band the open and
// fit views keep clear. The Outline is the same map as a list and what VoiceOver reads.
import { liveLayout, liveName, liveOutline, liveOutlineLabel, type LiveLayoutBox, type LiveNode, type LiveOutlineRow } from "@parley/core";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { PanResponder, Platform, Pressable, View, type GestureResponderEvent, type LayoutChangeEvent } from "react-native";
import Svg, { Path } from "react-native-svg";
import { createGestures, type Touch } from "../../live/mapGestures";
import { MAP_CULL_ABOVE, MAP_GAP_X, clampView, cullBoxes, fitView, hitBox, mapNodeSize, mapRootSize, openView, planeTransition, zoomView, type Size, type View as MapViewState } from "../../live/mapView";
import { attachMapGuards } from "../../live/mapWebGuards";
import { nodeById } from "../../live/model";
import type { LiveController } from "../../live/useLiveController";
import { movedHint } from "../../live/words";
import { useMotionPrefs, useTheme } from "../../theme/ThemeProvider";
import { hueFor, radius } from "../../theme/theme";
import { Icon } from "../icons/Icon";
import { AppMenu } from "../ui/AppMenu";
import { PressableScale } from "../ui/PressableScale";
import { Txt } from "../ui/Txt";
import { elev, useUi, type MenuItem } from "../ui/UiProvider";
import { InlineField, nodeMenu, runNodeAction, VoiceActions, type LiveUi } from "./LiveRows";
import { NewLine, OwnerDot } from "./LiveParts";

const isWeb = Platform.OS === "web";
/** The floating controls: three buttons (40 x 36 drawn, 44 pt to the finger) in a capsule, 12 from the corner. The open and fit views keep the band above it clear. */
const TOOL = 40;
const TOOL_H = 36;
const TOOLS_PAD = 2;
const TOOLS_INSET = 12;
const TOOLS_W = TOOL * 3 + TOOLS_PAD * 2;
const TOOLS_H = TOOL_H + TOOLS_PAD * 2;
const RESERVE = TOOLS_H + TOOLS_INSET;
/** A click that follows a finger's tap (which already opened the node) is not a second tap. */
const GHOST_CLICK_MS = 700;
const ZOOM_STEP = 1.25;
const NO_ACTIONS: { name: string; label: string }[] = [];
const NO_ACTION = () => undefined;
type PlaneEl = { style?: { transform: string; transition?: string }; setNativeProps?: (p: object) => void };
type Box = LiveLayoutBox & { id: string };

/** Writes the view onto the plane without a render: a CSS transform on the web, a native prop on the phone. */
function writePlane(el: PlaneEl | null, v: MapViewState): void {
  if (!el) return;
  if (el.style) el.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.k})`;
  else el.setNativeProps?.({ style: { transform: [{ translateX: v.x }, { translateY: v.y }, { scale: v.k }] } });
}

/** The node menu the outline's rows have, plus collapse (a branch can be folded here too). */
function mapMenu(c: LiveController, node: LiveNode, row: LiveOutlineRow | undefined): MenuItem[] {
  const items = nodeMenu(c, node);
  if (row && row.childCount > 0) items.splice(1, 0, { id: "collapse", title: row.collapsed ? "Open the branch" : "Collapse", icon: "chevron-down" });
  return items;
}

const MapNode = memo(function MapNode({ box, node, row, mine, isNew, selected, moved, actions, onAction, onPress, reg }: { box: Box; node: LiveNode; row: LiveOutlineRow; mine: boolean; isNew: boolean; selected: boolean; moved: string | null; actions: { name: string; label: string }[]; onAction: (name: string) => void; onPress: (id: string) => void; reg: (id: string, el: { focus?: () => void } | null) => void }) {
  const t = useTheme();
  const label = `${moved ? `${moved}. ` : ""}${liveOutlineLabel("map", row)}`;
  return (
    <Pressable
      ref={(el) => reg(node.id, el as unknown as { focus?: () => void } | null)}
      testID={`map-node-${node.text}`}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      accessibilityActions={actions}
      onAccessibilityAction={(e) => onAction(e.nativeEvent.actionName)}
      onPress={() => onPress(node.id)}
      style={{
        position: "absolute",
        left: box.x,
        top: box.y,
        width: box.width,
        height: box.height,
        borderRadius: radius.small,
        borderWidth: 1,
        borderColor: selected ? t.c.ink3 : t.c.line2,
        // The owner's words sit on the owner's own surface; an agent's are never in a filled box.
        ...(mine ? { backgroundColor: t.c.s2 } : {}),
        flexDirection: "row",
        alignItems: "center",
        gap: 7,
        paddingHorizontal: 10,
      }}
    >
      {isNew ? (
        <View pointerEvents="none" style={{ position: "absolute", left: -1, top: -1, bottom: -1, width: 8, borderTopLeftRadius: radius.small, borderBottomLeftRadius: radius.small, overflow: "hidden" }}>
          <NewLine author={node.author} />
        </View>
      ) : null}
      {selected ? <View testID="map-selected-ring" pointerEvents="none" style={{ position: "absolute", left: -4, top: -4, right: -4, bottom: -4, borderRadius: radius.small + 3, borderWidth: 2, borderColor: t.c.ink1 }} /> : null}
      {mine ? null : <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: hueFor(t, node.author) }} />}
      <Txt variant="callout" tone={mine ? "ink1" : "body"} numberOfLines={2} style={{ flex: 1 }}>
        {node.text}
      </Txt>
      {isNew ? (
        <Txt variant="micro" tone="ink3">
          New
        </Txt>
      ) : null}
      {row.ownerDot ? <OwnerDot /> : null}
      {row.collapsed ? (
        <Txt variant="caption" tone="ink3" tabularNums>
          +{row.hiddenCount}
        </Txt>
      ) : null}
    </Pressable>
  );
});

export function MapView({ c, ui }: { c: LiveController; ui: LiveUi }) {
  const t = useTheme();
  const menus = useUi();
  const { reduceMotion } = useMotionPrefs();
  const doc = c.doc!;
  const artifactId = c.view!.artifact.id;
  const title = c.view!.artifact.title;

  const rows = useMemo(() => liveOutline(doc, { collapsed: c.collapsed }).rows, [doc, c.collapsed]);
  const rowOf = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const nodeOf = useMemo(() => new Map(doc.nodes.map((n) => [n.id, n])), [doc]);
  const rootSize = useMemo(() => mapRootSize(title), [title]);
  const layout = useMemo(
    () =>
      liveLayout(doc, {
        collapsed: c.collapsed,
        root: rootSize,
        gapX: MAP_GAP_X,
        measure: (n) => {
          const r = rowOf.get(n.id);
          return mapNodeSize(n.text, n.author, r?.collapsed ?? false, Boolean(r?.isNew) && !c.readOnly);
        },
      }),
    [doc, c.collapsed, rowOf, c.readOnly, rootSize],
  );
  const nodes = useMemo(() => layout.boxes.filter((b): b is Box => b.id !== null), [layout]);
  const rootBox = useMemo(() => layout.boxes.find((b) => b.id === null) ?? null, [layout]);
  const edgePath = useMemo(() => layout.edges.map((e) => e.path).join(""), [layout]);
  const empty = nodes.length === 0;

  const [vp, setVp] = useState<Size | null>(null);
  const vpRef = useRef<Size | null>(null);
  const view = useRef<MapViewState>({ x: 16, y: 16, k: 1 });
  const planeRef = useRef<ComponentRef<typeof View>>(null);
  const wrapRef = useRef<ComponentRef<typeof View>>(null);
  const origin = useRef({ x: 0, y: 0 });
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const culling = nodes.length > MAP_CULL_ABOVE;
  const [cullAt, setCullAt] = useState<MapViewState>(view.current);
  const cullRef = useRef(cullAt);
  const fittedFor = useRef<string | null>(null);

  const measureOrigin = useCallback(() => {
    wrapRef.current?.measureInWindow?.((x: number, y: number) => {
      origin.current = { x, y };
    });
  }, []);

  const apply = useCallback(
    (next: MapViewState, final: boolean, animate = false) => {
      const size = vpRef.current;
      const l = layoutRef.current;
      const v = size ? clampView(next, { width: l.width, height: l.height }, size) : next;
      view.current = v;
      const el = planeRef.current as unknown as PlaneEl | null;
      if (isWeb && el?.style) el.style.transition = planeTransition(animate, reduceMotion);
      writePlane(el, v);
      if (!size) return;
      const old = cullRef.current;
      const travelled = Math.max(Math.abs(v.x - old.x), Math.abs(v.y - old.y)) > Math.min(size.width, size.height) * 0.5 || Math.abs(Math.log(v.k / old.k)) > 0.25;
      if (final || travelled) {
        cullRef.current = v;
        setCullAt(v);
      }
    },
    [reduceMotion],
  );

  const fit = useCallback(() => {
    const size = vpRef.current;
    const l = layoutRef.current;
    if (size) apply(fitView({ width: l.width, height: l.height }, size, { bottom: RESERVE, boxes: l.boxes }), true, true);
  }, [apply]);
  const zoomBy = useCallback(
    (factor: number) => {
      const size = vpRef.current;
      if (size) apply(zoomView(view.current, factor, size.width / 2, (size.height - RESERVE) / 2), true, true);
    },
    [apply],
  );

  // Fitted when the whole tree stays legible, else the root and its first level; once per map, never when a batch arrives, never animated.
  useEffect(() => {
    if (!vp || fittedFor.current === artifactId) return;
    fittedFor.current = artifactId;
    const l = layoutRef.current;
    apply(openView(l.boxes, { width: l.width, height: l.height }, vp, { bottom: RESERVE }), true);
  }, [vp, artifactId, apply]);

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    const next = { width, height };
    vpRef.current = next;
    setVp(next);
    measureOrigin();
  };

  // ------------------------------------------------------------------------ taps and menus
  const openMenuFor = useCallback(
    (id: string) => {
      const node = nodeById(doc, id);
      const box = nodes.find((b) => b.id === id);
      if (!node || !box || c.readOnly) return;
      const v = view.current;
      menus.openMenu({
        items: mapMenu(c, node, rowOf.get(id)),
        anchor: { x: origin.current.x + v.x + box.x * v.k, y: origin.current.y + v.y + box.y * v.k, width: box.width * v.k, height: box.height * v.k },
        onSelect: (mid) => runNodeAction(c, ui, node, mid),
      });
    },
    [c, doc, menus, nodes, rowOf, ui],
  );
  const gesturesRef = useRef<ReturnType<typeof createGestures> | null>(null);
  const latest = useRef({ fit, c, openMenuFor });
  latest.current = { fit, c, openMenuFor };
  /** Which pointer the current gesture is: a mouse's tap on a node is left to the click that follows it. */
  const pointer = useRef<"touch" | "mouse">("touch");
  const fingerTapAt = useRef(-Infinity);
  const tappedNode = useRef(false);
  const pressNode = useCallback((id: string) => {
    latest.current.c.select(id);
    latest.current.openMenuFor(id);
  }, []);
  // The node's own press: a mouse click or the keyboard on the web, VoiceOver's activate on the phone. Stable, so the nodes that did not
  // change are not drawn again by a selection or a batch elsewhere.
  const onNodePress = useCallback(
    (id: string) => {
      if (gesturesRef.current?.recentlyDragged()) return;
      if (Date.now() - fingerTapAt.current < GHOST_CLICK_MS) return;
      pressNode(id);
    },
    [pressNode],
  );

  /** A tap at a point of the canvas: true when it was on a node (a finger opens it; a mouse leaves it to the click that follows). */
  const tapNode = (p: Touch): boolean => {
    const hit = hitBox(nodesRef.current, view.current, p.x, p.y);
    if (!hit) return false;
    if (pointer.current === "mouse") return true;
    fingerTapAt.current = Date.now();
    tappedNode.current = true;
    pressNode(hit.id);
    return true;
  };

  // ------------------------------------------------------------------------ gestures
  const gestures = useRef(
    createGestures({
      getView: () => view.current,
      setView: (v, final) => applyRef.current(v, final),
      onTap: (p) => {
        if (!tapNode(p)) latest.current.c.select(null);
      },
      // A double-tap fits only on the ground: two quick taps on a node are two taps on it.
      onDoubleTap: (p) => {
        if (!tapNode(p)) latest.current.fit();
      },
    }),
  ).current;
  gesturesRef.current = gestures;
  const applyRef = useRef(apply);
  applyRef.current = apply;

  const touchesOf = (e: GestureResponderEvent): Touch[] => {
    const ne = e.nativeEvent;
    const list = ne.touches && ne.touches.length > 0 ? ne.touches : [ne];
    return Array.from(list as ArrayLike<{ pageX: number; pageY: number }>).map((p) => ({ x: p.pageX - origin.current.x, y: p.pageY - origin.current.y }));
  };
  const responder = useRef(
    PanResponder.create({
      // Every touch on the map is the map's, nodes included: a tap is found by hit-testing, so it never depends on a click.
      onStartShouldSetPanResponderCapture: () => true,
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponderCapture: (e, g) => (e.nativeEvent.touches?.length ?? 0) >= 2 || Math.hypot(g.dx, g.dy) > 8,
      onPanResponderGrant: (e) => {
        const type = String((e.nativeEvent as { type?: string }).type ?? "");
        pointer.current = type.startsWith("mouse") || type.startsWith("pointer") ? "mouse" : "touch";
        measureOrigin();
        gestures.start(touchesOf(e));
      },
      onPanResponderMove: (e) => gestures.move(touchesOf(e)),
      onPanResponderRelease: (e) => {
        tappedNode.current = false;
        gestures.end();
        // The browser would follow a finger's tap with a click on whatever is under it by then (the menu that just opened).
        // (react-native-web hands the DOM event's preventDefault to the responder event; on a touchend it cancels that click.)
        if (Platform.OS === "web" && tappedNode.current) (e as unknown as { preventDefault?: () => void }).preventDefault?.();
      },
      onPanResponderTerminate: () => gestures.cancel(),
      onPanResponderTerminationRequest: () => false,
    }),
  ).current;

  // On the web: no page zoom on a pinch, no page scroll or bounce under a drag, and the wheel (or a trackpad pinch) moves the map.
  useEffect(() => {
    const el = wrapRef.current as unknown as HTMLElement | null;
    if (!isWeb || !el?.addEventListener) return;
    return attachMapGuards(el, (e) => {
      const r = el.getBoundingClientRect();
      const v = view.current;
      if (e.ctrlKey || e.metaKey) applyRef.current(zoomView(v, Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top), true);
      else applyRef.current({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }, true);
    });
  }, [empty]);

  // ------------------------------------------------------------------------ what is drawn
  // Past 300, nothing is drawn until the canvas has a size: the first draw is already culled.
  const drawn = useMemo(() => (!culling ? nodes : vp ? cullBoxes(nodes, cullAt, vp) : []), [nodes, cullAt, vp, culling]);
  const selectedNode = c.selected ? nodeOf.get(c.selected) : undefined;
  const selectedRow = c.selected ? rowOf.get(c.selected) : undefined;
  const editNode = c.editing && !c.readOnly ? nodeOf.get(c.editing) : undefined;
  const draft = c.draft && !c.readOnly ? c.draft : null;
  const draftUnder = draft?.parentId ? nodeOf.get(draft.parentId) : undefined;
  const voice = useMemo(() => (selectedNode && selectedRow ? VoiceActions(c, ui, selectedNode, selectedRow) : { actions: NO_ACTIONS, onAction: NO_ACTION }), [c, ui, selectedNode, selectedRow]);

  const planeStyle = {
    position: "absolute" as const,
    left: 0,
    top: 0,
    width: layout.width,
    height: layout.height,
    transformOrigin: "0px 0px",
    transform: [{ translateX: view.current.x }, { translateY: view.current.y }, { scale: view.current.k }],
    ...(isWeb ? ({ willChange: "transform" } as object) : {}),
  };

  const rootSheet = (
    <View testID="map-root" style={{ ...(empty ? {} : { position: "absolute" as const, left: rootBox?.x ?? 0, top: rootBox?.y ?? 0 }), width: rootSize.width, height: rootSize.height, borderRadius: radius.small, borderWidth: 1, borderColor: t.c.ink3, backgroundColor: t.c.ground, justifyContent: "center", paddingHorizontal: 14 }}>
      <Txt variant="bodyStrong" numberOfLines={2}>
        {title}
      </Txt>
    </View>
  );

  return (
    <View testID="map-canvas" style={{ flex: 1, minHeight: 240 }}>
      {empty ? (
        <View testID="map-empty" style={{ flex: 1, justifyContent: "center", paddingHorizontal: 24, gap: 14, backgroundColor: t.c.ground }}>
          {rootSheet}
          <View style={{ gap: 4, paddingLeft: 2 }}>
            <Txt variant="bodyStrong">Only the title so far.</Txt>
            <Txt variant="callout" tone="ink3" style={{ maxWidth: 320 }}>
              Add a thought under it, or ask an agent to start. What they add arrives marked New.
            </Txt>
          </View>
          {c.readOnly ? null : (
            <AppMenu accessibilityLabel="Ask an agent to start" items={(["muse", "instinct", "duet"] as const).map((a) => ({ id: `ask:${a}:expand`, title: a === "muse" ? "Ask Muse" : a === "instinct" ? "Ask Instinct" : "Ask Duet" }))} onSelect={(mid) => void c.ask(null, mid.split(":")[1]!, "expand")}>
              <View testID="ask-start" style={{ height: 44, paddingHorizontal: 14, borderRadius: radius.button, backgroundColor: t.c.s3, alignItems: "center", justifyContent: "center", alignSelf: "flex-start" }}>
                <Txt variant="button">Ask an agent to start</Txt>
              </View>
            </AppMenu>
          )}
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          <View
            ref={wrapRef}
            testID="map-surface"
            onLayout={onLayout}
            accessibilityLabel={`${title}. The map drawn as a tree. The Outline view reads the same map as a list.`}
            style={[{ flex: 1, overflow: "hidden", backgroundColor: t.c.ground }, isWeb ? ({ touchAction: "none", userSelect: "none", cursor: "grab" } as object) : null]}
            {...responder.panHandlers}
          >
            <View ref={planeRef} testID="map-plane" style={planeStyle} pointerEvents="box-none">
              <Svg testID="map-edges" width={layout.width} height={layout.height} style={{ position: "absolute", left: 0, top: 0 }} pointerEvents="none">
                <Path d={edgePath} fill="none" stroke={t.c.ink3} strokeOpacity={0.55} strokeWidth={1.25} strokeLinecap="round" />
              </Svg>
              {rootBox ? rootSheet : null}
              {drawn.map((b) => {
                const node = nodeOf.get(b.id);
                const row = rowOf.get(b.id);
                if (!node || !row) return null;
                const isNew = row.isNew && !c.readOnly;
                const selected = c.selected === b.id;
                return (
                  <MapNode
                    key={b.id}
                    box={b}
                    node={node}
                    row={row}
                    mine={node.author === "owner"}
                    isNew={isNew}
                    selected={selected}
                    moved={isNew && c.view ? movedHint(c.view, b.id) : null}
                    actions={selected ? voice.actions : NO_ACTIONS}
                    onAction={selected ? voice.onAction : NO_ACTION}
                    onPress={onNodePress}
                    reg={c.regRow}
                  />
                );
              })}
            </View>
          </View>

          <View
            testID="map-tools"
            accessibilityRole="toolbar"
            accessibilityLabel="Zoom"
            style={{ position: "absolute", right: TOOLS_INSET, bottom: TOOLS_INSET, width: TOOLS_W, height: TOOLS_H, padding: TOOLS_PAD, flexDirection: "row", borderRadius: radius.small + TOOLS_PAD, backgroundColor: t.c.overlay, ...elev(t.c.elev.overlay, t.c.line2) }}
          >
            <PressableScale testID="map-zoom-out" accessibilityRole="button" accessibilityLabel="Zoom out" onPress={() => zoomBy(1 / ZOOM_STEP)} visualSize={{ width: TOOL, height: TOOL_H }} style={{ width: TOOL, height: TOOL_H, borderRadius: radius.small, alignItems: "center", justifyContent: "center" }}>
              <View style={{ width: 11, height: 1.6, borderRadius: 1, backgroundColor: t.c.ink2 }} />
            </PressableScale>
            <PressableScale testID="map-fit" accessibilityRole="button" accessibilityLabel="Fit the whole map" onPress={fit} visualSize={{ width: TOOL, height: TOOL_H }} style={{ width: TOOL, height: TOOL_H, borderRadius: radius.small, alignItems: "center", justifyContent: "center" }}>
              <Icon name="maximize" size={16} color={t.c.ink2} />
            </PressableScale>
            <PressableScale testID="map-zoom-in" accessibilityRole="button" accessibilityLabel="Zoom in" onPress={() => zoomBy(ZOOM_STEP)} visualSize={{ width: TOOL, height: TOOL_H }} style={{ width: TOOL, height: TOOL_H, borderRadius: radius.small, alignItems: "center", justifyContent: "center" }}>
              <Icon name="plus" size={18} color={t.c.ink2} />
            </PressableScale>
          </View>
        </View>
      )}

      {editNode ? (
        <View testID="map-edit" style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 16, minHeight: 52, borderTopWidth: 1, borderTopColor: t.c.hairline, backgroundColor: t.c.ground }}>
          <InlineField
            initial={editNode.text}
            placeholder="Reword it"
            label={`Reword ${editNode.text}`}
            onCommit={(text, initial) => {
              c.setEditing(null);
              void c.reword(editNode.id, text, initial);
            }}
            onCancel={() => c.setEditing(null)}
            onLost={(text) => c.keepWords(text, { parentId: editNode.parentId, nodeId: editNode.id })}
          />
        </View>
      ) : draft ? (
        <View testID="map-draft" style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 16, minHeight: 52, borderTopWidth: 1, borderTopColor: t.c.hairline, backgroundColor: t.c.ground }}>
          <InlineField
            placeholder={draftUnder ? "A thought under this" : "A thought"}
            label="New thought"
            onCommit={async (text) => {
              c.setDraft(null);
              const id = await c.add(draft.parentId, text, draft.afterId, draft.section, true);
              if (id) c.select(id);
            }}
            onCancel={() => c.setDraft(null)}
            onLost={(text) => c.keepWords(text, { parentId: draft.parentId, ...(draft.afterId !== undefined ? { afterId: draft.afterId } : {}), ...(draft.parentId ? { nodeId: draft.parentId } : {}) })}
          />
        </View>
      ) : selectedNode ? (
        <View testID="map-selected" accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "flex-start", gap: 8, paddingHorizontal: 16, paddingVertical: 10, minHeight: 52, borderTopWidth: 1, borderTopColor: t.c.hairline, backgroundColor: t.c.ground }}>
          {selectedNode.author === "owner" ? null : <View style={{ width: 7, height: 7, borderRadius: 3.5, marginTop: 7, backgroundColor: hueFor(t, selectedNode.author) }} />}
          <View style={{ flex: 1, gap: 2 }}>
            {selectedNode.author === "owner" ? null : (
              <Txt variant="caption" tone="ink3">
                {liveName(selectedNode.author)}
                {selectedRow?.isNew && !c.readOnly ? ". New" : ""}
                {c.view && selectedRow?.isNew && !c.readOnly && movedHint(c.view, selectedNode.id) ? `. ${movedHint(c.view, selectedNode.id)}` : ""}
              </Txt>
            )}
            <Txt variant="body" numberOfLines={5}>
              {selectedNode.text}
            </Txt>
          </View>
        </View>
      ) : null}
    </View>
  );
}
