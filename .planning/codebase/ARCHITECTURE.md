<!-- refreshed: 2026-12-12 -->
# Architecture

**Analysis Date:** 2026-12-12

## System Overview

```text
┌───────────────────────────────────────────────────────────────────────────┐
│                         Client SPA / PWA (`src/`)                         │
├──────────────────────┬───────────────────────┬────────────────────────────┤
│   Shell & Navigation │   Workspace State     │   API & Push Services      │
│   `src/App.tsx`      │   `src/state/`        │   `src/services/`          │
│   `src/components/`  │   `useWorkspace.ts`   │   `apiClient.ts`           │
└──────────┬───────────┴───────────┬───────────┴─────────────┬──────────────┘
           │                       │                         │
           ▼                       ▼                         ▼
┌───────────────────────────────────────────────────────────────────────────┐
│             Shared Pure Domain Rules (`shared/` & `src/types.ts`)         │
│   `shared/inventory.ts` · `shared/careProduct.ts` · `shared/healthTimeline.ts`
└──────────────────────────────────┬────────────────────────────────────────┘
                                   │ HTTPS / JSON + HttpOnly Cookie
                                   ▼
┌───────────────────────────────────────────────────────────────────────────┐
│                Vercel Serverless / Express API (`api/`, `server/`)        │
├──────────────────┬───────────────────────┬────────────────────────────────┤
│  Auth & Session  │  Membership & Sync    │  Domain Routers & Jobs         │
│  `server/auth.ts`│  `server/membership.ts│  `server/data.ts`              │
│  `server/authn.ts│  `server/sync.ts`     │  `server/notifications.ts`     │
│  `server/security│  `server/me.ts`       │  `server/media.ts`, `cron.ts`  │
└──────────┬───────┴───────────┬───────────┴─────────────────┬──────────────┘
           │                   │                             │
           ▼                   ▼                             ▼
┌──────────────────────┐ ┌───────────────────┐ ┌────────────────────────────┐
│  Neon Postgres       │ │  Object Storage   │ │  Delivery Channels         │
│  `server/db.ts`      │ │  `server/storage.ts│ │  `server/email.ts`         │
│  `neon/migrations/`  │ │  (S3 Presigned)   │ │  `server/pushDelivery.ts`  │
└──────────────────────┘ └───────────────────┘ └────────────────────────────┘
```

## Component Responsibilities

| Component | Responsibility | File |
|-----------|----------------|------|
| Serverless entry & Express app | Mounts `/api/*` routers, security headers, CORS, central error mapping | `api/index.ts`, `server/app.ts` |
| Auth & session rotation | Scrypt passwords, JWT access tokens, rotating refresh cookies, theft detection | `server/auth.ts`, `server/authn.ts`, `server/security.ts` |
| Workspace membership & versioning | Resolves partner pairing, row read/write ACLs, `sync_version_seq` bumps | `server/membership.ts`, `server/workspace.ts`, `server/me.ts` |
| Sync engine | Version heartbeat (`/poll`) and full consistent snapshot (`/all`) | `server/sync.ts`, `server/serialize.ts` |
| Domain mutations | Health logs, care products/units, routine ticks, wardrobe items, outfits, reorder | `server/data.ts`, `shared/inventory.ts` |
| Scheduled reminders & notifications | Timezone-aware vitals reminders, outfit reminders, template selection, push/email | `server/cron.ts`, `server/reminders.ts`, `server/outfitReminders.ts`, `server/notifications.ts` |
| Media pipeline | Magic-byte validation, S3 upload, presigned URLs, same-origin pixel proxy, purge | `server/media.ts`, `server/storage.ts` |
| Database driver abstraction | Neon HTTP autocommit (`sql`), pooled transactions (`tx`), PGlite test injection | `server/db.ts` |
| Client API & auth state | In-memory bearer token, `navigator.locks` multi-tab refresh, typed endpoint map | `src/services/apiClient.ts` |
| Client workspace store | 4s visibility-aware polling, cross-account isolation, optimistic updates | `src/state/useWorkspace.ts`, `src/state/healthSyncQueue.ts` |
| UI shell & feature dashboards | Route/section switching, `self`/`partner` slot switching, lazy feature views | `src/App.tsx`, `src/components/HealthDashboard.tsx`, `src/components/SkinDashboard.tsx`, `src/components/WardrobeDashboard.tsx` |

## Pattern Overview

**Overall:** Monolithic TypeScript full-stack PWA with an Express API running in Vercel Serverless Functions (and Vite SSR middleware locally), backed by Neon Postgres and S3-compatible object storage, synchronized via monotonic sequence versioning.

**Key Characteristics:**
- **Account-centric identity, view-relative presentation:** Every user has an immutable UUID in `users`; `workspaces` group at most two users via `workspace_members`. `resolveWorkspaceMember` in `server/membership.ts` is the sole authority for partner lookup, and `server/serialize.ts` computes `profileSlot` (`self` / `partner` / `shared`) per request.
- **Monotonic snapshot synchronization:** A single Postgres sequence (`sync_version_seq`) drives `data_version` on `users` and `workspaces`. Clients poll `/api/sync/poll` and fetch `/api/sync/all` only when the version changes, avoiding partial cache drift.
- **Shared pure domain rules:** State machines and validation logic (inventory lifecycle in `shared/inventory.ts`, product sizes/categories in `shared/careProduct.ts`, date ranges in `shared/healthTimeline.ts`) are imported identically by both `server/` and `src/`.
- **Zero-localStorage auth:** Access tokens stay strictly in JavaScript module memory (`src/services/apiClient.ts`); refresh tokens live in `HttpOnly; SameSite=Strict; Path=/api` cookies (`server/security.ts`).

## Layers

**Presentation & Feature UI Layer:**
- Purpose: Renders the Health, Skin, and Fits (Wardrobe) dashboards, modals/sheets, onboarding, and landing page.
- Location: `src/App.tsx`, `src/components/`, `src/design/`
- Contains: React 19 functional components, Tailwind v4 utility styling, Motion (`motion/react`) variants, design hooks (`useBackLayer`, `useScrollLock`, `useAccent`).
- Depends on: `src/state/useWorkspace.ts`, `src/services/apiClient.ts`, `src/types.ts`, `shared/*`.
- Used by: `src/main.tsx`.

**Client State & Transport Layer:**
- Purpose: Synchronizes server snapshots, coalesces rapid user input, and manages token refresh across tabs.
- Location: `src/state/useWorkspace.ts`, `src/state/healthSyncQueue.ts`, `src/services/apiClient.ts`, `src/services/push.ts`
- Contains: Polling loop (`POLL_MS = 4000`), per-date debounced health save queue (`DEFAULT_DEBOUNCE_MS = 160`), Web Locks API (`navigator.locks`) refresh serialization.
- Depends on: `src/types.ts`, `/api/*` HTTP endpoints.
- Used by: `src/App.tsx` (`Root` and `Shell`).

**Shared Pure Domain Layer:**
- Purpose: Enforces identical validation, lifecycle transitions, formatting, and filtering on client and server.
- Location: `shared/*.ts` (`shared/inventory.ts`, `shared/careProduct.ts`, `shared/healthTimeline.ts`, `shared/categories.ts`, `shared/colour.ts`, `shared/filters.ts`, `shared/sorting.ts`, `shared/version.ts`)
- Contains: Pure functions and domain error types (`InventoryRuleError`) with no DOM or Node dependencies.
- Depends on: Nothing outside `shared/`.
- Used by: `server/data.ts`, `server/me.ts`, `server/workspace.ts`, `src/App.tsx`, `src/components/*`.

**API Router & Domain Service Layer:**
- Purpose: Validates inputs with Zod, enforces ownership/sharing ACLs, executes atomic Postgres transactions, and serializes responses.
- Location: `server/*.ts`
- Contains: Express routers (`auth`, `workspace`, `data`, `sync`, `notifications`, `media`, `admin`, `push`, `cron`), auth/session helpers, reminder schedulers, email/push dispatchers.
- Depends on: `server/db.ts`, `server/membership.ts`, `server/security.ts`, `server/storage.ts`, `shared/*`.
- Used by: `server/app.ts` and `api/index.ts`.

**Persistence & External Services Layer:**
- Purpose: Stores relational data, binary images, and delivers email/push notifications.
- Location: `server/db.ts`, `server/storage.ts`, `server/email.ts`, `server/pushDelivery.ts`, `neon/migrations/*.sql`
- Contains: Neon HTTP driver (`neon()`), `Pool` transactions (`tx`), AWS S3 client + presigner, Nodemailer/Resend email, Web Push VAPID delivery.

## Data Flow

### Primary Request & Sync Path

1. User mutates data in a UI component (e.g., tapping `+250` water in `src/components/HealthDashboard.tsx:447`), which calls `actions.saveHealthLog` on `useWorkspace` (`src/state/useWorkspace.ts:181`).
2. `createHealthSyncQueue` (`src/state/healthSyncQueue.ts:126`) patches the local `SyncSnapshot` immediately (`onPatchSelfLog`) and debounces (`160ms`) per date before invoking `api.data.saveHealthLog` (`src/services/apiClient.ts:317`).
3. `apiClient` attaches the in-memory `Authorization: Bearer <token>` header (`src/services/apiClient.ts:135`). If expired (401), `refreshSession()` acquires the `duosync-session` Web Lock, rotates the `duosync_rt` cookie at `POST /api/auth/refresh`, and replays the request.
4. `server/app.ts` routes `PUT /api/data/health-log` through `requireAuth` (`server/authn.ts:33`) into `dataRouter` (`server/data.ts:56`), which validates the body via Zod (`parse`), writes to `user_health_logs` inside `tx()`, and calls `bumpUser(q, userId)` (`server/membership.ts:63`) to advance `data_version`.
5. Meanwhile, `useWorkspace` polls `GET /api/sync/poll` every 4 seconds while visible (`src/state/useWorkspace.ts:101`). When `version !== versionRef.current`, it fetches `GET /api/sync/all` (`server/sync.ts:39`), overlays any un-flushed local health edits (`queue.overlayPending`), and replaces `snapshot` + `me`.

### Scheduled & Heartbeat Reminder Flow

1. Vercel cron invokes `GET /api/cron/reminders` (`vercel.json:22`, `server/cron.ts:20`) every 15 minutes with `Authorization: Bearer <CRON_SECRET>`.
2. `runScheduledReminders()` (`server/reminders.ts:103`) runs `sendDueVitalsReminders` (claiming `last_vitals_sent_on` atomically in `reminder_preferences` per user's local timezone within `CATCH_UP_MINUTES = 180` and sending Web Push + email) and `createDueOutfitReminders` + `pushOutfitReminders` (`server/outfitReminders.ts`).
3. While the app is open, `GET /api/sync/poll` (`server/sync.ts:30`) also checks for due `outfit_suggestion_responses` for the signed-in caller and triggers `createDueOutfitReminders(userId)` immediately.

**State Management:**
- Server state is owned by `useWorkspace` in `src/state/useWorkspace.ts` as a single `SyncSnapshot` object (`{ version, me, healthLogs, careProducts, routineCompletions, wardrobeItems, outfits }`).
- Client `localStorage` holds only non-sensitive UI preferences (`UI_PREF_KEYS` in `src/App.tsx:59`, `duosync_view_<userId>`, `duosync_last_user`). Account switches and sign-outs invoke `clearPrivateBrowserState()` (`src/App.tsx:71`) and reset `useWorkspace` refs/state (`src/state/useWorkspace.ts:58`).
- Scroll positions per tab are stored transiently in `sessionStorage` (`src/App.tsx:393`).

## Key Abstractions

**`Membership` & `OwnedRow` ACLs:**
- Purpose: Decouples authorization from gender, registration order, or client-supplied IDs.
- Examples: `server/membership.ts`, `server/data.ts:33-43`, `server/data.ts:174-183`
- Pattern: Every private query calls `resolveWorkspaceMember(userId)` and gates access with `canReadRow` / `canWriteRow` / `canReadOwner`. Cross-account writes return `403 read_only` when readable or `404 not_found` when private (`forbidOrHide`).

**Unit Lifecycle State Machine:**
- Purpose: Guarantees physical bottle state consistency across UI previews and DB constraints.
- Examples: `shared/inventory.ts` (`applyAction`, `undoFinishError`, `summarizeUnits`), `server/data.ts:335-455`
- Pattern: Pure reducer-like validation throws `InventoryRuleError`, which `server/data.ts` maps to `HttpError` (`400` or `409`), backed by Postgres `CHECK` constraints and a partial unique index limiting one `in_use` bottle per product.

**Central `handler` & `parse` Route Wrapper:**
- Purpose: Eliminates try/catch boilerplate and standardizes validation/error responses across all Express routes.
- Examples: `server/security.ts:19-33`, `server/app.ts:67-95`
- Pattern: `handler(async (req, res) => ...)` forwards rejected promises to Express's central error middleware, while `parse(schema, data)` turns Zod failures into `400 validation_error` `HttpError`s.

**`Sheet` & `useBackLayer` Overlay Stack:**
- Purpose: Provides a unified responsive overlay (mobile bottom sheet, desktop centered dialog) wired to browser history Back gestures.
- Examples: `src/components/ui/Sheet.tsx`, `src/design/backStack.ts`, `src/design/hooks.ts`
- Pattern: `Sheet` portals into `document.body`, locks body scroll via reference-counted `useScrollLock`, manages an `openStack` for Escape key ordering, and registers a history entry via `useBackLayer`.

## Entry Points

**Browser Entry (`src/main.tsx`):**
- Location: `index.html`, `src/main.tsx`
- Triggers: Browser page load / PWA launch.
- Responsibilities: Disables automatic scroll restoration, initializes `startBrowserPwaResume()`, registers `/sw.js`, and renders `<App />` (`src/App.tsx`).

**Serverless API Entry (`api/index.ts`):**
- Location: `api/index.ts`, `server/app.ts`
- Triggers: Vercel `/api/*` rewrites (`vercel.json`) or Vite `apiDevMiddleware` (`vite.config.ts:7`).
- Responsibilities: Exports the Express `app` instance for serverless invocation.

**Scheduled Cron Entry (`server/cron.ts`):**
- Location: `server/cron.ts`
- Triggers: Vercel cron `GET /api/cron/reminders` (`*/15 * * * *`).
- Responsibilities: Verifies `CRON_SECRET` with `crypto.timingSafeEqual` and executes `runScheduledReminders()`.

## Architectural Constraints

- **Single-workspace & 2-member cap:** Database constraints and triggers limit each user to at most one workspace and each workspace to at most two `workspace_members` (`docs/ARCHITECTURE.md`).
- **Dual-driver database usage:** `server/db.ts` uses Neon's stateless HTTP driver (`sql`) for single queries and `Pool` (`tx`) for multi-statement transactions. Never run row-locking queries (`SELECT ... FOR UPDATE`) outside `tx()`, and never call `signMedia()` inside a `tx()` lock (`server/data.ts:404`).
- **Dual router mount paths:** `server/app.ts:47` mounts routers at both `/api/<name>` and `/<name>` because Vercel rewrites may strip or preserve the `/api` prefix depending on invocation path.
- **Global state / singletons:**
  - `src/services/apiClient.ts` holds module-level `accessToken`, `refreshInFlight`, `leftOnPurpose`, and `listeners`.
  - `src/design/backStack.ts` holds a lazy singleton `browserStack`.
  - `src/design/hooks.ts` holds module-level `scrollLocks` counter and `beforeLock` style snapshot.
  - `server/db.ts` holds lazy `httpSql`, `pool`, and `testDb` singletons.
- **No direct DOM/storage in `shared/`:** `shared/*.ts` modules are imported by both Node/serverless and browser bundles and must remain pure TypeScript.

## Anti-Patterns

### Trusting Client-Supplied Ownership or Gender

**What happens:** Accepting `userId`, `ownerUserId`, `workspaceId`, or `gender` from request bodies or `localStorage` for authorization or data scoping.
**Why it's wrong:** Allows cross-account reads/writes, breaks when registration order differs, and causes stale-account leaks when switching accounts.
**Do this instead:** Derive the caller from `auth(req).userId` (`server/authn.ts:63`) and resolve partner/workspace via `resolveWorkspaceMember()` (`server/membership.ts:16`).

### Using Zod `.default()` Inside `.partial()` Update Schemas

**What happens:** Sharing a schema that has `.default(...)` on fields and calling `.partial()` for `PUT`/`PATCH` routes.
**Why it's wrong:** Zod applies defaults to omitted fields even on `.partial()`, silently overwriting existing values (such as clearing photos or resetting fields) on partial updates (`server/data.ts:578-579`).
**Do this instead:** Define bare field maps (`productFields`, `wardrobeFields`, `outfitFields` in `server/data.ts`) and apply `.default(...)` only on `*Create` schemas, leaving `*Update = z.object(fields).partial()`.

### Caching Private Data or Tokens in `localStorage`

**What happens:** Writing bearer tokens, profile records, or health/wardrobe data to `localStorage`.
**Why it's wrong:** Exposes private couple data across sessions/XSS and violates the security model (`src/services/apiClient.ts:2-3`, `src/App.tsx:57-58`).
**Do this instead:** Keep `accessToken` in module memory (`src/services/apiClient.ts:21`), use `HttpOnly` refresh cookies, and store only UI preferences in `UI_PREF_KEYS` (`src/App.tsx:59`).

### Using `Date.now()` / `now()` for Multi-Unit Creation Ordering or Animating Layout Properties

**What happens:** Using Postgres `now()` when inserting multiple bottles in one transaction, or animating CSS `height`/`width`/`blur` in UI components.
**Why it's wrong:** `now()` returns the transaction start time for all rows (making `ORDER BY created_at` ambiguous), and layout/blur animations cause scroll jank on mobile (`src/design/motion.ts:2`).
**Do this instead:** Use `clock_timestamp()` when ordering sibling unit inserts (`server/data.ts:141-149`), and animate only `transform` and `opacity` using presets in `src/design/motion.ts`.

## Error Handling

**Strategy:** Typed domain errors thrown early and mapped centrally on the server; structured `ApiError` objects caught by `guard()` or `ErrorBoundary` on the client with automatic rollback refreshes.

**Patterns:**
- **Server HTTP errors:** Throw `new HttpError(status, message, code)` (`server/security.ts:13`). `server/app.ts:67-95` maps `HttpError`, `entity.too.large`, `entity.parse.failed`, and Postgres constraint errors (`23514`, `23505`, `22P02`/`22007`/`22008`) to `{ error, code }` JSON without leaking SQL details.
- **Client HTTP & session errors:** `parse()` in `src/services/apiClient.ts:121` throws `ApiError(message, status, code)`. `authorizedRaw()` treats `401` with `code !== 'invalid_credentials'` as a refresh trigger and notifies `onSessionEnded` if renewal fails permanently.
- **Optimistic mutation rollback:** `useWorkspace` wraps mutations in `guard(fn)` (`src/state/useWorkspace.ts:126`), displaying errors via toast (`onError`) and calling `refresh()` to restore authoritative server state.
- **Render & chunk errors:** `AppErrorBoundary` (`src/components/AppErrorBoundary.tsx`) wraps both the root app and each active dashboard section; `lazyWithRetry` (`src/utils/lazyWithRetry.ts`) retries and reloads on stale Vite split-chunk errors with a 15-second cooldown.

## Cross-Cutting Concerns

**Logging:**
- Server logs concise operational counters and unexpected errors via `console.log` / `console.error` / `console.warn` (e.g., `[reminders]`, `[media]`, `[config]`, `Unhandled API error:`) without logging tokens, passwords, or PII payloads (`server/cron.ts:26`, `server/media.ts:34`, `server/app.ts:93`).

**Validation:**
- All Express route inputs are validated with Zod via `parse(schema, req.body | req.params)` (`server/security.ts:25`), using shared validators (`zUuid`, `zDate`, `zEmail`) and shared domain validators (`shared/inventory.ts`, `shared/careProduct.ts`).
- Uploaded images in `server/media.ts:77-83` are validated by base64 format, decoded byte size (`<= MAX_MEDIA_BYTES`), and magic bytes (`sniffImageType`).

**Authentication:**
- Every private router applies `router.use(requireAuth)` (`server/data.ts:20`, `server/sync.ts:12`, `server/workspace.ts:20`, `server/notifications.ts:13`, `server/media.ts:10`, `server/push.ts:13`).
- Cookie-authenticated browser endpoints (`POST /api/auth/refresh`, `POST /api/auth/logout`) require `X-DuoSync-Client: web` alongside `SameSite=Strict` (`server/auth.ts:49-53`, `src/services/apiClient.ts:42`).
- Sensitive account deletion requires recent password re-authentication (`REAUTH_WINDOW_SECONDS = 10 * 60`) and explicit confirmation text.

---

*Architecture analysis: 2026-12-12*
