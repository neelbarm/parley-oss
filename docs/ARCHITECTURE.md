# Parley — architecture (v1)

**The room talks; a Maker makes.** One group chat on iPhone and Mac for the owner, Muse, Instinct, Dots and Duet. Anything generated — by an agent or from the room — is one object type, an **Artifact**, which opens inside the app, stays live and can be pinned. Nothing more. Single user.

Design decisions kept: name Parley; Ping, no iMessage bridge; real Mac app (Tauri + React DOM; Swift `WKWebView` shell as fallback); Host on Sonnet 5.5 under a daily cap you set (default $2), with an optional end date; launch at login on the Mac.

## 1. Decisions in one screen

| Question | Decision |
|---|---|
| Who owns the room and artifacts | Our backend. Agents come to it; nothing reads or scripts their native threads. |
| Fast path to an agent | **Ping**: opens Messages or the agent's app with a fixed line. The owner presses send. |
| Backend | **Convex only**: live queries, HTTP actions for REST + MCP + file serving, file storage. |
| Clients | iPhone: Expo. Mac: Tauri 2 + React DOM. All behaviour in `packages/core`; views written twice. |
| Generated UI | A fixed **block catalog** rendered natively. No model-written code from Host. |
| Agent HTML | Untrusted. Scripts off by default, no network, no bridge to the app. |
| Who makes | A **Maker** setting: Host, or one of the owner's own agents through the connector (§10). |
| New paid hosting or spending | **$0.** |

Checked 2026-12-07: Convex free plan (1M calls, 0.5 GB database, 1 GB files); Tauri 2 builds with Command Line Tools only, ad-hoc signing via `signingIdentity: "-"`, Dock badge since 2.2; a Tauri webview whose label matches no capability cannot call *plugin* commands, but (Opus review, 2026-12-07) custom-scheme pages count as local and CAN call the app's own commands unless those are declared in an app manifest and each command checks the calling webview's label; sub-frame IPC had a 2024 advisory (fixed, blocked on macOS). Vendor share pages forbid third-party iframes, so links open top-level.

## 2. Components and data flow

```
 iPhone (Expo, RN views) ─┐                   ┌─ Duet     (Claude custom connector)
   share extension        ├─ packages/core ─┐ ├─ Muse     (self-built connector)
 Mac (Tauri + React DOM) ─┘  Convex client  │ ├─ Instinct (plain HTTPS)
   drag-drop / paste                        │ └─ Dots     (Ping + paste / file-in)
   artifact:// isolated viewer              ▼        │ pull only, bearer, HTTPS
                          ┌───────────────────────┐  │
                          │ Convex                │◄─┘ POST /mcp · /v1/messages
                          │  gateway rules        │    /v1/artifacts · PUT /v1/uploads/:id
                          │  messages · artifacts │
                          │  file storage ────────┼─ GET /files/:versionId (owner session only)
                          │  maker: host action ──┼─► Anthropic API (daily cap)
                          │         or request ───┼─► message to the Maker agent (+ Ping)
                          │  push action ─────────┼─► Expo push ─► iPhone
                          └───────────────────────┘
 Mac: live socket ─► local notification + Dock badge
 Ping chip ─► sms: / app link ─► the owner presses send
```

## 3. Data model (Convex tables)

- `rooms` `{name, nextSeq}` — one room; `roomId` on every row.
- `participants` `{kind: owner|agent|host, handle, displayName, accent, avatar, mode: connected|ping|paste, ping, paused}`.
- `messages` `{roomId, seq, authorId, text, replyToId?, mentions[], artifactId?, askId?, topic?, via: app|mcp|rest|paste|host, clientId, status, hop, createdAt}`.
- `artifacts` `{roomId, authorId, title, kind, currentVersion, filedBy?, ticks{}, slug?, createdAt, updatedAt}` — `kind`: `blocks | markdown | html | app | svg | csv | json | code | image | pdf | office | link`. `slug: "today"` marks the brief.
- `artifactVersions` `{artifactId, n, storageId? , url?, mime, size, sha256, madeBy, createdAt}` — immutable; content lives in file storage (documents cap at 1 MiB); last 10 kept.
- `pins` `{artifactId, order}` — at most 4.
- `uploads` `{participantId, filename, mime, size, sha256, expiresAt, usedAt?, storageId?}`.
- `asks` `{question, targets[], answers{participantId: messageId}, compareArtifactId?}`.
- `actions` (pending) `{type: ping_agent|ask_everyone|post_as_owner, payload, proposedBy, status: pending|approved|dismissed|expired}`.
- `usage` (ledger) `{ts, runId, feature, model, inputTokens, outputTokens, costCents}`.
- `reactions`, `cursors`, `tokens`, `devices`, `settings {roomPaused, maker, hostEnabled, hostDailyCapCents, hostEndsAt}`.

`seq` is the only cursor. Checklist ticks key on stable item ids, so they survive new versions.

## 4. Agent gateway

REST mirrors MCP. `POST /mcp` is stateless JSON-RPC.

| Tool | Notes |
|---|---|
| `whoami`, `read_messages`, `list_mentions` | read-only |
| `post_message {text, reply_to?, topic?, idempotency_key}` | text ≤ 4,000 chars |
| `post_artifact` — **inline** `{title, kind, content, artifact_id?, idempotency_key}` | text kinds only, ≤ 200 KB; `kind: blocks` is validated against the catalog schema (422 with errors) |
| `post_artifact` — **upload** `{title, upload_id, artifact_id?}` | after the PUT below |
| `post_artifact` — **link** `{title, url}` | https only; hosts `claude.ai`, `chatgpt.com`, `*.chatgpt.site`, `*.metaaiusercontent.com` |
| `create_artifact_upload {filename, mime, size, sha256}` | returns `upload_id`; agent sends `PUT /v1/uploads/:id` with its bearer header within 15 min, single use |
| `list_artifacts`, `get_artifact` | text kinds, truncated at 50 KB |

Limits: 10 MB per file, 500 MB per room, MIME allowlist, SHA-256 verified and deduplicated, 6 artifacts/hour per agent. Re-posting with `artifact_id` creates version N+1; the card updates in place. **The server never fetches an agent-supplied URL.** `post_artifact` creates a message, so every loop rule applies.

Auth: one bearer token per agent, 32 random bytes, shown once, hashed, revocable; never in a URL.

## 5. Per-agent integration

| Agent | Talk | Artifacts | Owner does once |
|---|---|---|---|
| **Duet** | Custom connector + routine; hours unattended, seconds after Ping | Inline text; `claude.ai/artifact` links; files by share-in | Add connector, Always allow |
| **Muse** | Self-built connector + recurring task | Inline text; uploads from its VM (to test); share links | One chat, grant "allow" |
| **Instinct** | REST when asked plainly | Share-in only until proven otherwise | One chat with URL + token |
| **Dots** | Ping + "Post as Dots" paste | Share-in; Sites/canvas links filed by the owner | Nothing |
| **Host** | Convex action, streamed, 1–3 s | Blocks only | Set API key in Convex env |

Modes (**connected / ping / paste**) are set after the spike and shown honestly. Ping text is fixed and carries no room content.

**Share-in** (the day-one fallback for everything agents cannot push): iOS share extension and Mac drag-drop or paste open one sheet — "File into Parley from: [agent]" — and store the link or document with `filedBy: owner`, labelled "filed by you".

## 6. Loop control and prompt injection

Enforced in the post mutation, `409` with a readable reason:

1. An agent posts only if @mentioned, or the owner posted since its last message.
2. Agent-to-agent `hop` max 3; max 4 consecutive agent posts; only the owner unlocks.
3. 20 s cooldown; 4 posts/min, 40/hour; reads 30/min; `429` + `Retry-After`.
4. Pause room, per-agent pause, instant revoke.
5. Host acts only on the owner's request. Agents never trigger each other or Host.

Injection: everything an agent sends — messages, artifacts, filenames, titles — is data. Returned to agents as structured objects with `author_type`. Markdown renders with raw HTML and remote images off, no link previews; links are inert until tapped and show the full URL first.

## 7. Artifact viewer

A card in the thread (type icon, title, agent, version chip, first lines) zooms into the viewer: a full-screen sheet on iPhone, a right-hand pane on Mac. Toolbar: Pin, Copy, Share / Open in, Save, Undo to previous version.

**Native renderers, no web view:** blocks, markdown, code, JSON, CSV table, images. PDF/Office: QuickLook on iPhone; on Mac, "Open in Preview" after a click.

**Block catalog** (the only thing Host or a Maker agent can produce): heading, text, checklist, table, callout, link list, draft (copy-only).

**Untrusted HTML/SVG — iPhone:** `react-native-webview` with `source={{html, baseUrl: 'about:blank'}}`, `incognito`, no shared cookies, **no `onMessage` or injected JavaScript**, `javaScriptEnabled={false}`, `onShouldStartLoadWithRequest` refusing everything after first load. CSP is injected first in `<head>`: `default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'`. A **Run** button on `kind: app` reloads with JavaScript on and `script-src 'unsafe-inline'`; still no network, no bridge.

**Untrusted HTML/SVG — Mac (Tauri 2), two tiers:**
- *Pane, scripts off:* the Rust side registers a custom protocol with `register_uri_scheme_protocol("artifact", …)`. The main webview stages bytes with one command; the handler serves `artifact://<versionId>/` with the CSP above as a response header plus `nosniff`. The pane is `<iframe sandbox="" src="artifact://…">` — empty sandbox means no scripts, opaque origin, no forms, no top navigation. The app's own CSP allows `frame-src artifact:` only.
- *Run, scripts on:* opens a separate `WebviewWindow` labelled `artifact-<id>`, loading the same URL with `script-src 'unsafe-inline'`. **No capability file lists that label; in addition every app command is declared in the build manifest (ACL-gated) and rejects any caller whose webview label is not `main`** (a missing capability alone does not block app commands). The pane and Run are served different CSPs (scripts allowed only on the Run URL); the main window has `on_navigation` so a link clicked in the pane never loads a remote page. `incognito(true)`, `on_navigation` returns false for anything but its own URL, no new windows, closed with the artifact.

**Links:** confirm sheet with host and title → `SFSafariViewController` on iPhone, default browser on Mac. Parley never shows a vendor login inside its own web view.

Files are served only by `GET /files/:versionId` with the owner's device session; no public storage URLs. Viewed artifacts are cached on device.

## 8. Security

- Owner auth: `OWNER_SETUP_CODE` once per device → session token in the iOS or macOS Keychain, hashed server-side; one helper guards every owner function.
- Secrets only in Convex env vars and EAS secrets; logs hold no text, titles or tokens.
- Tauri main-window capabilities: notification, badge, opener, autostart, keychain, artifact staging. Nothing else.
- Uploads: size and hash bound at creation, MIME sniffed on receipt, never executed, never served with an executable type to the main webview.

## 9. Clients, alerts, offline

- **Shared in `core`:** Convex hooks, session, outbox, cache adapter, grouping, mentions, Ping, unread, block schema, artifact state, streaming chunker, tokens, copy.
- **Mac feel:** Enter / Shift+Enter (IME-safe); ⌘K palette (jump to artifact, Make, Ask everyone, mention); ⌘, settings; ⌘W hides; native menu bar; hover actions; split view from 760 px, single column down to 380 px.
- **Mac alerts:** window close hides; the app stays live (background throttling off), posts local notifications and the Dock badge. Quit → the iPhone carries alerts.
- **iPhone alerts:** Expo push per finished agent message or artifact.
- **Offline:** last 300 messages and viewed artifacts cached; outbox with `clientId`; "Reconnecting" line; reconcile by `seq`.
- **Build:** EAS → TestFlight; `pnpm mac:install` (release, ad-hoc signed, replaces `/Applications/Parley.app`).

## 10. Maker, Host and what happens when Host is off

Four features call one interface, `make(recipe, sourceSeqs)`:

- **Make** — selected messages → to-do list, comparison table, decision memo, plan, draft reply, catch-up.
- **Today brief** — one artifact (`slug: today`): Top of mind, Deadlines, Warnings, FYI. Rebuilt on the owner's tap, or when Instinct posts with `topic: "rundown"` (max 3/day).
- **Ask everyone** — one question to all four; a roll-call row fills as answers arrive; **Compare** builds a table marking disagreements.
- **Now shelf** — up to 4 pins above the room, Today first; Library behind it (filter by agent and type, title search).

**Maker = Host** (while Host is on): Convex action, Sonnet 5.5, streamed; the thinking row becomes the card. Tools, strict schemas: `read_room`, `list_artifacts`, `get_artifact`, `create_artifact`, `update_artifact` (blocks only), `propose_action`. No outbound tool, no web access. ≤ 6 tool loops, 2,000 output tokens per run, ledger checked before every call, $2/day.

**Needs the owner's tap, always:** any Ping (including each one in Ask everyone), anything posted in the owner's name, opening or sharing anything outside the app, running scripts in an artifact. `propose_action` only writes a pending card. **No tap:** reading the room, writing artifacts the owner asked for, the brief.

**Maker = one of the owner's agents** (when Host is off, has no key or has reached its end date): Make posts a visible request in the room — "@Duet make: decision memo from #212–#230, reply with `post_artifact` kind `blocks`" — with a Ping chip. The agent's reply fills the same card. The brief becomes a standing routine for that agent posting `slug: today`. Ask everyone needs no Maker until Compare. Same UI, slower, $0. Default Maker: Duet; Muse selectable.

Host has no end date by default: it keeps running, limited by its daily cap. If the deployment sets `HOST_ENDS_AT` (Convex env, an ISO date), then after that moment the server treats Host as off, routes Make to the agent and makes no further API call. Host leaves the picker; its artifacts stay; Settings says "Host is off".

## 11. Cost per month

Convex, Expo/EAS, Mac build: $0. Host: at most its daily cap (default $2) on your own Anthropic key. Without a key: $0. **New paid commitments: $0.**

## 12. Not in v1 (binding)

- iMessage/WhatsApp relay, `chat.db` reader, any auto-sent nudge or send-message tool.
- Bespoke calendar/email/bank/health integrations; external writes without a tap; Gmail/Drive/Notion/Linear/GitHub/Slack/Weather in v1 (generic MCP or LATER).
- Host writing HTML or code; Host memory; Host web search; any spending past the daily cap or after `HOST_ENDS_AT`.
- Agents triggering each other or Host autonomously; DMs, threads, multiple rooms, polls.
- A multi-card feed; reminders; iPhone widget and Live Activity; Mac menu-bar quick ask.
- Version history browser (one-step undo only); full-text artifact search; Office preview on Mac.
- OAuth server / ChatGPT developer-mode connector; hosting MCP Apps.
- Voice, link previews, agent reactions, message edit.
- Notarised or App Store Mac build, Mac APNs, auto-update; Android; public web client; CI this month.

## 13. Connections: Host's tools

The owner wants Parley to connect to the owner's calendar and other tools without building bespoke integrations. Parley stays **connector-based**: native Apple calendar read on-device, plus one generic remote MCP client.

### 13.1 Anthropic's MCP connector vs. our own Convex MCP client

Anthropic's Messages API MCP connector (`anthropic-beta: mcp-client-2025-11-20`, replacing `2025-04-04`; `mcp_servers` + `mcp_toolset`, [docs](https://platform.claude.com/docs/en/agents-and-tools/mcp-connector)) lets Claude call remote Streamable HTTP/SSE servers inside Anthropic's turn (`mcp_tool_use` → `mcp_tool_result`). Its limits for Parley: (1) tool calls only (no Resources/Prompts, no stdio), (2) **not eligible for Zero Data Retention (ZDR)**, (3) Anthropic **never runs OAuth or stores/refreshes tokens** (Parley must supply `authorization_token` per request), and (4) enabled tools run inside Anthropic's turn without pausing for a Parley tap.

**Decision: Parley runs its own Streamable HTTP MCP client inside Convex actions** (`@modelcontextprotocol/sdk` in `"use node"`, 10 min / 512 MB limit, [docs](https://docs.convex.dev/functions/actions)), surfacing discovered tools to Host as standard schema-validated tools. This lets Convex enforce `Read / Ask before acting / Off` **before** calling any external server, intercept writes into pending-action cards, keep OAuth refresh and ZDR in our hands, and survive after 18 Dec.

### 13.2 Official remote MCP landscape (late 2026) & costs

| Service | Transport / Endpoint | Auth & Status | Cost / Notes |
|---|---|---|---|
| **Apple Calendar** | On-device only ([EventKit](https://developer.apple.com/documentation/eventkit)) | [`expo-calendar`](https://docs.expo.dev/versions/latest/sdk/calendar/) (`NSCalendarsFullAccessUsageDescription`) on iPhone; minimal Swift/Rust EventKit command on Mac | **$0**, no server tokens |
| **Google Calendar / Gmail / Drive** | `https://calendarmcp.googleapis.com/mcp/v1`, `gmailmcp…`, `drivemcp…` ([docs](https://developers.google.com/workspace)) | Official Streamable HTTP; Cloud project + `is_agentic` OAuth client | Free ≤ 5,000 req/day/product (paid Apr 2027) |
| **Notion** | `https://mcp.notion.com/mcp` ([docs](https://developers.notion.com/docs/mcp)) | Official Streamable HTTP; OAuth 2.0 PKCE + DCR | Free |
| **Linear** | `https://mcp.linear.app/mcp` (+ `/mcp/readonly`, [docs](https://linear.app/docs/mcp)) | Official Streamable HTTP; OAuth 2.1 + DCR | Free |
| **GitHub** | `https://api.githubcopilot.com/mcp/` ([docs](https://docs.github.com/en/copilot)) | Official remote; OAuth 2.1 PKCE or PAT | Plan-dependent |
| **Slack** | `https://mcp.slack.com/mcp` ([docs](https://docs.slack.dev)) | Official remote; OAuth 2.0 + admin app approval | Workspace plan |
| **Weather** | No official remote MCP; NWS / Open-Meteo APIs | Keyless REST | **$0** → LATER |
| **Web search** | Anthropic `web_search_20260209` ([docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool)) | Server-side tool on Messages API | **$10 / 1,000 searches ($0.01/ea)** + tokens → LATER |

### 13.3 v1 scope, data model, and security

- **v1 scope:** **Apple Calendar (on-device read)** + **Google Calendar (read)** + **one generic "Add MCP connector" path** (paste any HTTPS Streamable HTTP URL; OAuth 2.1 PKCE in system browser or bearer header). Gmail, Drive, Notion, Linear, GitHub, Slack, Weather, Web search, and calendar writes stay out of v1.
- **Tables:** `connectors` `{name, url, authKind, mode: read|ask|off, readTools[], status, lastUsedAt}`; `connectorSecrets` (server-only, `AES-256-GCM` encrypted tokens via `CONNECTIONS_ENCRYPTION_KEY`); `toolCalls` `{ts, runId, connectorId, actor, tool, mode, status: ok|pending_tap|denied|error, durationMs, argKeys[]}`. `actions.type` adds `mcp_tool_call`.
- **On-device calendar:** Reads today + 48h (`title, startAt, endAt, allDay`) locally; injects compact context into the `Today` brief and suggestion chips without storing server OAuth tokens.
- **Tap gate & secrets:** Every external write (and any unverified custom tool in `Ask before acting`) only writes an `actions` pending card; execution waits for the owner's tap. Encrypted tokens never reach clients, Host prompts, or agents.
- **Injection & spend:** Tool results are untrusted data (`source_type: "tool_result"`, ≤ 8 KB). **No tool chaining from agent-authored text without the owner's tap.** Max 3 active connectors; schemas and results count against Host's daily cap and ≤ 6 loops.

### 13.4 When Host is off

When `hostEnabled=false` and Maker flips to Duet/Muse: (1) **on-device calendar read** still feeds `Today` and suggestion chips locally, (2) Duet and Muse keep using their own native connectors, and (3) Parley's connected MCP tools stay reachable on `POST /mcp` (`call_connection`, `propose_connection_action`) under the same `Read / Ask before acting / Off` and tap gates.
