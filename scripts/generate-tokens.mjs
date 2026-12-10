/**
 * Ownership: Token generator (`scripts/generate-tokens.mjs`) layering `design/tokens.json` (legacy base), `design/tokens-v4.json`, `design/tokens-v5.json` and `design/tokens-v5.1.json` (each later layer overrides the earlier ones) into typed `packages/core/src/tokens.generated.ts`.
 */

import fs from "node:fs";
import path from "node:path";

const rootDir = process.cwd();
const inputPaths = [
  path.join(rootDir, "design", "tokens.json"), // legacy dark/light base, still read by older call sites
  path.join(rootDir, "design", "tokens-v4.json"),
  path.join(rootDir, "design", "tokens-v5.json"), // overrides and additions to v4
  path.join(rootDir, "design", "tokens-v5.1.json"), // glass: 76 new names and 6 overrides
  path.join(rootDir, "design", "tokens-v6.json"), // v6 "Command": loaded last; every name is under `v6`, nothing earlier changes
];
const outputPath = path.join(
  rootDir,
  "packages",
  "core",
  "src",
  "tokens.generated.ts",
);

function isLeaf(node) {
  return node && typeof node === "object" && !Array.isArray(node) && "$value" in node;
}

function isBranch(node) {
  return node && typeof node === "object" && !Array.isArray(node) && !("$value" in node);
}

/** Strips `$`-prefixed metadata and unwraps `{ $value }` leaves. */
function unwrap(node) {
  if (isLeaf(node)) return node.$value;
  if (isBranch(node)) {
    const out = {};
    for (const [k, v] of Object.entries(node)) {
      if (k.startsWith("$")) continue;
      out[k] = unwrap(v);
    }
    return out;
  }
  return node;
}

/** Deep merge: later layers win; a leaf never merges into a branch (the later shape replaces it). */
function merge(base, over) {
  if (isPlain(base) && isPlain(over)) {
    const out = { ...base };
    for (const [k, v] of Object.entries(over)) {
      out[k] = k in base ? merge(base[k], v) : v;
    }
    return out;
  }
  return over;
}

function isPlain(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/** Flattens a raw DTCG file to `dotted.name -> $value`, one entry per leaf. */
function flatten(node, prefix = "", out = {}) {
  if (isLeaf(node)) {
    out[prefix] = node.$value;
    return out;
  }
  if (isBranch(node)) {
    for (const [k, v] of Object.entries(node)) {
      if (k.startsWith("$")) continue;
      flatten(v, prefix ? `${prefix}.${k}` : k, out);
    }
  }
  return out;
}

function getPath(obj, dotted) {
  return dotted.split(".").reduce((acc, key) => (isPlain(acc) ? acc[key] : undefined), obj);
}

/** Unitless token names that are ratios, not sizes: never emitted as pixel values. A name also covers every leaf beneath it. */
const RATIO_NAMES = new Set([
  "radius.keyRatio",
  "size.markOnKey",
  "size.light.haloOpacity",
  "glass.aura",
  "glass.budget",
  "motion.scale",
]);

function isRatioName(name) {
  for (const r of RATIO_NAMES) if (name === r || name.startsWith(`${r}.`)) return true;
  return false;
}

/** The only names v5.1 may take from an earlier layer. */
const V51_OVERRIDES = [
  "color.day.glass.edge",
  "color.day.shadow.glass",
  "color.day.shadow.sheet",
  "color.night.glass.regular",
  "color.night.shadow.glass",
  "color.night.shadow.sheet",
];
const V51_NAME_COUNT = 82;

function parsePx(value) {
  if (typeof value === "string" && value.endsWith("px")) {
    return Number(value.slice(0, -2));
  }
  return Number(value);
}

function parsePercent(value) {
  if (typeof value === "string" && value.endsWith("%")) {
    return Number(value.slice(0, -1));
  }
  return Number.NaN;
}

function parseMs(value) {
  if (typeof value === "string" && value.endsWith("ms")) {
    return Number(value.slice(0, -2));
  }
  return Number(value);
}

/** Recursively converts leaves with `fn`, keeping only finite numbers (so "50%" or "1.5" strings never become NaN) and skipping ratio names. */
function mapNumeric(obj, fn, prefix = "") {
  if (!isPlain(obj)) return undefined;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    const name = prefix ? `${prefix}.${k}` : k;
    if (isRatioName(name)) continue;
    if (isPlain(v)) {
      const nested = mapNumeric(v, fn, name);
      if (nested && Object.keys(nested).length > 0) out[k] = nested;
    } else if (typeof v === "string" || typeof v === "number") {
      const n = fn(v);
      if (Number.isFinite(n)) out[k] = n;
    }
  }
  return out;
}

/** Collects every leaf under `node` whose dotted name is a ratio name, keeping the raw number (unitless values only). */
function collectScalars(root, names) {
  const out = {};
  for (const name of names) {
    const v = getPath(root, name);
    if (isPlain(v)) {
      out[name] = Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === "number"));
    }
  }
  return out;
}

/** Removes the leaf at a dotted path from a raw DTCG tree. */
function removeLeaf(tree, dotted) {
  const keys = dotted.split(".");
  const last = keys.pop();
  const parent = keys.reduce((acc, key) => (isPlain(acc) ? acc[key] : undefined), tree);
  if (isPlain(parent)) delete parent[last];
}

/**
 * v5.1 names a leaf `motion.spring.sheet` where the legacy file has a group (stiffness, damping, ...). A leaf must never
 * replace a group (the legacy names under it would vanish), so the group stays and the v5.1 value is exported separately
 * as `V51_SHAPE_COLLISIONS`. Anything else colliding is an error.
 */
const V51_COLLISION_NAMES = ["motion.spring.sheet"];

const layers = inputPaths.map((p) => JSON.parse(fs.readFileSync(p, "utf8")));
const priorTree = layers.slice(0, 3).reduce((acc, layer) => merge(acc, unwrap(layer)), {});
const v51Raw = flatten(layers[3]);
const collisions = Object.keys(v51Raw).filter((n) => isPlain(getPath(priorTree, n)));
if (JSON.stringify(collisions.sort()) !== JSON.stringify(V51_COLLISION_NAMES)) {
  throw new Error(`v5.1 leaf-over-group collisions are ${JSON.stringify(collisions)}, expected ${JSON.stringify(V51_COLLISION_NAMES)}`);
}
const shapeCollisions = Object.fromEntries(collisions.map((n) => [n, v51Raw[n]]));
const mergeLayers = layers.map((l) => structuredClone(l));
for (const n of collisions) removeLeaf(mergeLayers[3], n);
const clean = mergeLayers.map(unwrap).reduce((acc, layer) => merge(acc, layer), {});

// Every name in the v5 and v5.1 layers must come through with exactly its value (v5.1 is merged last, so it wins where both define a name).
const v5Flat = flatten(layers[2]);
const v51Flat = flatten(layers[3]);
const v51Merged = flatten(mergeLayers[3]);
for (const [name, value] of Object.entries({ ...v5Flat, ...v51Merged })) {
  if (JSON.stringify(getPath(clean, name)) !== JSON.stringify(value)) {
    throw new Error(`Token ${name} did not survive the merge`);
  }
}
// v5.1 (glass): exactly 82 names; every name is either new or one of the six listed overrides, and each override really changes the value.
{
  const names = Object.keys(v51Flat);
  if (names.length !== V51_NAME_COUNT) throw new Error(`tokens-v5.1.json has ${names.length} names, expected ${V51_NAME_COUNT}`);
  const earlier = priorTree;
  const overridden = names.filter((n) => !collisions.includes(n) && getPath(earlier, n) !== undefined).sort();
  if (JSON.stringify(overridden) !== JSON.stringify([...V51_OVERRIDES].sort())) {
    throw new Error(`v5.1 overrides are ${JSON.stringify(overridden)}, expected exactly ${JSON.stringify([...V51_OVERRIDES].sort())}`);
  }
  for (const n of overridden) {
    if (JSON.stringify(getPath(earlier, n)) === JSON.stringify(v51Flat[n])) throw new Error(`v5.1 override ${n} does not change its value`);
  }
}
// The legacy layer (design/tokens.json) is protected too: every legacy name survives, and only
// these three durations may be overridden by v4/v5. Anything else drifting is an error, not a silent change.
const LEGACY_OVERRIDES = new Set(["motion.duration.ui", "motion.duration.press", "motion.duration.exit"]);
for (const [name, value] of Object.entries(flatten(layers[0]))) {
  const got = getPath(clean, name);
  if (got === undefined) throw new Error(`Legacy token ${name} is missing after the merge`);
  if (JSON.stringify(got) !== JSON.stringify(value) && !LEGACY_OVERRIDES.has(name)) {
    throw new Error(`Legacy token ${name} changed from ${JSON.stringify(value)} to ${JSON.stringify(got)} (only ${[...LEGACY_OVERRIDES].join(", ")} may be overridden)`);
  }
}
// ...and every v4 name must exist (v5 may change its value, never remove it).
for (const name of Object.keys(flatten(layers[1]))) {
  if (getPath(clean, name) === undefined) {
    throw new Error(`v4 token ${name} is missing after the merge`);
  }
}

// v6 is additive only: every name sits under the top-level `v6` group and no earlier layer may define that group.
{
  const v6Top = Object.keys(layers[4]).filter((k) => !k.startsWith("$"));
  if (JSON.stringify(v6Top) !== JSON.stringify(["v6"])) throw new Error(`tokens-v6.json top-level groups are ${JSON.stringify(v6Top)}, expected ["v6"]`);
  if (layers.slice(0, 4).some((l) => "v6" in l)) throw new Error("an earlier layer defines `v6`");
  for (const [name, value] of Object.entries(flatten(layers[4]))) {
    if (JSON.stringify(getPath(clean, name)) !== JSON.stringify(value)) throw new Error(`Token ${name} did not survive the merge`);
  }
}

const numeric = {
  spacingPx: mapNumeric(clean.spacing, parsePx),
  radiusPx: mapNumeric(clean.radius, parsePx, "radius"),
  fontSizePx: mapNumeric(clean.font.size, parsePx),
  lineHeightPx: mapNumeric(clean.font.lineHeight, parsePx),
  iconSizePx: mapNumeric(clean.icon.size, parsePx),
  iconStrokePx: mapNumeric(clean.icon.stroke, parsePx),
  motionDurationMs: mapNumeric(clean.motion.duration, parseMs),
  spacePx: mapNumeric(clean.space, parsePx),
  sizePx: mapNumeric(clean.size, parsePx, "size"),
  // v5.1: pixel values of the glass group (blurs, rim, scroll-edge heights); percentages and ratios are listed separately.
  glassPx: mapNumeric(clean.glass, parsePx, "glass"),
  glassPercent: mapNumeric(clean.glass, parsePercent, "glass"),
  // Unitless values that must never be read as pixels: glass.aura.*, glass.budget.*, motion.scale.*.
  scalars: collectScalars(clean, ["glass.aura", "glass.budget", "motion.scale"]),
};

const generated = `/**
 * Ownership: Auto-generated design tokens from \`design/tokens.json\`, \`design/tokens-v4.json\`, \`design/tokens-v5.json\` and \`design/tokens-v5.1.json\` (later files override earlier ones) via \`scripts/generate-tokens.mjs\`. Do not edit by hand.
 */

export const DESIGN_TOKENS = ${JSON.stringify(clean, null, 2)} as const;

export const NUMERIC_TOKENS = ${JSON.stringify(numeric, null, 2)} as const;

/** v5.1 leaves that share a name with a legacy group; the group stays in DESIGN_TOKENS, the v5.1 value is here. */
export const V51_SHAPE_COLLISIONS = ${JSON.stringify(shapeCollisions, null, 2)} as const;
`;

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
const tmpPath = `${outputPath}.tmp`;
fs.writeFileSync(tmpPath, generated, "utf8");
fs.renameSync(tmpPath, outputPath);
console.log(`Generated ${path.relative(rootDir, outputPath)}`);
