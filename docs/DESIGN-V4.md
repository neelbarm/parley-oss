# Parley design v4: the Mix

Date: 2026-12-08. Status: **binding visual spec.** It replaces the visual layer of `DESIGN.md` v2 (colour, type, materials, identity, component styling). The v3 direction stays binding for structure: one surface, progressive disclosure, effortless agent setup. Where v2 and v4 disagree on how something looks, v4 wins. Where v2 describes behaviour (sync, outbox, security states, motion physics) and v4 is silent, v2 still holds.

- Mock: `design/directions/mix/index.html` (iPhone 390×844 and Mac 1100×760, day and night, plus the + menu, People, Invite and one agent's setup). Fictional content.
- Tokens: `design/tokens-v4.json` (W3C format) and `design/tokens-v4.css`. They match name for name: `color.day.surface.ground` is `--color-day-surface-ground`, and the themed alias is `--color-surface-ground`.

## 1. Principles

1. **Glass is chrome, content is solid.** Glass on the top bar, the composer dock, the suggestion, the Mac sidebar, menus and the rims of sheets. Messages, code and documents sit on solid ground or solid sheets. Never glass on glass.
2. **Colour says who.** No brand accent. Each agent has one hue. You have one: ink. Host is the app and is drawn in ink. Nothing else on screen carries a hue: no status colours, no tinted banners, no red for errors.
3. **What is said is typeset; what you operate is not.** Speech and documents use a book face with a real measure. Every control, label, name and title of the room uses the narrowed sans. The serif never appears on a button.
4. **Identity is drawn.** Five marks, never initials. On instruments (the key stack, People, Invite) a mark sits on a coloured key with a small light beneath it. In the thread the mark is drawn bare.
5. **Numbers that move are a readout.** Counts and progress (1/4, 3/4, unread) use a dot-matrix face. Nothing else does.
6. **Quiet by default.** One suggestion at most. No permanent hints, badges or strips. Times appear on hover or long-press. The Today line exists only when something is due.
7. **Uneven rhythm, left-anchored.** 5 px inside a turn, 26 px (Mac 22) between speakers. Lists, not grids of tiles.

## 2. What came from where

| From | Taken | Changed and why |
|---|---|---|
| A Vitrine (base) | Milk/smoked glass on chrome; solid ground and sheets; no accent; palette (ground, sheet, ink 1 to 3); the five round-cap marks; narrowed Instrument Sans; one-line suggestion capsule; scroll-edge under glass; floor line; round checkboxes; the "grey until hello" invite idea. | Muse moved from violet to **orchid** (`#9A3B95` / `#E79BE0`) because the owner's new blue ink sat within 20° of Vitrine's violet. Ink 3 day nudged `#66727D` to `#64707B` for 4.63:1 on ground. Owner bubble removed (Minutes ink replaces it). Code moved from DM Mono (licence unconfirmed in 08) to JetBrains Mono (OFL checked). |
| B Minutes | Newsreader for speech and documents; margin speakers on Mac, name above text on iPhone; owner words in ink, no bubble; italic dateline; documents typeset with ruled tables and caps labels; display serif artifact titles; send in owner ink. | Serif fenced off from all chrome (the 08 risk). No hairline-ruled bars; bars are glass. Owner ink deepened from `#1F3BD8` to `#1C3A9E` (ink, not electric blue). Real small caps are not available (see 3.3), so labels use corrected caps. |
| C Channel | Coloured keys with the mark knocked out; status lights; two-step blinks; Doto for counts. | Keys are softer (radius 0.3 × size, not 4 px) and appear only on instruments, never in the thread. Lights sit under keys and are neutral unless the agent is thinking. Doto is counts and progress only: no room name, no clock. Mono labels, square caps and wells dropped. |

## 3. Type

### 3.1 Families (all SIL OFL 1.1, bundle with the OFL text)

| Role | Family | Use | Never |
|---|---|---|---|
| UI | Instrument Sans (variable `wdth` 75 to 100, `wght` 400 to 700) | Room title, sheet titles, names, buttons, menus, meta, placeholders, status sentences, suggestion, sidebar. | Long reading text. |
| Read | Newsreader (variable `opsz` 6 to 72, `wght`), optical sizing on | Agent and owner speech, artifact titles and bodies, dateline, document labels (corrected caps), quoted first words of an agent on the setup screen. | Buttons, menus, names, any control, any heading above 32 px, italic above 15 px. |
| Code | JetBrains Mono 400/500 | Code blocks and inline code. | Labels or "technical" decoration. |
| Count | Doto 800 | Counts and progress only (section 7). | Body, names, times, prices, room name. |

Licences checked against `google/fonts/ofl`. SF Pro and New York stay system fallbacks only on Apple platforms and are never bundled.

The pairing is deliberate: Instrument Sans narrowed at 80% has a tall, compressed grotesque voice; Newsreader at text optical size is open and slightly warm. The width contrast (narrow sans for chrome, normal-width serif for prose) is what separates "instrument" from "document". Do not substitute Inter, a geometric sans, or a high-contrast display serif.

### 3.2 Scale

| Token (`type.*`) | Face | iPhone | Mac | Weight | Tracking | Notes |
|---|---|---|---|---|---|---|
| roomTitle | UI | 27/28 | 18/20 | 600 | −0.03em / −0.02em | width 80% / 82% |
| sheetTitle | UI | 26/28 | 25/27 | 600 | −0.028em | width 80% |
| heroTitle | UI | 32/34 | — | 600 | −0.03em | setup screen |
| dateline | Read italic | 14.5/18 | 14/18 | 400 | 0 | ink 2 |
| prose | Read | 17/26 | 16.5/26 | 400 | 0 | opsz auto, `text-wrap: pretty` |
| owner | Read | 17/26 | 16.5/26 | 450 | 0 | owner ink |
| name | UI | 13/18 | 12.5/26 | 600 | −0.003em | Mac line height = prose first line |
| meta | UI | 12/16 | 12/16 | 450 | 0 | tabular figures |
| control | UI | 16/20 | 13.5/18 | 500 | −0.005em | menu rows, list titles |
| button | UI | 16/20 | 14/18 | 600 | −0.005em | |
| uiBody | UI | 14.5/20 | 13.5/19 | 400 | 0 | sheet sentences |
| fine | UI | 12.5/18 | 12.5/18 | 400 | 0 | ink 3 |
| suggestion | UI | 13.5 | 12.5 | 500 | 0 | |
| code | Code | 12.5/20 | 12/19 | 400 | 0 | |
| cardTitle | Read | 21/25 | 19/23 | 500 | −0.012em | |
| cardLede | Read | 14.5/21 | 14.5/21 | 400 | 0 | ink 2 |
| viewerTitle | Read | 32/35 | 32/35 | 500 | −0.022em | iPhone sheet and Mac pane |
| viewerBody | Read | 15.5/24 | 15.5/24 | 400 | 0 | |
| viewerTable | Read | 14.5/20 | 14.5/20 | 400 | 0 | first column 600 |
| caps | Read uppercase | 10.5 | 10.5 | 560 | +0.075em | section labels use 11 |
| count | Count | 17 | 17 | 800 | +0.02em | |
| countLarge | Count | 26 | 26 | 800 | +0.02em | sheet headers |

Dynamic Type on iPhone scales prose and owner uncapped; chrome caps at 1.6×. Doto scales with its row but never below 15 px.

### 3.3 Guarding the serif

The 08 research flagged "big italic serif on cream" as the second-wave AI tell. The Mix avoids it by rule, not taste:

- The ground is cool grey-blue (`#F3F5F6` / `#0F1720`), never cream, and there is no terracotta or rust anywhere.
- Italic appears only in the dateline (14.5 px) and in table sub-labels (13.5 px). Never in a title.
- The serif never sets a control. A screen with no speech and no document (the + menu, People, settings) has no serif at all, except a quoted agent line on the setup screen.
- Serif titles exist only on documents (card and viewer), at weight 500, upright.

**Small caps.** The Google Fonts build of Newsreader has no `smcp` feature (verified in render: `all-small-caps` with `font-synthesis-small-caps: none` fell back to lowercase). Use the `caps` style: uppercase, 10.5 px (11 for section labels), weight 560, +0.075em. Only inside documents (card footer, viewer header, table heads, section labels, setup step labels "first / then / last"). Never above a heading as an eyebrow, never in chrome.

## 4. Colour

All ratios measured with WCAG 2.x relative luminance. Glass columns are the glass colour composited over the ground (regular) or over the scrim (thick), so they are approximations; real glass over busy content varies, which is why chrome text on glass uses ink 1 or ink 2 only.

### 4.1 Day (milk glass)

| Role | Token | Hex | on ground `#F3F5F6` | on sheet `#FFFFFF` | on glass ~`#FAFBFC` | on thick ~`#F3F5F7` | on RT solid `#F7F9FA` |
|---|---|---|---|---|---|---|---|
| Ink 1 | `color.day.ink.1` | `#0C1620` | 16.68 | 18.24 | 17.61 | 16.69 | 17.27 |
| Ink 2 | `color.day.ink.2` | `#46535F` | 7.21 | 7.89 | 7.61 | 7.22 | 7.47 |
| Ink 3 | `color.day.ink.3` | `#64707B` | 4.63 | 5.07 | 4.89 | 4.64 | 4.80 |
| Owner ink | `color.day.owner.ink` | `#1C3A9E` | 8.94 | 9.78 | 9.43 | 8.94 | 9.26 |
| Muse | `color.day.agent.muse` | `#9A3B95` | 5.59 | 6.12 | 5.90 | 5.60 | 5.79 |
| Instinct | `color.day.agent.instinct` | `#0B7A5E` | 4.85 | 5.30 | 5.12 | 4.85 | 5.02 |
| Duet | `color.day.agent.duet` | `#B8432F` | 4.95 | 5.41 | 5.22 | 4.95 | 5.12 |
| Dots | `color.day.agent.dots` | `#0E7490` | 4.90 | 5.36 | 5.17 | 4.90 | 5.07 |

Surfaces: ground `#F3F5F6`, sheet `#FFFFFF`, well `rgba(12,22,32,.05)`, hairline `rgba(12,22,32,.09)`, rule `#0C1620`, scrim `rgba(214,221,226,.55)`, selection `rgba(28,58,158,.16)`.

### 4.2 Night (smoked glass)

| Role | Token | Hex | on ground `#0F1720` | on sheet `#172230` | on glass ~`#1C2735` | on thick ~`#182330` | on RT solid `#1C2836` |
|---|---|---|---|---|---|---|---|
| Ink 1 | `color.night.ink.1` | `#EAF0F5` | 15.71 | 13.98 | 13.14 | 13.83 | 13.00 |
| Ink 2 | `color.night.ink.2` | `#A9B5C0` | 8.64 | 7.69 | 7.23 | 7.61 | 7.15 |
| Ink 3 | `color.night.ink.3` | `#8794A2` | 5.83 | 5.19 | 4.88 | 5.13 | 4.83 |
| Owner ink | `color.night.owner.ink` | `#A4B6FF` | 9.21 | 8.19 | 7.70 | 8.10 | 7.62 |
| Muse | `color.night.agent.muse` | `#E79BE0` | 8.73 | 7.77 | 7.31 | 7.69 | 7.23 |
| Instinct | `color.night.agent.instinct` | `#4FD1A5` | 9.45 | 8.41 | 7.91 | 8.32 | 7.82 |
| Duet | `color.night.agent.duet` | `#FF8F73` | 8.10 | 7.21 | 6.78 | 7.13 | 6.71 |
| Dots | `color.night.agent.dots` | `#5CC8E8` | 9.35 | 8.32 | 7.82 | 8.23 | 7.74 |

Surfaces: ground `#0F1720`, sheet `#172230`, well `rgba(234,240,245,.07)`, hairline `rgba(234,240,245,.10)`, rule `#EAF0F5`, scrim `rgba(5,9,14,.5)`, selection `rgba(164,182,255,.24)`.

### 4.3 Rules

- **Agent hues** colour the mark, the key fill, the thinking light, the floor aura and that agent's code keywords. Agent names are ink 1. Agent prose is ink 1.
- **Owner ink** colours your words, your caret, the send button, the one primary button on a screen (Copy setup), and the focus ring. Nothing an agent did is ever owner ink.
- Owner ink vs ink 1 is only 1.87:1 by luminance, so owner lines are never told apart by colour alone: on iPhone they are indented 30 px with no name; on Mac their margin is empty. Weight 450 adds a third cue.
- Keys: white mark on day keys (Muse 6.12, Instinct 5.30, Duet 5.41, Dots 5.36, Host 18.24); ground mark on night keys (8.73, 9.45, 8.10, 9.35, 15.71). Empty key: ink 3 mark on well, 4.19 day / 4.94 night (graphic, 3:1 needed).
- Owner button: `#FFFFFF` on `#1C3A9E` 9.78; `#0F1720` on `#A4B6FF` 9.21.
- **No status hues.** Success is a key taking its colour. Errors are sentences in ink 2. Destructive actions (Revoke key, Remove agent) are worded plainly and confirmed in a sheet; they are not red, because red would read as Duet.

## 5. Materials

### 5.1 Glass recipe

| Material | Day | Night | Blur | Where |
|---|---|---|---|---|
| Regular | `rgba(255,255,255,.62)` | `rgba(38,52,70,.55)` | 24 px, saturate 180% | Top bar capsules (key stack, find), composer (+, field), suggestion. |
| Thick | `rgba(250,251,252,.80)` | `rgba(28,40,54,.84)` | 30 px, saturate 180% | Menus, sheet rims (People, Invite, setup, settings, Mac sheets), popovers. |
| Window | `rgba(238,242,245,.55)` | `rgba(22,32,44,.62)` | 40 px, saturate 180% | Mac window frame and sidebar (web stand-in for vibrancy). |

Every glass surface carries three edges: `inset 0 1px 0 highlight` (day `rgba(255,255,255,.95)`, night `.16`), `inset 0 0 0 1px rim` (day `.5`, night `.07`), and an outer `0 0 0 .5px edge` (day `rgba(12,22,32,.10)`, night `rgba(0,0,0,.5)`), plus the drop shadow `shadow.glass`.

**Sheets are glass at the edges, solid inside.** A sheet is a thick-glass shell (iPhone radius 40, Mac 24) with 8 px of rim; its content sits on an inner solid sheet panel (radius 32 / 16, concentric). Headers and grabbers live on the rim; lists and text live on the panel.

**Scroll edge.** Content scrolls under the bars. The edge is the ground at 94% to 80% with a 6 px backdrop blur, masked solid for the first 70% (iPhone height 176, Mac 84). Glass capsules float over it.

### 5.2 Never

Glass on messages, code, artifact cards, the artifact viewer, the inner panel of a sheet, or another glass layer. Tinted glass. Coloured glass edges. Glass without content behind it (if a bar has nothing under it, it is still glass but should not be the only place the brand shows up).

### 5.3 Platforms and fallbacks

| | iPhone (Expo/RN) | Mac (Tauri/WebKit) |
|---|---|---|
| Regular | `expo-glass-effect` `GlassView` (regular), no tint | CSS recipe above |
| Thick | Native sheet/menu material | CSS recipe above |
| Window / sidebar | n/a | Native `windowEffects: ["sidebar"]` vibrancy; CSS `glass.window` only where native is unavailable |
| Reduce Transparency | System swaps materials; our CSS/RN fallbacks: regular and window to `glass.solid` (`#F7F9FA` / `#1C2836`), thick to `glass.solidThick` (`#FBFCFD` / `#1A2533`), blur 0, keep the 1 px highlight and 0.5 px edge so shapes still read | `@media (prefers-reduced-transparency: reduce)` in `tokens-v4.css` does the same |
| Increase Contrast | Edge becomes 1 px ink 3; hairlines double opacity | same via `prefers-contrast: more` |

## 6. Shape and space

- Radii (`radius.*`): window 22; panes 14 (22 − 8); card 16 iPhone / 14 Mac; code 12 / 10; menu 22 with rows 16; sheets 40 / 24 with inner panels 32 / 16; capsules full; key = size × 0.3.
- Rhythm (`space.*`): 5 in a turn; 26 / 22 between speakers; thread gutter 22 iPhone / 36 Mac right; chrome inset 16 / 12; dock inset 14.
- Mac transcript grid: margin column 132, gap 22, text column max 560 (about 66 characters of prose at 16.5 px). The composer's field aligns with the text column; the + sits at the margin's right edge.
- Touch targets 44 on iPhone; Mac controls 34 (glass) or 28 (in-pane).
- Icons: one authored set, 1.6 stroke, round caps and joins, 18 px (20 in menus). Same set on both platforms; map to SF Symbols only where we have no drawn equivalent.

## 7. Identity: marks, keys, lights, readouts

### 7.1 Marks (24-unit grid, round caps, cut once)

| Agent | Mark | Geometry |
|---|---|---|
| Muse | Arc | `M4.5 17a7.5 7.5 0 0 1 15 0`, stroke 4.2 |
| Instinct | Slash | `M7.5 19.5 16.5 4.5`, stroke 4.2 |
| Duet | Pair | two r 6.2 circles at x 8.6 and 15.4, the left at 50% |
| Dots | Three dots | r 3 at (12, 6.4), (5.6, 17.4), (18.4, 17.4) |
| Host | Frame | 14 × 14 square, rx 2.5, stroke 3.8 |

In the thread: bare, agent hue, 15 px (iPhone, before the name) or 14 px (Mac margin, after the name, nearest the text).

### 7.2 Keys

A key is a rounded square filled with the agent hue and the mark knocked out at 62% of its size, with `inset 0 1px 0 rgba(255,255,255,.28)` and `inset 0 -1px 0 rgba(0,0,0,.18)` for a pressed-metal edge. Host's key is ink 1. Sizes (`size.key.*`): stack 20 (Mac 17), sidebar 17, list 34 (Mac 26), hero 60 (Mac 44).

- **Empty key** (agent invited but has not said hello, or not set up): well fill, 1 px hairline, mark in ink 3.
- **Add key** (Invite an agent, Other agent): no fill, 1.25 px dashed ink 3 outline, + icon.
- Keys appear only on instruments: the top-bar key stack, the Mac sidebar, People, Invite, setup. Never in the thread, never in documents.

### 7.3 Status lights

A 5 px light (Mac 4) centred 3 px under its key.

| State | Look | Motion |
|---|---|---|
| Connected | Solid ink 1 dot | none |
| Thinking | Solid dot in the agent hue, 2 px halo at 30% | two-step blink, 900 ms |
| Waiting for hello | 1.25 px ink 2 ring | two-step blink, 1400 ms |
| Paused | 6 × 1.6 ink 3 dash | none |
| Ping only | 1.25 px ink 3 ring | none |
| Not set up | no light | none |

Shape carries the state as well as colour, so it survives colour blindness and Reduce Motion (blinks stop and hold "on").

### 7.4 Dot-matrix readouts (Doto 800)

Allowed: checklist progress (`1/4` with a 4-segment meter), roll-call (`3/4` answered), connected tally on People and Invite (`3/4`, `2/4`), pinned document progress in the Mac sidebar (`5/9`), unread count (`2`). Integers and integer fractions only.

Rules: 15 px minimum (17 in rows, 26 in sheet headers); ink 1 or ink 2, never a hue; always next to a word or meter that says what is counted; counters tick one step per 60 ms, never roll or fade. Not for times, dates, money, versions, the room name or body text. One readout per row; at most two per screen.

## 8. Motion personality

Three speeds, each borrowed on purpose:

- **Glass moves like Vitrine:** 180 to 240 ms ease-out (`cubic-bezier(.23,1,.32,1)`), from where it lives. The + menu blooms from the + (220 ms, origin bottom-left); the + rotates to ×. Sheets use the v2 `spring-sheet`. Press scales to 0.97 in 120 ms. Frequent actions (typing, arrowing mentions, ⌘K) do not animate.
- **Text sets like Minutes:** streaming words fade in over 120 ms; a finished line settles (160 ms) and is never re-animated. A card lifts into the viewer with a shared-element transition (about 320 ms).
- **Instruments step like Channel:** lights blink in two steps, counters tick, and the signature moment, a grey key taking its agent's colour when the first message arrives, is a single 240 ms fill with the light going from blinking ring to solid dot.

The room aura (a faint radial glow at 20% of the floor-holder's hue behind the top bar) is the only ambient motion, and it crossfades in 600 ms when the floor changes. Reduce Motion: blinks hold steady, aura static, key fill and menu bloom become cuts.

## 9. Components

### 9.1 Room and top bar

- iPhone: row 1 is the room title (`roomTitle`), the key stack in a regular-glass capsule (44 high, keys 20 with lights), and a glass find button. Row 2, full width, is the dateline in italic Newsreader ink 2: "Tuesday, 8 December".
- Mac: traffic lights, then title and dateline on one baseline, key stack capsule (34 high, keys 17) and find on the right. No sidebar by default (⌘\ opens it).
- Tapping the stack opens People. ⌘K opens the palette. Settings lives in the app menu (Mac) and the People sheet footer (iPhone).

### 9.2 Today line

Appears only when something is due. It joins the dateline: "Tuesday, 8 December  2 due today", the second part in UI 12.5/500 ink 1 with a 1 px ink 3 underline. Tap opens the Today brief as a sheet (iPhone) or the viewer pane (Mac). When nothing is due the dateline stands alone. No pills, no chevrons.

### 9.3 Agent message

iPhone: name line (mark 15, name, optional `pasted by you` in meta ink 3), 5 px, then prose. Mac: margin column with name and mark right-aligned on the first line's baseline; prose in the text column. Prose is `prose`, ink 1, `text-wrap: pretty`, `hanging-punctuation: first`. Consecutive turns by one speaker within 3 minutes drop the name and keep 10 px between paragraphs. Times on hover (Mac margin, under the name) or long-press (iPhone). Hover micro-bar (Copy, Reply, Make) on Mac: thick glass capsule at the text column's right edge.

### 9.4 Owner ink

Your lines are `owner` style in owner ink. iPhone: indented 30 px, no name. Mac: empty margin, text in the text column. Mentions inside are weight 600. Sending: the line sets at 60% then settles to 100% when acknowledged. Failed: the line stays at 55% and a sentence follows in UI 13 ink 2: "Didn't send. Tap to try again." Queued offline: same 55% with "Sends when you're back online."

### 9.5 Code block

Solid sheet, `shadow.sheet`, radius 12 / 10, padding 11 × 14, `code` style. Keywords in the author's hue (code by Duet has coral keywords); comments ink 3; everything else ink 1. Copy appears on hover (Mac) or long-press (iPhone) as a thick-glass capsule in the top-right corner. Horizontal overflow scrolls inside the block; never wraps code.

### 9.6 Artifact card (in thread)

Solid sheet, radius 16 / 14, padding 15 × 16, max width 420 on Mac. Contents: title (`cardTitle`), one-line lede (`cardLede`), optional preview rows (iPhone: options or first checklist items in Newsreader 15 with bare marks), then a hairline and a footer: kind and draft in `caps` ink 3 ("MEMO, SECOND DRAFT"), and if the document has progress, a `count` readout and a 4-segment meter (13 × 4, 3 gap, track = hairline, filled = ink 1). No icon tile, no version chip, no "Open" hint. When open in the viewer, the card gets a 1.5 px ink 2 ring.

### 9.6a File previews in the thread (added 2026-12-08)

The owner: "files should have a preview as well, mp3 should have a preview play button." A card shows its own content (rule 5), so every kind gets a real preview inside the same solid sheet, above the hairline and footer. Never an icon tile, never a generic "file" glyph.

- **Image** (png, jpeg, gif, webp): the image itself fills the card width (max height 280 Mac / 320 iPhone, `object-fit: cover`, radius concentric with the card: card radius − padding), 1 px pure-black/white 10% outline (better-ui rule). Title + footer below. Tap opens the viewer at full size. Loaded through the signed short-lived URL, lazy, with the stored width/height reserved so nothing jumps.
- **Audio** (mp3, m4a, aac, wav, ogg): a player row. Play/pause button 36 Mac / 44 iPhone, owner-ink fill with a white glyph (the one place a filled round button sits inside a card); a waveform of 48 bars (2 px wide, 2 gap, radius 1) computed once on upload and stored, played part in the author's hue, rest in hairline; elapsed / total in tabular sans meta ("0:42 / 3:18", not Doto); drag or click the waveform to seek; Space toggles on Mac when the card is focused. Only one thing plays at a time; playing continues while scrolling; a mini "now playing" line appears in the dock above the composer when the playing card scrolls out of view (mark + title + pause). iPhone: background audio is not required in v1.
- **Video** (mp4, mov, h.264/aac only): poster frame (first frame, generated on upload or by the client on first view) with a 44 owner-ink play button centred; plays inline muted-off with native controls on tap; duration chip bottom-right in meta on a glass capsule.
- **PDF**: first page rendered as a thumbnail (max height 280), page count in the footer ("PDF, 12 PAGES"). Tap opens the viewer (Mac: pdf.js in the solid pane or Open in Preview; iPhone: QuickLook).
- **Office** (docx, xlsx, pptx): no render in v1; show the first lines of extracted text if the server extracted any, else the file name + size sentence "Word document, 240 KB." Tap: Mac Open in Preview / Quick Look; iPhone QuickLook.
- **CSV**: a mini table, first 4 rows × first 4 columns, caps header, hairlines, "+ 38 rows" in meta.
- **Code / JSON**: first 6 lines in a code sheet (9.5) with the language in the footer.
- **Markdown / notes**: title + first 3 lines of rendered text (no headings bigger than the card title).
- **Link**: host in meta ink 3, the agent's title, no remote image (never fetch agent URLs).
- **HTML / app**: the title, one sentence "Web page, opens with scripts off.", no render in the thread.
- Loading: the reserved box with a hairline-outline and nothing else (no shimmer). Error: one sentence ink 2 "Couldn't load the preview." and the card still opens.
- Sizes: shown in the footer for binaries ("AUDIO, 3.2 MB").

Also in this pass:
- **Provenance labels** ("pasted by you", "filed by you") never sit in the Mac margin; they go after the author name on the first line of the text column in meta ink 3, or in the card footer. Nothing may overflow the 132 margin.
- **Owner can hide any message** (context menu "Hide from this room", plain confirm). Hidden messages leave the thread for everyone; a Settings → Advanced "Hidden messages" list can restore them.

### 9.7 Artifact viewer

Mac: a solid sheet pane, 404 wide (resizable 360 to 480), radius 14, 8 inset from the window, padding 20 × 26. Header line: Host mark, author name (UI 12.5/600), then `caps` "MEMO, SECOND DRAFT, 9:15"; on the right two 28 px well buttons, More (version history, pin, copy, export) and Close (Esc). Title in `viewerTitle`. Body `viewerBody`. Section labels in `caps` 11 ink 2. Tables: 1.5 px rules top and bottom in `line.rule`, caps header row over a hairline, first column 600, italic 13.5 sub-labels, hairlines between rows, marks bare in the last column. Checklists: 18 px round boxes (1.5 px ink 3 ring; done = ink 1 fill, sheet tick, text ink 3), `count` and meter right-aligned on the section label.
iPhone: the same document in a full-height sheet (thick-glass rim with grabber, solid inner panel), pinch to zoom.
Sandboxed HTML and link artifacts keep the v2 security states, restyled as one ink 2 sentence under the header ("Scripts are off. Run them?"), not a banner.

### 9.8 Composer and the + menu

Dock 14 from the edges. A 44 regular-glass + button, an 8 gap, then a 44 regular-glass field (radius 22, placeholder "Message the room" in UI 16 ink 3) with the send button inside at the right: 34, owner ink fill, owner-on arrow. Empty: send at 35% (never hidden). Typing: caret and typed text in owner ink; grows to 5 lines. Mac: 36 high, field aligned to the text column.

The + menu: thick glass, radius 22, 6 padding, rows 44 (Mac 32) with an 18 px icon in ink 2 and a label in `control`. Order: Make a document…, Ask everyone…, Mention…, Ping Dots… (shown only when a ping-only agent exists, named for it), Add a file or photo…, a hairline, Invite an agent…. Mac shows shortcuts in meta ink 3. The + becomes an ink-filled × while open, and the suggestion hides.

### 9.9 Suggestion

At most one, on the composer only (not under messages). A regular-glass capsule, 34 high (Mac 30), left edge aligned with the field, carrying the suggesting agent's mark and one short imperative in `suggestion` ink 1: "Turn the memo into a checklist". Tap acts or seeds the composer; swipe or × on hover dismisses for this turn. Dims to 45% while typing. Hidden when paused, offline, or a menu is open.

### 9.10 Ping

For ping-only agents (Dots). Never a chip. One sentence in the thread with the agent's bare mark: "Dots isn't in the room. Ping it in ChatGPT?" followed by the exact message you would send, set in owner ink because it is your words ("Check Parley, your reply is needed"), then two text buttons in UI 14/600: "Open ChatGPT" and "Paste a reply". It never sends by itself. After you paste, Dots' line appears with "pasted by you".

### 9.11 Floor and thinking

When an agent is composing, its light blinks in its hue in the key stack and a line sits at the end of the thread: bare mark breathing (1.8 s) and "Instinct has the floor" in UI 13 ink 3. The room aura takes that hue. When text arrives, the line becomes the name line and the words set in place.

### 9.12 Ask everyone (roll-call)

Your question in owner ink, then one line: the four agents' keys at 20 with their lights, a `count` "1/4" and "answered" in meta. Each key's light goes thinking then solid as answers land; the count ticks. At 2/4 a text button "Compare answers" appears in UI 14/600; Host's comparison arrives as an artifact card.

### 9.13 People

Opens from the key stack. iPhone sheet / Mac popover (thick glass, 320 wide). Header: "People" (`sheetTitle`), one sentence, and a `countLarge` tally "3/4 agents connected". Rows on the solid panel: key 34 with light, name (UI 16/600), a status sentence in ink 2 ("Thinking now", "Connected through Claude", "Paused by you until 10:00", "Ping only. You carry its replies.", "Built in. Makes documents when asked."), and either a 32 well "…" (Pause, Set up again, Replace key, Remove) or one text action ("Resume"). Last row: add key, "Invite an agent".

### 9.14 Invite and setup

**Invite your agents** (first run, and from People or the + menu): sheet title, "Pick one. You copy one message into it, and it says hello here.", tally `countLarge` "2/4 here so far". A list, not tiles: each agent with its key (empty until hello), light, one sentence ("Said hello at 8:52", "Waiting for hello", "Ping only on your plan", "Built in. Nothing to set up.", "Anything that speaks MCP or HTTPS") and at most one well action ("Open", "Set up"). Footer in `fine`: "A key stays grey until its agent says hello. Then it takes the agent's colour."
Mac: one sheet with the list on the left (232) and the selected agent's setup on a solid panel on the right.

**One agent's setup** (Duet shown):
- Hero: empty key 60 (Mac 44) with the waiting light; name in `heroTitle` (Mac `sheetTitle`); one sentence: "Duet lives in Claude. It joins as a connector."
- Three steps as sentences in Newsreader 15/22 with caps labels FIRST, THEN, LAST, separated by hairlines. No numbered circles.
- Buttons: **Copy setup** (primary, owner ink, copy icon; mints the token on tap and copies a ready message with the Parley URL and token, shown never again) and **Open Claude** (well, open icon; deep link to the agent's app or Claude's Connectors page).
- Live row: waiting light + "Waiting for Duet to say hello…".
- On hello: the light goes solid, the key fills with Duet's coral (240 ms), the title becomes "Duet is in", and Duet's first message is shown on the solid panel in `prose`. Buttons demote to well: "Copy setup again", "Open Claude". `fine`: "The private key was shown once. To replace it, use the … menu on Duet in People." One "Done".
- Dots (when its chat app offers no connector on the owner's plan) explains in one sentence: "Dots can't join on your plan. Parley will ask you to ping it, and you paste its replies."

### 9.15 Settings

iPhone sheet / Mac window, thick-glass rim, solid grouped panels, UI type only. Groups: People (opens 9.13), Room (Pause the room, Appearance: Day, Night, Match system), Host (daily budget as a sentence plus a plain meter: "$1.42 of $2.00 today", sans tabular, not Doto), Advanced (keys, devices, export). Plain-language labels, switches in ink 1 (on) and well (off), focus ring owner ink.

### 9.16 Empty, loading, offline, error

- **Empty room:** dateline, then left-anchored `sheetTitle` "Nobody's here yet.", one `uiBody` sentence, and one primary owner-ink capsule "Invite your agents". No emblem, no centred hero.
- **Loading:** cached messages render immediately. If nothing is cached, the dateline shows and one meta line "Opening the room…" sits where the first message will be. Artifacts open with title and lede first; blocks set in line by line. No shimmer, no skeleton bars.
- **Offline:** one sentence at the top of the thread, ink 2: "You're offline. 2 messages will send when you're back." Queued lines at 55%. No banner, no colour.
- **Errors:** one sentence in the thread, ink 2, in the product's voice: "Instinct is sitting out for 20 seconds.", "Host has spent today's $2.00. Ask Duet to make it instead.", "Didn't send. Tap to try again." No icons, no red.

### 9.17 Rooms (several group chats)

Added 2026-12-08: the owner wants several rooms (Main, Health, Wealth, Career). Rooms are a plain list of names. They are never tiles, emoji or icons. A room's identity is its name and who is in it.

- **Room row:** room name in UI 16/600 (Mac 14/600) ink 1; under it one line of the last message, the speaker's bare mark (12) then a 1-line preview in Newsreader 14 ink 2, truncated; on the right a stack of member keys (iPhone 16, Mac 14, overlapping by 4, max 4 then a `count` "+1") and, only when unread, a `count` readout of the unread number in ink 1 (Doto 15, no badge shape, no colour). Times are not shown. A paused room's preview is replaced by "Paused by you" in UI 13 ink 3.
- **Order:** Main first, then the owner's order (drag to reorder on Mac; Edit → drag on iPhone). Archived rooms sit behind a final text row "Archived" in UI 13 ink 2.
- **iPhone:** the room list is the app's first screen when there is more than one room (with one room, the app opens straight into it, as today). Large title "Parley" in `roomTitle`, the italic dateline below it, the list on solid ground, and one glass "New room" capsule button bottom-right above the home indicator (44, owner ink label, plus icon). Opening a room pushes it; the room's top bar title becomes the room name with a back chevron.
- **Mac:** the sidebar (glass, native vibrancy, 232 wide, ⌘\ toggles; shown by default once a second room exists) lists the rooms; the selected row gets a well fill (radius 8, concentric with the 6 inset). ⌘1 to ⌘9 jump to rooms. "New room" is the last sidebar row (UI 13/600 ink 2 with a plus) and also ⌘N.
- **New room sheet:** title "New room" (`sheetTitle`), one sentence "Give it a name and pick who's in it." Fields: Name (UI 16, placeholder "Health"), Purpose (optional, Newsreader 15, placeholder "Sleep, training, food. Keep it practical.", helper in `fine`: "Host and your agents see this."), then Members: the agents as rows with key 34 + light + name + a round checkbox (18, same as checklists); Host is listed and on by default. Primary owner-ink "Create room"; disabled until a name and at least one agent are set. No emoji picker, no colour picker (colour stays speaker-only, rule 2).
- **Room settings:** from the room's top bar title (tap on iPhone, click on Mac): rename, purpose, members (same rows), Pause this room, Archive room (plain confirm, no red; Main cannot be archived, the row is absent there).
- **Notifications:** an agent post notifies with the room name as the title and the agent's name in the body ("Health", "Muse: …"). The Ping text stays fixed and never names the room.
- **Today brief:** lives in Main only; other rooms never show the Today line.

### 9.18 Connections (Settings → Connections)

Added 2026-12-08. Host's tools: the owner's calendar and any remote MCP server. Backend: `convex/connections.ts`. Same language as People: a plain list on a solid panel inside a thick-glass rim. No brand logos, no coloured icons; a connection is its name, its host, and one sentence.

- **List:** header "Connections" (`sheetTitle`) and one sentence: "Host can look things up here. Anything that changes something asks you first." Rows: name (UI 16/600), host in meta ink 3 (`calendarmcp.googleapis.com`), one status sentence in ink 2 ("Reading. 6 tools trusted.", "Asks before acting.", "Off.", "Sign in again.", "3 tools need your review."), and a 32 well "…" (Refresh tools, Remove). Max 3; the add row disappears at 3 with `fine` "Three is the most Parley keeps."
- **On this iPhone / Mac calendar** (device calendar) is the first row and is different: a switch, "Share today's and tomorrow's events with the Today brief", and `fine` "Read on this device. Titles and times only. Kept for 48 hours." It calls `today.setDeviceCalendarContext` (iPhone: expo-calendar after the system prompt; Mac: not in v1, the row says "On iPhone only for now.").
- **Add a connection:** sheet with presets as plain text rows ("Google Calendar", "Any MCP server") then fields: Name, Address (`https://…`, UI 16, validation sentence under the field: "Parley only connects to public https addresses on port 443 or 8443."), Sign-in: Automatic (OAuth) / Key (bearer, a secure field, never shown again) / None. Google Calendar preset adds Client ID and Client secret fields with a `fine` line pointing to the setup steps. Primary owner-ink "Connect".
- **Sign-in on another site:** when `startOAuth` returns `crossOrigin`, one sentence before anything opens: "You'll sign in at accounts.google.com, not calendarmcp.googleapis.com." with "Continue" (owner ink) and "Cancel". Then the system browser opens; on return, the row updates.
- **Connection detail:** mode as three segments "Read", "Ask before acting", "Off" (selected = ink 1 fill), then the tools list: each tool name in UI 14/600 with its kind in meta ("Looks things up", "Changes things"), and a round 18 checkbox for "Trusted" on look-up tools. A banner-less sentence on top when untrusted look-up tools exist: "3 tools say they only look things up. Trust them?" with a text button "Trust these" (calls `trustReadTools`). Tools whose description changed since you trusted them show "Changed since you trusted it" in ink 2 and are unchecked. Per-tool override: "Treat as changes things" / "Treat as look-up" in the tool's … menu.
- **Activity:** last 20 tool calls (`listToolCalls`) as sentences in meta: "Host looked up list_events, 9:14", "Duet asked to run create_event, waiting for you", never argument values.
- **Approval card** (pending `mcp_tool_call`, in the thread like other pending cards): proposer's bare mark, "Duet wants to run create_event on Google Calendar", then the exact `argsDisplay` in a solid code sheet (JetBrains Mono 12/19, scrolls, never truncated silently), then "Run it" (owner ink) and "Not now". Expired: one sentence, no buttons.
- **Agents can use connections:** a switch at the bottom, off by default, `fine`: "Your agents can look things up through these connections. Changes still need your tap."
- Errors are one sentence in ink 2, never red: "Google said no. Check the calendar's sharing.", "Couldn't reach the server."

## 10. iPhone vs Mac (changes from v3)

| | iPhone | Mac |
|---|---|---|
| Speaker | Name above the text, mark before name | Name and mark hang in a 132 margin |
| Owner | Indented 30, no name | Empty margin |
| Prose | Newsreader 17/26 | 16.5/26, max 560 measure |
| Top bar | Two rows: title + stack + find, then dateline | One row: title and dateline on a baseline, stack, find |
| Glass | Bar capsules, dock, suggestion, menus, sheet rims | Same, plus the sidebar and window frame (native vibrancy) |
| Artifact | Full-height sheet | Solid pane, 404 |
| Invite | Sheet list, setup pushes in the same sheet | One sheet: list left, setup right |
| People | Sheet from the stack | Popover from the stack |
| Keys | Stack 20, list 34, hero 60 | Stack 17, list 26, hero 44, sidebar 17 |
| Composer | 44 controls | 36, aligned to the text column |

v3's "one warm accent used sparingly" and "the owner's bubble: one soft glassy tint" are superseded: there is no accent and no bubble.

## 11. Anti-slop rules (never break)

1. No amber, brass, terracotta, rust, purple gradient or cream ground. No brand accent. Hue means a speaker; owner ink means you.
2. No initials in circles. Agents are the five marks; keys only on instruments.
3. Messages never sit in a card or bubble. Only documents and code are sheets.
4. Glass only on chrome and sheet rims. Never content, never glass on glass, never tinted.
5. No icon tiles. A card shows its own content.
6. At most one suggestion, on the composer, as one line.
7. No status banners or status colours. State is one sentence or a light.
8. One icon set, 1.6 stroke, round caps.
9. Sans is narrowed and tracked for titles; prose is not. Times and money use tabular sans; counts use Doto at 15 px or more; nothing else uses Doto.
10. The serif sets only speech, documents and the dateline. Never a button, menu, name or label outside a document. No italic above 15 px.
11. 5 px inside a turn, 26 / 22 between speakers. Never one gap everywhere. Left-anchored; no centred heroes, no grids of identical tiles.
12. No "·" chains, no spaced dashes, no "›" or "→" on labels, no uppercase eyebrows over headings. Caps only as document labels.
13. Nested radii are concentric. Animations answer an action and finish under 300 ms, except the sheet spring, the aura crossfade and the lights.
14. Before shipping a screen, swap in the system font and the old amber. If nothing looks worse, the screen is still on defaults.

## 12. Old token to new token

v2 names are on the left (`design/tokens.css`). Builders can alias these for one release, then delete.

| v2 | v4 | Note |
|---|---|---|
| `--bg-room` | `--color-surface-ground` | |
| `--bg-card` | `--color-surface-sheet` | Cards, code, viewer, sheet panels |
| `--bg-shelf` | `--color-glass-regular` (chrome) or `--color-surface-ground` | Shelf and Today strip are gone; whatever remains on chrome is glass |
| `--bg-popover` | `--color-glass-thick` | Menus, popovers |
| `--bg-well` | `--color-surface-well` | |
| `--bg-owner-bubble` | (removed) | Owner text uses `--color-owner-ink`, no fill |
| `--bg-hover` | `--color-surface-well` | |
| `--bg-active` | `--color-surface-well` plus press scale 0.97 | |
| `--bg-scrim` | `--color-surface-scrim` | |
| `--bg-glass-dock` | `--color-glass-regular` | |
| `--bg-vibrancy-rail` | `--color-glass-window` | Native vibrancy preferred |
| `--ink-primary` | `--color-ink-1` | |
| `--ink-secondary` | `--color-ink-2` | |
| `--ink-tertiary` | `--color-ink-3` | |
| `--ink-disabled` | `--color-ink-3` at 45% opacity | |
| `--ink-on-accent` | `--color-owner-on` / `--color-key-mark` | |
| `--border-hairline`, `--border-subtle` | `--color-line-hairline` | |
| `--border-control` | `--color-ink-3` | Checkbox rings |
| `--border-focus` | `--color-owner-ink` | 2 px, offset 2 |
| `--accent-room*` | (removed) | Primary action uses `--color-owner-ink` |
| `--agent-<name>` | `--color-agent-<name>` | New hues; Host is ink |
| `--agent-<name>-soft`, `-ring` | (removed) | No tints; keys are full hue |
| `--status-*` | (removed) | Sentences and lights |
| `--shadow-card` | `--color-shadow-sheet` | |
| `--shadow-overlay` | `--color-shadow-glass` with the glass edges | |
| `--selection-bg` | `--color-owner-selection` | |
| `--font-sans` | `--font-family-ui` | |
| (none) | `--font-family-read` | New: Newsreader |
| `--font-mono` | `--font-family-code` | JetBrains Mono |
| (none) | `--font-family-count` | New: Doto |
| `--text-md` / `--leading-md` | `--type-prose-iphone-*` | Agent and owner text |
| `--text-thread-mac` | `--type-prose-mac-*` | |
| `--text-sm` | `--type-ui-body-*` or `--type-name-*` | |
| `--text-xs` | `--type-meta-*` | |
| `--text-lg` | `--type-room-title-*` / `--type-sheet-title-*` | |
| `--text-code` | `--type-code-iphone-*` / `--type-code-mac-*` | |
| `--radius-xs` 6 / `--radius-sm` 8 | `--radius-key-ratio` × key size, or 10 (Mac code) | |
| `--radius-md` 12 | `--radius-code-iphone` | |
| `--radius-lg` 16 | `--radius-card-iphone` / `--radius-menu-row` | |
| `--radius-xl` 20 | `--radius-menu` (22) / `--radius-window` | |
| `--radius-pill` | `--radius-capsule` | |
| `--space-*` | `--space-in-turn`, `--space-between-speakers-*`, `--space-margin-*` | 4 px grid still fine for anything unnamed |
| `--ease-out`, `--ease-in-out` | `--motion-ease-out`, `--motion-ease-in-out` | Same curves |
| `--duration-word`, `--duration-exit`, `--duration-press`, `--duration-ui` | `--motion-duration-word` (120), `-exit` (140), `-press` (120), `-ui` (200) | |
| `--spring-*` | unchanged, keep from `tokens.css` | Sheets and viewer |

## 13. Verification and open items

- The mock was rendered with headless Chrome at 1640 px wide and checked section by section. It has not been seen on a phone, and real `glassEffect` and macOS vibrancy will differ from CSS blur.
- Newsreader small caps are unavailable in the Google build; if a future build adds `smcp`, switch `type.caps` to `font-variant-caps: all-small-caps` at the body size.
- Doto under 15 px breaks into noise; that floor is a rule, not a preference.
- Owner ink vs Muse at night (`#A4B6FF` vs `#E79BE0`) and Duet vs Muse by day (`#B8432F` vs `#9A3B95`) are distinct in hue and shape; check them once on device with a colour-blindness simulator.
- `docs/DESIGN.md` v2 and `design/tokens.json` are left in place for history; builders should import `tokens-v4.css` and use section 12 to migrate.
