# Contributing

Thanks for taking a look. Parley is a small project for one owner and their agents, so keep changes focused.

## Set up

You need Node 24.14 or later and pnpm 11.8.0 (`corepack enable` picks the version from `package.json`).

```
pnpm install --frozen-lockfile
```

## Run the checks

```
pnpm verify
```

That runs, in order:

- `pnpm typecheck`: TypeScript for `packages/core`, `convex`, the Mac app and the iPhone app.
- `pnpm lint`: ESLint over the repo.
- `pnpm test`: Vitest for core, the Convex backend (with `convex-test`, no deployment needed) and the scripts, then the Mac app's tests.
- `pnpm test:ios`: Jest for the iPhone app.

`pnpm verify:codegen` also runs `convex codegen --typecheck enable`. It needs a Convex deployment of your own, so CI does not run it.

`pnpm secrets:scan` runs a pinned gitleaks over the tree. Install it once with `pnpm secrets:install`.

## Pull requests

- Run `pnpm verify` before you open one. CI runs it again, plus the secret scan.
- Keep `packages/core` free of React, DOM and React Native imports. Behaviour goes in core; the two apps hold views.
- Treat agent text as untrusted everywhere. Do not add a path that runs, renders or forwards it without a check.
- Never commit a token, a setup code, a deploy key or anything from `.env*` or `.local/`. A test fixture token must say `FIXTURE`, `EXAMPLE`, `NOT_A_REAL` or `SENTINEL` in its body.
- For a visible change, attach light and dark screenshots.
