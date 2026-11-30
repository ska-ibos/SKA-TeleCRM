# TeleCRM on a phone

_Added 2026-11-30._ TeleCRM is an installable web app: no app store. It opens full screen from its own icon, on the dashboard, and updates by itself whenever a new version is deployed.

## Install

**Android (Chrome):** open https://ska-telecrm.vercel.app → sign in → menu (⋮) → **Install app** (or **Add to Home screen**) → **Install**.

**iPhone (Safari only):** open https://ska-telecrm.vercel.app → sign in → **Share** (square with arrow) → **Add to Home Screen** → **Add**.

The icon is the TeleCRM key. A long press on it (Android) offers shortcuts to Call History, Reminders and Clients.

## What works on the phone

Everything on the website: dashboard, live calls and **Transfer call**, call history with recordings and transcripts, clients, reminders, notes, team status (Available / Busy / Offline). Calls themselves still ring on the agent's mobile through Exotel, as before; the app shows who is calling and lets you transfer, note and call back.

## Limits

- The ringing pop-up and the "callback due" chime work while TeleCRM is open on screen. With the app in the background or the phone locked there is no alert yet (that would need web push notifications, not built).
- Sign-in is the same SKA OS username and password; the app stays signed in like the browser.

## Code

`src/app/manifest.ts` (served at `/manifest.webmanifest`), icons in `public/icons` (made from `public/logo/logo.svg`), phone settings (`appleWebApp`, `viewport.themeColor`) in `src/app/layout.tsx`. The manifest and icons are outside the login check (`matcher` in `src/proxy.ts`). Test: `tests/unit/pwa-manifest.test.ts`.
