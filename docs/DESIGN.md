# Parley — Design System (v2)

> **The room talks; a Maker makes.** A calm, dark-first correspondence room for one owner and five AI participants (**Duet**, **Muse**, **Instinct**, **Dots**, and **Host**) across iPhone (Expo SDK 58 / React Native 0.88) and Mac (Tauri 2 + React 19.3 / WebKit 27).

Machine-readable source of truth: [design/tokens.json](../design/tokens.json) and [design/tokens.css](../design/tokens.css). Visual & motion reference: [design/mock/index.html](../design/mock/index.html), [design/mock/motion.html](../design/mock/motion.html), and [design/mock/states.html](../design/mock/states.html).

---

## 1. Design Principles (5)

1. **Reading desk, not dashboard.** Everything sits on one warm charcoal (dark) or unbleached alabaster (light) content plane. Structure comes from whitespace, typography, and subtle lightness steps — never stacked SaaS boxes or blurred message rows. Native system materials (Liquid Glass on iPhone controls, macOS sidebar vibrancy on the Mac rail) stay strictly on chrome, never content.
2. **Asymmetry separates speaker from room.** The owner's words are right-aligned in a calm warm-stone bubble (`--bg-owner-bubble`). Agents speak full-width without bubbles so code, tables, and multi-paragraph replies breathe at full measure (`65ch` max on Mac at `15px/22px`, `16px/24px` on iPhone).
3. **Proactivity is a quiet chip, never an interruption.** Contextual suggestions (Meta Muse style) sit cleanly above the composer and beneath **Host's latest reply only** — capped at **3 chips** on both iPhone and Mac, dismissed with one tap, suppressed while typing or paused, and never piled onto old messages or other agents' replies.
4. **Honest agency & hard trust seams.** Every agent shows its real transport mode (`connected`, `ping`, `paste`). Host keeps its own muted olive moss pigment paired with a `Maker` badge. Pings never auto-send. Untrusted HTML renders with scripts off until explicitly run. Color never acts alone — every accent pairs with an initial badge and text label.
5. **Fast for the 100×/day loop.** Frequent keyboard actions (`⌘K`, hover backgrounds, arrowing through `@mentions`) animate in `0ms`. Motion is reserved for orientation, in-place morphs (`thinking ring → streaming → card`), and Apple-style physics springs (`snappy`, `ui`, `sheet`, `pop`), keeping UI interactions under `300ms` (except sheets/panes).

---

## 2. Colour Tokens (Dark-First & Light)

All neutrals share one warm umber-stone hue (~35–40°), shifting lightness across elevation levels (`+3%` per step in dark mode; white cards lifted by 3-layer shadows in light mode). **Violet, purple, and indigo are banned** across all brand, agent, surface, and gradient tokens.

### 2.1 Surfaces & Borders

| Token | Dark (`:root`) | Light (`[data-theme="light"]`) | Role |
|---|---|---|---|
| `--bg-room` | `#121110` | `#FAF8F5` | Main conversation canvas |
| `--bg-shelf` | `#191816` | `#F2EFE9` | Header, Today brief strip, Now shelf, suggestion chips, side rail |
| `--bg-card` | `#211F1C` | `#FFFFFF` | Artifact cards, settings groups, Mac viewer pane |
| `--bg-popover` | `#282622` | `#FFFFFF` | Mention picker, context menus, `⌘K` palette |
| `--bg-well` | `#0D0C0B` | `#EDEAE3` | Inset composer textarea and search inputs (darker than surroundings) |
| `--bg-owner-bubble` | `#2A2621` | `#ECE6DC` | Owner right-aligned bubble (warm stone tint, never saturated blue) |
| `--bg-hover` | `#252320` | `#EAE5DC` | Instant hover fill on rows and chips |
| `--bg-active` | `#2F2C27` | `#E2DDD3` | Active/pressed surface fill |
| `--bg-scrim` | `rgba(10, 9, 8, 0.72)` | `rgba(24, 23, 21, 0.42)` | Modal/sheet scrim |
| `--border-hairline` | `rgba(242, 238, 232, 0.06)` | `rgba(24, 23, 21, 0.06)` | Whisper-quiet row dividers |
| `--border-subtle` | `rgba(242, 238, 232, 0.10)` | `rgba(24, 23, 21, 0.10)` | Pane splitters and card rings |
| `--border-control` | `#706A61` | `#827B72` | Inputs, checkboxes, switches (`3.07–3.94:1` non-text contrast) |
| `--border-focus` | `#D89B56` | `#8D5618` | Keyboard `:focus-visible` ring (`5.70–7.85:1`) |

### 2.2 Ink Hierarchy & Room Accent

Every text token is verified at **≥ 4.5:1 WCAG AA** across *every* background it can appear on (`room`, `shelf`, `card`, `popover`, `well`, `owner-bubble`).

| Token | Dark Value | Dark Min Contrast | Light Value | Light Min Contrast | Use |
|---|---|---|---|---|---|
| `--ink-primary` | `#F2EEE8` | `13.00:1` | `#181715` | `14.43:1` | Message body, headings, values |
| `--ink-secondary` | `#BEB7AD` | `7.56:1` | `#524E47` | `6.66:1` | Suggestion chips, summaries, labels |
| `--ink-tertiary` | `#968E83` | `4.65:1` | `#666057` | `5.01:1` | Timestamps, `#seq`, metadata, kbd hints |
| `--ink-disabled` | `#625C54` | — | `#9C958B` | — | Disabled controls only (never readable copy) |
| `--ink-on-accent` | `#121110` | `7.85:1` | `#FAF8F5` | `5.70:1` | Text/icons on `--accent-room` solid buttons |
| `--accent-room` | `#D89B56` | `6.26:1` | `#8D5618` | `4.87:1` | Primary CTA (Send, Pin active, Focus) |
| `--accent-room-soft` | `rgba(216, 155, 86, 0.12)` | `6.04:1` (paired) | `rgba(141, 86, 24, 0.10)` | `4.61:1` (paired) | Active pill/badge tint |

### 2.3 Five Muted Agent Accents

Each participant owns one desaturated pigment hue, paired with an initial glyph (`D`, `M`, `I`, `•`, `H`) so identity never relies on color alone.

| Participant | Pigment | Dark `--agent-*` (min CR) | Dark `soft` (paired CR) | Light `--agent-*` (min CR) | Light `soft` (paired CR) |
|---|---|---|---|---|---|
| **Duet** (Claude) | Terracotta clay | `#DF8264` (`5.38:1`) | `rgba(223,130,100,0.12)` (`5.31:1`) | `#A33F22` (`5.14:1`) | `rgba(163,63,34,0.10)` (`4.80:1`) |
| **Muse** | Botanical sage | `#68B994` (`6.41:1`) | `rgba(104,185,148,0.12)` (`6.22:1`) | `#1C6848` (`5.42:1`) | `rgba(28,104,72,0.10)` (`5.11:1`) |
| **Instinct** | Field ochre | `#DAA64C` (`6.83:1`) | `rgba(218,166,76,0.12)` (`6.54:1`) | `#85580A` (`4.98:1`) | `rgba(133,88,10,0.10)` (`4.71:1`) |
| **Dots** (ChatGPT) | Dusty cerulean | `#6BAED0` (`6.15:1`) | `rgba(107,174,208,0.12)` (`5.97:1`) | `#1B607F` (`5.59:1`) | `rgba(27,96,127,0.10)` (`5.24:1`) |
| **Host** (Maker) | Muted olive moss | `#9BB968` (`6.82:1`) | `rgba(155,185,104,0.12)` (`6.53:1`) | `#476A1A` (`5.06:1`) | `rgba(71,106,26,0.10)` (`4.79:1`) |

### 2.4 Semantic States

| State | Dark Ink (min CR) | Dark Soft | Light Ink (min CR) | Light Soft |
|---|---|---|---|---|
| **Success** (`connected`, synced) | `#63B884` (`6.24:1`) | `rgba(99,184,132,0.12)` | `#1C6A42` (`5.30:1`) | `rgba(28,106,66,0.10)` |
| **Warning** (`disagreement`, cap) | `#DFAA4F` (`7.16:1`) | `rgba(223,170,79,0.12)` | `#875908` (`4.89:1`) | `rgba(135,89,8,0.10)` |
| **Error** (`409`/`429`, revoked, offline err) | `#E3736F` (`4.97:1`) | `rgba(227,115,111,0.12)` | `#B32B27` (`5.14:1`) | `rgba(179,43,39,0.10)` |
| **Info** (`read-line`, `ping`) | `#6BAED0` (`6.15:1`) | `rgba(107,174,208,0.12)` | `#1B607F` (`5.59:1`) | `rgba(27,96,127,0.10)` |

### 2.5 Native Chrome Materials (Glass & Vibrancy)

System translucency is strictly isolated to platform control layers so scrolling prose never pays a compositing cost or loses legibility:

- **iPhone (`expo-glass-effect`):** Applied **only** to the floating **composer dock** and the floating **"New messages"** scroll pill. Never applied inside message rows, artifact cards, or sheets' scrolling content. Falls back cleanly to solid `--bg-shelf` when `Reduce Transparency` is enabled or Liquid Glass is unavailable (`isLiquidGlassAvailable === false`).
- **Mac (Tauri `windowEffects: ["sidebar"]`):** Applied **only** to the **Now / Library rail** (`sidebar` native macOS vibrancy, zero webview `backdrop-filter` cost). The window sets `titleBarStyle: "Overlay"`, `hiddenTitle: true`, inset `trafficLightPosition`, and `backgroundColor: "#121110"` (dark) / `"#FAF8F5"` (light). The scrolling thread (`--bg-room`) and artifact viewer (`--bg-shelf` / `--bg-card`) stay opaque.

---

## 3. Typography

### 3.1 Font Stack & Justification

- **Primary UI & Chat (`--font-sans`):** `-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", system-ui, sans-serif`
- **Code & Tabular IDs (`--font-mono`):** `ui-monospace, "SF Mono", Menlo, Monaco, monospace`

**Why native SF Pro instead of a downloaded display/body pair (or `ui-serif`):**
1. Parley ships on **iPhone (Expo RN)** and **Mac (Tauri `WKWebView`)** — both are Apple OS surfaces where `-apple-system` resolves directly to **SF Pro** with optical sizing (`SF Pro Text` ≤ 19px, `SF Pro Display` ≥ 20px).
2. Zero webfont download = **0ms FOIT/FOUT**, **0 CLS**, and native **iOS Dynamic Type** scaling without clipping.
3. Matches Operate-mode discipline (*"Product UIs don't need display/body pairing; system fonts and familiar sans defaults earn trust"*). We evaluated `ui-serif` (New York) for artifact reader titles and empty-state headings and kept unified SF Pro Semibold (`-0.015em`) so headings align cleanly with tabular metadata, code blocks, and iPhone Dynamic Type without mixing editorial and workbench voices.

### 3.2 Type Scale (4 Core Sizes + Mac Thread Body + Monospace Code)

| Token | Size / Line-Height | Weights | Tracking | Usage |
|---|---|---|---|---|
| `--text-xs` | `12px / 16px` | `400`, `500` | `+0.01em` (caps/tags only) | Timestamps, `#seq`, `v2` badge, `⌘K` caps, status captions (floor = `12px`, never smaller) |
| `--text-sm` | `14px / 20px` | `400`, `500`, `600` | `0` | Agent names, suggestion chips, Today brief rows, Now shelf pills, buttons, card previews |
| `--text-thread-mac` | `15px / 22px` | `400`, `500` | `0` | **Mac** chat message prose (`text-wrap: pretty`, `65ch` max) and Mac composer input |
| `--text-md` | `16px / 24px` | `400`, `500` | `0` | **iPhone** chat message prose (`text-wrap: pretty`), iPhone composer input (`≥ 16px` prevents iOS auto-zoom), artifact reader body |
| `--text-lg` | `20px / 26px` | `600` | `-0.015em` | Room header title, artifact viewer title, empty-state heading (`text-wrap: balance`) |
| `--text-code` | `13px / 20px` | `400`, `500` | `0` | Inline code, fenced code blocks, bearer token previews, JSON/CSV viewer |

**Numeric, Smoothing & Dynamic Type Rules:**
- Root Mac CSS applies `-webkit-font-smoothing: antialiased;` and `overscroll-behavior: none` on `html`.
- All counters, `#seq` numbers, `$cost` ledgers, timestamps, and table columns apply `font-variant-numeric: tabular-nums;`.
- Prose measure capped at `65ch` on Mac; `overflow-wrap: anywhere` on long URLs and tokens.
- iPhone Dynamic Type: message body scales **uncapped**; chrome labels/chips cap near `1.6×` via `maxFontSizeMultiplier`, and suggestion chips wrap rather than clipping.

---

## 4. Spacing, Radii & Concentric Geometry

### 4.1 Spacing Scale (`4px` base unit)

`2px` (`--space-0-5` optical nudge) · `4px` (`--space-1` stacked message gap) · `8px` (`--space-2` minimum touch gap, chip spacing) · `12px` (`--space-3` card inner padding, composer controls) · `16px` (`--space-4` iPhone horizontal gutter, group vertical gap) · `20px` (`--space-5` Mac lane horizontal padding) · `24px` (`--space-6` split-pane padding) · `32px` (`--space-8` day-divider rhythm).

### 4.2 Concentric Radii (`outerRadius = innerRadius + padding + borderWidth`)

We reject uniform `rounded-2xl` pills across everything. Capsules (`9999px`) are restricted strictly to **avatars, status dots, switches, and the "New messages" scroll pill**.

| Surface | Outer Radius | Inner Element | Padding + Border | Concentric Proof |
|---|---|---|---|---|
| **Owner Bubble** | `16px` (`--radius-lg`) | Reply quote / attachment (`8px`) | `7px + 1px` (`8px`) | `8 + 8 = 16px` |
| **Artifact Card / Now Card** | `16px` (`--radius-lg`) | Preview well / icon tile (`8px`) | `7px + 1px` (`8px`) | `8 + 8 = 16px` |
| **Composer Outer Dock** | `20px` (`--radius-xl`) | Inner textarea well (`12px`) | `7px + 1px` (`8px`) | `12 + 8 = 20px` |
| **Bottom Sheet / Popover** | `20px` (`--radius-xl`) | Action row / menu item (`12px`) | `7px + 1px` (`8px`) | `12 + 8 = 20px` |
| **Suggestion Chip** | `12px` (`--radius-md`) | — (flat text + 14px icon) | `8px 12px` | Squircle chip, not pill |
| **Ping Chip / Mention Row** | `8px` (`--radius-sm`) | Avatar (`9999px`) | `6px` | Clean inner tile |
| **Kbd Cap / Checkbox / Tag** | `6px` (`--radius-xs`) | — | `2px 6px` | Crisp hardware key feel |

---

## 5. Elevation, Shadows & Image Outlines

- **Shadows for lift, borders for structure.** Floating cards, chips, and overlays use `border: 1px solid transparent` (so High Contrast / Forced Colors mode still draws a 1px edge when shadows are stripped) paired with layered `box-shadow`:
  - **Light Card (`--shadow-card`):** `0 0 0 1px oklch(0 0 0 / 0.06), 0 1px 2px -1px oklch(0 0 0 / 0.06), 0 2px 4px 0 oklch(0 0 0 / 0.04)`
  - **Light Card Hover:** `0 0 0 1px oklch(0 0 0 / 0.09), 0 2px 4px -1px oklch(0 0 0 / 0.08), 0 4px 8px 0 oklch(0 0 0 / 0.05)`
  - **Dark Card (`--shadow-card`):** `0 0 0 1px oklch(1 0 0 / 0.08)` (depth shadows disappear on dark surfaces, so dark collapses to a single crisp hairline ring)
  - **Dark Card Hover:** `0 0 0 1px oklch(1 0 0 / 0.14)`
  - **Overlay (Popover / Palette):** `0 0 0 1px oklch(1 0 0 / 0.12), 0 12px 32px -4px rgba(0,0,0,0.56)` (Dark) / `0 0 0 1px oklch(0 0 0 / 0.08), 0 8px 20px -4px oklch(0 0 0 / 0.12), 0 2px 6px -1px oklch(0 0 0 / 0.06)` (Light)
- **Image & Thumbnail Outlines:** `outline: 1px solid var(--outline-image); outline-offset: -1px;` using pure `oklch(0 0 0 / 0.1)` (light) and `oklch(1 0 0 / 0.1)` (dark). Never tinted neutral or palette colors on raster edges.
- **Hover Gating:** Every hover rule on web/Mac sits inside `@media (hover: hover) and (pointer: fine)` so touch taps never latch a hover state. `-webkit-tap-highlight-color: transparent` on all custom buttons.
- **Scroll Containment:** Viewer pane, sheets, mention picker, and `⌘K` palette all set `overscroll-behavior: contain`.

---

## 6. Iconography

- **Platform-Native Paired Libraries via Single Core Map:**
  - **iPhone:** **`expo-symbols`** (SF Symbols with native `.replace` and bounce symbol effects for zero-cost micro-animation).
  - **Mac:** **`lucide-react`** (Lucide SVG — avoids SF Symbols webview licensing ambiguity).
  - **Shared Mapping:** `packages/core` maintains one semantic icon table (`send`, `pin`, `check`, `sparkles`, `git-compare`, `shield-alert`, `calendar`, `plug`, etc.) mapping each key to its exact SF Symbol name on iOS and Lucide component on Mac. Zero emoji used as UI icons anywhere.
- **Color:** Always `currentColor`; state drives color/opacity.
- **Stroke Matched to Adjacent Text Weight (Lucide on Mac):**
  - `1.5px` (`absoluteStrokeWidth`) beside Regular (`400`) 14–16px text (message actions, metadata, composer secondary tools).
  - `2px` beside Medium/Semibold (`500–600`) text (suggestion chips, primary buttons, artifact card type badges, toolbar).
  - `2.5px` for Bold (`700`) or standalone empty-state marks.
- **Variant Pairing:** Outline by default; solid fill marks active/selected state (e.g., pinned icon on Now shelf, active bookmark).
- **Optical Alignment:** Buttons with trailing icons use `2px` less horizontal padding on the icon side (e.g., `padding-inline: 14px 12px`).
- **RTL Rules:** Directional icons (`send`, `arrow-right`, `chevron-right`) mirror under `[dir="rtl"] { scale: -1 1; }`; checkmarks, clocks, pins, and play triangles never flip.

---

## 7. Motion System & Library Stack

### 7.1 Picked Library Stack per Client

Because Parley targets current Apple platforms (macOS 27 with `Safari / WebKit 27`, and iPhone with `Expo SDK 58 / RN 0.88 / iOS 27 SDK`), Mac targets WebKit 27 directly (`@starting-style`, `linear()`, `<ViewTransition>`, `field-sizing`, `sibling-index()`, anchor positioning) without legacy polyfills.

| Concern | iPhone (Expo SDK 58 / RN 0.88) | Mac (Tauri 2 + React 19.3 / WebKit 27) |
|---|---|---|
| **Primitives & Chrome** | `expo-router` native `Stack`, toolbars, `Link.Menu`, `formSheet` / `fullScreenModal` with detents; `@expo/ui` (SwiftUI menus, segmented `Read / Ask / Off`, switches); fallback `@expo/ui` BottomSheet | **Base UI 1.6** (popups expose `--transform-origin` for trigger-origin scaling); native macOS menu bar & context menus via Tauri menu API |
| **Animation Engine** | **Reanimated 4.8** (CSS transitions for state, worklets for gesture/scroll/keyboard, `LinearTransition` for row morphs) + **`react-native-ease` 0.7** (out-of-process Core Animation for endless loops like the thinking ring) | **CSS first** (`transition`, `@starting-style`, `linear()`, `grid-template-rows`), then **Motion 14.14** (`x`/`y`/`scale` hardware-accelerated, `AnimatePresence`, `layoutId`), **React 19.3 `<ViewTransition>`** for card→pane |
| **Gestures & Keyboard** | `react-native-gesture-handler` + `react-native-keyboard-controller` (`KeyboardChatScrollView`, `KeyboardGestureArea`; never `KeyboardAvoidingView`) | Native WebKit scroll physics (no JS smooth-scroll); `overscroll-behavior: none` on `html`; `:focus-visible` rings; `data-tauri-drag-region` on overlay header |
| **List Virtualization** | **Legend List v3** (`@legendapp/list`) | **Legend List v3** (`@legendapp/list/react`) |
| **Streaming Markdown** | `react-native-enriched-markdown` 1.1.1 + `react-native-streamdown` (1 commit/frame; plain text fallback if needed) | **Streamdown** `animated` (`fadeIn`, 120ms per word, only new words animate, code skipped) + `@streamdown/code` (Shiki) |
| **Chat Pieces & Utilities** | Bespoke `StyleSheet` generated from `tokens.json`; `expo-haptics` | Copy-in shadcn AI Elements patterns (`Prompt Input`, `Reasoning`, `Suggestion`, `Shimmer` restyled to tokens); `cmdk`, `react-resizable-panels`, `Sonner`, `NumberFlow` (MIT) |
| **Glass & Window Chrome** | `expo-glass-effect` on **composer dock & "New messages" pill only** (solid `--bg-shelf` fallback) | `titleBarStyle: "Overlay"`, `hiddenTitle: true`, inset `trafficLightPosition`, `backgroundColor: #121110` / `#FAF8F5`, `windowEffects: ["sidebar"]` on Now/Library rail only |
| **Card → Viewer** | `Link.AppleZoom` into modal route (spike first; keep only if open < 350ms on device, else Reanimated shared element) | `<ViewTransition name>` on card and pane header (`spring-sheet` feel, ~320ms) |

**Explicitly Rejected (Do Not Adopt):** Aceternity, Magic UI, and React Bits effects (aurora, beams, sparkles, border glow, text scramble, typewriter caret, confetti); mesh gradients or Skia shaders as chrome; Lottie loaders; whole component kits (Tamagui, gluestack v4 alpha, HeroUI as-is); `assistant-ui` runtime (duplicates Convex + `core`); deprecated `vercel/ai-elements` npm package; Vaul (replaced by Base UI Drawer); GSAP and auto-animate; Moti; third-party Liquid Glass or fps plugins using private APIs; scroll-jacking and parallax.

### 7.2 Durations, Easing & Apple-Style Physics Springs

Keep durations and the three core cubic-bezier curves, and define **four Apple-style springs** stored once in `packages/core` as physics (`mass: 1`, `stiffness = (2π / duration)²`, `damping = 4π(1 − bounce) / duration`) and passed unchanged to Reanimated `withSpring` and Motion `type: "spring"`. Never rely on library defaults; always pass explicit values. Replaces the prior `stiffness: 500, damping: 30` (damping ratio 0.67, unintended visible bounce) with `spring-sheet`.

| Token | Value / Physics | CSS Fallback (`linear()` / Bezier) | Purpose |
|---|---|---|---|
| `--duration-instant` | `0ms` | — | `⌘K` palette open, hover bg swaps, `@mention` arrow selection |
| `--duration-word` | `120ms` | `ease` | Per-word streaming reveal (new words only; code skipped) |
| `--duration-exit` | `130ms` | `var(--ease-out)` | Dismissing chips, closing popovers & palette (~70% of enter) |
| `--duration-press` | `140ms` | `var(--ease-out)` | `:active { transform: scale(0.97) }` (never `< 0.95`) |
| `--duration-ui` | `180ms` | `var(--ease-out)` | Trigger-origin popovers, checklist SVG stroke draw, toast enter |
| `--duration-sheet` | `320ms` | `var(--ease-drawer)` | View transition card→pane feel, fallback non-spring sheet |
| `--ease-out` | `cubic-bezier(0.23, 1, 0.32, 1)` | — | Entrances, exits, press release |
| `--ease-in-out` | `cubic-bezier(0.77, 0, 0.175, 1)` | — | On-screen morphs, Today strip row expand |
| `--ease-drawer` | `cubic-bezier(0.32, 0.72, 0, 1)` | — | iOS drawer timing fallback |
| `spring-snappy` | `0.25s / bounce 0` (`k: 632, d: 50.3`) | `525ms linear(...)` (`--spring-snappy`) | Press release, chips, toggles, checklist ticks |
| `spring-ui` | `0.35s / bounce 0` (`k: 322, d: 35.9`) | `705ms linear(...)` (`--spring-ui`) | Message enter, popovers, row morphs, new-messages pill |
| `spring-sheet` | `0.50s / bounce 0` (`k: 158, d: 25.1`) | `960ms linear(...)` (`--spring-sheet`) | Pane open/close, sheet presentation & drag release, card→viewer |
| `spring-pop` | `0.40s / bounce 0.2` (`k: 247, d: 25.1`) | `660ms linear(...)` (`--spring-pop`) | Rare reward only: roll-call ring→check, pin landing on Now shelf |

### 7.3 The Twelve Signature Moments

Interactive proof of all 12 moments lives in [design/mock/motion.html](../design/mock/motion.html).

| # | Moment | Trigger | Properties & Physics / Timing | Reduced-Motion Fallback | iPhone API | Mac API |
|---|---|---|---|---|---|---|
| **1** | **Send message rise** | Owner taps Send / presses `Enter` | Text rises out of composer frame into right-aligned bubble (`transform`, `opacity`) via `spring-ui` (`322 / 35.9`) | `150ms` opacity fade in place, no rise | Reanimated shared value from composer frame + `spring-ui`; send icon `.replace` to stop; `impactAsync(Light)` | Motion `layoutId` ghost-to-bubble + `spring-ui` |
| **2** | **Streaming reveal** | Stream tokens commit (1 batch/frame) | Only newly appended word spans animate `opacity: 0 → 1` over `120ms ease`; existing words never re-animate; code blocks skipped | Words render immediately at `opacity: 1` without per-word fade | `react-native-enriched-markdown` + `react-native-streamdown` (1 commit/frame) | `Streamdown` `animated` (`fadeIn`, `120ms`, word) |
| **3** | **Thinking ring** | Agent begins thinking | Agent-coloured circular arc draws & rotates around the agent's monogram (`transform: rotate`) in its `--agent-*` accent (`1.4s` loop, paused off-screen) | Static ring + `"Thinking…"` text (`0` rotation) | `react-native-ease` 0.7 out-of-process Core Animation loop | CSS `rotate` on promoted `<g>`/`svg` layer (`transform-box: fill-box`) |
| **4** | **Thinking → prose or card morph** | First stream token or artifact JSON arrives | In-place row morph (`opacity`, `transform`, subtle `blur(2px)` crossfade mask) via `spring-ui` | `150ms` opacity crossfade, no blur or shift | Reanimated `LinearTransition` on that row + content crossfade | Motion `layout` on that single row + `AnimatePresence` + `blur(2px)` mask |
| **5** | **Chips in & out** | Host reply settles / turn ends or `×` tapped | Enter: `opacity: 0, translateY(4px) → 1, 0` with `30ms` stagger (`sibling-index()`); interactive frame 0. Exit: all together `130ms var(--ease-out)` | `150ms` opacity fade, `0ms` stagger | Reanimated `FadeInDown.delay(i * 30)`, exit together `130ms` | CSS `@starting-style` + `transition-delay: calc(sibling-index() * 30ms)` |
| **6** | **Card → viewer** | Tap artifact card or Now pin | Spatial continuity from card title/badge to viewer header (`~320ms`, `spring-sheet` feel) | `150ms` opacity crossfade (`::view-transition-group(*) { animation: none }`) | `Link.AppleZoom` (spike `<350ms`, fallback Reanimated shared element), drag down shrinks back | React `<ViewTransition name>` on card and pane header (`::view-transition { pointer-events: none }`) |
| **7** | **Roll-call filling in** | Agent reply lands during `@everyone` | Cell monogram ring closes into checkmark with `spring-pop` (`247 / 25.1`) + selection haptic; `"2 of 4"` counter ticks | Instant check swap + static `"N of 4"` text | Reanimated `spring-pop` ring close + `selectionAsync` haptic | `spring-pop` ring close + `NumberFlow` counter |
| **8** | **Checklist tick** | Owner toggles checklist item | SVG stroke draws (`180ms`), strike line scales `scaleX(0 → 1)` from leading edge, label ink eases to `--ink-tertiary`; success haptic only on list completion | `150ms` opacity/ink swap, no stroke draw | SF Symbol `.replace` effect + label ink ease + `notificationAsync(Success)` on 100% | SVG `stroke-dashoffset` (`180ms var(--ease-out)`) + strike `scaleX` |
| **9** | **Pin to Now shelf** | Owner pins artifact | Card bookmark icon flies to shelf pin (`spring-pop` landing); existing pins reorder smoothly | `150ms` opacity fade on shelf slot | Reanimated shared element card icon → shelf pill + `impactAsync(Medium)` | Motion `layoutId` + `spring-pop`; shelf reorders with `layout` |
| **10** | **Today strip & Pinned pill expand** | Tap Today strip or iPhone `"N pinned"` pill | Chevron rotates `90°` (`spring-snappy`); drawer/shelf reveals smoothly without `interpolate-size` | Instant reveal / `150ms` opacity fade, chevron snaps | Reanimated layout transition + chevron rotate | CSS `grid-template-rows: 0fr → 1fr` (`180ms var(--ease-in-out)`) + chevron rotate |
| **11** | **Command palette & pane resize** | `⌘K` / drag pane splitter / toggle pane | Palette opens in `0ms`, exits `130ms`; pane drag tracks pointer `1:1` (no transition); pane open/close slides via `transform` with `spring-sheet` | Palette `0ms` open / `130ms` opacity exit; pane `150ms` opacity fade | n/a | `cmdk` (`0ms` open, `130ms` exit); `react-resizable-panels` `1:1` drag; `spring-sheet` transform open/close |
| **12** | **Sheets, New-messages pill & menus** | Open sheet / new message while scrolled / long-press | Native detents with `spring-sheet` (`158 / 25.1`) & flick dismiss `> 0.11 px/ms`; glass pill enters with `spring-ui`; native context menus | `150ms` opacity fade on sheet/pill, no slide/bounce; `1:1` drag still tracks without momentum | Native `formSheet` detents; `expo-glass-effect` pill with `spring-ui`; `@expo/ui` / `Link.Menu` | Native macOS context menu via Tauri menu API |

### 7.4 Strict Performance & Accessibility Guardrails

- **Compositor-only:** Animate `transform` and `opacity` only (exceptions: `<ViewTransition>` for card→pane, `grid-template-rows: 0fr → 1fr` for Today strip, and `180ms` SVG `stroke-dashoffset` on a single 18px checkbox). **Never `transition: all`**, and **never use `interpolate-size`** (Technology Preview only in Safari 27).
- **No idle loops:** Status badges never `animate-pulse`. Only the active **thinking monogram ring** loops (`1.4s`), paused automatically when off-screen or when the Mac window is hidden (`visibilitychange` / Tauri focus).
- **List performance:** iPhone targets **8.3ms/frame (120 Hz)**: worklets for gesture/scroll/keyboard, batch stream tokens to 1 commit per frame re-rendering only the streaming row, zero entering animation on recycled Legend List rows, zero `backdrop-filter` / glass inside list rows. Mac uses `content-visibility: auto` or Legend List virtualization; Motion `layout` only on isolated elements, never on streaming list rows.
- **Blur budget:** Transition-time `filter: blur()` stays `≤ 8px` (strictly `< 20px` for Safari) and only masks short crossfades (`thinking → prose`). Never blur scrolling content.
- **Reduced Motion (`prefers-reduced-motion: reduce`):** Drops all `translate`, `scale`, and `blur` (and disables smooth scroll); replaces with `150ms` opacity crossfade, stagger drops to `0ms`, thinking ring becomes static `"Thinking…"`, streaming renders chunks without per-word fade, `::view-transition-group(*) { animation: none }`.
- **Screen Reader Announcements:** Announce a finished reply once (`aria-live="polite"`), never per token chunk.

---

## 8. Component Specifications & States

Every interactive control carries **Default · Hover (pointer) · Active/Pressed · Focus-Visible (`2px solid --border-focus; outline-offset: 2px`) · Disabled (`opacity: 0.45`, non-interactive)**, plus data states (**Loading · Empty · Error**).

### 8.1 Message Row (Owner Bubble vs. Agent Full-Width)
- **Owner (`kind: owner`):** Right-aligned container (`max-width: 78%` iPhone / `520px` Mac), `--bg-owner-bubble`, `border: 1px solid transparent`, `--shadow-card`, `radius: 16px`, padding `10px 14px`. Consecutive owner messages within `3 min` tighten gap from `16px` to `4px` and soften inner corner radius to `6px` on stacked sides. Reply-to snippet sits inside at `8px` radius (`16 - 8 = 8`).
- **Agent (`kind: agent | host`):** No bubble. Full-width row (`max-width: 65ch` prose on Mac; code/tables expand to `100%` of thread column up to `680px`).
  - Header line (only on first message in a consecutive burst ≤ `3 min` from same sender): `22px` circular monogram badge + Agent name (`14px / 600` in `--agent-<name>`; Host stays muted olive moss `--agent-host` with `"Maker"` badge) + transport tag if non-connected (`relayed by you` for paste, `filed by you` for share-in) + timestamp (`12px`, `--ink-tertiary`, `tabular-nums`, shown softly on Mac hover or iPhone long-press).
  - Body: **`15px / 22px` (`--text-thread-mac`) on Mac** and **`16px / 24px` (`--text-md`) on iPhone** (`--ink-primary`), prose, inline code (`--bg-shelf`, `6px` radius), fenced code blocks (`--bg-well`, `12px` radius, language label + Copy button with icon crossfade).
- **States:** `Sending` (owner message optimistic, `0.7` opacity + clock icon until `seq` ack) · `Failed` (inline error pill `"Not sent — Retry"` in `--status-error` right below bubble) · `Hover (Mac)` (floating `Copy · Reply · Make` micro-bar top-right, instant appear) · `Selected (Make mode)` (subtle `--accent-room-soft` tint + leading checkbox).

### 8.2 Grouping, Day Dividers & Read Line
- **Day Divider:** Centered `12px / 500` `--ink-tertiary` label (`Today`, `Yesterday`, `Dec 6`) flanked by `1px` `--border-hairline` rules; `32px` vertical breathing room (`24px` iPhone).
- **Agent Read Line:** Whisper-thin horizontal hairline (`--status-info` at `35%`) with right-aligned `12px` pill `"Duet & Muse caught up to #218"` — moves live when `read_messages` updates `cursors`.

### 8.3 Composer
- **Anatomy:** Outer dock (`--bg-shelf` fallback; `expo-glass-effect` on iPhone, `20px` radius, `8px` padding) wrapping an inset input well (`--bg-well`, `12px` radius, `1px solid --border-control`), plus bottom action strip inside or beside well: `+` (File / Share-in), `@` (Mention picker), `Make` / `Ask everyone` menu trigger, and Send button (`36×36px` visual / `44×44px` hit area on iPhone, `--accent-room` fill when text non-empty, `--bg-card` disabled state when empty — never `display: none`).
- **States:** `Empty` (placeholder `"Message the room, @mention, or /make…"`, Send muted) · `Typing` (auto-grows up to 5 lines via `field-sizing: content` on Mac, IME-safe `Enter` send / `Shift+Enter` newline on Mac) · `Drag-over (Mac)` (dashed `2px --accent-room` ring + `"Drop to file into Parley"`) · `Room Paused` (banner `"Room paused — agents won't reply"`, composer remains active for notes or shows resume button) · `Offline` (Send works via outbox; subtle `"Offline — queued to send"` caption).

### 8.4 Suggestion Chips (Meta Muse Style)
The signature proactivity layer: smart next-step prompts that feel like a thoughtful co-thinker without turning the room into noisy button soup.

- **Placements (strictly 2, never duplicated for the same turn):**
  1. **Composer Rail** (directly above the composer dock): Context-aware *next room prompts & Maker recipes* derived from the last 2–3 messages, active `ask` roll-call, or morning brief state.
  2. **Post-Answer Footer** (directly beneath **Host's latest reply only** — never under Duet, Muse, Instinct, or Dots): Up to **3** tight follow-up actions (`"Turn into checklist"`, `"Re-compare once Dots replies"`, `"Ask @Duet restore drill"`). **Automatically cleared** from earlier messages the moment a new turn starts — historical threads stay clean.
- **Count Cap:** Max **3 chips** on both **iPhone and Mac** (wraps cleanly into at most 2 rows on iPhone, never horizontal-scrolls offscreen or clips mid-word; labels kept ≤ 28 chars).
- **Generation & Ranking (`packages/core` deterministic + Host hints):**
  1. Active `ask` has ≥ 2 answers & no Compare card yet → `"Compare answers"` (`git-compare` icon).
  2. Agent in `ping` mode was asked or needs follow-up → `"Ping @Dots"` (`send` icon).
  3. ≥ 3 un-synthesized messages since last artifact → `"Make decision memo"` / `"Make to-do list"`.
  4. Morning / idle > 4h → `"Refresh Today brief"` / `"Catch me up"`.
  - Deduplicated against currently pinned Now shelf artifacts; suppressed completely when `roomPaused` or `offline`.
- **Two Interaction Types (visibly distinct):**
  - **One-tap action** (e.g., `Compare answers`, `Make checklist`): subtle `--accent-room` or agent-tinted `14px` leading icon → triggers action (or opens Ping confirm sheet — **never bypasses tap-to-send**).
  - **Prompt seed** (e.g., `Ask @Duet to stress-test`): `corner-down-right` icon → populates composer and places cursor at end so owner can edit before sending.
- **Animation:** Enter `opacity: 0, translateY(4px) → 1, 0` via `@starting-style` + `transition-delay: calc(sibling-index() * 30ms)` on Mac (`FadeInDown.delay(i * 30)` on iPhone), interactive from frame 0. Exit/dismiss all together in `130ms`.
- **No-Noise & Dismiss Rules:**
  - Never animate while user scrolls.
  - While typing (`text.length > 0`), Composer Rail chips dim to `opacity: 0.45` without collapsing height (zero layout jump); typing `@` smoothly swaps the rail slot for the Mention Picker.
  - Trailing `×` button (`aria-label="Dismiss suggestions"`, `44×44` tap target on iPhone / `28×28` on Mac) hides the rail for the current turn.
  - **Keyboard Access:** `role="group" aria-label="Suggested next actions"`; `Tab` traverses chips; `Enter`/`Space` activates; `⌘1`–`⌘3` optional shortcut on Mac when composer is empty.

### 8.5 Mention Picker
- Opens anchored above `@` caret (floating popover `--bg-popover`, `12px` radius inner rows inside `20px` outer shell, `--shadow-overlay`, `transform-origin: var(--transform-origin)` via Base UI).
- Lists `@Duet`, `@Muse`, `@Instinct`, `@Dots`, `@Host`, and `@everyone` (triggers Ask everyone).
- Each row (`44px` height on iPhone, `36px` on Mac) shows: `20px` monogram badge + handle + role hint (`Maker` for Host) + honest mode pill (`connected`, `ping`, `paste`).
- **Motion:** Highlight bar moves in `0ms` on Arrow Up/Down; `Enter`/`Tab` inserts `@handle `; `Esc` closes in `130ms`.

### 8.6 Ping Chip
- Appears when an agent in `ping` / `paste` mode (e.g., Dots) is mentioned or part of Ask everyone, or inside a Host `propose_action` card.
- **Visual:** Compact card-chip (`--bg-card`, `8px` radius, `1px` `--agent-dots-ring` border), leading `send` icon, fixed-line preview (`"Check Parley — your reply is needed"` — explicitly showing **no room content leaks**), and action button `"Ping via Messages"` / `"Open ChatGPT"`.
- **States:** `Pending tap` (solid subtle tint, awaiting owner tap) → `Opened` (`"Opened Messages — tap Done when sent"`) → `Replied` (turns calm `--status-success-soft`, `"Dots replied · #221"`). **Never auto-sends.**

### 8.7 Thinking Monogram Ring → Streaming Row
- Starts as an agent-attributed row (`Instinct is thinking…` or `Host is making a comparison…`) featuring the **agent-coloured monogram ring**: a `22px` circular monogram badge (`D`, `M`, `I`, `•`, `H`) surrounded by an animated `2px` SVG arc in that agent's `--agent-*` accent (`react-native-ease` loop on iPhone, CSS `rotate` on a promoted `<g>` layer on Mac; paused when off-screen or window hidden; Reduced Motion shows static ring + `"Thinking…"`). Replaces generic 3-dot loaders and gradient shimmer text.
- Morphs **in place** (`spring-ui` / `LinearTransition` + `blur(2px)` crossfade mask) into either:
  - **Streaming prose:** New word spans fade in over `120ms ease` (`opacity: 0 → 1`); already-rendered words are never re-animated, and fenced code blocks are skipped (`Streamdown` `animated` on Mac, `react-native-enriched-markdown` + `react-native-streamdown` on iPhone).
  - **Streaming Artifact Card:** Skeleton preview lines expand inside the card frame into native blocks as JSON validates, with zero scroll jump (`anchoredEndSpace`).

### 8.8 Artifact Card (In-Thread)
- **Container:** `--bg-card`, `16px` outer radius, `border: 1px solid transparent`, `--shadow-card`, `8px` padding around nested preview well (`8px` radius, `--bg-shelf`), `max-width: 480px` on Mac / `100%` on iPhone.
- **Header:** Type icon (`file-text`, `check-square`, `table`, `code-2`, `globe`, `link-2` — `2px` stroke) + Title (`14px / 600`) + Version chip (`v2`, `12px` tabular) + Author tag (`Made by Host` or `Duet · filed by you`).
- **Body:** 2–3 lines of rendered preview (first 3 checklist items interactive or summary counts, or 3-line code snippet, or URL host badge `claude.ai/artifact`).
- **Footer:** `"Open artifact"` hint + Pin toggle (`bookmark` outline → filled `--accent-room`). Clicking card transitions via `<ViewTransition>` (Mac) or `Link.AppleZoom` / Reanimated shared element (iPhone) into the Artifact Viewer.

### 8.9 Artifact Viewer (iPhone Sheet vs. Mac Side Pane)
- **iPhone:** Native `formSheet` / modal sheet (`spring-sheet` `158 / 25.1`, drag handle `40×4px`, drags only from handle or when `scrollTop === 0`, flick velocity > `0.11 px/ms` dismisses). Safe-area top/bottom respected.
- **Mac:** Right-hand split pane (`420px–480px` default width via `react-resizable-panels`, resizable `1:1` down to `360px` with zero transition while dragging; opens/closes via `transform` with `spring-sheet` at viewport ≥ `760px`; below `760px` switches to overlay sheet). `<ViewTransition name>` zooms card header to pane header (`~320ms`).
- **Mac Window Chrome:** `titleBarStyle: "Overlay"`, `hiddenTitle: true`, inset `trafficLightPosition`, `data-tauri-drag-region` across header, native `windowEffects: ["sidebar"]` vibrancy on the Now/Library rail only.
- **Toolbar (44×44 hit areas on iPhone, 32×32 on Mac):** `Pin` (max 4 indicator), `Copy`, `Version v2` + `Undo to v1` (one-step undo only), `Share / Open in` (triggers confirm sheet for outbound links), `Save`, `Close (Esc)`.
- **Security States:**
  - `kind: html | svg | app`: Header banner `"Sandboxed · Scripts off · No network"` with explicit `"Run scripts"` button (`--status-warning-soft`) for `kind: app` (opens isolated `WebviewWindow` on Mac / JS-enabled incognito WebView on iPhone).
  - `kind: link`: Never rendered inside iframe; shows host (`claude.ai`), full URL, and `"Open in Safari / Browser"` confirmation.

### 8.10 Today Brief Strip
- Sits directly beneath the Room Header (sticky `--z-sticky`, `--bg-shelf`, `1px` `--border-hairline` bottom rule).
- **Collapsed (default):** One scannable horizontal strip (`40px` height): amber dot + `"Today"` (`14px / 600`) + pill counts `"2 Top of mind · 1 Deadline · 1 Warning"` + `"08:40"` timestamp + chevron (`16px`).
  - **On iPhone:** Includes a compact **`"N pinned"`** pill (`aria-expanded`, `44pt` hit target) on the right side of the Today strip; tapping `"N pinned"` expands/collapses the Now shelf directly below it (saving `44pt` of vertical thread space by default). Tapping the Today summary opens the `Today` artifact or expands the 4-line brief drawer.
  - **On Mac:** Expanding uses `grid-template-rows: 0fr → 1fr` (`180ms var(--ease-in-out)`, zero `interpolate-size`), or opens `slug: "today"` in the right pane.
- **Expanded:** Shows the 4 canonical sections (`Top of mind`, `Deadlines`, `Warnings`, `FYI`) with persistent checklist ticks that survive brief rebuilds.

### 8.11 Now Shelf
- Up to **4 pinned artifacts** (`Today` pinned first when present).
  - **On Mac:** Persists visibly in the Now/Library shelf/rail (using native `windowEffects: ["sidebar"]` vibrancy when rendered as the left Now/Library rail, or crisp `--bg-room` strip above thread).
  - **On iPhone:** Collapsed into the **`"N pinned"`** pill inside the Today strip by default; expands on tap (`Reanimated` layout transition) to reveal the pinned cards + `"Library"` button.
- Each pin is a compact tactile card (`--bg-card`, `12px` radius, `10px 12px` padding): type icon (`14px`), truncated title (`nowrap`, `min-width: 0`, full title on focus/long-press), version badge `v2`, and optional unpin on hover/context menu.
- Trailing `"Library"` button opens the room's filterable catalog (filter by Agent + Type + Title search).

### 8.12 Ask-Everyone Roll-Call & Compare Card
- **Roll-Call Row:** Triggered by `@everyone` or `Ask everyone`. Shows the owner's question followed by a 4-column status strip (2×2 grid on iPhone `390px`, 4-across on Mac) for **Duet**, **Muse**, **Instinct**, and **Dots**:
  - States per cell: `Pending Ping` (tap-to-ping button) → `Thinking` (agent monogram ring) → `Answered (#224)` (ring closes into checkmark with `spring-pop` + selection haptic; Mac `"2 of 4"` counter animates via `NumberFlow`).
  - Once ≥ 2 agents answer, `"Compare answers"` action unlocks in the footer (`--accent-room` secondary button).
- **Compare Card:** A native `kind: blocks` Artifact Card (`table` + `callout` blocks). Consensus rows stay neutral; cells where agents disagree carry a `--status-warning-soft` tint + `alert-triangle` `14px` icon + `"Diverges"` label (never color alone).

### 8.13 Share-In Sheet
- Triggered by iOS Share Extension, Mac drag-and-drop, or `⌘V` paste of a link/PDF/image.
- **Layout:** Bottom sheet on iPhone / centered modal (`max-width: 440px`) on Mac.
  1. File or link preview card (MIME badge, filename/host, size, SHA-256 dedupe indicator if already in room).
  2. Segmented/chip picker: `"File into Parley from:"` → `[Duet] [Muse] [Instinct] [Dots]` (44px tap targets).
  3. Honest attribution badge preview: `"Will appear as: Dots · filed by you"`.
  4. Optional 1-line note input (`--bg-well`).
  5. Primary CTA `"File into room"` + `"Cancel"`.

### 8.14 Settings & Agents List
- **Sections:**
  1. **Maker & Host Budget:** Active Maker selector (`Host` / `Duet` / `Muse`), daily spend meter (`$1.42 / $2.00 today`, plus the end date only when `HOST_ENDS_AT` is set), and `"Host is off"` read-only state when Host is off or past its end date.
  2. **Participants (4 Agents):** Row per agent with monogram + name, mode badge (`connected` / `ping` / `paste`), last seen timestamp, per-agent `Pause` switch, and `"Issue / Revoke Token"` action (shows 32-byte bearer token **once** with copy button + warning `"Shown once — store in agent chat"`).
  3. **Room Controls:** Global `"Pause room"` toggle, Theme (`Dark` / `Light` / `System`), Reduced Motion respect, Mac `"Launch at login"`.

### 8.15 Empty, Loading, Error & Offline States
- **Empty Room (First Run):** Centered `65ch` welcome state (`--bg-room`), custom geometric Parley emblem (`2.5px` stroke), heading `"One quiet room for five minds."`, 1-line explainer, and **3 starter suggestion chips** (`"Ping @Duet to say hello"`, `"Build today's brief"`, `"Try Ask everyone"`). Never a blank screen.
- **Loading (Cold Start / Artifact Fetch):** Structural skeleton rows matching exact message/card heights (`--bg-shelf` bars, zero layout shift on data arrival). Cached room messages render immediately with zero skeleton flash.
- **Error States (Inline + Actionable):**
  - `409` Loop rule / `429` Cooldown: Quiet inline system notice (`--status-error-soft`, `alert-circle` icon): `"Instinct paused for 20s cooldown — Retry"` or `"Agent hop limit reached (4). Send a message to unlock."`
  - Host Daily Cap (`$2.00`): `"Host reached today's $2.00 limit. Switch Maker to Duet to continue."` with direct `"Use @Duet"` action button.
- **Offline & Scroll Pill:** Slim top status bar (`--status-warning-soft`): `"Offline · Showing 300 cached messages · 2 queued"`. Outbox messages sit in the thread at `75%` opacity with a `"Queued"` label and reconcile automatically by `seq` on reconnect. When scrolled up, a floating `"New messages"` capsule (`expo-glass-effect` on iPhone, solid `--bg-shelf` fallback) enters via `spring-ui`.

---

## 9. iPhone vs. Mac Differences

| Dimension | iPhone (Expo SDK 58 / RN 0.88) | Mac (Tauri 2 + React 19.3 / WebKit 27) |
|---|---|---|
| **Layout & Chrome** | Single column (`390×844` baseline, safe-area insets); `expo-router` native `Stack` & toolbars | `titleBarStyle: "Overlay"`, `hiddenTitle`, inset traffic lights, `windowEffects: ["sidebar"]` vibrancy on Now/Library rail; split view `≥ 760px` |
| **Thread Body Type** | `16px / 24px` (`--text-md`), uncapped Dynamic Type | `15px / 22px` (`--text-thread-mac`), `65ch` max measure |
| **Now Shelf** | Collapsed by default into `"N pinned"` pill inside Today strip (expands on tap) | Persistent Now shelf / vibrancy sidebar rail + Library |
| **Liquid Glass** | `expo-glass-effect` on **composer dock & "New messages" pill only** (solid `--bg-shelf` fallback) | None in webview (`windowEffects: ["sidebar"]` native vibrancy on rail only) |
| **Artifact Viewer** | Native `formSheet` with detents (`spring-sheet` `158 / 25.1`, `> 0.11 px/ms` flick dismiss) + `Link.AppleZoom` (fallback Reanimated) | `react-resizable-panels` (`420–480px`, `1:1` drag, `spring-sheet` open/close) + React `<ViewTransition name>` |
| **Icons** | `expo-symbols` (SF Symbols + `.replace` / bounce effects) | `lucide-react` (`1.5 / 2 / 2.5px` stroke), shared semantic map in `core` |
| **Roll-Call Grid** | 2×2 grid inside roll-call card | 4 columns across + `NumberFlow` counter |
| **Suggestion Chips** | Max **3 chips** above composer & under **Host only** | Max **3 chips** above composer & under **Host only** (`⌘1`–`⌘3` when empty) |
| **Touch / Hit Areas** | Minimum `44×44pt` hit slop on every icon/chip; `≥ 8px` gap | `32×32px` compact toolbar buttons (`≥ 24×24px` WCAG AA); hover micro-actions (`Copy · Reply · Make`) behind `@media (hover: hover)` |
| **Input & Keyboard** | `react-native-keyboard-controller` (`KeyboardChatScrollView`) + `≥ 16px` text | `field-sizing: content`, `Enter` sends / `Shift+Enter` newline, `⌘K` Palette (`0ms`), `⌘,` Settings, `⌘W` hides to Dock |
| **File Filing & Alerts** | iOS Share Extension; Expo push + `expo-haptics` | Drag-and-drop anywhere on room + `⌘V` paste; native notifications + Dock badge |

---

## 10. Do / Don't

| Do | Don't |
|---|---|
| Keep the owner in a calm warm-stone bubble and agents full-width (`15px` Mac / `16px` iPhone) | Put saturated blue or colored bubbles around every agent reply |
| Show max 3 contextual suggestion chips only above composer and under **Host's** latest reply | Leave suggestion chip rows attached to historical messages or other agents |
| Restrict Liquid Glass to iPhone composer dock / New-messages pill, and vibrancy to the Mac rail | Put `backdrop-filter` blur over scrolling message rows or cards |
| Use the 4 Apple-style springs (`snappy`, `ui`, `sheet`, `pop`) from `packages/core` | Use `stiffness: 500, damping: 30` on sheets/menus or `scale(0)` entrances |
| Animate Today strip with `grid-template-rows: 0fr → 1fr` (Mac) / Reanimated layout (iPhone) | Rely on `interpolate-size: allow-keywords` (Safari 27 TP only) |
| Pair every agent color with its monogram ring/badge and handle name (Host keeps olive moss + `Maker`) | Convey identity, disagreement, or error states by color alone |
| Gate all CSS `:hover` rules inside `@media (hover: hover)` and open `⌘K` in `0ms` | Leave sticky hover states on iPhone or animate `100×/day` keyboard actions |
| Show honest `connected` / `ping` / `paste` badges and `filed by you` | Auto-send Pings or pretend paste/share-in content came natively |

---

## 11. Design Checklists & Verification Results

The v2 design was checked against these UI review checklists (named after the review guides used); each point below held:

- **`ui-ux-pro-max`:** Warm charcoal / unbleached alabaster palette, SF Pro system stack, verified `≥ 4.5:1` contrast across all 6 surfaces in dark and light, `≥ 44pt` mobile touch targets, `0` emoji icons, `tabular-nums`, `prefers-reduced-motion`.
- **`better-ui`:** Concentric radii math (`8+8=16`, `12+8=20`), 3-layer light shadows / 1-ring dark shadows + `border: 1px solid transparent` for forced-colors, `oklch` image outlines, `@media (hover: hover)` gating, `overscroll-behavior: contain`, Lucide stroke pairing.
- **`impeccable` & `interface-design`:** Operate-mode restraint, semantic Parley tokens, inset darker input well (`#0D0C0B` / `#EDEAE3`), themed selection & scrollbars, full state coverage, zero eyebrows/kickers or one-sided stripe borders.
- **`taste-skill` & `baseline-ui`:** Zero violet/purple/indigo; zero gradients on chrome; no `transition: all`; semantic `<button>` / `<dialog>` / ARIA labels; `h-dvh` safe layouts.
- **`motion`, `improve-animations`, `fixing-motion-performance`:** 4 physics springs (`632/50.3`, `322/35.9`, `158/25.1`, `247/25.1`), `0ms` on `⌘K` and hover fills, compositor-only `transform`/`opacity` (zero `interpolate-size`, zero scroll-event polling, loops paused off-screen/hidden), `scale(0.96)` min, `blur(2px)` crossfade mask `≤ 8px`, flick velocity `> 0.11 px/ms`.
- **`fixing-accessibility`:** Visible `:focus-visible` (`≥ 5.7:1`), `aria-label` on icon buttons, `aria-expanded` on Today/Pinned pills, `aria-live="polite"` on completed replies (not per token), `≥ 3:1` control borders, Reduce Motion & Reduce Transparency fallbacks.

---

## 12. Connections Screen Spec (`Settings → Connections`)

Connects Parley to external tools without building bespoke per-app screens: **Apple Calendar (on-device read)** plus **one generic remote MCP connector path**, governed by strict tap-before-write seams and a visible audit log. Uses the exact surface, ink, concentric radius (`16px` card / `8px` inner well, `20px` sheet / `12px` inner well), and Lucide (`1.5px / 2px`) system defined in §§2–7.

### 12.1 Entry & Platform Shell (Phone vs. Mac)

| Dimension | iPhone (Expo / RN) | Mac (Tauri 2 + React DOM) |
|---|---|---|
| **Navigation** | Settings sheet → `"Connections"` row (`chevron-right`, active count badge) pushes full-screen panel | Settings (`⌘,`) left rail → `"Connections"` tab; content column capped at `65ch` on `--bg-room` |
| **Add Connector** | `+ Add connection` opens bottom sheet (`--bg-popover`, `20px` radius, `320ms var(--ease-drawer)`) | `+ Add connection` (`32×32px` button) opens centered `<dialog>` (`max-width: 440px`, `--shadow-overlay`) |
| **OAuth Sign-In** | Opens system browser (`ASWebAuthenticationSession` / `SFSafariViewController`); never inside an app WebView | Opens default browser (`tauri-plugin-opener`); returns via custom scheme / loopback callback |
| **Tool Call Log** | `"Activity log"` row opens push/sheet list (`44pt` rows, tap row for redacted metadata sheet) | Inline `"Tool call log"` card below connectors (`tabular-nums` table, filter by connector/status) |
| **Touch / Hover** | `44×44pt` minimum hit areas on segmented toggles, switches, and sheet actions | `32×32px` controls; row actions (`Test`, `Reconnect`, `Disconnect`) gated inside `@media (hover: hover)` |

### 12.2 Curated Picker & Generic MCP URL Flow

1. **Curated List (top of Add sheet/modal):**
   - **Apple Calendar (On-Device)** — `calendar` `2px` icon · badge `Private · Read-only` (`--status-success-soft`) · subtitle `"Reads the next 48h locally via EventKit. No server tokens."` · action `"Allow Read"` (triggers native iOS/macOS Calendar permission prompt).
   - **Google Calendar** — `calendar-range` `2px` icon · badge `Official MCP · Read` · subtitle `"calendarmcp.googleapis.com · OAuth in system browser"` · action `"Connect"`.
   - **Custom MCP Server** — `plug` `2px` icon · subtitle `"Any HTTPS Streamable HTTP MCP URL"` · expands inline form.
   - **Coming later (muted non-interactive footer):** `"More in LATER: Gmail · Drive · Notion · Linear · GitHub · Slack · Weather"`.
2. **Custom MCP Form (inside sheet/modal):**
   - Label input + URL input inside `--bg-well` (`12px` radius, `1px solid --border-control`, `https://` validated).
   - Auth selector: `OAuth 2.1 (Browser PKCE)` (default) or `Bearer token` (password-masked well, stored encrypted server-side, never shown again after save).
   - Primary CTA `"Connect in browser"` (or `"Save & test"`) in `--accent-room`; secondary `"Cancel"`.

### 12.3 Connected Rows & 3-Way Mode Control

- **Container:** `--bg-card`, `16px` outer radius, `--shadow-card`, `12px` padding (`--space-3`), max **3** active connectors in v1.
- **Header row:** `20px` icon tile (`--bg-shelf`, `8px` radius) + Connector name (`14px / 600`) + Origin caption (`12px`, `--ink-tertiary`, e.g., `"On-device · EventKit"` or `"calendarmcp.googleapis.com"`) + Status pill (`Connected` `--status-success`, `Paused`, `Needs reconnect` `--status-error`).
- **3-Way Segmented Toggle (`Read` / `Ask before acting` / `Off`):**
  - Track: `--bg-well`, `8px` radius, `3px` padding; active segment fills `--bg-card` + `--ink-primary` + `1px --border-subtle` (`44px` height iPhone, `32px` Mac).
  - `Read`: Exposes read-only tools; write tools stay disabled on the server.
  - `Ask before acting`: Carries `shield-alert` `14px` icon (`--status-warning`); any mutation or unverified custom tool emits a pending-action card instead of executing.
  - `Off`: Completely detached from Host and `/mcp` gateway; tokens retained until disconnected, or `"Disconnect"` deletes secret immediately.

### 12.4 Visible Tool Call Log

- Header: `"Tool call log"` + retention caption `"Last 100 calls · Arguments redacted · Tokens never logged"` (`12px`, `--ink-tertiary`).
- **Row anatomy:**
  - Timestamp (`12px`, `tabular-nums`, e.g., `09:14:02`) + Actor pill (`Host`, `Duet`, or `Muse`) + Connector & tool (`--text-code`, e.g., `gcal · list_events`).
  - Status pill: `ok` (`--status-success-soft`), `pending tap` (`--status-warning-soft`), `denied` / `error` (`--status-error-soft`) + duration (`142ms`, `tabular-nums`).
  - Arg keys line (`12px`, `--ink-tertiary`): e.g., `keys: timeMin, timeMax` (never raw event descriptions or secrets).

### 12.5 Pending-Action Card (In-Thread Tap Gate)

Whenever Host or a connected agent proposes an external write (or calls an unverified custom MCP tool in `Ask before acting`), Convex inserts an `actions` (`type: "mcp_tool_call"`) card directly in the thread:
- **Container:** `--bg-card`, `16px` radius, `1px solid rgba(223, 170, 79, 0.28)` (`--status-warning`), `12px` padding.
- **Header:** `shield-alert` `16px` icon (`--status-warning`) + `"Needs your tap · External action"` (`14px / 600`) + proposer tag (`"Proposed by Host"` or `"Requested via @Duet"`).
- **Body (`--bg-shelf`, `8px` radius well):** Connector + exact tool (`--text-code`) + plain-language preview of external effect (e.g., `"Google Calendar · create_event — Thu Dec 10, 14:00–14:30 'Design sync'"`). If triggered following agent-authored text, shows 1-line note: `"Triggered from room context — verify before running."`
- **Actions (`44px` height iPhone / `32px` Mac):** Primary `"Approve & run"` (`--accent-room`, `--ink-on-accent`) + Secondary `"Dismiss"` (`--bg-hover`).
- **States:** `Pending tap` → `Running…` (buttons disabled, 3-dot fade) → `Ran` (`--status-success-soft`, `"Completed at 09:14 · logged"`) or `Dismissed` (`0.6` opacity, `"Dismissed — nothing ran"`) or `Expired / Failed` (`--status-error-soft`, `"Failed — Retry"`).

### 12.6 Calendar Context in Today Brief & Suggestion Chips

- **Today Brief (§8.10):** Adds a compact `"On your calendar"` line inside `Top of mind` (leading `calendar` `14px` icon + next 1–2 events in `tabular-nums`, e.g., `"10:00 Standup · 14:00 Design sync"`), attributed `"From Apple Calendar (on-device)"` or `"From Google Calendar"`.
- **Suggestion Chips (§8.4):** At most **1** calendar-derived chip joins the Composer Rail (still capped at **3** on both iPhone and Mac; suppressed when `roomPaused` or `offline`), e.g., `"Prep for 14:00 Design sync"` (prompt seed, `corner-down-right` icon) or `"Summarize today's schedule"` (one-tap Make).

### 12.7 States & Exact Copy

| State | Visual Treatment | Copy |
|---|---|---|
| **Empty** | Centered in Connections body (`--bg-room`), `plug` `24px` (`2.5px` stroke) | `"No connections yet."` / `"Keep Parley private with on-device Apple Calendar, or connect an HTTPS MCP server. External actions always wait for your tap."` + CTA `"Add connection"` |
| **Loading** | 2 structural skeleton cards (`--bg-shelf` bars, zero layout shift) | — |
| **OAuth Pending** | Inline spinner in Add sheet/modal | `"Waiting for browser sign-in…"` + `"Cancel"` |
| **OAuth Cancelled** | `--status-warning-soft` inline banner inside sheet | `"Sign-in cancelled — nothing was saved."` |
| **OS Calendar Denied** | `--status-warning-soft` row banner (`alert-triangle`) | `"Calendar access is off in System Settings. Allow Read access to include your schedule."` + `"Open System Settings"` |
| **Token Expired / Error** | `--status-error-soft` row banner (`alert-circle`) | `"Session expired — Reconnect in browser"` + `"Reconnect"` button |
| **Offline** | Top status bar (`--status-warning-soft`) | `"Offline · Remote MCP tools unavailable · On-device calendar still works"` |
| **Host Off** | Quiet info caption at top of Connections (`--bg-shelf`) | `"Host is off. On-device calendar still feeds Today; active MCP tools stay available to Duet & Muse under your tap rules."` |
