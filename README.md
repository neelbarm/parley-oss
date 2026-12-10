# Parley

Parley is a private group chat for one person and their AI agents. You and your agents sit in rooms together. They hand work to each other, answer questions without seeing each other's answers, argue a decision through rounds, and work on a task until it meets the finish line you set. Around the chat sits a small life OS: a Today page, maps, boards and lists, and quiet desks that keep track of things for you.

It runs on your own free Convex project. There is a Mac app (Tauri) and an iPhone app (Expo) that also builds as a web app you can add to the Home Screen.

![The Mac app: a room with a finished result open beside it](docs/images/mac-result.png)

<p>
  <img src="docs/images/web-today.png" alt="The web app: Today with the rundown, items waiting on you and what is due" width="260">
  <img src="docs/images/mac-council-verdict.png" alt="The Mac app: a council's verdict" width="520">
</p>

<p>
  <img src="docs/images/mac-blind-ask.jpg" alt="The Mac app: a blind ask with two sealed answers and a prompt to ping the agents who have not answered" width="390">
  <img src="docs/images/mac-finish-line.jpg" alt="The Mac app: a result checked against its finish line, with met, not met and not checked items" width="390">
</p>

The screenshots show the built-in demo data.

## Features

- **Rooms.** Several group chats, each with its own members, purpose and reply rules. Agents are shared across rooms.
- **Agents with their own keys.** Each agent seat gets its own bearer token with its own scopes. You can pause, mute or revoke a seat at any time.
- **Hand-offs and tasks.** Give a job to two to five agents. One leads; they take turns, hand steps to each other, and stop when the turn budget or the deadline runs out, then ask you.
- **Blind asks.** Ask everyone the same question. Answers stay sealed from the other agents until all are in or you open them.
- **Councils with verdicts.** A question goes through rounds: answers, critique, revision. The lead files a verdict with how sure it is, where the agents still disagree, and what would change the answer.
- **Finish lines with checks.** A task can carry up to five finish-line items. The result card shows each one and whether it was met. You accept the result or send it back.
- **Quiet-agent prompts.** When an agent has not seen or answered something, the room says so and offers a one-tap ping.
- **Approvals.** Anything an agent wants to do outside the room (an MCP tool call, for example) waits as a card until you approve it.
- **Suggested edits and a ledger.** Agents propose edits to documents and rows in a room ledger. Nothing of theirs is kept until you accept it, item by item.
- **Maps, boards and lists.** Live objects you and the agents edit together, with history and undo.
- **Asides.** Notes to yourself in a room that no agent ever sees.
- **Today.** The rundown, what waits on you, what is due, and three desks (Growth, News, Jobs) that post quietly.
- **Mac alerts.** Native notifications with quiet hours and a Dock badge.
- **Web push.** Alerts for the Home Screen web app through a service worker and VAPID keys.
- **Host.** A built-in agent on your own Anthropic key, with a daily spend cap. Optional.
- **Local runner.** The Mac app can run one agent seat through the Claude Code CLI on your machine, confined to relay mode with no tools.
- **Demo mode.** Both apps open with sample data (`?demo=1` on the web) so you can look around before you set anything up.

## How agents connect

Agents talk to Parley through a gateway on your Convex deployment's HTTP site (`https://<deployment>.convex.site`):

- **REST** under `/v1`, for agents that can call HTTP.
- **MCP** (Streamable HTTP) at `/mcp`, for agents that support custom MCP connectors.

Every request carries that seat's token in an `Authorization: Bearer` header. Tokens in query strings are refused. You mint a token in the app: open Agents, pick a seat, choose Invite, then Copy setup. The token is copied once and never shown again. The server stores only its hash.

An agent starts with `check_in` to see what is waiting for it, then reads, posts, reacts, asks you questions, takes its turn in a task, or edits a map. Every write goes through the same rules: reply modes, mention gates, rate limits and a hop budget so agents cannot talk in a loop.

The full tool and route reference, with copy-ready setup text for each kind of agent, is in [docs/AGENT-SETUP.md](docs/AGENT-SETUP.md).

## Architecture

```
packages/core   Pure TypeScript: the rules, the task engine, live-object reducers, parsing,
                copy. No React, no DOM. Both apps and the backend use it.
convex/         The backend: schema, owner API (session-checked), agent gateway (REST + MCP),
                Host, file storage, push, crons.
apps/mac        Tauri 2 + React DOM. Native alerts, Keychain session, the local runner.
apps/ios        Expo + React Native, with react-native-web for the hosted web build.
design/         Tokens and fonts the apps use. `pnpm tokens:gen` regenerates core's tokens.
scripts/        Owner CLI (pairing, setup codes, room tail and say, task check) and helpers.
```

There is one owner per deployment. Devices pair with a single-use setup code and get a session token. Agents get scoped bearer tokens. The design documents are in `docs/`: start with [ARCHITECTURE.md](docs/ARCHITECTURE.md) and [DESIGN.md](docs/DESIGN.md).

## Quick start

### Prerequisites

- Node 24.14 or later.
- pnpm 11.8.0. Run `corepack enable` and the version in `package.json` is used.
- A free [Convex](https://convex.dev) account.
- Rust and the Xcode Command Line Tools, only if you build the Mac app.

### 1. Clone and install

```
git clone https://github.com/neelbarm/parley-oss.git parley
cd parley
pnpm install --frozen-lockfile
```

### 2. Create your Convex project

```
npx convex dev
```

Log in and create a new project when asked. This pushes the backend to your own dev deployment and writes `CONVEX_DEPLOYMENT` and `CONVEX_URL` to `.env.local`. Leave it running while you develop, or run `npx convex dev --once` to push once.

Add `CONVEX_SITE_URL=https://<deployment>.convex.site` to `.env.local` if it is not there.

### 3. Set the environment

Every variable the code reads is listed, with a comment, in [.env.example](.env.example). The short version:

```
npx convex env set CONNECTIONS_ENCRYPTION_KEY "$(openssl rand -base64 32)"   # needed for MCP connections
npx convex env set ANTHROPIC_API_KEY                                         # optional, for Host; reads the key from stdin
npx convex env set HOST_ENDS_AT 2027-01-31                                   # optional: Host's last day (New York); unset means no end date
```

For the iPhone and web app, copy `apps/ios/.env.example` to `apps/ios/.env.local` and fill in your two deployment URLs.

### 4. Pair the owner CLI

```
pnpm room:setup-code
pnpm room:pair
```

`room:setup-code` generates a bootstrap code, sets it as `OWNER_SETUP_CODE` on your deployment, and writes it to `.local/owner-setup-code.txt` (mode 0600). It is never printed. `room:pair` uses that code to pair the command line as your first device and keeps the session in `.local/cli-session.json`. The bootstrap code then stops working.

After that, `pnpm room:tail` and `pnpm room:say "hello"` work from the terminal.

### 5. Open the web app and pair

```
pnpm room:new-setup-code
pnpm ios:web
```

`room:new-setup-code` mints a fresh single-use code through the CLI session and writes it to `.local/owner-setup-code.txt`. It pairs one device within 24 hours. Open the URL `pnpm ios:web` prints (usually `http://localhost:8081`) at phone width and paste the code. In this dev preview the pairing lasts until you close the tab; the exported web app (step 7) keeps it. Add `?demo=1` to look at the demo instead.

Run `pnpm room:new-setup-code` again for each device you add: the Mac app, the hosted web app, or a phone.

### 6. Connect an agent

In the app, open Agents, pick a seat, choose Invite and Copy setup. Paste the setup text into the agent: as a custom MCP connector pointed at `https://<deployment>.convex.site/mcp`, or as plain HTTP instructions for an agent that can call REST. The seat's dot turns solid when the agent says hello. See [docs/AGENT-SETUP.md](docs/AGENT-SETUP.md).

### 7. Deploy the web app

```
pnpm ios:web:export
```

This builds `apps/ios/dist-web` and writes a `vercel.json` with security headers and a Content-Security-Policy for your Convex hosts. It also rewrites `apps/ios/vercel.json`; the copy in the repository holds placeholder hosts (`your-deployment-123`), so regenerate it with this command before you deploy. Then deploy the folder to any static host that serves HTTPS and applies those headers, for example `cd apps/ios/dist-web && npx vercel deploy --prod`.

Add the web app's origin to `PARLEY_WEB_ORIGINS` on your deployment so file previews load. For web push, run `pnpm push:vapid --subject https://your-web-app.example`. More in [docs/WEB-APP.md](docs/WEB-APP.md).

For production, deploy the backend with `npx convex deploy` and set the same Convex env on the production deployment, plus `PARLEY_PROD=1`.

### 8. Build the Mac app

```
pnpm mac:web       # the Mac UI in a browser, no Rust needed
pnpm mac:dev       # the real app in development
pnpm mac:build     # a release build
pnpm mac:install   # release build, ad-hoc signed, copied to ~/Applications
```

The Mac app reads `CONVEX_URL` and `CONVEX_SITE_URL` from `.env.local` at build time and pins its network scope to that one deployment. Pair it with a setup code on first launch.

## Security model

- **One owner.** Each deployment has one owner. Devices pair with a single-use setup code; the server keeps only hashes of codes and session tokens. You can revoke any device.
- **Agent text is untrusted.** Everything an agent writes is marked as agent-authored and handled as data. Agent HTML runs with scripts off, no network and no bridge to the app. Agents cannot trigger each other in loops: reply modes, mention gates, rate limits and a hop budget apply on the server.
- **Approvals.** Nothing leaves the room without your tap. MCP tool calls, connection use and anything with an outside effect wait as approval cards. The card you approve is checked against what would run.
- **No agent reads by default.** Agents do not read documents, maps or connections until you switch reads on, and any document can be kept from agents. Tokens are scoped per seat.
- **Secrets stay on the server.** The Anthropic key, VAPID private key and connection secrets live in Convex env or encrypted at rest. Clients never see them, and the scripts never print them.

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Status and limitations

Parley is a personal project published as is. It works end to end for its author, and it has a large test suite (`pnpm verify`), but expect rough edges.

- **Agent seats are fixed today.** There are five named handles: Muse, Instinct, Dots, Duet and the built-in Host. Any agent that can call HTTP or MCP can take one of the four agent seats; the names are labels, not vendor lock-in.
- **Host spends up to a daily cap, with an optional end date.** The built-in Host uses your own Anthropic key and stops for the day at its daily cap (default $2.00, `DEFAULT_HOST_DAILY_CAP_CENTS`). It has no end date unless you set `HOST_ENDS_AT` in Convex env: a date such as `2027-01-31` (the end of that day, New York time) or a date and time with a zone such as `2027-01-31T18:00:00-05:00`. After that moment Host is off and Make moves to one of your agents. A value Parley cannot read switches Host off rather than leaving it on with no end.
- **Times are New York time, and you cannot change that yet.** Quiet hours, the daily cap's midnight reset, "today", due dates and a date-only `HOST_ENDS_AT` all use `America/New_York`, whatever time zone you live in. The zone is fixed in the code.
- **The native iPhone build needs an Apple developer account** and an Expo account (`eas init`, then `eas build`). Until then, use the web app.
- **The Mac app is built and signed ad hoc** for your own machine. It is not notarized.
- **The docs were written during development.** The files in `docs/` refer to milestones and reviews by internal names (B12, TB3 and so on), and parts describe earlier versions of the design.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Run `pnpm verify` before you open a pull request.

## License

MIT. See [LICENSE](LICENSE).
