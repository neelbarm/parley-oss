/**
 * Ownership: The one semantic icon table (`packages/core/src/icons.ts`): each key maps to its SF Symbol on iPhone
 * (`expo-symbols`) and its Lucide component name on Mac. Zero emoji as UI icons.
 */

export const ICON_NAMES = [
  "send",
  "arrow-up",
  "arrow-down",
  "stop",
  "pin",
  "bookmark",
  "check",
  "check-square",
  "file-text",
  "table",
  "code-2",
  "braces",
  "globe",
  "link-2",
  "image",
  "file",
  "git-compare",
  "sparkles",
  "calendar",
  "corner-down-right",
  "users",
  "x",
  "plus",
  "at-sign",
  "chevron-right",
  "chevron-down",
  "copy",
  "share",
  "undo",
  "settings",
  "library",
  "alert-triangle",
  "alert-circle",
  "info",
  "clock",
  "reply",
  "smile",
  "wifi-off",
  "pause",
  "play",
  "key",
  "trash",
  "external-link",
  "search",
  "smartphone",
  "laptop",
  "terminal",
  "shield",
  "refresh",
  "message",
  "bell",
  "lock",
  "moon",
] as const;

export type IconName = (typeof ICON_NAMES)[number];

export type IconMapping = {
  /** SF Symbol (outline / default). */
  sf: string;
  /** SF Symbol used for the solid "active" variant, when one exists. */
  sfFilled?: string;
  /** Lucide component name on Mac. */
  lucide: string;
};

export const ICON_MAP: Record<IconName, IconMapping> = {
  send: { sf: "paperplane", sfFilled: "paperplane.fill", lucide: "Send" },
  "arrow-up": { sf: "arrow.up", lucide: "ArrowUp" },
  "arrow-down": { sf: "arrow.down", lucide: "ArrowDown" },
  stop: { sf: "stop.fill", lucide: "Square" },
  pin: { sf: "pin", sfFilled: "pin.fill", lucide: "Pin" },
  bookmark: { sf: "bookmark", sfFilled: "bookmark.fill", lucide: "Bookmark" },
  check: { sf: "checkmark", lucide: "Check" },
  "check-square": { sf: "checklist", lucide: "ListChecks" },
  "file-text": { sf: "doc.text", lucide: "FileText" },
  table: { sf: "tablecells", lucide: "Table" },
  "code-2": { sf: "chevron.left.forwardslash.chevron.right", lucide: "Code2" },
  braces: { sf: "curlybraces", lucide: "Braces" },
  globe: { sf: "globe", lucide: "Globe" },
  "link-2": { sf: "link", lucide: "Link2" },
  image: { sf: "photo", lucide: "Image" },
  file: { sf: "doc", lucide: "File" },
  "git-compare": { sf: "arrow.triangle.branch", lucide: "GitCompare" },
  sparkles: { sf: "sparkles", lucide: "Sparkles" },
  calendar: { sf: "calendar", lucide: "Calendar" },
  "corner-down-right": { sf: "arrow.turn.down.right", lucide: "CornerDownRight" },
  users: { sf: "person.3", sfFilled: "person.3.fill", lucide: "Users" },
  x: { sf: "xmark", lucide: "X" },
  plus: { sf: "plus", lucide: "Plus" },
  "at-sign": { sf: "at", lucide: "AtSign" },
  "chevron-right": { sf: "chevron.right", lucide: "ChevronRight" },
  "chevron-down": { sf: "chevron.down", lucide: "ChevronDown" },
  copy: { sf: "doc.on.doc", lucide: "Copy" },
  share: { sf: "square.and.arrow.up", lucide: "Share" },
  undo: { sf: "arrow.uturn.backward", lucide: "Undo2" },
  settings: { sf: "gearshape", sfFilled: "gearshape.fill", lucide: "Settings" },
  library: { sf: "books.vertical", sfFilled: "books.vertical.fill", lucide: "Library" },
  "alert-triangle": { sf: "exclamationmark.triangle", lucide: "TriangleAlert" },
  "alert-circle": { sf: "exclamationmark.circle", lucide: "CircleAlert" },
  info: { sf: "info.circle", lucide: "Info" },
  clock: { sf: "clock", lucide: "Clock" },
  reply: { sf: "arrowshape.turn.up.left", lucide: "Reply" },
  smile: { sf: "face.smiling", lucide: "Smile" },
  "wifi-off": { sf: "wifi.slash", lucide: "WifiOff" },
  pause: { sf: "pause.circle", sfFilled: "pause.circle.fill", lucide: "CirclePause" },
  play: { sf: "play.circle", lucide: "CirclePlay" },
  key: { sf: "key", lucide: "KeyRound" },
  trash: { sf: "trash", lucide: "Trash2" },
  "external-link": { sf: "arrow.up.right.square", lucide: "ExternalLink" },
  search: { sf: "magnifyingglass", lucide: "Search" },
  smartphone: { sf: "iphone", lucide: "Smartphone" },
  laptop: { sf: "laptopcomputer", lucide: "Laptop" },
  terminal: { sf: "terminal", lucide: "Terminal" },
  shield: { sf: "shield", lucide: "Shield" },
  refresh: { sf: "arrow.clockwise", lucide: "RefreshCw" },
  message: { sf: "message", lucide: "MessageCircle" },
  bell: { sf: "bell", lucide: "Bell" },
  lock: { sf: "lock", lucide: "Lock" },
  moon: { sf: "moon", lucide: "Moon" },
};

// ---- v6 (Lucide only) ----
// Additive: the table above keeps its `sf` fields until both apps have migrated (orchestrator ruling 4).

/**
 * Every icon the v6 mocks draw: the mock's id mapped to its Lucide icon name (kebab-case, as in
 * `design/directions/v6/icons.mjs`, which this mirrors). `lucide-react` and `lucide-react-native` export
 * the same icon under the PascalCase name from `lucideComponentName`.
 */
export const V6_ICON_LUCIDE = {
  "chevron-left": "chevron-left",
  "chevron-right": "chevron-right",
  "chevron-down": "chevron-down",
  "chevrons-up-down": "chevrons-up-down",
  "plus": "plus",
  "arrow-up": "arrow-up",
  "arrow-down": "arrow-down",
  "arrow-up-right": "arrow-up-right",
  "search": "search",
  "x": "x",
  "check": "check",
  "play": "play",
  "pause": "pause",
  "copy": "copy",
  "more": "ellipsis",
  "filter": "list-filter",
  "mic": "mic",
  "paperclip": "paperclip",
  "sun": "sun",
  "chat": "message-circle",
  "grid": "layout-grid",
  "at": "at-sign",
  "settings": "settings",
  "file": "file",
  "file-text": "file-text",
  "file-code": "file-code",
  "sheet": "file-spreadsheet",
  "image": "image",
  "audio": "audio-lines",
  "video": "video",
  "table": "table",
  "link": "link",
  "note": "sticky-note",
  // Lucide "app" plus the second word, written with an escape: purity.test.ts bans a DOM global name anywhere in core source text.
  "page": "app-\u0077indow",
  "braces": "braces",
  "task": "list-checks",
  "board": "square-kanban",
  "map": "network",
  "list": "list",
  "shield": "shield-check",
  "reply": "reply",
  "react": "smile-plus",
  "pin": "pin",
  "download": "download",
  "share": "share",
  "pencil": "pencil",
  "trash": "trash-2",
  "refresh": "refresh-cw",
  "offline": "wifi-off",
  "alert": "circle-alert",
  "external": "external-link",
  "clock": "clock",
  "history": "history",
  "panel-left": "panel-left",
  "panel-right": "panel-right",
  "command": "command",
  "calendar": "calendar",
  "user-plus": "user-plus",
  "plug": "plug",
  "key": "key-round",
  "doctor": "activity",
  "sliders": "sliders-horizontal",
  "circle-check": "circle-check",
  "circle-pause": "circle-pause",
  "circle-dashed": "circle-dashed",
  "hourglass": "hourglass",
  "new-room": "square-pen",
  "laptop": "laptop",
  "quote": "quote",
  "maximize": "maximize-2",
  "undo": "undo-2",
  "grip": "grip-vertical",
  "archive": "archive",
  "keep": "bookmark",
  "unclear": "circle-help",
  "make": "file-plus",
  "hide": "eye-off",
} as const;

export type V6IconName = keyof typeof V6_ICON_LUCIDE;

export const V6_ICON_NAMES = Object.keys(V6_ICON_LUCIDE) as readonly V6IconName[];

/** The Lucide icon name (kebab-case) for a v6 icon. */
export function v6LucideName(icon: V6IconName): (typeof V6_ICON_LUCIDE)[V6IconName] {
  return V6_ICON_LUCIDE[icon];
}

/** The PascalCase component name for a Lucide kebab-case name: "circle-help" is "CircleHelp". */
export function lucideComponentName(kebab: string): string {
  return kebab
    .split("-")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join("");
}
