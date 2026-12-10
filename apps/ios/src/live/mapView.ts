// Ownership: The drawn map's pure parts (WEB11): the view (a pan and a zoom of core's layout), fit, pinch, culling of nodes off
// screen, hit-testing, the size of a node, the stored per-map choice and the double-tap rule. No React, no native code: the screen
// component feeds it touches and applies the result to one plane.
import type { LiveLayoutBox } from "@parley/core";

export type Box = LiveLayoutBox;
export type View = { x: number; y: number; k: number };
export type Size = { width: number; height: number };

export const MAP_MIN_K = 0.3;
export const MAP_MAX_K = 2.5;
export const MAP_MARGIN = 16;
/** Above this many drawn nodes the plane draws only what is near the screen. */
export const MAP_CULL_ABOVE = 300;
/** Where the map stops being offered (the Outline stays): decided by measurement (WEB11). */
export const MAP_MAX_NODES = 600;
/** How much of the tree must stay on screen when the owner drags it away. */
const KEEP_PX = 40;

export type MapMode = "map" | "outline";

export function mapModeKey(artifactId: string): string {
  return `live.mapmode.${artifactId}`;
}

export function parseMapMode(raw: string | null | undefined): MapMode | null {
  return raw === "map" || raw === "outline" ? raw : null;
}

const clampK = (k: number) => Math.min(MAP_MAX_K, Math.max(MAP_MIN_K, k));

/** Below this the words on a phone are too small to read: the map opens no smaller (Fit may go to the floor, it is an overview). */
export const MAP_LEGIBLE_K = 0.7;
/** The gap between depth columns on the phone (core's default, 48, is for the Mac canvas). */
export const MAP_GAP_X = 32;

export type FitOptions = {
  margin?: number;
  /** A band at the bottom kept clear: the map's controls float there. */
  bottom?: number;
  /** The content y to centre on when the tree cannot fit even at the floor (the middle of the root). */
  focusY?: number;
  /** Core's layout, root included: when given, a tree too tall to fit is centred by `mapFocusY`. */
  boxes?: readonly Box[];
};

/**
 * Where to centre a view that cannot show the whole tree up and down: the root, moved toward the nearest first-level box so both are on
 * screen; when they are too far apart for that (a big map's branches sit thousands of pixels from its root), the nearest branch, so the
 * view never opens on the root alone on an empty ground.
 */
export function mapFocusY(boxes: readonly Box[], k: number, height: number, margin = MAP_MARGIN): number | undefined {
  const root = boxes.find((b) => b.id === null);
  if (!root) return undefined;
  const rc = root.y + root.height / 2;
  const first = boxes.filter((b) => b.depth === 1);
  if (first.length === 0) return rc;
  const mid = (b: Box) => b.y + b.height / 2;
  const near = first.reduce((a, b) => (Math.abs(mid(b) - rc) < Math.abs(mid(a) - rc) ? b : a));
  const top = Math.min(root.y, near.y);
  const bottom = Math.max(root.y + root.height, near.y + near.height);
  if (bottom - top <= (height - 2 * margin) / k) return (top + bottom) / 2;
  return mid(near);
}

/**
 * The whole tree in view: centred, no bigger than life size, no smaller than the floor, above the reserved band. A tree too big to
 * fit even at the floor keeps its root at the left and centred up and down, never the blank top-left corner of a tall map.
 */
export function fitView(content: Size, vp: Size, opts: FitOptions = {}): View {
  const margin = opts.margin ?? MAP_MARGIN;
  const h = vp.height - (opts.bottom ?? 0);
  const k = clampK(Math.min(1, (vp.width - 2 * margin) / Math.max(1, content.width), (h - 2 * margin) / Math.max(1, content.height)));
  const x = Math.max(margin, (vp.width - content.width * k) / 2);
  const fitsTall = content.height * k <= h - 2 * margin + 0.001;
  const focus = opts.focusY ?? (opts.boxes ? mapFocusY(opts.boxes, k, h, margin) : undefined) ?? content.height / 2;
  const y = fitsTall ? Math.max(margin, (h - content.height * k) / 2) : h / 2 - focus * k;
  return { x, y, k };
}

/**
 * How the map opens: fitted when the whole tree stays legible; otherwise the root and its whole first level, as large as fits (never
 * past life size); and when even that is too tall to read, the root and the first level's width at a legible size, centred on the root.
 * `boxes` is core's layout, the root sheet included (`id: null`, depth 0). Never when a batch arrives: once per map.
 */
export function openView(boxes: readonly Box[], content: Size, vp: Size, opts: FitOptions = {}): View {
  const margin = opts.margin ?? MAP_MARGIN;
  const h = vp.height - (opts.bottom ?? 0);
  const whole = fitView(content, vp, { ...opts, boxes });
  if (whole.k >= MAP_LEGIBLE_K) return whole;
  const first = boxes.filter((b) => b.depth <= 1);
  if (first.length === 0) return whole;
  const minX = Math.min(...first.map((b) => b.x));
  const minY = Math.min(...first.map((b) => b.y));
  const fw = Math.max(...first.map((b) => b.x + b.width)) - minX;
  const fh = Math.max(...first.map((b) => b.y + b.height)) - minY;
  const kw = (vp.width - 2 * margin) / Math.max(1, fw);
  const kh = (h - 2 * margin) / Math.max(1, fh);
  const k = Math.min(1, kw, kh);
  if (k >= MAP_LEGIBLE_K) return { x: margin - minX * k, y: margin + (h - 2 * margin - fh * k) / 2 - minY * k, k };
  const kk = clampK(Math.min(1, Math.max(MAP_LEGIBLE_K, kw)));
  return { x: margin - minX * kk, y: h / 2 - (mapFocusY(boxes, kk, h, margin) ?? content.height / 2) * kk, k: kk };
}

/** The CSS transition for the plane: a fit eases, everything else (and anything under Reduce Motion) moves at once. */
export function planeTransition(animate: boolean, reduceMotion: boolean): string {
  return animate && !reduceMotion ? "transform 240ms cubic-bezier(0.23, 1, 0.32, 1)" : "none";
}

/** Scales about a point on the screen, which stays where it is. */
export function zoomView(v: View, factor: number, fx: number, fy: number): View {
  const k = clampK(v.k * factor);
  const f = k / v.k;
  return { x: fx - (fx - v.x) * f, y: fy - (fy - v.y) * f, k };
}

export type Pinch = { x: number; y: number; dist: number };

/** Two fingers: the content point first under the midpoint stays under it, scaled by how far the fingers moved apart. */
export function pinchView(start: View, from: Pinch, to: Pinch): View {
  const factor = from.dist < 1 ? 1 : to.dist / from.dist;
  const k = clampK(start.k * factor);
  const cx = (from.x - start.x) / start.k;
  const cy = (from.y - start.y) / start.k;
  return { x: to.x - cx * k, y: to.y - cy * k, k };
}

export function panView(v: View, dx: number, dy: number): View {
  return { x: v.x + dx, y: v.y + dy, k: v.k };
}

/** Keeps at least a corner of the tree on screen. */
export function clampView(v: View, content: Size, vp: Size): View {
  const w = content.width * v.k;
  const h = content.height * v.k;
  return {
    k: v.k,
    x: Math.min(vp.width - KEEP_PX, Math.max(KEEP_PX - w, v.x)),
    y: Math.min(vp.height - KEEP_PX, Math.max(KEEP_PX - h, v.y)),
  };
}

/** What to draw: all of it up to the threshold; above, the boxes within one screen of the view on every side. */
export function cullBoxes<B extends Box>(boxes: readonly B[], v: View, vp: Size, above = MAP_CULL_ABOVE): B[] {
  if (boxes.length <= above) return boxes as B[];
  const left = (-v.x - vp.width) / v.k;
  const right = (-v.x + 2 * vp.width) / v.k;
  const top = (-v.y - vp.height) / v.k;
  const bottom = (-v.y + 2 * vp.height) / v.k;
  return boxes.filter((b) => b.x + b.width >= left && b.x <= right && b.y + b.height >= top && b.y <= bottom);
}

/** The box under a point of the viewport, if any. */
export function hitBox<B extends Box>(boxes: readonly B[], v: View, px: number, py: number): B | null {
  const x = (px - v.x) / v.k;
  const y = (py - v.y) / v.k;
  for (const b of boxes) if (x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height) return b;
  return null;
}

export type TapAt = { at: number; x: number; y: number };

export const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_PX = 30;

export function isDoubleTap(prev: TapAt | null, now: TapAt): boolean {
  if (!prev) return false;
  return now.at - prev.at <= DOUBLE_TAP_MS && Math.hypot(now.x - prev.x, now.y - prev.y) <= DOUBLE_TAP_PX;
}

const CHAR_PX = 7.9;
const MAX_TEXT_PX = 190;
export const MAP_NODE_H1 = 36;
export const MAP_NODE_H2 = 54;
export const MAP_ROOT: Size = { width: 180, height: 44 };

/** The root sheet sized to the title (Inter 15/600, about 8.4 px a character): one line to 200 px, then two. */
export function mapRootSize(title: string): Size {
  const textPx = title.length * 8.4;
  const lines = textPx > 200 ? 2 : 1;
  return { width: Math.ceil(Math.max(96, Math.min(textPx, 200) + 30)), height: lines === 1 ? 44 : 66 };
}

/** Inter at 14 px: about 7.9 px a character (a little over, so a word is never broken), one line to 190 px and then two (a longer text is cut with an ellipsis). */
export function mapNodeSize(text: string, author: string, collapsed = false, isNew = false): Size {
  const textPx = text.length * CHAR_PX;
  const lines = textPx > MAX_TEXT_PX ? 2 : 1;
  const mark = author === "owner" ? 0 : 14;
  return { width: Math.ceil(Math.max(64, Math.min(textPx, MAX_TEXT_PX) + 30 + mark) + (collapsed ? 28 : 0) + (isNew ? 30 : 0)), height: lines === 1 ? MAP_NODE_H1 : MAP_NODE_H2 };
}
