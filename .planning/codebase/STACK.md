# Technology Stack

**Analysis Date:** 2026-12-12

## Languages

**Primary:**
- TypeScript `^5.7.3` — Frontend (`src/`), Express API (`server/`, `api/`), shared domain logic (`shared/`), scripts (`scripts/`), and tests (`tests/`), configured in `tsconfig.json` (`target: "ES2022"`, `module: "ESNext"`, `moduleResolution: "bundler"`, `jsx: "react-jsx"`, `noEmit: true`).

**Secondary:**
- SQL (PostgreSQL / Neon) — Schema definitions and incremental migrations in `neon/migrations/0001_v3_identity.sql` through `0010_wardrobe_item_photos.sql`.
- CSS (Tailwind CSS v4) — Styling entry point in `src/index.css` (`@import "tailwindcss"`, `@theme`, CSS custom properties for accent theming and iOS easing).
- JavaScript (ES Modules) — Browser Service Worker in `public/sw.js` and PWA manifest in `public/manifest.json`.

## Runtime

**Environment:**
- Node.js `v22.22.3` (ES Modules via `"type": "module"` in `package.json`; `@types/node` `^22.14.0`).
- Browser (Modern evergreen browsers + installable PWA with Service Worker `public/sw.js` and `public/manifest.json`).
- Vercel Serverless Functions — `api/index.ts` wraps the Express app from `server/app.ts`; `vercel.json` targets region `sin1`.

**Package Manager:**
- npm `10.9.8`
- Lockfile: `package-lock.json` present.

## Frameworks

**Core:**
- React `^19.0.1` + React DOM `^19.0.1` — Single-page application mounted in `src/main.tsx` (`src/App.tsx`).
- Express `^4.21.2` — REST API router composition in `server/app.ts`, mounted at both `/api/*` and `/*` and exported via `api/index.ts`.
- Tailwind CSS `^4.3.3` + `@tailwindcss/vite` `^4.3.3` — Utility-first styling with CSS `@theme` design tokens in `src/index.css`.

**Testing:**
- Node.js native test runner (`node:test` + `node:assert/strict`) executed via `tsx --test "tests/**/*.test.ts"` (`package.json` `test` script).
- `@electric-sql/pglite` `^0.6.1` — In-process PostgreSQL WASM engine used by `tests/helpers.ts` (`startServer()`) and `scripts/dev-local.ts` to run all real SQL migrations from `neon/migrations/` without external database dependencies.
- `puppeteer-core` `^25.18.1` — Headless browser layout/UI audit runner in `scripts/skin-ui-check.ts` across viewports `320`–`1440px`.

**Build/Dev:**
- Vite `^8.3.0` + `@vitejs/plugin-react` `^6.1.1` — Dev server on port `3000` (`vite.config.ts`), custom `apiDevMiddleware` SSR-loading `api/index.ts` for `/api/*` (or proxying via `DUOSYNC_API_PROXY`), and production Rollup chunk splitting (`vendor-react`, `vendor-motion`, `vendor-icons`).
- `tsx` `^4.21.0` — Direct TypeScript execution for tests (`npm test`), migrations (`npm run db:migrate`), local PGlite API server (`npm run dev:local`), and maintenance scripts (`scripts/*.ts`).
- `autoprefixer` `^10.4.21` — CSS vendor prefixing dev dependency.

## Key Dependencies

**Critical:**
- `@neondatabase/serverless` `^1.2.1` — Postgres client in `server/db.ts`: uses HTTP `neon()` for single autocommit `sql` template queries and `Pool` for interactive `tx()` transactions and multi-statement `execScript()` migrations.
- `zod` `^4.6.7` — Request payload validation across API handlers via `parse()` in `server/security.ts`.
- `jsonwebtoken` `^9.0.3` — HS256 15-minute access token signing/verification (`ACCESS_TOKEN_TTL_SECONDS = 900` in `server/config.ts`, `server/security.ts`).
- `motion` `^12.23.24` — UI animations and transitions (`src/design/motion.ts`, `src/App.tsx`, `src/components/landing/`).
- `lucide-react` `^0.546.0` — Iconography across dashboard and landing components.

**Infrastructure:**
- `@aws-sdk/client-s3` `^3.1179.0` + `@aws-sdk/s3-request-presigner` `^3.1179.0` — S3-compatible client in `server/storage.ts` (`forcePathStyle: true`) for Neon Object Storage private media buckets (`duosync-media`) and 2-hour hour-aligned presigned GET URLs.
- `nodemailer` `^10.6.3` — Gmail SMTP (`smtp.gmail.com:465`) transport in `server/email.ts` (alongside native `fetch` to Resend API `https://api.resend.com/emails`).
- `web-push` `^3.6.7` — VAPID Web Push delivery (`urgency: 'high'`, 12h TTL) in `server/pushDelivery.ts`.
- `dotenv` `^17.2.3` — Loads `.env.local` then `.env` in `server/config.ts` unless `DUOSYNC_NO_DOTENV` is set.

## Database Schema & Migrations

**Database Engine & Access Layer (`server/db.ts`):**
- PostgreSQL (Neon Serverless in production/staging; PGlite in tests and `scripts/dev-local.ts`).
- Connection resolved from `process.env.DATABASE_URL || process.env.NEON_DATABASE_URL`, or overridden in-process via `setTestDatabase()`.
- Migration runner `scripts/migrate.ts` tracks applied files in `schema_migrations`, rejects legacy pre-v3 `slot`-based `workspace_members` schemas, executes pending `.sql` files in `neon/migrations/` inside transactions via `execScript()`, and seeds `notification_templates` via `seedMessageTemplates()` (`server/messageTemplates.ts`).

**Migration History (`neon/migrations/`):**
1. `0001_v3_identity.sql` — v3 baseline schema:
   - Sequence: `sync_version_seq`.
   - Identity & Auth: `users`, `user_profiles` (explicit `gender`, goals, `onboarding_step`), `email_tokens` (`verify_email`, `reset_password`), `sessions` (`family_id`, `refresh_hash`, `reauth_at`), `rate_limits`.
   - Workspaces: `workspaces` (category arrays, `currency`, `data_version`), `workspace_members` (unique per user + `enforce_workspace_capacity()` trigger enforcing max 2 members), `workspace_invitations`.
   - Health: `user_health_logs` (`UNIQUE (user_id, date)`).
   - Care & Routines: `care_products` (`skincare` | `haircare` | `bodycare`), `care_product_units` (strict lifecycle `CHECK` constraints + unique partial index `care_units_one_in_use` allowing at most one `in_use` unit per product), `care_product_events`, `routine_completions`.
   - Wardrobe & Social: `wardrobe_items`, `outfits`, `notification_templates`, `outfit_suggestions` (`suggestion_not_self`), `notifications` (`dedupe_key`, 90-day expiry).
2. `0002_media_objects.sql` — Adds `media_objects` table (validates `object_key` prefix matches `kind/owner_user_id/`, `content_type` in JPEG/PNG/WebP, `byte_size <= 5MB`) and replaces inline `image_url`/`thumbnail_url` columns with `avatar_media_id`, `image_media_id`, and `cover_media_id` foreign keys.
3. `0003_notification_delete.sql` — Adds `notifications.deleted_at` soft-delete column to preserve `dedupe_key` uniqueness.
4. `0004_outfit_responses.sql` — Adds `outfit_suggestion_responses` table (with `remind_me` scheduling columns and `outfit_responses_pending` partial index) and widens `outfit_suggestions.reaction` and `notifications.type` constraints.
5. `0005_session_rotation.sql` — Adds `sessions.replaced_by` to distinguish lost refresh responses from token theft reuse.
6. `0006_push.sql` — Adds `push_subscriptions` (bound to `session_family`, tracks `active` and `failure_count`) and `reminder_preferences` (`vitals_enabled`, `vitals_time` HH:MM, IANA `timezone`, `last_vitals_sent_on`).
7. `0007_temporary_fits.sql` — Adds `outfits.is_temporary` boolean and `outfits_owner_perm` partial index for partner-created fit suggestions prior to saving.
8. `0008_email_reminders.sql` — Adds `reminder_preferences.email_enabled` opt-in flag for daily vitals and fit reminders.
9. `0009_colors_and_sorting.sql` — Adds `workspaces.wardrobe_colors` (`JSONB`) and persistent `sort_order` columns + ordering indexes on `care_products`, `wardrobe_items`, and `outfits`.
10. `0010_wardrobe_item_photos.sql` — Adds `wardrobe_items.image_media_ids` (`UUID[]`) for multi-photo wardrobe items and backfills from `image_media_id`.

## Testing Setup

**Test Execution (`package.json` & `tests/`):**
- Command: `npm test` (`tsx --test "tests/**/*.test.ts"`).
- Type-check: `npm run lint` (`tsc --noEmit`).
- No separate `vitest.config.*` or `jest.config.*` is used; tests run directly with Node's built-in `node:test` runner via `tsx`.

**Integration Test Harness (`tests/helpers.ts`):**
- Sets `NODE_ENV=test`, `DUOSYNC_NO_DOTENV=1`, `DUOSYNC_EMAIL=memory`, `JWT_SECRET`, and `APP_URL`, deleting `DATABASE_URL` and `NEON_DATABASE_URL` before importing server modules.
- `startServer()` instantiates a fresh in-process `PGlite` database, applies every `.sql` file in `neon/migrations/` in sorted order, injects it via `setTestDatabase()`, seeds `notification_templates`, and binds `server/app.ts` to an ephemeral localhost port (`app.listen(0)`).
- In-memory test doubles: `memoryBucket` (`Map`) via `setTestStorage()`, `memoryOutbox` via `DUOSYNC_EMAIL=memory` (with `lastTokenFor()` helper parsing verification/reset URLs), and `setTestPushTransport()` in `server/pushDelivery.ts`.
- HTTP test client `Client` manages `Authorization: Bearer` tokens, `duosync_rt=` refresh cookies, `X-DuoSync-Client: web` header, and provides `signUp()` and `pairedCouple()` fixtures.

**Verification & Audit Scripts (`scripts/`):**
- `scripts/dev-local.ts` — Local PGlite API server (`:3101`) + dev helper server (`:3102` exposing `/outbox`, `/pushes`, `/media/*`, `/reset-limits`).
- `scripts/skin-ui-check.ts` — `npm run audit:skin`; drives headless Edge/Chrome via `puppeteer-core` across `320px`–`1440px` widths against `dev:local`.
- `scripts/e2e-neon.ts` & `scripts/storage-check.ts` — Live Neon Postgres and S3 object storage verification scripts.

## Configuration

**Environment:**
- `.env.example` documents all variables; `.env` is present in the workspace (git-ignored, contains environment configuration).
- Core server vars (`server/config.ts`): `DATABASE_URL` (or `NEON_DATABASE_URL`), `JWT_SECRET` (required >= 32 chars in production/Vercel), `APP_URL`, `ALLOWED_ORIGINS`.
- Email vars (`server/email.ts`): `RESEND_API_KEY` + `EMAIL_FROM`, or `GMAIL_USER` + `GMAIL_APP_PASSWORD`, plus `EMAIL_VERIFICATION` (`on`/`off`).
- Storage vars (`server/storage.ts`): `MEDIA_BUCKET` (default `duosync-media`), `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION` (default `ap-southeast-1`).
- Push & Cron vars (`server/pushDelivery.ts`, `server/cron.ts`): `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `CRON_SECRET` (>= 16 chars).

**Build & Deployment:**
- `vite.config.ts` — Vite build config (`__APP_VERSION__` injected from `package.json`, `@` path alias to project root, manual Rollup vendor chunks).
- `tsconfig.json` — TypeScript compiler config.
- `vercel.json` — Vercel framework (`vite`), `dist` output, `/api/*` rewrites to `/api`, SPA fallback to `/index.html`, PWA headers for `/manifest.json` and `/sw.js`, and 15-minute cron schedule (`*/15 * * * *` -> `GET /api/cron/reminders`).

## Platform Requirements

**Development:**
- Node.js 22+ and npm (`npm install`, `npm run dev` on port `3000`, or `npm run dev:local` + `DUOSYNC_API_PROXY=http://localhost:3101 npx vite --port 3100` for offline PGlite development).
- Optional Edge/Chrome binary for `npm run audit:skin` (`puppeteer-core`).

**Production:**
- Vercel (serverless Express entrypoint `api/index.ts` + static `dist/` SPA, region `sin1`, Vercel Cron).
- Neon PostgreSQL database (`DATABASE_URL`) + Neon Object Storage S3-compatible private bucket (`duosync-media`).
- Resend or Gmail SMTP for transactional verification, password reset, and reminder emails; VAPID keys for Web Push.

---

*Stack analysis: 2026-12-12*
