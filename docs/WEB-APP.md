# Parley as a web app (Home Screen)

The iPhone app also builds as a static web app. Use it if you have no Apple developer account.

## Export

From the repo root:

```
pnpm ios:web:export
```

This builds `apps/ios/dist-web` with `EXPO_PUBLIC_PARLEY_HOSTED=1` and the Convex URLs from `EXPO_PUBLIC_CONVEX_URL` / `EXPO_PUBLIC_CONVEX_SITE_URL` (environment, or `apps/ios/.env.local`). It also writes `vercel.json` (security headers and the CSP for those two hosts) into `dist-web`, and a copy at `apps/ios/vercel.json`. The committed copy holds placeholder hosts; this command replaces them with yours. `dist-web` is git-ignored.

Expected contents: `index.html`, `manifest.webmanifest`, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png`, `_expo/`, `assets/`, `vercel.json`.

## Deploy

Deploy the folder as a static site, for example `cd apps/ios/dist-web && npx vercel deploy --prod`. Its `vercel.json` rewrites app routes to `index.html` and sets the headers. Serve it over HTTPS on one origin; the Home Screen app needs HTTPS.

The pairing is stored in that origin's `localStorage`, so change the domain and you pair again.

If the artifact previews say "Open to load the preview", the Convex site needs CORS for the hosted origin: add it to `PARLEY_WEB_ORIGINS` in Convex env (see `.env.example`).

## Add to the Home Screen

1. Open the site in Safari on the iPhone.
2. Share, then "Add to Home Screen", then Add.
3. Open Parley from the Home Screen icon. Paste a setup code from the Mac to pair. The pairing stays until you sign out in Settings or revoke the device on the Mac.

## What is missing on the web

- Push notifications: only after you set the VAPID keys (`pnpm push:vapid`) and turn alerts on in the app.
- Calendar for the Today brief: the Connections row reads "On the iPhone app only."
- Native Liquid Glass, haptics, SF Symbols, native menus and the keyboard-attached dock: the web app uses plain styled equivalents.
- Offline: the last rows are cached and unsent messages queue. The service worker handles push only, so the app itself needs the network to start.
- The session token lives in browser storage (the iPhone app uses the Keychain), so anyone with access to that browser profile can use the pairing. Sign out or revoke the device on the Mac to end it.

## Check a build locally

Serve `dist-web` with the headers from its `vercel.json` (a plain `python3 -m http.server` sends none, so the CSP is not exercised) and open it at 393 x 852.
