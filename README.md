# DuoSync

A mobile-first PWA for two people (`v4.2.4`): each partner has their own account and dashboard for daily health, adaptive cycle tracking (MAD outlier filtering, shift detection, personal luteal learning & uncertainty windows), a personal care shelf with per-bottle inventory and per-weekday Day/Night routine checklists, a closet & Fits studio, a shared **Dates** scrapbook & planner backed by Google Drive, per-device 4-font typography switching, and WhatsApp/Telegram-inspired two-way notifications and themed chats.

## What it does

- **Two real accounts per couple.** Each person registers, verifies their email, and signs in separately. A private, single-use invitation code links them into one workspace.
- **His Dashboard / Her Dashboard.** Starts on your own dashboard and switches to your partner's read-only view with a smooth directional cross-fade, dynamic profile photo, theme accent (`sky` / `rose`), and preserved scroll position.
- **Health.** Weight, steps, sleep, and hydration with optimistic +/- quick-tap logging, customizable daily goals, circular progress rings, 7-day summaries, and an Eye toggle to preview your own dashboard in Partner Summary view.
- **Cycle & Period Tracker.** Built into Her Dashboard (and read-only partner view when shared) with a compact card and full-screen Cycle Studio:
  - **Cycle Ring:** Clue-inspired interactive day scrubber showing Period, Follicular, Fertile/Ovulation, and Luteal phases (`clear_fluid` ovulation signal refinement).
  - **Calendar:** Month grid for logged/predicted periods and fertile windows, historical period entry, date editing, and undo.
  - **Phase-Wise Track:** Essential Flo/Clue-style daily check-in (`Discharge & Cervical Fluid`, `Mood & Feelings`, `Physical Signs`, `Energy & Rest`, optional non-period `Spotting / Flow`, notes, and 1-tap `Copy Yesterday`).
  - **Analysis:** Weighted rolling cycle/period averages, min–max regularity span, stacked past-cycle comparison strips, phase-aligned symptom patterns, cross-metric averages, and searchable/filterable notes & symptom logs.
  - **Partner Care & Privacy:** Separate switches for sharing cycle dates vs daily symptoms/notes, independent partner push & email cycle alert choices (emails off by default), 2-day pre-period alerts, and personalized `Send Care` notes that start two-way reply threads.
- **Full-Screen Notification Centre & Chats.** Swipeable Instagram-style `Activity` & `Chats` screen where every notification is actionable — start direct partner chats (`+ New Chat`), search messages, hold messages to reply, copy, or delete, reply with WhatsApp swipe-right & Telegram quotes (with stacked multi-message pushes and seen-chat Activity cleanup), respond to outfit suggestions, open period alerts in Activity straight to her full-screen Cycle Studio, or jump directly to expiring/low-stock products. Non-recovery emails stay off by default (account verification and password reset always stay active).
- **Care inventory (Skin).** Each product tracks every physical bottle: sealed backups, the one in use, finished, and discarded bottles. Records purchase history, lifecycle timelines, low-stock and expiry reminders, real usage durations, AM/PM & specific-day weekly routines, a full-screen Day/Night routine checklist with dynamic shelf alignment (`Reset {Day}` / `Reset all`), individual rounded product cards with **Tinder-style swipe actions** (no tilt/rotation, feathered edge-free slide with slow progressive frosted-blur depth & underlay reveal, origin-aware tap ripples, and squash/pulse completion; swipe left to mark completed and sort to the bottom, swipe right to move into the bottom **Remind Tomorrow** list without duplicates, with Undo), plus search, filters, sorting, and drag-to-reorder.
- **Fits (Closet & Outfits).** Multi-photo seamless carousels, 2×2 4-piece outfit grid cards, custom workspace colour palettes, search/occasion/colour filtering, drag-to-reorder, automatic Drive mirroring (`Fits/<Partner>/Clothing & Accessories/`), and *suggest an outfit to your partner* with reactions and a persistent notification inbox.
- **Dates (Shared Couple Space).** Fourth shared tab (`Memories | Upcoming | Ideas`) visually unified with Skin & Fits (`ScreenHeader`, segmented pill + circular `+` button, and `TodayRow` featuring the shared **Together Anniversary & Milestone** tracker + inline Search & Filter), zero-orphan full-width responsive Bento grid cards (`grid-cols-1 lg:grid-cols-2` with clamped portrait collages) across Memories, Upcoming Dates, and Ideas, symmetric `DuoDatePicker` & `DuoTimeField` controls, and dedicated full-screen card experiences with consistent Back buttons, hardware Back, and non-conflicting right-swipe back navigation:
  - **Journal / Memories:** Full-width smart Bento scrapbook cards grouped by year (multi-photo collage when 2+ photos are attached, horizontal split on 1 photo, editorial calendar/journal default cover when 0 photos), opening full-screen with minimal optional forms, persistent **background photo uploads** (10-image limit per batch, bottom-right floating circular progress ring, atomic deduplication so finished uploads never appear twice at 100%, retry/dismiss for failed items), a smooth flicker-free **2-column Pinterest-style masonry photo gallery** preserving each photo's exact original aspect ratio with **Custom / New to Old / Old to New / Randomize** sorting (`InlineSortButton`) and slow-gliding drag-to-reorder (`InlineReorderButton`), tap-to-edit **Photo Editor** (Crop with 7 aspect ratio presets `4:3`, `3:4`, `16:9`, `9:16`, `1:1`, `2:3`, `3:2` + Original, Rotate, Flip H/V, **in-place Google Drive overwrite** + fresh thumbnail cache invalidation), 1-tap Google Maps venue links, full-screen lightbox, associated multi-outfit **"What We Wore"** 2×2 Fits cards below the gallery for both partners (with inline add/create/change/remove), Drive folder fallback link, Chat link, and Drive Trash delete sync.
  - **Upcoming Dates:** Shared planner (`Planned` / `Confirmed` / `Completed`) with full-width Bento calendar cards opening full-screen for interactive **Prep Checklist** tasks (each item has its own **Remind** button for custom IST date/time reminders with a **"Just me" / "Both of us"** selector), **Fits Integration** (ask partner to pick your fit, unified 2×2 4-piece Fits grid card with swipeable pieces, `Change`, `Remove`, `Restyle {Partner}`, or create a new Fit straight in Fits Studio with direct deep-link return), **Surprise Mode** (auto-masks title/venue/notes/checklist from partner until date time), 1-tap Google Maps & **`.ics` Phone Calendar export**, **automatic 2-day & 1-day before 9:30 PM IST (`Asia/Kolkata`) push reminders** with direct deep-links (`upcomingId` + `check`), failure rollback, service worker subscription-rotation recovery, and 1-tap **"Save as Memory"** conversion (preserving linked outfits).
  - **Future Date Ideas & Requests:** Full-width Bento wishlist cards with a **"Pick Random Idea"** shuffle button, full-screen cards with optional Drive reference images (`_Ideas/`), background uploads + in-place Drive photo editing, custom fields, direct Chat links, **"Invite Partner"** proposals, turn-based **Suggest Another Date** counter-proposals inside Activity Inbox + Dates + Web Push, and auto-conversion to Confirmed Upcoming Dates.
- **Google Drive Sync & Account Migration.** Shared workspace Drive organizes Memories (`DuoSync Memories/<Year>/<Title>`), Ideas (`_Ideas/`), Skincare/Haircare (`Skincare/<Partner>/<Skincare|Haircare|Bodycare>/`), and Fits (`Fits/<Partner>/Clothing & Accessories/`) with SHA-256 deduplication and staged **zero-downtime account migration** (authorizes replacement Gmail account, copies & verifies every file, atomically updates DB references, and retains old Drive data until switched).
- **Security & Account Controls.** Email verification, scrypt passwords (12+ characters), in-app Change Password, active session/device list with single-device revocation & logout-all, HttpOnly rotating refresh tokens with theft detection, strict Content-Security-Policy & proxy-aware IP rate limiting, CSV/JSON personal data export, re-authentication + exact-name confirmation before account deletion, **5-second hold-to-confirm** safety controls for critical actions (unlinking partner, disconnecting Drive, cancelling migration, logging out all devices, deleting account), and membership checks on every private endpoint.
- **Preferences.** Scheduled Day/Night routine & health reminders plus a per-device 4-option App Font dropdown (`Default`, `System`, `Modern`, `Serif`).

## Stack

React 19 + TypeScript + Vite + Tailwind v4 + Motion · Express API on Vercel Functions · Neon Postgres + Neon Object Storage (private bucket, signed URLs) · Web Push (`web-push`) · Zod validation · Resend for email.

## Getting started

```bash
npm install
cp .env.example .env        # fill in DATABASE_URL (use a dev branch), JWT_SECRET, APP_URL
npm run db:migrate          # applies neon/migrations/*.sql
npm run dev                 # http://localhost:3000
```

No database handy? Run everything in-process:

```bash
npm run dev:local                                    # API + PGlite on :3101, mail outbox on :3102
DUOSYNC_API_PROXY=http://localhost:3101 npx vite --port 3100
```

## Scripts

| Command | What it does |
|---|---|
| `npm run lint` | Type-check (`tsc --noEmit`) |
| `npm test` | 280 unit & API integration tests across 58 suites (identity, pairing, sessions, health, cycle math v2/alerts, per-weekday Day/Night care checklists & inventory, Fits, Dates full-screen/milestones/checklist/surprise/Drive/migration/requests, audit security/window/domain regressions, media rules) on PGlite |
| `npx tsx scripts/e2e-neon.ts` | Real API against the real dev database (needs `DUOSYNC_E2E_TARGET_HOST`) |
| `npx tsx scripts/storage-check.ts` | Upload/read/delete against the real private bucket |
| `npm run build` | Production build (`vite build`) |
| `npm run release` | Step project release version in `package.json` & `package-lock.json` |
| `npm run db:migrate` | Apply pending migrations (never destructive) |
| `npm run db:reset` | **Guarded** reset of a disposable database (see docs) |
| `npm run audit:skin` | Browser screenshots + layout audit at 320–1440px (needs `dev:local` + vite) |

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): identity model, authorization, sessions, pairing, sync, skincare inventory, notifications, UI system
- [docs/ENV_SETUP.md](docs/ENV_SETUP.md): environment variables, email provider, migrations, safe reset, deployment
- [docs/PUSH_NOTIFICATIONS.md](docs/PUSH_NOTIFICATIONS.md): Web Push setup, VAPID configuration, and scheduled reminders
- [docs/RELEASING.md](docs/RELEASING.md): versioning series and release workflow
- [docs/IMPLEMENTATION_TRACKER.md](docs/IMPLEMENTATION_TRACKER.md): implementation milestones and status

## Project layout

```
server/           Express API (auth, workspace, health, cycle, notifications, push/reminders, sync, upload)
shared/           Logic shared by API and UI (inventory lifecycle, cycle predictions/analytics, colours, filters/sort)
neon/migrations/  SQL schema
src/              React app (design/ motion tokens, components/ui primitives, state/ sync hook)
scripts/          migrate, guarded reset, release, local dev server, UI audit
tests/            Unit & PGlite API integration tests
```
