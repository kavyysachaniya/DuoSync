---
phase: 01-period-cycle-tracker
plan: 01
subsystem: database, api, reminders
tags: [postgres, pglite, express, zod, typescript, web-push, email]

# Dependency graph
requires: []
provides:
  - "PostgreSQL schema for user_cycle_settings, user_cycle_periods, and user_cycle_logs (migration 0011)"
  - "Pure shared cycle prediction, phase classification, fertile/ovulation window, and validation engine (shared/cycle.ts)"
  - "Owner-only /api/data/cycle/* CRUD & settings routes and privacy-gated /api/sync/all cycleData payload"
  - "Opt-in 2-day pre-period push and email reminders integrated into runScheduledReminders"
affects:
  - 01-02 (client API, state, and Her Dashboard Cycle UI)
  - 01-03 (cycle unit and integration test suite)

tech-stack:
  added: []
  patterns:
    - "Female-owner write enforcement via requireFemaleOwner + 403 read_only vs 404 not_found partner isolation"
    - "Atomic conditional UPDATE claim on user_cycle_settings.last_reminded_for_start for idempotent cron reminder delivery"
    - "Dual-driver DATE normalization via ::text SQL cast and ymd() serializer"

key-files:
  created:
    - neon/migrations/0011_cycle_tracking.sql
    - shared/cycle.ts
    - server/cycle.ts
  modified:
    - server/serialize.ts
    - server/data.ts
    - server/sync.ts
    - server/email.ts
    - server/reminders.ts
    - server/cron.ts

key-decisions:
  - "Aligned SQL cycle_periods_max_span (end_date - start_date <= 19) with shared/cycle.ts validatePeriodRange (max 20 inclusive days)."
  - "Cast last_reminded_for_start::text in server/reminders.ts and normalize via ymd() so PGlite Date objects and Neon strings compare identically."
  - "Used zDate.refine(isValidYmd) in server/cycle.ts so invalid calendar dates like 2026-02-30 fail cleanly with 400 validation_error."

patterns-established:
  - "Cycle bundle privacy boundary: self populated only when gender === 'female', partner populated only when partner.gender === 'female' and share_with_partner !== false (masking reminderEnabled)."

requirements-completed:
  - CYC-01
  - CYC-02
  - CYC-03
  - CYC-05

duration: 6min
completed: 2026-12-12
status: complete
---

# Phase 1 Plan 01: Cycle Schema, Engine, API & Pre-Period Reminders Summary

**PostgreSQL cycle schema (migration 0011), pure shared cycle prediction engine (`shared/cycle.ts`), owner-only `/api/data/cycle/*` endpoints with privacy-gated `/api/sync/all`, and deduplicated 2-day pre-period push/email reminders**

## Performance

- **Duration:** 6 min
- **Tasks:** 3
- **Files created:** 3 (`neon/migrations/0011_cycle_tracking.sql`, `shared/cycle.ts`, `server/cycle.ts`)
- **Files modified:** 6 (`server/serialize.ts`, `server/data.ts`, `server/sync.ts`, `server/email.ts`, `server/reminders.ts`, `server/cron.ts`)

## Accomplishments
- Created `neon/migrations/0011_cycle_tracking.sql` defining `user_cycle_settings`, `user_cycle_periods`, and `user_cycle_logs` with `CHECK` constraints, unique indexes, and cascading foreign keys.
- Implemented `shared/cycle.ts` with zero DOM/Node imports providing UTC-safe date helpers (`isValidYmd`, `addDaysUtc`, `diffDays`), rolling cycle/period averages (`>=2` sample threshold with fallback to defaults `28`/`5`), phase classification (`period`, `follicular`, `ovulation`, `luteal`), fertile/ovulation windows, calendar day classification (`logged_period` > `predicted_period` > `ovulation` > `fertile`), and overlap/range validation (`validatePeriodRange`).
- Built `server/cycle.ts` and `server/serialize.ts` serializers (`toCycleSettings`, `toCyclePeriod`, `toCycleDailyLog`), mounting `/api/data/cycle` in `server/data.ts` and integrating `cycleData: { self, partner }` into `GET /api/sync/all` in `server/sync.ts`.
- Added `cycleReminderEmail` in `server/email.ts`, `sendDueCycleReminders` in `server/reminders.ts`, and `cycle` sent-count logging in `server/cron.ts`.

## Task Commits

Left uncommitted in working tree per orchestrator instruction ("Do NOT commit/push git yet — leave clean files in working tree").

## Files Created/Modified
- `neon/migrations/0011_cycle_tracking.sql` - Schema for `user_cycle_settings`, `user_cycle_periods`, and `user_cycle_logs`
- `shared/cycle.ts` - Pure cycle prediction math, phase classification, calendar helpers, and validation
- `server/serialize.ts` - Added `toCycleSettings`, `toCyclePeriod`, and `toCycleDailyLog`
- `server/cycle.ts` - Owner-only `/api/data/cycle/*` router and `loadCycleBundle` helper
- `server/data.ts` - Mounted `dataRouter.use('/cycle', cycleRouter)`
- `server/sync.ts` - Included privacy-gated `cycleData: { self, partner }` in `GET /api/sync/all`
- `server/email.ts` - Added `cycleReminderEmail` template
- `server/reminders.ts` - Added `CYCLE_REMINDER_MESSAGE`, `sendDueCycleReminders`, and integrated into `runScheduledReminders`
- `server/cron.ts` - Updated `[reminders]` log line to include `cycle ${result.cycle.sent}`

## Decisions Made
- Aligned SQL `cycle_periods_max_span` (`end_date - start_date <= 19`) with `shared/cycle.ts` `validatePeriodRange` (`MAX_PERIOD_SPAN_DAYS = 20` inclusive days) so boundary validation is identical across Postgres and TypeScript.
- Cast `s.last_reminded_for_start::text AS last_reminded_for_start` in `server/reminders.ts` and normalized with `ymd()` to prevent PGlite `Date` objects from failing strict string comparisons.
- Refined `zDate` with `isValidYmd` in `server/cycle.ts` so non-existent calendar dates (e.g., `2026-02-30`) return `400 validation_error` before hitting Postgres.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing Critical] Added strict calendar date validation (`isValidYmd`) on cycle route inputs**
- **Found during:** Task 2 (`server/cycle.ts` Zod schemas)
- **Issue:** `zDate` only checked regex `/^\d{4}-\d{2}-\d{2}$/`, which would let invalid calendar dates like `2026-02-30` reach PostgreSQL and fail with an unhandled SQL error.
- **Fix:** Added `const zValidDate = zDate.refine(isValidYmd, 'Invalid calendar date')` for period and daily log route schemas.
- **Files modified:** `server/cycle.ts`
- **Verification:** `npm run lint` passed cleanly.

**2. [Plan Checker Polish] Aligned max period span constraint and PGlite DATE normalization**
- **Found during:** Plan execution (checker polish notes)
- **Issue:** `end_date - start_date <= 20` allowed 21 inclusive days vs `validatePeriodRange` allowing 20; PGlite returns `Date` objects for `DATE` columns.
- **Fix:** Updated SQL `cycle_periods_max_span` to `(end_date - start_date) <= 19` and selected `s.last_reminded_for_start::text AS last_reminded_for_start` with `ymd()` normalization in `server/reminders.ts`.
- **Files modified:** `neon/migrations/0011_cycle_tracking.sql`, `server/reminders.ts`
- **Verification:** `npm run lint` and `npm test` (234/234 passing) verified migration and runtime execution.

## Issues Encountered
None.

## User Setup Required
None - no external service configuration required.

## Verification
- `npm run lint` (`tsc --noEmit`): passed (exit 0)
- `npm test` (`tsx --test "tests/**/*.test.ts"`): 234/234 tests passed across 48 suites (0 failed, 0 skipped)

## Self-Check: PASSED
- Created files verified on disk: `neon/migrations/0011_cycle_tracking.sql`, `shared/cycle.ts`, `server/cycle.ts`
- Modified files verified on disk: `server/serialize.ts`, `server/data.ts`, `server/sync.ts`, `server/email.ts`, `server/reminders.ts`, `server/cron.ts`
- TypeScript check (`npm run lint`) and full PGlite integration suite (`npm test`) verified passing.
