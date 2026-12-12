# Codebase Structure

**Analysis Date:** 2026-12-12

## Directory Layout

```text
DuoSync/
├── api/                    # Vercel serverless entrypoint wrapping Express app
├── docs/                   # Architecture, release, env, push docs + viewport screenshots
├── neon/
│   └── migrations/         # Ordered PostgreSQL DDL migrations (0001–0010)
├── public/                 # PWA manifest, Service Worker, and app icons
├── scripts/                # CLI runners for migrations, local PGlite dev, releases, audits
├── server/                 # Express API routers, auth/security, DB, storage, email, push
├── shared/                 # Pure domain logic shared between client and server
├── src/                    # React 19 SPA frontend (components, state, services, design)
│   ├── components/         # Feature dashboards, landing page, modals/sheets, UI primitives
│   ├── content/            # Static legal/policy copy
│   ├── design/             # Accent theming, mobile back-stack, motion presets, hooks
│   ├── services/           # Typed API client, Web Push client, PWA install & resume hooks
│   ├── state/              # Central workspace state hook and offline health sync queue
│   └── utils/              # Image cropping, crop math, currency, time, lazy retry utils
├── tests/                  # Integration & unit tests (node:test + PGlite)
├── .env.example            # Documented environment variable template
├── index.html              # SPA HTML shell, fonts, PWA meta tags
├── package.json            # Dependencies and npm scripts
├── tsconfig.json           # TypeScript compiler settings and `@/*` alias
├── vercel.json             # Vercel routing, headers, and cron schedule
└── vite.config.ts          # Vite bundler, dev `/api` middleware, vendor chunking
```

## Directory Purposes

**`api/`:**
- Purpose: Serverless adapter for Vercel deployments.
- Contains: Thin Express handler wrapper.
- Key files: `api/index.ts`.

**`server/`:**
- Purpose: Backend REST API, database access, authentication/session security, media signing, email, Web Push, and scheduled reminders.
- Contains: Express routers (`auth.ts`, `workspace.ts`, `data.ts`, `sync.ts`, `notifications.ts`, `media.ts`, `admin.ts`, `push.ts`, `cron.ts`) and core infrastructure modules (`app.ts`, `db.ts`, `config.ts`, `security.ts`, `authn.ts`, `membership.ts`, `serialize.ts`, `storage.ts`, `email.ts`, `pushDelivery.ts`, `reminders.ts`, `outfitReminders.ts`, `messageTemplates.ts`, `me.ts`).
- Key files: `server/app.ts`, `server/db.ts`, `server/config.ts`, `server/security.ts`, `server/storage.ts`.

**`src/`:**
- Purpose: React 19 + Tailwind CSS v4 frontend SPA.
- Contains:
  - Root shell & types: `src/main.tsx`, `src/App.tsx`, `src/types.ts`, `src/index.css`, `src/globals.d.ts`.
  - `src/components/`: Top-level views (`AuthCard.tsx`, `OnboardingFlow.tsx`, `EmailLinkScreens.tsx`, `HealthDashboard.tsx`, `SkinDashboard.tsx`, `WardrobeDashboard.tsx`, `AccountModal.tsx`, `NotificationInbox.tsx`, `Reminders.tsx`, `SuggestOutfitSheet.tsx`, `SuggestionDetail.tsx`, `InstallPrompt.tsx`, `AppErrorBoundary.tsx`) and feature subfolders:
    - `src/components/ui/`: Reusable primitives (`Button.tsx`, `Sheet.tsx`, `Field.tsx`, `Feedback.tsx`, `DuoDatePicker.tsx`, barrel `index.ts`).
    - `src/components/shared/`: Cross-dashboard patterns (`ItemCard.tsx`, `FilterSheet.tsx`, `ChipBar.tsx`, `ScreenHeader.tsx`, `SeamlessCarousel.tsx`, `SortableControls.tsx`, `TodayRow.tsx`, `EmptyState.tsx`, `useGridReorder.ts`, `index.ts`).
    - `src/components/skin/`: Care/routine sheets (`ProductDetailSheet.tsx`, `ProductFormSheet.tsx`, `PurchaseFields.tsx`, `SkinFilterSheet.tsx`, `UnitSheets.tsx`, `formControls.tsx`).
    - `src/components/wardrobe/`: Closet & outfit sheets (`ClothingFormSheet.tsx`, `ClothingViewSheet.tsx`, `FitCardCarousel.tsx`, `FitDetailSheet.tsx`, `FitFormSheet.tsx`, `ImageColorPicker.tsx`, `colours.ts`, `fields.tsx`).
    - `src/components/health/`: Health visualization (`ScrollableTrendBars.tsx`).
    - `src/components/forms/`: Shared inputs (`photo.tsx`, `PhotoAdjustSheet.tsx`, `TimePicker.tsx`).
    - `src/components/landing/`: Marketing/unauthenticated landing experience (`LandingPage.tsx`, `Hero.tsx`, `FeatureChapters.tsx`, `ChapterRings.tsx`, `ChapterRoutine.tsx`, `ChapterFits.tsx`, `SyncSection.tsx`, `DuoOrbit.tsx`, `Aurora.tsx`, `Aurora.css`, `ScrollProgress.tsx`, `StickyCTA.tsx`, `scrollMotion.tsx`, `theme.ts`).
  - `src/state/`: Workspace state management (`src/state/useWorkspace.ts`, `src/state/healthSyncQueue.ts`).
  - `src/services/`: Browser/network integration (`src/services/apiClient.ts`, `src/services/push.ts`, `src/services/pwaInstall.ts`, `src/services/pwaResume.ts`).
  - `src/design/`: Cross-cutting UI mechanics (`src/design/accent.ts`, `src/design/backStack.ts`, `src/design/hooks.ts`, `src/design/motion.ts`).
  - `src/utils/`: Client helpers (`src/utils/cropMath.ts`, `src/utils/imageCropper.ts`, `src/utils/joinIntent.ts`, `src/utils/lazyWithRetry.ts`, `src/utils/money.ts`, `src/utils/remindTimes.ts`, `src/utils/timeParts.ts`).
  - `src/content/`: Static content (`src/content/policies.ts`).

**`shared/`:**
- Purpose: Environment-agnostic validation, normalization, filtering, sorting, and domain rules imported by both `src/` and `server/`.
- Contains: `shared/careProduct.ts`, `shared/categories.ts`, `shared/colour.ts`, `shared/filters.ts`, `shared/healthTimeline.ts`, `shared/inventory.ts`, `shared/sorting.ts`, `shared/version.ts`.

**`neon/migrations/`:**
- Purpose: Forward-only PostgreSQL schema migrations applied sequentially by `scripts/migrate.ts` and `tests/helpers.ts`.
- Contains: `0001_v3_identity.sql` through `0010_wardrobe_item_photos.sql`.

**`tests/`:**
- Purpose: Automated API integration tests (against in-process PGlite) and pure unit tests.
- Contains: `tests/helpers.ts` (server/DB/client harness), `tests/png.ts` (synthetic PNG generator), and 28 `*.test.ts` suites covering auth/identity, sessions, security, media, skincare, fits, partner fits, outfit responses, notifications, push, email reminders, sorting/colors, and frontend utilities.

**`scripts/`:**
- Purpose: Operational, developer, and verification CLI scripts executed via `tsx`.
- Contains: `scripts/dev-local.ts` (PGlite local API + mail/media helper), `scripts/migrate.ts` (`db:migrate`), `scripts/reset-database.ts` (`db:reset`), `scripts/release.ts` (`release`), `scripts/skin-ui-check.ts` (`audit:skin`), `scripts/e2e-neon.ts`, `scripts/storage-check.ts`.

**`public/`:**
- Purpose: Static assets served directly from root (`/`).
- Contains: `public/sw.js` (Service Worker for PWA lifecycle & Web Push click handling), `public/manifest.json`, `public/icon.svg`, and PNG icons (`icon-192.png`, `icon-512.png`, `*-maskable.png`).

**`docs/`:**
- Purpose: Human-written technical documentation and responsive viewport screenshots.
- Contains: `docs/ARCHITECTURE.md`, `docs/ENV_SETUP.md`, `docs/IMPLEMENTATION_TRACKER.md`, `docs/PUSH_NOTIFICATIONS.md`, `docs/RELEASING.md`, and `docs/screenshots/*.png`.

## Key File Locations

**Entry Points:**
- `index.html`: HTML document root and Google Fonts / PWA manifest links.
- `src/main.tsx`: React root render, Service Worker registration, and PWA resume listener.
- `src/App.tsx`: Authenticated/unauthenticated routing shell, navigation tabs, lazy-loaded dashboards.
- `api/index.ts`: Vercel serverless function entry point.
- `server/app.ts`: Express middleware pipeline, `/api/*` router mounting, and central error mapper.
- `scripts/dev-local.ts`: Offline local backend entry point (PGlite + in-memory storage/mail/push).

**Configuration:**
- `package.json`: Project metadata (`version`), scripts, and dependencies.
- `vite.config.ts`: Vite plugins, dev `/api` SSR middleware / proxy, `@` alias, vendor chunks.
- `tsconfig.json`: TypeScript compiler options and `@/*` path mapping.
- `vercel.json`: Production deployment routing, headers, and cron triggers.
- `.env.example`: Reference list of environment variables.
- `server/config.ts`: Runtime env loading, token TTL constants, email verification auto-detection.

**Core Logic:**
- `server/db.ts`: Neon HTTP/Pool + PGlite test/dev database abstraction (`sql`, `tx`, `execScript`).
- `server/security.ts`: `HttpError`, `parse()` Zod wrapper, `scrypt` password hashing, token helpers.
- `src/state/useWorkspace.ts`: Client-side workspace data store, polling/sync, optimistic mutations.
- `src/services/apiClient.ts`: Fetch wrapper with automatic access token refresh and retry.
- `shared/careProduct.ts`, `shared/inventory.ts`, `shared/filters.ts`, `shared/sorting.ts`: Cross-stack domain rules.

**Testing:**
- `tests/helpers.ts`: PGlite migration runner, Express server bootstrap, `Client`, `signUp`, `pairedCouple`, `memoryBucket`, `memoryOutbox`.
- `tests/*.test.ts`: Test suites (e.g., `tests/identity.test.ts`, `tests/skincare.test.ts`, `tests/fits.test.ts`, `tests/media.test.ts`, `tests/push.test.ts`, `tests/email-reminders.test.ts`).

## Naming Conventions

**Files:**
- React components: `PascalCase.tsx` (e.g., `src/components/SkinDashboard.tsx`, `src/components/ui/DuoDatePicker.tsx`).
- Non-component frontend modules, server modules, shared modules, and scripts: `camelCase.ts` (e.g., `src/utils/cropMath.ts`, `server/pushDelivery.ts`, `shared/healthTimeline.ts`) or `kebab-case.ts` in `scripts/` and `tests/` (e.g., `scripts/dev-local.ts`, `tests/bottle-undo.test.ts`).
- Database migrations: `NNNN_snake_case.sql` four-digit zero-padded sequence in `neon/migrations/` (e.g., `0010_wardrobe_item_photos.sql`).
- Tests: `<feature>.test.ts` in `tests/` (e.g., `tests/outfit-responses.test.ts`).

**Directories:**
- Lowercase singular or domain-grouped folders (`server/`, `shared/`, `tests/`, `scripts/`, `src/components/skin/`, `src/components/wardrobe/`, `src/components/health/`, `src/components/landing/`, `src/components/shared/`, `src/components/ui/`).

## Where to Add New Code

**New Feature (Full-Stack):**
- Database schema change: Add next sequential migration `neon/migrations/0011_<name>.sql` (never edit already-applied migrations).
- Shared validation/types/helpers: `shared/<domain>.ts` and `src/types.ts`.
- Backend router/logic: `server/<domain>.ts` and mount in `server/app.ts` via `mount('<domain>', <domain>Router)`.
- Frontend API methods & state: `src/services/apiClient.ts` and `src/state/useWorkspace.ts`.
- Frontend UI: `src/components/<Domain>Dashboard.tsx` or `src/components/<domain>/<Component>.tsx`.
- Automated tests: `tests/<domain>.test.ts` importing helpers from `tests/helpers.ts`.

**New UI Primitive / Shared Component:**
- Design-system primitive: `src/components/ui/<Name>.tsx` and re-export from `src/components/ui/index.ts`.
- Cross-feature composite component: `src/components/shared/<Name>.tsx` and re-export from `src/components/shared/index.ts`.

**Utilities:**
- Pure cross-stack logic (used by both browser and Express): `shared/<name>.ts`.
- Browser-only helper: `src/utils/<name>.ts`.
- Server-only helper: `server/<name>.ts`.

## Special Directories

**`dist/`:**
- Purpose: Vite production build output directory (`vercel.json` `outputDirectory`).
- Generated: Yes (`npm run build`).
- Committed: No (listed in `.gitignore`).

**`audit-screenshots/`:**
- Purpose: Output directory for `scripts/skin-ui-check.ts` headless browser layout checks.
- Generated: Yes (`npm run audit:skin`).
- Committed: No (listed in `.gitignore`).

**`.planning/`:**
- Purpose: GSD planning and codebase mapping artifacts (`.planning/config.json`, `.planning/codebase/`).
- Generated: Yes (by GSD workflows).
- Committed: Managed by GSD workflow.

**`node_modules/`:**
- Purpose: Installed npm dependencies.
- Generated: Yes (`npm install`).
- Committed: No (listed in `.gitignore`).

---

*Structure analysis: 2026-12-12*
