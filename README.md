# Attend Kro — Live Multi-Platform KL ERP Connector

> A lightweight, **privacy-first companion layer** on top of
> [`newerp.kluniversity.in`](https://newerp.kluniversity.in) — **not** an ERP
> clone or replacement. Connect your existing ERP account **once**, pick
> **Academic Year + Semester once**, and get **Attendance · Timetable (L/T/P/S
> badges) · Exam Seating Rooms · CGPA** in one fast, offline-ready dashboard.

**Zero password storage. Zero database. Zero server-side credentials.**

---

## Repo layout (npm workspaces)

```
packages/
  core/        @attend-kro/core   — shared TypeScript library
    src/
      types.ts      all interfaces (LTPS, timetable, seating, CGPA, settings)
      erp.ts        the exact 5 Yii route URLs + year/semester params
      parsers.ts    HTML parsers for all 5 KL ERP routes (DOM-agnostic)
      attendance.ts weighted LTPS engine · bunk/recovery simulator · leave impact
      gpa.ts        SGPA/CGPA + end-sem "What-If" predictor (10-pt scale)
      ics.ts        .ics (Google Calendar) exporter
      room.ts       room-code Block/Floor parser
      demo.ts       realistic KL demo dataset (2026-2027 · Odd/Even/Summer/Term3)
      sync.ts       "Synced X mins ago · Tap to Refresh" badge helper

apps/
  web/           @attend-kro/web    — React + Vite + Tailwind + PWA
               · offline-first: IndexedDB + Web Crypto AES-GCM cache
               · service worker (vite-plugin-pwa) + manifest + icons
               · Capacitor config (capacitor.config.ts) + MOBILE.md
                 (Android APK + Home Screen Widget blueprint)
  extension/     @attend-kro/extension — Chrome/Edge Manifest V3
               · piggybacks on your logged-in ERP tab (zero password)
               · floating "Open in Attend Kro" button on the ERP
               · background SW fetches all 4 pages, writes to
                 chrome.storage.local + popup dashboard + open web tab
  api/           @attend-kro/api    — stateless Node + Express + TS relay
               · GET /api/health            deployment health check
               · GET /api/routes            ERP route map
               · GET /api/demo/:year/:sem   demo relay
               · POST /api/sync             cookie/in-memory login handshake
                 (credentials used in-memory for ONE request, never stored)
```

## Quick start

```bash
npm install                    # installs all workspaces
npm run build -w @attend-kro/core     # or: npm run build (builds core→web→api→ext)
npm run dev:web                # Vite dev server on :5173 (Demo Mode on by default)
npm run dev:api                # API relay on :4000
npm run build -w @attend-kro/extension && chrome://extensions → Load unpacked → apps/extension/dist
```

**Demo Mode is pre-enabled** on the sign-in screen — anyone can explore
Attend Kro instantly without logging in.

## The weighted LTPS attendance rule (KL University, exact)

| Type | Default weight | Note |
|---|---|---|
| Lecture **L** | `1.0` | — |
| Tutorial **T** | `1.0` | Settings toggle: switch to `0.5` (KLAttendly mode) |
| Practical **P** | `0.5` | — |
| Skill **S** | `0.25` | — |

```ts
weightedAttended  = L_att*wL + T_att*wT + P_att*wP + S_att*wS
weightedConducted = L_cond*wL + T_cond*wT + P_cond*wP + S_cond*wS
totalPercentage   = weightedConducted > 0
                  ? Math.ceil((weightedAttended / weightedConducted) * 100)
                  : 100
```

Also in `packages/core/attendance.ts`:
- `simulateBunkRecovery()` — for any course: % if all upcoming attended vs all
  skipped, and **safeSkips** (max classes you can miss of N and still clear
  the threshold).
- `leaveImpact()` — date-range leave: % after the leave vs % with perfect
  attendance on return.

`packages/core/gpa.ts` adds SGPA/CGPA + end-semester "What-If": predict the
CGPA if you grade O/A/B/C/D/P on every upcoming course, or per-course targets.

## Privacy & auth model

| Mode | How it works | Credentials |
|---|---|---|
| **Extension (primary)** | Runs on `newerp.kluniversity.in/*` in your already-logged-in tab | None ever entered |
| **Web / App (relay)** | `apps/web` → `apps/api` `/api/sync` (HTTPS) | In-memory for the handshake only; relay holds zero state, zero DB, zero logs of passwords |
| **On-device cache** | IndexedDB blob, AES-GCM (Web Crypto), key derived from app origin | No server involvement at all |

The sync badge in the header: `Synced X mins ago · Tap to Refresh`. Everything
opens instantly from cache in low-signal lecture halls.

## Deploy

- **`apps/web`** → any static host (Vercel/Netlify/GitHub Pages). PWA + SW
  build in via `npm run build` (output `apps/web/dist`).
- **`apps/api`** → Fly/Render/Railway: `npm run build -w @attend-kro/api && node apps/api/dist/index.js`,
  set `PORT` + `CORS_ORIGINS` env vars. `/api/health` is the deploy health check.
- **`apps/extension`** → load unpacked `apps/extension/dist` in
  Chrome/Edge; or publish via CRX. `dist/` includes `manifest.json`,
  bundled `background.js` / `content.js` / `popup.js`.
- **Android APK** → see [`apps/web/MOBILE.md`](apps/web/MOBILE.md).

## Notes on the ERP routes

The 5 exact routes (from the master spec) live in
[`packages/core/src/erp.ts`](packages/core/src/erp.ts). Parsers in
`packages/core/src/parsers.ts` are written against the observable structure
of KL's Yii pages (welcome label, day×slot grid tables, per-course result
rows) and run in any DOM: JSDOM on the relay, real `Document` in the web
app / extension. If KL changes a table class, the parsers degrade to
empty sections without crashing — the demo dataset guarantees the dashboard
always has something meaningful to show.
