# Zenith mobile

The native iOS and Android version of Zenith, built with Expo (SDK 58) and Expo Router.
It is its own package: nothing here is part of the Next.js build in the repository root.

## Run it

```bash
cd mobile
npm install
npx expo start
```

Scan the QR code with Expo Go, or press `i` / `a` for a simulator. `npx expo start --web`
runs the same app in a browser.

On first launch choose **Explore the demo workspace** — a bundled sample workspace with a
simulated engine, labelled as such throughout — or **Connect a server** and enter the address
of a Zenith server on your network (`npm run dev` in the repository root listens on port 3400).

## What is where

```
src/app/         routes only (Expo Router) — thin files that render a screen
src/screens/     screen bodies, private pieces colocated per screen
src/components/  ui (kit) · charts · domain · brand · gimbal · shell
src/lib/         types · client (contract, demo, remote) · queries · session · routes
src/theme/       tokens, motion, ThemeProvider
```

- **One data seam.** Screens read and write only through the hooks in `src/lib/queries.ts`,
  which call a `ZenithClient` (`src/lib/client/contract.ts`). `DemoClient` and `RemoteClient`
  implement it.
- **One visual source of truth.** `src/theme/tokens.ts` mirrors the web product tokens
  (`src/app/globals.css`): Light, Dark and AMOLED, Manrope / Instrument Serif / JetBrains Mono.
  The decided direction is in `.interface-design/system.md`.
- **One route map.** `src/lib/routes.ts`.

`AGENTS.md` holds the working agreement for anyone (or any agent) changing this app.

## Checks

```bash
npm run typecheck
npm run export:web
```
