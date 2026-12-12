<!-- refreshed: 2026-12-12 -->
# Coding Conventions

**Analysis Date:** 2026-12-12

## Naming Patterns

**Files:**
- **React components:** Use `PascalCase.tsx` (e.g., `src/components/HealthDashboard.tsx`, `src/components/ui/Sheet.tsx`, `src/components/health/ScrollableTrendBars.tsx`).
- **Hooks, utilities, services, server modules, shared modules:** Use `camelCase.ts` (e.g., `src/state/useWorkspace.ts`, `src/services/apiClient.ts`, `src/design/backStack.ts`, `server/outfitReminders.ts`, `shared/healthTimeline.ts`).
- **Tests & scripts:** Use `kebab-case.test.ts` in `tests/` (e.g., `tests/health-sync-queue.test.ts`, `tests/api-client.test.ts`) and `kebab-case.ts` in `scripts/` (e.g., `scripts/dev-local.ts`).
- **SQL migrations:** Use `NNNN_snake_case.sql` in `neon/migrations/` (e.g., `neon/migrations/0001_v3_identity.sql`).

**Functions:**
- Use `camelCase` for functions, hooks (`useWorkspace`, `useBackLayer`, `useIsDesktop`), and route handlers (`resolveWorkspaceMember`, `buildMe`).
- Use `to<Entity>` for server-to-API row serializers in `server/serialize.ts` and `server/me.ts` (`toUnit`, `toProduct`, `toWardrobeItem`, `toOutfit`, `toHealthLog`, `toProfile`).
- Use `handle<Action>` for UI event handlers in components (`handleSaveWeight`, `handleSaveGoalsSubmit`, `handleSelectDate` in `src/components/HealthDashboard.tsx`).
- Use `assert*` / `require*` for throwing invariant guards on the server (`assertOwnMedia` in `server/media.ts`, `requireAuth` in `server/authn.ts`, `requireMembership` in `server/membership.ts`, `requireCronSecret` in `server/cron.ts`).

**Variables:**
- Use `camelCase` for local variables, refs (`versionRef`, `inFlightRef`), and destructured state.
- Use `UPPER_SNAKE_CASE` for module-level configuration and timing constants (`POLL_MS`, `CATCH_UP_MINUTES`, `ACCESS_TOKEN_TTL_SECONDS`, `DEFAULT_DEBOUNCE_MS`, `UI_PREF_KEYS`, `DEFAULT_WARDROBE_CATEGORIES`).
- Use `snake_case` strictly for PostgreSQL column names (`owner_user_id`, `image_media_id`, `sleep_minutes`) and translate them to `camelCase` at the `server/serialize.ts` / `server/me.ts` boundary.

**Types:**
- Use `PascalCase` for TypeScript interfaces, type aliases, and component props (`HealthLogDoc`, `CareProduct`, `MeProfile`, `HealthDashboardProps`, `SyncSnapshot`).
- Suffix client UI/API document models with `Doc` or `Input` / `Edit` when distinguishing read models from mutation payloads (`WardrobeItemDoc` vs `WardrobeItemInput`, `UnitInput` / `UnitEdit` in `src/types.ts` and `src/services/apiClient.ts`).

## Code Style

**Formatting:**
- No Prettier or ESLint config file is present; formatting is consistent across the repo:
  - 2-space indentation, single quotes (`'...'`), semicolons required, trailing commas in multiline object/array/parameter literals.
  - Line length generally kept concise (~100–120 chars) except long Tailwind `className` strings.
  - TypeScript strictness and type-checking enforced via `npm run lint` (`tsc --noEmit` using `tsconfig.json`, target `ES2022`, `module: ESNext`, `moduleResolution: bundler`, `jsx: react-jsx`).

**Linting & CSS Rules:**
- Tailwind CSS v4 (`@import "tailwindcss";` in `src/index.css`) is used without a separate `tailwind.config.*`; theme tokens live in `@theme` (`--ease-ios`, `--color-accent-200..700`) and `:root[data-accent='male']` in `src/index.css`.
- Always use `min-h-[44px]` / `min-w-[44px]` or `.hit-44` (`src/index.css:192`) for interactive touch targets, and `100dvh` + `env(safe-area-inset-*)` for full-viewport mobile layouts (`src/components/HealthDashboard.tsx:529`, `src/components/ui/Sheet.tsx:96`).
- Never animate `width`, `height`, `top`, `left`, or `filter: blur`; use `transform` and `opacity` presets from `src/design/motion.ts` and honor `useReducedMotion` (`useReduced()` in `src/design/hooks.ts`).
- Keep scrollbars hidden globally via `src/index.css` and `.no-scrollbar`; never use `break-all` in prose (prefer `text-balance`, `text-pretty`, or `break-words`).

## Import Organization

**Order:**
1. External packages (`react`, `express`, `zod`, `motion/react`, `lucide-react`, Node built-ins like `crypto`).
2. Local relative imports in `server/`, `src/design/`, `src/services/`, `src/state/`, `src/types`.
3. Shared cross-runtime modules (`../shared/...` or `../../shared/...`).
4. Sibling or child UI components (`./ui`, `./shared`, `./health/ScrollableTrendBars`).

**Extension & Alias Rules:**
- **Server (`server/*.ts`) and `api/index.ts`:** Always include the `.js` extension on relative TypeScript imports (e.g., `import { sql, tx } from './db.js';` in `server/data.ts:3`) so Node ESM / `tsx` resolves them cleanly. Note: imports from `../shared/*` in `server/` may omit `.js` (`import { applyAction } from '../shared/inventory.js';` vs `import { dedupeCategories } from '../shared/careProduct.js';`) — prefer `.js` in `server/` for consistency with Node ESM.
- **Client (`src/*.ts`, `src/*.tsx`):** Omit file extensions on `.ts`/`.tsx` imports (e.g., `import { api } from '../services/apiClient';`), except `src/main.tsx` importing `./App.tsx`.
- **Path Aliases:** `tsconfig.json` and `vite.config.ts` define `@/*` -> `./*`, though feature code predominantly uses explicit relative paths (`../types`, `../../shared/...`). Use `import type` for type-only imports (`import type { HealthLogDoc } from '../types';`).

## Error Handling

**Server Route Pattern (`server/data.ts`, `server/security.ts`):**
```ts
dataRouter.put(
  '/health-log',
  handler(async (req, res) => {
    const userId = me(req);
    const b = parse(healthSchema, req.body);
    // ... tx(async (q) => { ... })
    res.json({ log: toHealthLog(rows[0], userId) });
  })
);
```
- Wrap every async Express route in `handler(...)` (`server/security.ts:19`) so rejections flow to the central error middleware in `server/app.ts:67`.
- Validate all inputs with `parse(zodSchema, input)` (`server/security.ts:25`).
- Throw `new HttpError(status, userFacingMessage, machineCode)` for expected 4xx/5xx failures; never interpolate SQL errors or stack traces into responses.
- Convert shared domain errors (`InventoryRuleError`) explicitly into `HttpError` (`server/data.ts:335-342`).

**Client Mutation Pattern (`src/state/useWorkspace.ts`, `src/services/apiClient.ts`):**
```ts
const guard = useCallback(
  async <T,>(fn: () => Promise<T>, fallback?: string): Promise<T | undefined> => {
    try {
      return await fn();
    } catch (err) {
      onError(err instanceof ApiError || err instanceof Error ? err.message : fallback || 'Something went wrong.');
      void refresh();
      return undefined;
    }
  },
  [onError, refresh]
);
```
- Route standard workspace mutations through `guard()` so errors surface via `useToast()` (`toast(msg, 'error')`) and optimistic state rolls back via `refresh()`.
- Only bypass `guard()` when the UI must branch on a specific `ApiError.code` (e.g., `err.code === 'current_in_use'` in `unitAction` / `reopenUnit` in `src/state/useWorkspace.ts:267-297`).
- Guard async state updates against user switches or unmount using refs (`userIdRef.current !== forUser` in `src/state/useWorkspace.ts:79`) and sequence counters (`saveSeqRef` / `pendingCountRef` in `src/components/HealthDashboard.tsx:141-142`).

## Logging

**Framework:** Built-in `console` (`console.log`, `console.warn`, `console.error`).

**Patterns:**
- Prefix server subsystem logs with a bracketed tag: `[config]`, `[media]`, `[reminders]` (e.g., `console.error('[media] could not sign URL', err)` in `server/media.ts:34`).
- Log counts or error objects for operational debugging (`server/cron.ts:26`, `server/app.ts:93`); never log JWTs, refresh tokens, passwords, email verification/reset tokens, or secret env vars.
- In client code, avoid noisy logging; catch benign storage/network failures silently with an explanatory comment (`/* storage unavailable */`, `/* transient network failure */`) or surface user-facing errors via `ToastProvider` / `InlineError`.

## Comments

**When to Comment:**
- Explain *why* a security invariant, race condition guard, or Postgres/browser quirk exists rather than narrating syntax (e.g., `// clock_timestamp() (not now()) keeps bottles added together in a stable order` in `server/data.ts:141`; `// Read the version first: any write landing during the reads below bumps it again` in `server/sync.ts:46`).
- Use section divider comments with box-drawing dashes in large modules (`// ── Care products ─────────────────────────` in `server/data.ts:80`, `// ── Derived, view-ready collections ──────` in `src/state/useWorkspace.ts:382`).

**JSDoc/TSDoc:**
- Use `/** ... */` doc comments on exported helpers, hooks, shared domain functions, and non-obvious interface fields (e.g., `src/types.ts`, `shared/inventory.ts`, `server/membership.ts`, `src/components/ui/Sheet.tsx`).

## Function Design

**Size & Structure:**
- Keep server route handlers thin by extracting SQL/domain helpers (`insertUnits`, `loadProduct`, `writableProduct`, `lockUnit`, `asRule` in `server/data.ts`) and pure rules into `shared/`.
- Use early returns and guard clauses (`if (!row) throw new HttpError(404, ...)`, `if (readOnly) return;`).
- Wrap multi-step database writes and row locks (`FOR UPDATE`) in `tx(async (q) => ...)` (`server/db.ts:67`), and perform external I/O like `signMedia()` or `purgeMedia()` *after* the transaction commits (`server/data.ts:258,404`).

**Parameters:**
- Pass the transaction query function `q: Sql = sql` as an optional parameter to shared server helpers so they work both standalone and inside `tx()` (`resolveWorkspaceMember`, `createSession`, `revokeAllSessions`).
- Keep React component props explicitly typed via `<ComponentName>Props` interfaces (`HealthDashboardProps` in `src/components/HealthDashboard.tsx:37`, `SheetProps` in `src/components/ui/Sheet.tsx:9`).

**Return Values:**
- Server API endpoints return named envelope objects (`{ me }`, `{ product }`, `{ item }`, `{ outfit }`, `{ log }`, `{ ok: true }`); `src/services/apiClient.ts` unwraps single-entity envelopes (`.then((r) => r.product)`) when returning to callers.
- Validation helpers return `string | null` where `null` means valid and a non-empty string is the user-facing error message (`validatePasswordStrength`, `purchaseDateError`, `undoFinishError`, `categoryError`).

## Module Design

**Exports:**
- Prefer named exports everywhere (`export const dataRouter = Router()`, `export function useWorkspace(...)`, `export const HealthDashboard: React.FC<...>`).
- Use `export default` only where framework conventions require it (`server/app.ts`, `api/index.ts`, `src/App.tsx`).

**Barrel Files:**
- Use `index.ts` barrel files sparingly for cohesive UI primitives and shared dashboard building blocks:
  - `src/components/ui/index.ts` re-exports `Button`, `Sheet`, `Field`, `TextInput`, `TextArea`, `inputClass`, `Badge`, `Skeleton`, `InlineError`, `ToastProvider`, `useToast`.
  - `src/components/shared/index.ts` re-exports `ScreenHeader`, `ChipBar`, `TodayRow`, `ItemCard`, `SeamlessCarousel`, `EmptyState`, `FilterSheet`, `SortAndReorderBar`, `useGridReorder`.
- Lazy-loaded screens in `src/App.tsx:35-44` use named exports adapted for `React.lazy` via `lazyWithRetry(() => import('./components/...').then((m) => ({ default: m.Component })))`.

---

*Convention analysis: 2026-12-12*
