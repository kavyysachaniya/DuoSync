# DuoSync — Full-Stack Engineering & Interview Preparation Guide

> **How to use this document in a MERN / Full-Stack Internship Interview:**  
> DuoSync (current version `4.4.1` in `package.json`) is a **PERN-style / TypeScript Full-Stack Progressive Web App (PWA)** built with **React 19 + Vite + Express.js + Neon Serverless PostgreSQL + S3 Object Storage**, deployed as serverless functions and static assets on **Vercel**.  
> If an interviewer asks *"Isn't MERN supposed to use MongoDB?"*, explain confidently:  
> *"I know MongoDB/Mongoose and document modeling, and in DuoSync I intentionally used **PostgreSQL** with raw parameterized SQL because couples share relational data that needs strict **ACID transactions**, row-level locks (`FOR UPDATE`), database triggers (capping workspaces at 2 members), and partial unique indexes (allowing only 1 `'in_use'` skincare bottle per product)."*

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Tech Stack](#2-tech-stack)
3. [Architecture](#3-architecture)
4. [Folder Structure](#4-folder-structure)
5. [Authentication & Authorization](#5-authentication--authorization)
6. [Database Schema & Relationships](#6-database-schema--relationships)
7. [API Routes Reference](#7-api-routes-reference)
8. [Core Features (End-to-End Implementation Flows)](#8-core-features-end-to-end-implementation-flows)
9. [Frontend Architecture](#9-frontend-architecture)
10. [Backend Architecture](#10-backend-architecture)
11. [Security Mechanisms & Potential Vulnerabilities](#11-security-mechanisms--potential-vulnerabilities)
12. [Deployment & Environment Setup](#12-deployment--environment-setup)
13. [Real Engineering Challenges Solved in Code](#13-real-engineering-challenges-solved-in-code)
14. [25 Technical Interview Questions & Model Answers](#14-25-technical-interview-questions--model-answers)

---

## 1. Project Overview

**DuoSync** is a private, mobile-first **Progressive Web App (PWA)** designed as a shared digital space for **two partners (a couple)** inside an isolated 2-person workspace. Rather than building a public social network, DuoSync focuses on daily co-living habits, privacy-first partner visibility, and long-term shared memories.

### Main Features (Verified in Code)
1. **Health & Vitals Tracking (`HealthDashboard.tsx`, `server/data.ts`)**:
   - Daily tracking of **Weight**, **Steps**, **Sleep** (supporting both `+30m/-30m` duration and a **Bedtime / Wake-up time wheel**), **Water intake**, and **Daily Notes**.
   - Partner read-only view with 7-day trend bar charts (`ScrollableTrendBars.tsx`) and weekly summaries.
2. **Period & Cycle Tracking (`PeriodTrackerCard.tsx`, `CycleFullScreenModal.tsx`, `server/cycle.ts`, `shared/cycle.ts`)**:
   - Female-account cycle engine computing rolling cycle/period averages, luteal estimation, ovulation signals, 4-phase tracking, symptom logging, and historical period edits.
   - Granular privacy controls (`shareWithPartner`, `shareSymptomsWithPartner`) and partner "Send Care" check-ins (`cycle_care_checkin`).
3. **Personal Care — Skincare, Haircare & Bodycare (`SkinDashboard.tsx`, `shared/inventory.ts`)**:
   - Product catalog with **physical bottle/unit lifecycle tracking** (`sealed` → `in_use` → `finished` / `discarded`), low-stock & expiry notifications, and one-tap Undo swaps.
   - **Day/Night routine checklist** with per-weekday product overrides (`day_plans`), Tinder-style two-direction swipe gestures (swipe left = complete, swipe right = snooze to tomorrow), and customizable scheduled reminders.
4. **Digital Wardrobe & Fits (`WardrobeDashboard.tsx`, `FitCardCarousel.tsx`)**:
   - Closet items (up to 8 photos each) with custom workspace colour palettes and an interactive **canvas pixel color picker** (`ImageColorPicker.tsx`).
   - Outfits ("Fits") with automatic **2×2 collage carousels**, temporary partner-created fits (`is_temporary`), and interactive outfit suggestions (`SuggestOutfitSheet.tsx` / `SuggestionDetail.tsx`) with response reactions and snooze reminders.
5. **Shared Couple Dates & Google Drive Integration (`DatesDashboard.tsx`, `server/dates.ts`, `server/googleDrive.ts`)**:
   - **Memories**: Journal entries with full-resolution photos stored privately in a **couple-connected Google Drive**, lightweight cached thumbnails in Neon S3, a **2-column Pinterest-style masonry gallery**, drag-to-reorder, background multi-file upload queue (up to 50 per wave), and an in-app **Crop/Rotate/Flip editor** (`PhotoEditorSheet.tsx`) that replaces files in-place on Drive.
   - **Upcoming Dates**: Confirmed/planned dates with **Surprise Mode** (hides details from the partner until the date arrives in the viewer's timezone), Google Maps links, `.ics` calendar export, **automatic 2-day & 1-day 9:30 PM IST push/email reminders**, interactive Prep Checklists with per-item IST reminders, and linked/requested partner Fits.
   - **Date Ideas**: Wishlist cards with reference photos, random picker, and interactive **Date Request / Counter-Proposal** negotiation (`DateRequestModal.tsx`).
   - **Drive Migration & Organization**: Automated folder organization for Skincare/Fits (`server/mediaDriveSync.ts`), exact SHA-256/MD5 duplicate cleanup, and **zero-downtime Drive account migration**.
6. **Activity Inbox, Contextual Chat Threads & Notifications (`NotificationInbox.tsx`, `NotificationPersonalizationDropdown.tsx`, `server/push.ts`)**:
   - Unified inbox supporting **archive**, soft-delete (preserving deduplication keys), inline date invite actions, and **topic-scoped Chat Threads** (`care_checkin`, `general`, `date_request`, `upcoming_date`, `date_memory`, `date_idea`) with message quotes, themes, and active-viewer presence suppression.
   - **Web Push** (`web-push` + `/sw.js`) and **Transactional/Reminder Emails** (Resend or Gmail SMTP).

### Implemented vs. Partially Implemented / Environment-Gated

| Capability | Status in Code | Notes / Verification |
|---|---|---|
| Core Auth, Sessions, Health, Cycle, Skincare, Wardrobe, Chat, Notifications | **Fully Implemented** | End-to-end DB migrations, API routes, frontend UI, and `tsx --test` tests exist. |
| Google Drive Photo Backup, Crop/Replace, Cleanup & Account Migration | **Implemented (Env-Gated)** | Requires `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` (returns `503` cleanly if unconfigured). |
| Web Push & Reminder Emails | **Implemented (Env-Gated)** | Requires VAPID keys (`VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT`) and `RESEND_API_KEY` or `SMTP_*`. |
| Scheduled Cron Reminders (`*/15 * * * *`) | **Implemented with Platform Caveat** | Code in `server/cron.ts` + `server/reminders.ts` is complete, **but** `vercel.json` uses a non-standard `"schedules"` key and a `*/15 * * * *` interval unsupported on Vercel's free Hobby tier (see [Section 11](#11-security-mechanisms--potential-vulnerabilities)). |
| Dedicated Automated Fitness Device Sync (Apple Health / Fitbit / Strava) | **Not Implemented (Intentional)** | `FITNESS_APP_CATALOG` in `src/types.ts` explicitly states `"Manual daily health logging is the only supported tracking method."` |

---

## 2. Tech Stack

| Layer | Technologies & Exact Packages (`package.json`) | Purpose in DuoSync |
|---|---|---|
| **Frontend Framework** | React `19.0.1`, TypeScript `5.7.3`, Vite `8.3.0` (`@vitejs/plugin-react` `6.1.1`) | Component UI, SPA build, manual vendor chunking (`vendor-react`, `vendor-motion`, `vendor-icons`). |
| **Styling & Motion** | Tailwind CSS v4 (`tailwindcss` `4.3.3`, `@tailwindcss/vite`), `motion` `12.23.24` (Framer Motion), `lucide-react` `0.546.0` | Dark OLED UI tokens, spring physics, swipe/drag micro-interactions, custom `.css` primitives (`SwipeRow`, `FoldSend`, `KeyReveal`, `TimeWheel`, `GlideSelect`). |
| **Routing & Client State** | **Zero third-party router / zero Redux** (React Context + custom hooks + Web Locks + `window.history`) | `App.tsx` handles view switching & URL queries; `useWorkspace.ts`, `useDates.ts`, `healthSyncQueue.ts`, `datesUploadQueue.tsx`, `backStack.ts` handle sync & navigation. |
| **Backend Runtime & API** | Node.js (ESM), Express `4.21.2`, Zod `4.6.7`, `dotenv` `17.2.3` | REST API mounted as a single Vercel serverless function (`api/index.ts` → `server/app.ts`) or standalone local Express server (`scripts/dev-local.ts`). |
| **Database & Query Layer** | **Neon Serverless PostgreSQL** via `@neondatabase/serverless` `1.2.1` (**no Mongoose, no Prisma**) | Tagged-template parameterized SQL compiler (`sql` over HTTP for single queries, `Pool` `tx()` for multi-statement transactions). |
| **Authentication & Crypto** | `jsonwebtoken` `9.0.3` + Node built-in `crypto` (`scrypt`, `AES-256-GCM`, `HMAC-SHA256`, `HKDF`, `timingSafeEqual`) | Password hashing, short-lived `HS256` JWT access tokens, rotating `HttpOnly` refresh cookies, encrypted Drive tokens, signed image URLs. |
| **File & Media Storage** | `@aws-sdk/client-s3` `3.1179.0`, `@aws-sdk/s3-request-presigner`, **Google Drive API v3** | Private **Neon Object Storage (S3)** for profile/wardrobe/care images & date thumbnails; **Google Drive** for full-res couple date photos & media backups. |
| **Notifications & Email** | `web-push` `3.6.7`, `nodemailer` `10.6.3`, **Resend REST API** (`fetch`) | Browser VAPID push notifications via `public/sw.js`; verification, password reset, and reminder emails. |
| **Testing & Dev Tooling** | `tsx` `4.21.0` + `node:test`, `@electric-sql/pglite` `0.6.1`, `puppeteer-core` `25.18.1` | 35 automated test files running against real in-memory PostgreSQL (`PGlite`), plus Puppeteer mobile/desktop layout audit (`scripts/skin-ui-check.ts`). |
| **Hosting** | **Vercel** (`vercel.json`, region `sin1` — Singapore) | Hosts static Vite SPA (`dist/`), Service Worker (`/sw.js`), and Express API serverless function (`/api`). |

---

## 3. Architecture

### High-Level System Architecture

```text
┌────────────────────────────────────────────────────────────────────────────┐
│                        USER'S BROWSER / INSTALLED PWA                      │
│  React 19 SPA (src/App.tsx + Hooks + Health/Upload Queues + Canvas Cropper)│
│  Memory: accessToken (15m JWT)  │  Cookie: duosync_rt (HttpOnly, SameSite) │
│  Service Worker (public/sw.js): Offline cache, Push listener, SW updates   │
└───────┬──────────────────────────┬───────────────────────────┬─────────────┘
        │ HTTPS /api/* JSON        │ Direct Browser PUT        │ Push API
        │ + Bearer JWT             │ (Resumable Session URI)   │ (VAPID)
        ▼                          ▼                           ▲
┌──────────────────────────────────┐  ┌─────────────────────┐  │
│     VERCEL SERVERLESS EXPRESS    │  │   GOOGLE DRIVE v3   │  │
│     api/index.ts → server/app.ts │  │ (Couple's Personal  │  │
│  ┌────────────────────────────┐  │  │  OAuth Account:     │  │
│  │ Middleware: Security hdrs, │  │  │  Full-res Memories, │  │
│  │ CORS allowlist, 256KB/6MB  │  │  │  Skincare & Fits)   │  │
│  │ JSON parser, Error mapper  │  │  └────────▲────────────┘  │
│  └────────────┬───────────────┘  │           │ Server OAuth  │
│  ┌────────────▼───────────────┐  │           │ + AES-GCM tok │
│  │ 10 Express Routers:        │  │───────────┘               │
│  │ auth, workspace, data,     │  │                           │
│  │ sync, notifications, media,│  │  ┌─────────────────────┐  │
│  │ dates, push, cron, admin   │  ├──┤ NEON OBJECT STORAGE │  │
│  └───────┬──────────┬─────────┘  │  │ (Private S3 Bucket) │  │
│          │          │            │  └─────────────────────┘  │
│          │          └────────────┼───────────────────────────┼──► Resend / SMTP
│          │                       │                           └──  Web Push Services
└──────────┼───────────────────────┘
           │ Parameterized SQL (HTTP neon() / Pool tx())
           ▼
┌──────────────────────────────────┐
│    NEON SERVERLESS POSTGRESQL    │
│    36 Relational Tables          │
│    Triggers, Checks, Sequences   │
└──────────────────────────────────┘
```

### How Client, Backend, Database & Storage Communicate
1. **SPA + API Co-location**: In production (`vercel.json`), non-`/api` requests rewrite to `/index.html` while `/api/*` rewrites to `api/index.ts` (Express). In local dev (`vite.config.ts`), Vite's `apiDevMiddleware` dynamically loads `api/index.ts` right inside the Vite dev server (or proxies to `scripts/dev-local.ts`).
2. **Real-Time Sync Without WebSockets**: Serverless Vercel functions cannot hold persistent WebSocket connections cleanly. Instead, `useWorkspace.ts` runs a lightweight heartbeat (`GET /api/sync/poll` every `4000ms` while visible) checking one integer (`GREATEST(user.data_version, workspace.data_version)`). Only when `version` changes does the client fetch `GET /api/sync/all` (or `GET /api/dates/bundle`).
3. **Dual Media Storage Pattern**:
   - **Avatars, Skincare, Wardrobe, & Memory Thumbnails** live in a **private Neon S3 bucket** (`media_objects`), served back through the same-origin proxy `GET /api/media/:id/img?exp=...&sig=...` so ISP blocks on `*.aws.neon.tech` never break images while keeping bucket credentials hidden.
   - **Full-Resolution Date Photos** upload **directly from the browser to Google Drive** using a server-minted Google resumable upload session URI (`POST /api/dates/photos/upload-init` → browser `PUT` to Drive → `POST /api/dates/photos/upload-complete`). That keeps multi-megabyte photos out of Vercel's serverless body limits!

---

## 4. Folder Structure

```text
DuoSync/
├── api/
│   └── index.ts                  # Vercel serverless adapter invoking Express app
├── public/
│   ├── manifest.json             # Standalone PWA config (portrait, #000000 theme)
│   ├── sw.js                     # Service worker (caching, Web Push, deep-link safePath)
│   └── icon*.png / icon.svg      # Standard & maskable PWA icons
├── neon/
│   └── migrations/
│       └── 0001..0024_*.sql      # 24 sequential PostgreSQL DDL migrations (36 tables)
├── server/                       # 28 Express backend modules
│   ├── app.ts                    # Express middleware setup & router mounting
│   ├── config.ts                 # Env loading, JWT/CORS/TTL configuration
│   ├── db.ts                     # Tagged-template SQL compiler (`sql`), `tx()` transactions, PGlite hook
│   ├── security.ts               # scrypt, rateLimit(), cookies, Zod parse(), HttpError, handler()
│   ├── authn.ts                  # HS256 JWT + stateful session validation + rotation/theft detection
│   ├── auth.ts                   # /api/auth routes (register, verify, login, refresh, account delete)
│   ├── membership.ts             # Workspace RBAC (`canReadOwner`, `canWriteRow`, `detachMember`)
│   ├── workspace.ts              # /api/workspace routes (profiles, invites, atomic join, unlink)
│   ├── me.ts                     # `buildMe()` identity & workspace summary hydration
│   ├── data.ts                   # /api/data CRUD (health, care products/bottles, routines, wardrobe, fits)
│   ├── cycle.ts                  # /api/data/cycle (periods, daily logs, privacy, partner care alerts)
│   ├── sync.ts                   # /api/sync/poll & /api/sync/all + throttled product expiry scan
│   ├── notifications.ts          # /api/notifications (outfit suggestions, inbox, archive, chat threads)
│   ├── media.ts                  # /api/media upload, magic-byte validation, HMAC signed `/img` stream
│   ├── storage.ts                # AWS S3 SDK wrapper for private Neon Object Storage
│   ├── googleDrive.ts            # Google Drive OAuth2, AES-256-GCM encryption, folder/file API
│   ├── mediaDriveSync.ts         # Structured Skincare/Fits Drive sync, duplicate cleanup, Drive migration
│   ├── dates.ts                  # /api/dates router (memories, uploads, edits, upcoming, ideas, requests)
│   ├── dateReminders.ts          # 2d/1d 9:30 PM IST, same-day & checklist item reminder dispatcher
│   ├── outfitReminders.ts        # Due "remind me again" outfit suggestion claimer & dispatcher
│   ├── push.ts & pushDelivery.ts # /api/push endpoints & `web-push` VAPID delivery with category prefs
│   ├── reminders.ts              # Timezone clock math (`localClock`, `dueDate`) & cron sweep orchestrator
│   ├── email.ts                  # Resend HTTP API / Gmail SMTP / test outbox email delivery
│   ├── messageTemplates.ts       # Gender-aware outfit suggestion templates seeded into DB
│   ├── serialize.ts              # DB row → API JSON mappers
│   ├── cron.ts                   # /api/cron/reminders secured with `CRON_SECRET`
│   └── admin.ts                  # /api/admin/health (`SELECT 1`; intentionally no destructive HTTP routes)
├── shared/                       # 11 pure TypeScript modules shared by client & server
│   ├── careProduct.ts            # Bottle size parsing/stepping & category normalization
│   ├── careRoutines.ts           # Day/night schedule defaults, weekday overrides, snooze merging
│   ├── categories.ts             # Usage-sorted category ordering
│   ├── colour.ts                 # CIE Lab perceptual colour matching & palette presets
│   ├── cycle.ts                  # Predictive cycle math, MAD-trimmed averages, phase & calendar classifier
│   ├── dates.ts                  # Shared Dates DTOs, vibe tags, `.ics` builder, milestone counter
│   ├── filters.ts                # Care product & outfit filter predicates
│   ├── healthTimeline.ts         # Date strip generator & bedtime/wake sleep window math
│   ├── inventory.ts              # Authoritative bottle lifecycle state machine (`applyAction`)
│   ├── sorting.ts                # Metadata sorters & subset-preserving reorder helpers
│   └── version.ts                # Sequential release version helper
├── src/                          # React 19 + TypeScript frontend
│   ├── main.tsx & App.tsx        # Boot, SW registration, router-less shell, tab preservation
│   ├── types.ts & index.css      # Client models, formatters, Tailwind v4 tokens
│   ├── state/                    # `useWorkspace.ts`, `useDates.ts`, `healthSyncQueue.ts`, `datesUploadQueue.tsx`
│   ├── services/                 # `apiClient.ts`, `push.ts`, `pwaInstall.ts`, `pwaResume.ts`
│   ├── design/                   # `backStack.ts`, `motion.ts`, `accent.ts`, `font.ts`, `hooks.ts`
│   ├── utils/                    # `cropMath.ts`, `imageCropper.ts`, `bgTaskNotification.ts`, `lazyWithRetry.ts`, etc.
│   ├── content/                  # `policies.ts` (privacy/terms) & `releases.ts` (changelog)
│   └── components/               # UI features grouped by domain:
│       ├── dates/                # Memories Bento, Masonry, Lightbox, PhotoEditorSheet, Upcoming, Ideas
│       ├── health/               # PeriodTrackerCard, CycleFullScreenModal, CycleWheel, TrendBars
│       ├── skin/                 # CareChecklistSheet, SwipeableRoutineRow, ProductDetailSheet, UnitSheets
│       ├── wardrobe/             # ClothingFormSheet, FitCardCarousel, ImageColorPicker, colours
│       ├── forms/                # Photo uploaders, PhotoAdjustSheet, TimePicker
│       ├── landing/              # WebGL2 Aurora, Hero, DuoOrbit, 4 Scroll Chapters, SyncSection
│       ├── shared/               # ScreenHeader, TodayRow, ItemCard, SeamlessCarousel, useGridReorder
│       └── ui/                   # HoldToConfirmButton, FoldSend, KeyReveal, PasswordInput, TimeWheel, SwipeRow, Sheet, GlideSelect
├── scripts/                      # `migrate.ts`, `dev-local.ts`, `e2e-neon.ts`, `reset-database.ts`, `release.ts`, `skin-ui-check.ts`, `storage-check.ts`
└── tests/                        # 35 `.test.ts` test files + `helpers.ts` & `png.ts`
```

---

## 5. Authentication & Authorization

DuoSync uses a **Split-Token Architecture** combining a stateless-style short-lived JWT in **React memory** with a stateful **refresh token session table** in PostgreSQL.

### 1. Registration & Email Verification (`server/auth.ts`)
- `POST /api/auth/register` validates email, password strength (`12–128` chars, not all one repeated character, cannot contain email local-part if length ≥ 4), and rate-limits by IP (`10/hr`).
- Hashes the password with Node's built-in **`crypto.scrypt`** (`N: 16384`, `r: 8`, `p: 1`, 16-byte random salt, 64-byte key → `scrypt$16384$8$1$<salt>$<hash>`).
- Inserts user + blank `user_profiles` row. If email verification is enabled (`emailVerificationRequired()` in `server/config.ts`, true when `APP_URL` is configured or not `VERCEL_ENV`), generates a 32-byte random token, stores only `sha256('verify_email:' + token)` in `email_tokens` (24h TTL), and sends the verification email without issuing any session (`202 Accepted`).
- `POST /api/auth/verify-email` verifies the hashed token inside `tx()`, marks `email_tokens.used_at`, sets `users.email_verified_at = now()`, and only executes once (single-use).

### 2. Login & Anti-Enumeration (`server/auth.ts`, `server/security.ts`)
- `POST /api/auth/login` rate-limits both by IP (`30/15m`) and normalized email (`8/15m`).
- If the email doesn't exist, `fakeVerify()` still runs an `scrypt` verification against a static dummy hash so response timing is indistinguishable from an existing account.
- Rejects unverified users (`403 email_not_verified`).
- Creates a row in `sessions` (`createSession()` in `server/authn.ts`), sets the `duosync_rt` cookie, and returns `{ accessToken, me }`.

### 3. Access Tokens & Stateful Validation (`server/authn.ts`)
- **Access Token**: Signed with `jsonwebtoken` (`HS256`, `issuer: 'duosync'`, `sub: userId`, `{ sid: sessionId }`, **15-minute expiry**). Stored **only in JS closure memory** inside `src/services/apiClient.ts` — never written to `localStorage` or `sessionStorage`.
- **Middleware (`requireAuth`)**: Every protected route verifies the JWT signature **and** joins `sessions` + `users` in PostgreSQL to verify:
  - `s.revoked_at IS NULL` and `s.expires_at > now()` (so "Log out everywhere", password resets, and session revocations take effect **immediately**, not 15 minutes later).
  - `u.email_verified_at IS NOT NULL`.

### 4. Rotating Refresh Tokens & Theft Detection (`server/authn.ts`, `src/services/apiClient.ts`)
- **Refresh Cookie (`duosync_rt`)**: Format `<sessionId>.<32-byte base64url secret>`. Only `sha256(secret)` is saved in `sessions.refresh_hash`. Cookie flags: `HttpOnly; SameSite=Strict; Path=/api; Max-Age=2592000` (30 days), plus `Secure` in production.
- **CSRF Protection on Cookie Endpoints**: `/api/auth/refresh` and `/api/auth/logout` require the custom header `X-DuoSync-Client: web` (`requireClientHeader`), forcing CORS preflight checks if called cross-site alongside `SameSite=Strict`.
- **Rotation (`rotateRefreshToken`)** inside `tx()` with `SELECT ... FOR UPDATE`:
  1. **Normal live token**: Marks current session `revoked_reason = 'rotated'`, creates a new session in the **same `family_id`**, stores `replaced_by` pointing to the new session ID, and carries `reauth_at` forward.
  2. **Recent rotation (`ROTATION_GRACE_SECONDS = 10s`)**: Returns `409 refresh_retry` without destroying the session so concurrent requests settle cleanly.
  3. **Lost HTTP reply (`LOST_REPLY_WINDOW_SECONDS = 24h`)**: If the `replaced_by` child was **never used**, DuoSync treats it as a dropped response (e.g., mobile tunnel hiccup), supersedes the unused child, and issues a fresh session.
  4. **Token Replay / Theft Detection**: If an already-rotated token whose child *was* used (or a `'superseded'` token) is presented again, DuoSync revokes **every session in that `family_id`** (`revoked_reason = 'replay_detected'`), forcing both the attacker and legitimate device to sign back in!
- **Client Multi-Tab Coordination (`apiClient.ts`)**: `refreshSession()` uses `navigator.locks.request('duosync-session', ...)` so multiple open browser tabs queue refreshes one at a time instead of triggering false `409` or replay alarms.

### 5. Re-Authentication & Authorization / Partner Pairing (`server/membership.ts`, `server/workspace.ts`)
- **Re-authentication (`POST /api/auth/reauth`)**: Verifies current password and stamps `sessions.reauth_at = now()`. `DELETE /api/auth/account` checks `reauthAt` within `DELETE_REAUTH_WINDOW_SECONDS = 120s`, requires typed `'DELETE MY ACCOUNT'` plus exact display-name/email match.
- **Workspace Membership & Ownership (`server/membership.ts`)**:
  - `workspace_members` enforces one workspace per user (`UNIQUE (user_id)`) and **max 2 users per workspace** via a PostgreSQL `BEFORE INSERT` trigger (`enforce_workspace_capacity()`).
  - `canReadOwner(viewerId, ownerId, membership)`: Owner or active workspace partner can read (`Health`, `Cycle` if shared, `Wardrobe`).
  - `canWriteRow(viewerId, row, membership)`: Creator (`row.owner_user_id === viewerId`) OR (`row.shared === true` in the same workspace). Only the creator may flip the `shared` boolean.
- **Partner Invites & Unlinking (`server/workspace.ts`, `server/membership.ts`)**:
  - `POST /api/workspace/invitations` generates a 10-character base-31 code (`XXXXX-XXXXX`), stores `sha256('invite:' + code)` with a 48h TTL (`INVITE_TTL_SECONDS`).
  - `POST /api/workspace/join` atomically claims the invite (`WHERE used_at IS NULL AND revoked_at IS NULL AND expires_at > now()`), leaves any empty solo workspace, joins the inviter's workspace, and sends a `partner_joined` notification.
  - `POST /api/workspace/leave` runs `detachMember()`: converts shared products/wardrobe/outfits back to private (`shared = false, workspace_id = NULL`), promotes the remaining partner to `'owner'`, emits `partner_left` (or deletes the workspace if empty), and resets the leaver to `onboarding_step = 'workspace'`.

---

## 6. Database Schema & Relationships

DuoSync uses **36 PostgreSQL tables** (plus `schema_migrations` created by `scripts/migrate.ts`) across 24 SQL migrations (`neon/migrations/0001_v3_identity.sql` – `0024_next_updates.sql`) and a global `sync_version_seq` sequence.

```text
users (1) ──────────┬── (1) user_profiles
  │                 ├── (1) reminder_preferences
  │                 ├── (1) user_cycle_settings ── (N) user_cycle_periods / user_cycle_logs
  │                 ├── (N) sessions (family_id, replaced_by) & push_subscriptions
  │                 ├── (N) email_tokens & user_health_logs
  │                 └── (1) workspace_members (UNIQUE user_id, trigger max=2)
  │                             │
  ▼                             ▼ (N:1)
workspaces (1) ─────┬── (1) workspace_google_drive (encrypted_refresh_token, pending_migration)
                    ├── (N) workspace_invitations (code_hash)
                    ├── (N) care_products ── (N) care_product_units (1 'in_use' partial index)
                    │                     ├── (N) care_product_events
                    │                     └── (N) routine_completions / care_routine_snoozes
                    ├── (N) wardrobe_items & outfits
                    ├── (N) outfit_suggestions ── (N) outfit_suggestion_responses
                    ├── (N) chat_threads ── (N) chat_messages (reply_to_id self-FK)
                    ├── (N) notifications (dedupe_key, archived_at, deleted_at)
                    ├── (N) date_ideas ── (N) date_idea_requests
                    ├── (N) upcoming_dates ── (N) date_checklist_reminders
                    └── (N) date_memories ── (N) date_memory_photos ──► media_objects
```

### Complete Table Inventory (Grouped by Domain)

| Domain | Tables | Key Constraints, Indexes & Cascades |
|---|---|---|
| **Identity & Security** | `users`, `user_profiles`, `email_tokens`, `sessions`, `rate_limits` | `users_email_lower CHECK (email = lower(email))`; `sessions` cascades on `users(id)` delete; `sessions.family_id` + `replaced_by` support replay detection; `rate_limits(key PK)` enables serverless rate limiting. |
| **Workspace & Pairing** | `workspaces`, `workspace_members`, `workspace_invitations` | `workspace_members_one_workspace_per_user(user_id)`; `BEFORE INSERT` trigger `workspace_members_capacity` locks `workspaces` `FOR UPDATE` and raises `'workspace_full'` at ≥2 members; `workspaces.data_version` + `users.data_version` use `sync_version_seq`. |
| **Media Storage** | `media_objects` | `kind IN ('profile','wardrobe','outfit','skincare','date_thumb')`; `content_type IN ('image/jpeg','image/png','image/webp')`; `byte_size` `1..5MB`; `CHECK (object_key LIKE kind || '/' || owner_user_id::text || '/%')`; `media_objects_sha256_idx` for Drive deduplication. |
| **Health & Cycle** | `user_health_logs`, `user_cycle_settings`, `user_cycle_periods`, `user_cycle_logs` | `user_health_logs` `UNIQUE (user_id, date)`; `user_cycle_periods` `UNIQUE (user_id, start_date)`, `cycle_periods_valid_range`, and `cycle_periods_max_span` (`<= 19` offset = 20 days); `user_cycle_logs` `UNIQUE (user_id, date)`. |
| **Skincare / Care** | `care_products`, `care_product_units`, `care_product_events`, `routine_completions`, `care_routine_schedules`, `care_routine_snoozes` | `care_products_shared_needs_ws` ensures `shared => workspace_id IS NOT NULL`; **partial unique index** `care_units_one_in_use ON care_product_units(product_id) WHERE status = 'in_use'`; `routine_completions` `UNIQUE (user_id, product_id, date, slot)`; `care_routine_snoozes` `UNIQUE (user_id, product_id, slot, from_date)`. |
| **Wardrobe & Fits** | `wardrobe_items`, `outfits`, `notification_templates`, `outfit_suggestions`, `outfit_suggestion_responses` | `wardrobe_items.image_media_ids UUID[]`; `outfits.is_temporary` + partial index `outfits_owner_perm WHERE NOT is_temporary`; `suggestion_not_self CHECK (sender_id <> recipient_id)`; `outfit_responses_pending` partial index for cron/poll claim. |
| **Chat & Notifications** | `chat_threads`, `chat_messages`, `notifications`, `push_subscriptions`, `reminder_preferences` | `notifications` `UNIQUE (recipient_id, dedupe_key)` paired with soft-delete `deleted_at` and `archived_at`; `chat_messages.reply_to_id` self-FK (`ON DELETE SET NULL`); `push_subscriptions.session_family` links device push to login session lifetime. |
| **Shared Dates & Drive** | `workspace_google_drive`, `date_ideas`, `upcoming_dates`, `date_idea_requests`, `date_memories`, `date_memory_photos`, `date_checklist_reminders` | Circular FK handled cleanly (`date_memories.cover_photo_id REFERENCES date_memory_photos(id) ON DELETE SET NULL`); `date_checklist_reminders` `UNIQUE (upcoming_date_id, checklist_item_id)` + partial due index `WHERE notified_at IS NULL AND cancelled_at IS NULL`; JSONB `checklist`, `planned_outfits`, `custom_fields`, `pending_migration`. |

---

## 7. API Routes Reference

All 10 Express routers in `server/app.ts` are mounted at `/api/<name>` (and `/<name>` as fallback), plus `GET /api` (returns `{ service: 'duosync-api', version }`).

| Prefix | Auth Requirement | Key Endpoints |
|---|---|---|
| **`/api/auth`** (`server/auth.ts`) | Public (login/register/verify/forgot/reset) or `requireAuth` or Cookie+Header | `POST /register`, `POST /verify-email`, `POST /resend-verification`, `POST /login`, `POST /refresh`, `POST /logout`, `POST /logout-all`, `GET /sessions`, `DELETE /sessions/:id`, `GET /me`, `POST /forgot-password`, `POST /reset-password`, `POST /change-password`, `POST /reauth`, `DELETE /account` |
| **`/api/workspace`** (`server/workspace.ts`) | `requireAuth` (+ `requireMembership` for workspace ops) | `PUT /profile`, `PATCH /profile/goals`, `POST /create`, `PATCH /settings`, `POST /onboarding/complete`, `POST /invitations`, `POST /invitations/preview`, `POST /join`, `POST /leave` |
| **`/api/data`** (`server/data.ts`) | `requireAuth` + row ownership (`canReadRow`/`canWriteRow`) | `PUT /health-log`, `POST/PUT/DELETE /care-products/:id`, `POST /care-products/:id/archive\|restore\|units`, `POST /care-units/:unitId/open\|finish\|discard\|reopen`, `PATCH/DELETE /care-units/:unitId`, `GET /care-products/:id/events`, `PUT /routine-completion`, `GET/PUT/DELETE /care-snooze(s)`, `GET/PUT /care-routines`, `POST /care-routines/test-push`, `POST/PUT/DELETE /wardrobe-items`, `POST/PUT/DELETE /outfits`, `PUT /reorder` |
| **`/api/data/cycle`** (`server/cycle.ts`) | `requireAuth` (+ `gender === 'female'` for writes) | `GET /`, `PUT /settings`, `POST /periods`, `PATCH/DELETE /periods/:id`, `PUT /daily`, `PUT /partner-alerts`, `POST /care-checkin` |
| **`/api/sync`** (`server/sync.ts`) | `requireAuth` | `GET /poll` (version check + triggers due outfit reminders), `GET /all` (full workspace hydration + throttled expiry scan) |
| **`/api/notifications`** (`server/notifications.ts`) | `requireAuth` + `requireMembership` | `POST /outfit-suggestions/preview-message`, `POST /outfit-suggestions`, `POST /partner-fit-suggestions`, `GET /` (`?archived=1`), `POST /read-all`, `POST /:id/read\|archive\|unarchive`, `DELETE /:id`, `POST /outfit-suggestions/:id/respond\|react\|save`, `GET/PUT /chat-preferences`, `PUT /chat-presence`, `GET/POST /threads`, `GET/DELETE /threads/:id`, `POST /threads/:id/messages`, `DELETE /threads/:id/messages/:msgId`, `POST /care-reply` |
| **`/api/media`** (`server/media.ts`) | `GET /:id/img`: 2h HMAC signature; others: `requireAuth` | `GET /:id/img`, `POST /` (base64 upload), `GET /:id/url`, `GET /:id/file`, `DELETE /:id`, `PUT /avatar` |
| **`/api/dates`** (`server/dates.ts`) | `GET /drive/callback`: signed state + cookie; others: `requireAuth` + `requireMembership` | `GET /bundle`, `GET /drive/connect\|callback`, `POST /drive/organize-sync\|cleanup\|migrate/run\|migrate/cancel\|disconnect`, `POST/PATCH/DELETE /memories`, `POST /photos/upload-init\|upload-complete\|replace-init\|replace-complete`, `PATCH /memories/:id/cover\|photos/reorder\|outfit`, `PATCH/DELETE /photos/:photoId`, `GET /photos/:photoId/original`, `POST/PATCH/DELETE /upcoming`, `PUT/DELETE /upcoming/:id/checklist/:itemId/reminder`, `POST /upcoming/:id/request-fit\|to-memory`, `PUT /upcoming/:id/outfit`, `POST /chat/:entryType/:id`, `POST/PATCH/DELETE /ideas`, `POST /ideas/:id/request`, `POST /requests/:id/respond\|chat` |
| **`/api/push`** (`server/push.ts`) | `requireAuth` | `GET /config`, `GET/POST/DELETE /subscriptions`, `PUT /subscriptions/:id`, `POST /test`, `GET/PUT /preferences`, `POST /test-email` |
| **`/api/cron`** (`server/cron.ts`) | `Bearer ${CRON_SECRET}` (`timingSafeEqual`) | `GET /reminders` |
| **`/api/admin`** (`server/admin.ts`) | Public | `GET /health` (`SELECT 1`) |

### Sample Request & Response Payloads

#### 1. `POST /api/auth/login`
**Request:**
```json
{
  "email": "kavy@example.com",
  "password": "correct horse battery staple"
}
```
**Response (`200 OK`, plus `Set-Cookie: duosync_rt=...; HttpOnly; SameSite=Strict`):**
```json
{
  "accessToken": "eyJhbGciOiJIUzI1NiIs...",
  "me": {
    "user": { "id": "b7c2...", "email": "kavy@example.com", "emailVerified": true },
    "profile": { "displayName": "Kavy", "gender": "male", "stepsGoal": 8500, "sleepGoalMinutes": 480, "onboardingStep": "done" },
    "workspace": { "id": "9f11...", "coupleName": "Kavy & Sneha", "anniversaryDate": "2024-02-14", "version": 412 },
    "partner": { "id": "3e88...", "displayName": "Sneha", "gender": "female" },
    "unreadNotifications": 2
  }
}
```

#### 2. `PUT /api/data/health-log`
**Request:**
```json
{
  "date": "2026-12-29",
  "sleepMinutes": 455,
  "waterMl": 1750
}
```
**Response (`200 OK`):**
```json
{
  "log": {
    "id": "a12f...",
    "profileSlot": "self",
    "date": "2026-12-29",
    "weight": 68.4,
    "steps": 6200,
    "sleepMinutes": 455,
    "waterMl": 1750,
    "note": ""
  },
  "version": 413
}
```

#### 3. `POST /api/dates/photos/upload-init` → `upload-complete`
**`upload-init` Request:**
```json
{
  "memoryId": "7d90...",
  "fileName": "riverfront_chai.jpg",
  "mimeType": "image/jpeg",
  "byteSize": 2418900
}
```
**`upload-init` Response (`200 OK`):**
```json
{
  "uploadUrl": "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=..."
}
```

---

## 8. Core Features (End-to-End Implementation Flows)

### 1. Health Vitals & Sleep Clock Mode
- **UI**: `src/components/HealthDashboard.tsx` splits into 3 `snap-start` viewport sections: (1) Overview rings + 5-day scrollable strip (`buildHealthTimelineDates` in `shared/healthTimeline.ts`), (2) Weight + Steps, (3) Sleep + Water + `PeriodTrackerCard` + Daily Notes.
- **Bedtime / Wake-up Mode**: Toggling the sleep mode button (`duration` vs `bedtime`, persisted in `localStorage`) swaps `hr`/`min` + `±30m` inputs for two `DuoTimeField` controls (`Bed` & `Wake`) backed by `TimeWheelSheet`. `computeSleepWindowMinutes()` calculates overnight durations (adding `1440` minutes when wake < bed) and enqueues the log.
- **Data Flow**: Every tap immediately updates React UI, persists to `localStorage` via `createHealthSyncQueue` (`src/state/healthSyncQueue.ts`), debounces `160ms`, and sends `PUT /api/data/health-log` (`server/data.ts`), bumping `users.data_version`.

### 2. Period & Cycle Tracking
- **Domain Logic (`shared/cycle.ts`)**: Computes MAD-trimmed exponential cycle/period length averages, personal luteal phase estimates, ovulation signals, predicted dates, and symptom correlations across vitals (`computeCrossMetricPhaseContext`).
- **UI (`PeriodTrackerCard.tsx`, `CycleFullScreenModal.tsx`, `CycleWheel.tsx`)**:
  - Female accounts get one-tap Start/End Period, an interactive SVG `CycleWheel` supporting bidirectional hold-and-drag day scrubbing with haptic feedback, a monthly Calendar tab, an any-date Track check-in with "Copy Yesterday", and an Analysis tab.
  - Partner accounts see only what `user_cycle_settings.share_with_partner` and `share_symptoms_with_partner` allow, plus a **"Send Care"** composer (`POST /api/data/cycle/care-checkin`) using `FoldSend`.

### 3. Skincare, Haircare & Bodycare + Bottle Lifecycle
- **Bottle State Machine (`shared/inventory.ts`)**: Each `care_product` owns physical `care_product_units`. A PostgreSQL partial unique index (`care_units_one_in_use`) ensures at most one bottle per product is `'in_use'`. Opening a sealed bottle when another is `'in_use'` triggers an interactive swap prompt (`replaceCurrent: true`), finishing the last bottle with zero backups emits an `inventory_low` notification, and mistakes can be undone via `POST /api/data/care-units/:unitId/reopen`.
- **Daily/Nightly Swipe Checklist (`CareChecklistSheet.tsx`, `SwipeableRoutineRow.tsx`)**:
  - `resolveCareDayPlan()` in `shared/careRoutines.ts` merges product schedules with per-weekday `day_plans` overrides (`care_routine_schedules`).
  - Swiping **left** (`-88px` or velocity) calls `PUT /api/data/routine-completion` and animates `AnimatedCheck`; swiping **right** (`+88px`) renders a feathered blur reveal and calls `PUT /api/data/care-snooze`, moving the task into the collapsible bottom "Remind Tomorrow" tray for `target_date`.

### 4. Wardrobe, 2×2 Fits & Partner Suggestions
- **Closet & Color Extraction**: `ClothingFormSheet.tsx` uploads up to 8 images per piece to S3 (`/api/media`), optionally uses `ImageColorPicker.tsx` (proxied through `GET /api/media/:id/file` to avoid canvas CORS taint) to sample hex shades, and matches filters perceptually via **CIE Lab color distance** (`shared/colour.ts`).
- **2×2 Fit Collages & Suggestions**: `FitCardCarousel.tsx` renders either the outfit's `coverUrl` or a 2×2 collage of the first 4 pieces followed by individual piece slides inside `SeamlessCarousel`. Partners can create temporary looks (`POST /api/notifications/partner-fit-suggestions` with `is_temporary = true`) or suggest existing looks (`POST /api/notifications/outfit-suggestions`), and recipients can Love / Maybe Later / Not This One / Remind Me Later (`outfit_suggestion_responses`) or Save the temporary fit permanently.

### 5. Shared Dates, Google Drive, Masonry & Checklist Reminders
- **Couple Google Drive Architecture (`server/googleDrive.ts`, `server/dates.ts`, `server/mediaDriveSync.ts`)**:
  1. Couple connects a shared Google account via OAuth (`GET /api/dates/drive/connect` → Google consent → `GET /api/dates/drive/callback`). Refresh token is encrypted with **AES-256-GCM** and saved in `workspace_google_drive`.
  2. Uploading photos (`datesUploadQueue.tsx`) runs up to 50 files per queue wave: requests a Google resumable upload session URI (`upload-init`), browser uploads full-res bytes directly to Google Drive (`PUT`), creates a compact `<=640px` JPEG thumbnail locally, uploads that thumbnail to Neon S3 + `upload-complete` DB record, and fires `onBundleChange` **before** removing the item from the pending queue so photos never appear twice.
  3. Tapping any photo opens `MemoryLightbox.tsx` → `PhotoEditorSheet.tsx`, which applies crop (`ORIGINAL` + 7 presets: `4:3`, `3:4`, `16:9`, `9:16`, `1:1`, `2:3`, `3:2`), 90° rotation, and horizontal/vertical flip on `<canvas>` (`cropMath.ts`, `imageCropper.ts`), overwrites the **exact Drive `fileId`** (`replace-init`/`replace-complete`), increments `photo_version` to bust caches, and refreshes the S3 thumbnail.
  4. `POST /api/dates/drive/organize-sync` mirrors Skincare/Haircare/Bodycare and Fits images into `Skincare/<Partner>/...` and `Fits/<Partner>/...` folders with SHA-256 deduplication; `POST /api/dates/drive/cleanup` removes Drive duplicates/orphans; `POST /api/dates/drive/migrate/run` copies files in verified batches of 12 (`runDriveMigrationBatch`) to a new Google account before swapping over.
- **Upcoming Dates & IST Notifications (`UpcomingDatesView.tsx`, `server/dateReminders.ts`)**:
  - **Surprise Mode**: When `is_surprise = true`, `server/dates.ts` masks `title`, `venue`, `description`, `checklist`, and `custom_fields` for the non-creator until `planned_date <= today` in the viewer's timezone.
  - **Reminders**: `sendDueUpcomingDateReminders()` sends automatic notifications **2 days before** and **1 day before at 9:30 PM IST** (`Asia/Kolkata`), plus same-day/2h-before alerts and custom per-checklist-item reminders (`date_checklist_reminders`, supporting `'self'` or `'both'`).

### 6. Activity Inbox, Threaded Chat & Notification Settings
- `NotificationInbox.tsx` renders Activity items (`SwipeRow` left-swipe reveals **Archive** and continuing 20% further commits **Delete**), an Archive recovery view, inline Accept / Counter / Decline buttons for `date_request`, and **Chat Threads** (`2.8s` active poll, Telegram-style swipe-to-reply quote bars, long-press context menu, `visualViewport` keyboard pinning, and `PUT /api/notifications/chat-presence` to suppress duplicate pushes while viewing the active thread).
- `NotificationPersonalizationDropdown.tsx` inside `AccountModal.tsx` centralizes every push and email toggle (Device Push, Dates, Health Vitals, Cycle + Partner Cycle, Skincare Day/Night, Fits, Chat).

---

## 9. Frontend Architecture

### Routing & DOM Preservation (`src/App.tsx`)
- DuoSync intentionally avoids `react-router-dom`. `Root` checks `window.location.pathname` (`/privacy`, `/terms`) and query params (`?verify=`, `?reset=`, `?open=`, `?drive=`).
- Once signed in, `Shell` keeps previously visited tabs (`health`, `skin`, `wardrobe`, `dates`) mounted inside `<main>` using `hidden={activeSection !== ...}` (`visitedSections`) and saves per-tab `window.scrollY` in `sessionStorage` (`duosync_scroll_*`). Switching tabs feels instant and preserves scroll positions and unsaved filter states.

### State Management & Data Fetching
- **Server Sync (`src/state/useWorkspace.ts`)**: Holds the canonical `SyncSnapshot` (`version`, `me`, `healthLogs`, `careProducts`, `routineCompletions`, `careRoutineSchedules`, `wardrobeItems`, `outfits`, `cycleData`). Mutations call `patch()` optimistically, call `api.*`, and automatically trigger `guard()` rollback via `refresh()` if the server fails.
- **Lazy Dates Fetching (`src/state/useDates.ts`)**: Loads `/api/dates/bundle` only once the Dates tab is accessed, then refreshes on `snapshot.version` changes outside an 8s post-mutation quiet window (`SELF_APPLY_QUIET_MS`) to avoid race flicker.
- **Resilient Offline / Background Queues**:
  - `healthSyncQueue.ts`: Per-date debounce (`160ms`), monotonic sequence numbers (`globalSeq`), `localStorage` persistence (`duosync_health_pending_${userId}`), automatic replay on `online`.
  - `datesUploadQueue.tsx`: Persisted at `Shell` level above modals; uses `withBackgroundWorkLock` (`navigator.locks`) and `bgTaskNotification.ts` (updating a silent Service Worker notification while backgrounded).
- **Privacy on Sign-Out (`clearPrivateBrowserState` in `App.tsx`)**: Only safe UI preferences (`duosync_active_section`, `duosync_font_preference`, `duosync_sleep_*`) remain in `localStorage`; signing out or switching accounts wipes all user-scoped `localStorage` and `sessionStorage`.

### Native-Feeling Mobile UX & Custom UI Primitives
- **Hardware Back Stack (`src/design/backStack.ts`)**: `useBackLayer` syncs stacked modals/drawers to `window.history` entries (`{ duoLayer: depth }`) via `queueMicrotask` so Android Back / iOS swipe closes only the top sheet instead of exiting the PWA.
- **Smooth UI Library (`src/components/ui/`, `src/components/shared/`)**: Custom-built `Sheet`, `HoldToConfirmButton` (5s liquid fill), `FoldSend` (paper-plane fold + takeoff + retry), `PasswordInput` + `KeyReveal` (staggered blur digit reveal + 5s auto-hide), `TimeWheel` (3D inertial wheel), `SquishSwitch`, `GlideSelect` (with synthetic click swallow), `SwipeRow`, and `useGridReorder` (pointer drag-and-drop with `useLayoutEffect` swap origin compensation).

---

## 10. Backend Architecture

### Middleware Pipeline (`server/app.ts`)
1. `app.disable('x-powered-by')`, `app.set('trust proxy', 1)`.
2. Security response headers on every request (`nosniff`, `Referrer-Policy: no-referrer`, `no-store`, `X-Frame-Options: DENY`, `CORP: same-origin`, `Permissions-Policy`, HSTS in production).
3. Strict origin-allowlist CORS middleware (`ALLOWED_ORIGINS`).
4. Route-scoped body parsing: `6mb` JSON limit on `/api/media`, `256kb` default JSON limit elsewhere.
5. Router mounting under `/api/*` (and bare paths).
6. Global error handler mapping `HttpError` status/codes, `ZodError` → `400 validation_error`, `entity.too.large` → `413`, and PostgreSQL codes (`23505` → `409`, `23503`/`23514`/`22P02` → `400`) while hiding unexpected `500` details in production.

### Business Logic, Validation & Concurrency Patterns
- **Zod Input Validation (`server/security.ts`)**: `parse(schema, req.body)` strips/rejects malformed payloads at every boundary; helper schemas enforce strict `YYYY-MM-DD` date strings (`zDate` rejecting Feb 30 via calendar round-trip), UUIDs (`zUuid`), and safe lengths.
- **PostgreSQL-Backed Rate Limiting (`rateLimit` in `server/security.ts`)**: Uses atomic `INSERT ... ON CONFLICT DO UPDATE` with window reset so rate limits work accurately across stateless Vercel functions.
- **Transactions & Locking (`server/db.ts`)**:
  - `tx()` runs `BEGIN ... COMMIT` (and automatic `ROLLBACK` on error) over a dedicated `Pool` client for atomic multi-step flows: invite claim + workspace switch, bottle `in_use` swaps, refresh token rotation, and Drive batch migration checkpoints.
  - Uses **`SELECT ... FOR UPDATE`** on sessions/units/periods and **`pg_advisory_xact_lock`** for idempotent `requestId` retries (`POST /api/data/care-products`, `units`).
- **Scheduled Reminders & Housekeeping (`server/reminders.ts`)**: `runScheduledReminders()` sweeps vitals, outfit reminders, cycle predictions, weekday care routines, 2d/1d/checklist dates (using `UPDATE ... WHERE ... IS NULL RETURNING id` atomic claim guards against duplicate cron runs), and cleans expired `rate_limits`, `email_tokens`, and `sessions`.

---

## 11. Security Mechanisms & Potential Vulnerabilities

### Implemented Security Controls
1. **Password Storage**: `crypto.scrypt` (`N=16384`, 16-byte salt, 64-byte hash) + `timingSafeEqual` + `fakeVerify()` against user-enumeration timing leaks.
2. **XSS-Resilient Token Storage**: `accessToken` stays strictly in JS memory; refresh token lives in an `HttpOnly; SameSite=Strict; Secure` cookie, unreadable by JavaScript.
3. **Refresh Token Theft Detection**: Session families + `replaced_by` distinguish dropped network replies from stolen tokens and revoke the entire session family on replay.
4. **CSRF Defense**: `SameSite=Strict` refresh cookie + required `X-DuoSync-Client: web` header + strict `ALLOWED_ORIGINS` allowlist (no wildcard CORS).
5. **Parameterized SQL Everywhere (`server/db.ts`)**: Tagged-template compiler turns `${val}` interpolations into `$1, $2` parameters.
6. **Encryption at Rest for Drive OAuth**: Google Drive refresh tokens encrypted with **AES-256-GCM** (random 12-byte IV + auth tag) via `DATES_DRIVE_TOKEN_KEY` or HKDF-SHA256; OAuth `state` signed with HMAC-SHA256 + `HttpOnly` nonce cookie.
7. **Media Validation & Signed Streaming**: Magic-byte sniffing (`sniffImageType` for JPEG/PNG/WebP), strict S3 `object_key` owner check constraint, private S3 bucket, and 2h HMAC-signed `/api/media/:id/img` URLs (`timingSafeEqual`).
8. **SSRF Protection on Web Push (`server/push.ts`)**: Push endpoints must use HTTPS without credentials/custom ports and match 5 explicit browser push hosts (`PUSH_HOSTS`).
9. **HTML/CSV Injection Protections**: All email HTML interpolations pass through `esc()` (`server/email.ts`); Service Worker notification clicks pass through strict `safePath()` allowlist regexes (`public/sw.js`); client CSV export escapes leading `= + - @ \t \r` characters (`csvCell` in `AccountModal.tsx`).
10. **Strict Headers & CSP**: No `X-Powered-By`, `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `object-src 'none'`, `X-Content-Type-Options: nosniff`.

### Observed Engineering Gaps, Limitations & Potential Risks (Directly Verified in Code)
Being candid about real trade-offs and bugs you spotted in your own codebase is a huge green flag in interviews:

1. **Vercel Cron Config & Hobby Tier Mismatch (`vercel.json`)**:
   - `vercel.json` specifies `"schedules": { "daily-reminders": { "schedule": "*/15 * * * *", ... } }`. Vercel's documented schema expects `"crons": [...]` (an array), and every-15-minute crons require a Pro plan (Hobby allows at most once daily). Unless paired with an external cron hitting `GET /api/cron/reminders` with `CRON_SECRET`, sub-daily reminders won't trigger automatically on Vercel Hobby.
2. **JSON Body Limit Mismatch for Large Date Thumbnails (`server/app.ts` vs `server/dates.ts`)**:
   - `server/app.ts` mounts `largeJson` (`6mb`) only on `/api/media`, keeping `256kb` on `/api/dates`. However, `/api/dates/photos/upload-complete` and `/replace-complete` accept `thumbnailData` up to `1_000_000` chars (~1MB), which will hit `413 entity.too.large` if a thumbnail exceeds 256KB.
3. **Re-Auth Expiry Discrepancy (`server/config.ts` vs `server/auth.ts`)**:
   - `POST /api/auth/reauth` tells the client `validForSeconds: 600` (10 min), while `DELETE /api/auth/account` enforces `120` seconds (2 min).
4. **Process-Local State Across Serverless Instances**:
   - While `rateLimit` is DB-backed, `accessTokenCache` and `workspaceDriveLocks` (`server/googleDrive.ts`), `lastExpiryScan` (`server/sync.ts`), and `archiveColumnReady` (`server/notifications.ts`) live in Node memory, so concurrent cold serverless instances don't share those locks or caches.
5. **Signed Media URL Grace After Partner Unlink (`server/media.ts`)**:
   - `GET /api/media/:id/img` validates the 2-hour HMAC signature without hitting workspace membership per image load (to allow 1-hour browser `Cache-Control`). Consequently, a partner who cached a signed URL before unlinking retains read access until `exp` expires (max 2 hours).
6. **CSP `'unsafe-inline'` & Missing `helmet` (`vercel.json`, `package.json`)**:
   - Security headers are written manually rather than via `helmet`, and `vercel.json` CSP still permits `'unsafe-inline'` for `script-src` and `style-src`.
7. **Minor Tooling/Script Bugs Observed**:
   - `scripts/e2e-neon.ts` calls `DELETE /api/auth/account` without the `confirmName` field required by `server/auth.ts`.
   - `server/notifications.ts` / `server/me.ts` run a fallback `ALTER TABLE notifications ADD COLUMN IF NOT EXISTS archived_at` at runtime if migration `0023` hasn't applied, requiring DDL permission if un-migrated.
   - `scripts/migrate.ts` interpolates sanitized filename `${safeName}` into `execScript` instead of using a parameterized query.

---

## 12. Deployment & Environment Setup

### Hosting Architecture (`vercel.json`)
- **Platform**: Vercel (`"framework": "vite"`, `"outputDirectory": "dist"`, `"regions": ["sin1"]` — Singapore, close to India/IST users and Neon Asia-Pacific).
- **Build Command**: Runs `npm run db:migrate` automatically during `VERCEL_ENV=production` builds before `npm run build` (`vite build`).
- **Cache Headers**: `/`, `/index.html`, and `/sw.js` force `must-revalidate` so PWA updates propagate promptly while `/assets/*` hashes cache safely.

### Environment Variables (`.env.example`)

| Category | Variables | Purpose |
|---|---|---|
| **Database** | `DATABASE_URL` | Neon PostgreSQL pooled connection string (SSL). |
| **Security & App URL** | `JWT_SECRET`, `APP_URL`, `ALLOWED_ORIGINS`, `ALLOW_INSECURE_LOCAL_EMAIL` | Signing secrets (`>=32` chars), verification link origin, CORS allowlist, local email dev toggle. |
| **Neon Object Storage (S3)** | `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`, `MEDIA_BUCKET` | Private S3 bucket for avatars, skincare, wardrobe, and date thumbnails. |
| **Email** | `RESEND_API_KEY` or `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` | Verification, password reset, and reminder emails. |
| **Web Push & Cron** | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `CRON_SECRET` | Web Push VAPID keys + bearer secret for `/api/cron/reminders`. |
| **Google Drive (Dates)** | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `DATES_DRIVE_TOKEN_KEY` | Couple OAuth Drive photo backup & AES-GCM refresh token encryption key. |

### Local Development & Testing
- **Zero-Cloud Local Mode (`npm run dev:local`)**: Spins up `scripts/dev-local.ts` using **`@electric-sql/pglite`** (full PostgreSQL compiled to WebAssembly in memory), in-memory S3 mock, email outbox capture (`:3102/outbox`), and push capture (`:3102/pushes`).
- **Automated Test Suite (`npm test`)**: Runs `tsx --test "tests/**/*.test.ts"` across **35 test files** covering auth, refresh rotation, RBAC, bottle lifecycle, cycle predictions, health sync queue, dates/reminders, crop math, service worker rules, and security boundaries.

---

## 13. Engineering Challenges & Solutions

1. **Rapid Metric Taps vs. 4-Second Sync Polling (`healthSyncQueue.ts`)**:
   - *Challenge*: Clicking `+250ml` water 4 times quickly while `/api/sync/poll` triggers `/api/sync/all` every 4s could overwrite newer UI values with stale server snapshots.
   - *Solution*: `createHealthSyncQueue` assigns monotonic `globalSeq` IDs per date/field, debounces `160ms`, serializes `inFlight` requests, backs up dirty edits to `localStorage`, ignores stale server fields when `newer.seq > sent.seq`, and overlays unacknowledged pending fields onto every `/api/sync/all` refresh.
2. **Multi-Tab Refresh Token Races (`apiClient.ts` + `authn.ts`)**:
   - *Challenge*: With rotating refresh tokens, two tabs refreshing concurrently with the same `duosync_rt` cookie would look like token theft.
   - *Solution*: Client uses `navigator.locks.request('duosync-session', ...)` to serialize refreshes across tabs, while the server grants a `10s` `ROTATION_GRACE_SECONDS` (`409` retry) and distinguishes an unused `replaced_by` (`LOST_REPLY_WINDOW_SECONDS = 24h`) from true replay.
3. **Zero-Downtime Google Drive Account Migration (`mediaDriveSync.ts`, `AccountModal.tsx`)**:
   - *Challenge*: Switching a couple's shared Gmail account cannot simply overwrite credentials without breaking hundreds of existing photo IDs across Memories, Skincare, and Fits, and Vercel requests have short timeouts.
   - *Solution*: Staged `pending_migration` JSONB checkpoint in `workspace_google_drive`. The frontend invokes `POST /api/dates/drive/migrate/run` (`batchSize: 12`) in a loop under a Web Lock (`withBackgroundWorkLock`), copying files server-side to the target Drive, updating DB IDs only after verification, and preserving the old account intact until 100% complete.
4. **Preventing Flicker & Pointer Loss in Masonry Drag-Reorder (`MemoryDetailSheet.tsx`, `useGridReorder.ts`)**:
   - *Challenge*: Changing CSS flex/grid DOM order unmounts images (flickering `DrivePhotoImg`) and causes pointer-capture loss mid-drag.
   - *Solution*: `MemoryDetailSheet` keeps `stableDomPhotos` in deterministic ID order in the DOM and animates absolute `(left, top)` coordinates with CSS transitions, while `useGridReorder` binds listeners to `window` and adjusts `originX/Y` inside `useLayoutEffect` when cards swap.
5. **Android WebAPK Black Framebuffer on App Switch (`pwaResume.ts`, `sw.js`, `lazyWithRetry.ts`)**:
   - *Challenge*: On `#000000` Android standalone PWAs, switching away and back can discard the GPU surface, and stale SW cached HTML returned for hashed JS chunks crashes lazy imports.
   - *Solution*: `initPwaResume` cycles `html.style.backgroundColor` `#010101 -> ''` across two `requestAnimationFrame` frames on resume; `sw.js` rejects `text/html` responses for `/assets/*`; and `lazyWithRetry` catches chunk load failures with one retry (`250ms`) and cooldown-guarded reload (`15s`).
6. **Uploading 50 High-Res Photos Without Blowing Vercel Limits (`dates.ts`, `datesUploadQueue.tsx`)**:
   - *Challenge*: Vercel serverless functions limit request payloads (~4.5MB platform / 256KB Express default) and execution time.
   - *Solution*: Backend mints Google Drive resumable upload URIs (`upload-init`); the React background queue streams raw image files straight from the browser to Google Drive with live XHR progress, generates a tiny `<=640px` local canvas thumbnail, and keeps a floating indicator (`FloatingUploadIndicator.tsx`) + SW notification running across navigation.
7. **Sort Dropdown Synthetic Click-Through (`GlideSelect.tsx`, `MemoryDetailSheet.tsx`)**:
   - *Challenge*: Selecting a sort option on `pointerup` triggered a delayed mobile browser `click` ~300ms later on the photo card underneath, accidentally opening `MemoryLightbox`.
   - *Solution*: `GlideSelect.pick()` installs a temporary `360ms` capture-phase click interceptor, backed by a `320ms` timestamp guard in `MemoryDetailSheet`.
8. **Hardware Back Button & Swipe Conflicts (`backStack.ts`, `FullScreenDateModal.tsx`, `NotificationInbox.tsx`)**:
   - *Challenge*: Pressing Android Back exits a PWA if modals don't push history state; swipe-back conflicts with horizontal carousels and swipe-to-reply chat bubbles.
   - *Solution*: `useBackLayer` manages an internal `duoLayer` stack on `window.history` asynchronously via `queueMicrotask`, and `FullScreenDateModal` excludes carousels/inputs (`SWIPE_CONFLICT_SELECTOR`) unless the swipe starts within `28px` of the left screen edge.

---

## 14. 25 Technical Interview Questions & Model Answers

### Architecture & Tech Stack
1. **Why did you use PostgreSQL instead of MongoDB (standard MERN) for DuoSync?**  
   *Answer*: DuoSync handles multi-entity financial/inventory/relational invariants—like enforcing max 2 users per workspace via a `BEFORE INSERT` trigger (`enforce_workspace_capacity()`), permitting only 1 `'in_use'` skincare bottle via a partial unique index (`care_units_one_in_use`), and running `SELECT ... FOR UPDATE` transactions during invite claims and token rotation. PostgreSQL guarantees ACID integrity and DB-level constraints that avoid race conditions at the application layer.
2. **Why write raw parameterized SQL (`sql` tagged templates) instead of Prisma or Drizzle ORM?**  
   *Answer*: `server/db.ts` implements a tiny tagged-template compiler (`compile()`) using `@neondatabase/serverless`. It avoids cold-start ORM overhead in Vercel serverless functions while giving exact control over Postgres features like `FOR UPDATE` row locks, `pg_advisory_xact_lock`, partial indexes, `UUID[]` arrays, and `JSONB` queries—with zero string-concatenation SQL injection risk.
3. **How does DuoSync deploy on Vercel without hitting serverless WebSocket limits for live sync?**  
   *Answer*: Instead of persistent WebSockets, `useWorkspace.ts` polls a lightweight `GET /api/sync/poll` endpoint every 4 seconds (only when the tab is visible). Both `users.data_version` and `workspaces.data_version` draw from a shared `sync_version_seq` sequence (`server/membership.ts`). When the single integer matches, no payload is fetched; when it bumps, `/api/sync/all` (or `/api/dates/bundle`) hydrates updates.
4. **Why didn't you use React Router or Redux on the frontend?**  
   *Answer*: DuoSync has 4 persistent studio tabs (`health`, `skin`, `wardrobe`, `dates`) plus stacked bottom sheets/modals. Using React state + `hidden` DOM preservation (`App.tsx`) keeps each tab's scroll offset and state warm without unmount/remount jitter, while custom hooks (`useWorkspace`, `useDates`) and `backStack.ts` map overlays cleanly onto browser `history.state` for mobile hardware Back support.

### Authentication & Security
5. **Where do you store JWTs and refresh tokens, and why?**  
   *Answer*: The short-lived access token (`15m`, `HS256`) stays **strictly in closure memory** inside `src/services/apiClient.ts` so XSS scripts cannot read it from `localStorage`. The 30-day refresh token is stored in an `HttpOnly; SameSite=Strict; Secure` cookie (`duosync_rt`) scoped to `/api`, paired with an `X-DuoSync-Client: web` header requirement to block CSRF.
6. **How does DuoSync handle refresh token rotation if an attacker steals a refresh cookie or two tabs refresh at once?**  
   *Answer*: On the client, `refreshSession()` uses `navigator.locks.request('duosync-session', ...)` (`oneTabAtATime`) so tabs refresh sequentially. On the server (`server/authn.ts`), `rotateRefreshToken` locks the `sessions` row `FOR UPDATE`: if rotated within 10s (`ROTATION_GRACE_SECONDS`), it returns `409` retry; if an unused `replaced_by` child indicates a dropped network reply (`24h` window), it recovers gracefully; otherwise reusing an already-rotated token triggers **family-wide revocation** (`revoked_reason = 'replay_detected'`), logging out all sessions in that `family_id`.
7. **Why do you query PostgreSQL inside `requireAuth` instead of trusting a valid JWT signature blindly?**  
   *Answer*: Stateless JWTs cannot be revoked before expiry. By joining `sessions` and `users` on every authenticated request (`server/authn.ts`), actions like "Log out everywhere", password changes, session revocation, or unverified-email enforcement take effect immediately.
8. **How do you prevent timing-based user enumeration on login?**  
   *Answer*: When a user's email isn't found (`server/auth.ts`), `fakeVerify()` (`server/security.ts`) still runs `crypto.scrypt` verification against a constant dummy hash (`N=16384`) before returning a generic invalid-credentials error.
9. **How are Google Drive OAuth tokens protected in the database?**  
   *Answer*: `server/googleDrive.ts` encrypts the couple's Google refresh token using **AES-256-GCM** with a random 12-byte IV (`v1:<iv>:<tag>:<ciphertext>`) keyed by `DATES_DRIVE_TOKEN_KEY` (or HKDF-SHA256 derived from `JWT_SECRET`). OAuth state is also HMAC-SHA256 signed and cross-checked against an `HttpOnly` `duosync_drive_nonce` cookie.
10. **What security improvements or gaps did you find when auditing your own codebase?**  
    *Answer*: Three concrete ones: (1) `vercel.json` uses `"schedules"` with a `*/15` cron instead of `"crons"`, which won't run every 15 minutes on Vercel Hobby; (2) `server/app.ts` caps non-`/api/media` JSON bodies at `256KB`, which can reject large base64 `thumbnailData` payloads on `/api/dates/photos/upload-complete` (`413`); and (3) `GET /api/media/:id/img` relies on a 2-hour HMAC signature without re-checking membership per request so images stay browser-cacheable, leaving a max 2-hour window after partner unlink.

### Database & Backend Engineering
11. **How do you guarantee two people can't both squeeze into a full 2-person couple workspace at the exact same millisecond?**  
    *Answer*: Even with concurrent `/api/workspace/join` requests, migration `0001_v3_identity.sql` defines a `BEFORE INSERT` PostgreSQL trigger `enforce_workspace_capacity()` that acquires a `FOR UPDATE` row lock on the target `workspaces` row and raises `'workspace_full'` if member count ≥ 2.
12. **How do you avoid duplicate cron notifications when running scheduled sweeps?**  
    *Answer*: Every reminder type claims its slot **atomically in SQL before sending**—for example, `UPDATE upcoming_dates SET two_days_before_notified_at = now() WHERE id = $1 AND two_days_before_notified_at IS NULL RETURNING id` (`server/dateReminders.ts`), or updating `last_vitals_sent_on` / `last_sent_on` (`server/reminders.ts`). Only the winner sends push/email, rolling back the timestamp on transient failure.
13. **Why does the `notifications` table use `deleted_at` and `archived_at` instead of `DELETE FROM notifications`?**  
    *Answer*: Automatic alerts (`inventory_low`, `product_expiring`) use `UNIQUE (recipient_id, dedupe_key)` (`server/sync.ts`). Hard-deleting a row would erase its `dedupe_key` and cause the next sync poll to regenerate the exact notification the user just dismissed.
14. **How do you make product/unit creation idempotent against double-clicks or mobile retries?**  
    *Answer*: `POST /api/data/care-products` and `/units` accept an optional client `requestId`, hash `(userId, requestId)` into two 32-bit integers for `pg_advisory_xact_lock`, and record `requestId` inside `care_product_events.detail` so retries return `409` or safely avoid duplicating bottles.
15. **How do you prevent browser/serverless image bottlenecks while keeping Neon S3 buckets private?**  
    *Answer*: Uploading validates raw **magic bytes** (`sniffImageType` in `server/storage.ts`) so spoofed `.jpg` extensions can't upload HTML/SVG. Reading uses same-origin `GET /api/media/:id/img?exp=...&sig=...` signed with HMAC-SHA256 (`MEDIA_URL_TTL_SECONDS = 2h`, aligned to the hour for `Cache-Control: immutable` browser caching) with automatic fallback streaming from Google Drive if missing from S3.

### Frontend, State & PWA Engineering
16. **How did you solve rapid tap race conditions in the Health dashboard (e.g., tapping `+250ml` water repeatedly)?**  
    *Answer*: `src/state/healthSyncQueue.ts` tracks per-date pending and in-flight fields with monotonically increasing `globalSeq` counters, debounces HTTP calls by `160ms`, saves pending state to `localStorage` for offline resilience, and uses `overlayPending()` so incoming 4s `/api/sync/all` polls never overwrite unacknowledged local taps.
17. **How does DuoSync upload 50 full-resolution photos to Google Drive without timing out Express or blocking UI?**  
    *Answer*: `DatesUploadProvider` (`datesUploadQueue.tsx`) wraps serialized uploads in a Web Lock (`navigator.locks`), requests a Google resumable upload URL from `/api/dates/photos/upload-init`, streams bytes straight from the browser to Google Drive via XHR with progress callbacks, updates a silent Service Worker progress notification if backgrounded, and swaps the item seamlessly once `upload-complete` returns the updated bundle.
18. **Why did a gallery flicker and drop pointers during drag-and-drop reordering in a Pinterest masonry grid, and how did you fix it?**  
    *Answer*: Reordering React keys inside a multi-column grid unmounts and reloads `<img>` tags, breaking pointer capture. `MemoryDetailSheet.tsx` keeps `stableDomPhotos` in fixed ID order in the DOM while transitioning absolute `(left, top)` CSS coordinates, and `useGridReorder.ts` listens on `window` and adjusts pointer drag origin offsets inside `useLayoutEffect` when positions swap.
19. **How do you support the mobile hardware Back button across nested modals in a single-page PWA?**  
    *Answer*: `src/design/backStack.ts` assigns each open modal (`useBackLayer`) a depth layer synced via `queueMicrotask` to `window.history.pushState({ duoLayer: depth })`. On `popstate`, only the top dismissible layer closes; if two modals swap in one render tick, batching preserves the history stack without spurious pops.
20. **How did you fix the Android WebAPK black screen bug on app switch and stale Vite lazy-chunk crashes?**  
    *Answer*: `pwaResume.ts` toggles `html.style.backgroundColor` from `'#010101'` back to `''` over two `requestAnimationFrame` cycles when `visibilitychange`/`resume`/`pageshow` fires, forcing Chromium to commit a fresh GPU frame. Meanwhile `public/sw.js` refuses to cache `text/html` fallbacks for `/assets/*` JS chunks, and `lazyWithRetry.ts` retries failed dynamic imports once before issuing a single cooldown-protected reload.

### Feature-Specific & Algorithmic Questions
21. **How does DuoSync calculate cycle predictions without overfitting to one unusually short/long cycle?**  
    *Answer*: `shared/cycle.ts` filters completed cycle lengths using **Median Absolute Deviation (MAD)** outlier trimming, blends a weighted moving average toward recent cycles, estimates personal luteal length (when ovulation/LH signals exist) or defaults to 14 days, and enforces hard bounds (`21–45` cycle days, `2–20` period days).
22. **How does the Sleep Bedtime/Wake-up calculator handle sleeping past midnight (e.g., 11:30 PM to 7:15 AM)?**  
    *Answer*: `computeSleepWindowMinutes()` in `shared/healthTimeline.ts` converts both `HH:MM` strings into minutes-since-midnight; if `wakeMinutes < bedMinutes` (or equal when non-zero), it adds `1440` (24 hours), returning `465` minutes (7h 45m).
23. **How does Surprise Mode protect a surprise upcoming date from leaking to the partner?**  
    *Answer*: Surprise filtering happens **server-side** in `server/dates.ts` (`GET /bundle`) and `server/dateReminders.ts`: if `is_surprise` is true, `viewerId !== created_by`, and `planned_date > today` (in the viewer's local `timezone` header), the backend redacts `title` (`"Mystery Surprise Date"`), `venue`, `description`, `checklist`, `customFields`, and outfits before sending JSON or push text.
24. **How does DuoSync's Color Filter match `"Navy Blue"` clothes to `"Blue"` or `"Midnight"` shades?**  
    *Answer*: `shared/colour.ts` converts RGB hex values into **CIE $L^*a^*b^*$** perceptual color space (`rgbToLab`) and computes Euclidean $\Delta E$ color distance (`colourDistanceLab`), allowing both preset names and user-sampled custom hex colors (`ImageColorPicker.tsx`) to match accurately.
25. **How does Google Drive duplicate cleanup avoid deleting two genuinely different photos?**  
    *Answer*: `cleanupWorkspaceDriveDuplicates()` (`server/mediaDriveSync.ts`) never deduplicates by filename alone—it compares **Google Drive `md5Checksum`** alongside app `content_sha256` hashes stored in `media_objects`, keeps any file actively referenced by `date_memory_photos`, `date_ideas`, or `media_objects`, merges duplicate app folders, and respects the user's choice between **Trash** and **Permanent Delete**.
