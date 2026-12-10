# @parley/ios

The Parley iPhone app (Expo SDK 58, expo-router, New Architecture). Behaviour lives in `@parley/core`; this package holds views, the demo room and the live Convex room behind one `RoomContext` contract (`src/data/types.ts`).

- Preview on the web: `pnpm ios:web` from the repo root, then open `http://localhost:8081/?demo=1` at phone width.
- Checks: `pnpm --filter @parley/ios typecheck`, `pnpm --filter @parley/ios test`, `npx expo-doctor`, `npx expo export --platform ios`.
- Live mode: copy `.env.example` to `.env.local` (public deployment URLs only) and pair with a fresh setup code.
- Native-only pieces sit in `*.ios.tsx` files (glass, SF Symbols, menus, zoom transition, keyboard-aware list, native markdown); the matching `*.tsx` files are the web-preview fallbacks.

See [docs/WEB-APP.md](../../docs/WEB-APP.md) for the web build and the README for the native build (`eas init`, then `eas build`).
