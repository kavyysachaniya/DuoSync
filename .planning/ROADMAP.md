# Roadmap

## Overview

Single cohesive phase adding the full Period & Cycle Tracker for Her Health Dashboard with two-partner read-only sync, interactive calendar & logging sheets, and opt-in 2-day pre-period push/email reminders.

## Phases

### Phase 1: Period & Cycle Tracker (`01-period-cycle-tracker`)
**Goal:** Ship end-to-end period & cycle tracking on Her Health Dashboard backed by Neon PostgreSQL, shared prediction math, interactive calendar/logging UI, partner visibility control (default ON, toggleable OFF), and opt-in 2-day reminders.
**Requirements:** CYC-01, CYC-02, CYC-03, CYC-04, CYC-05, CYC-06
**Plans:** 2 plans
- [ ] `01-01-PLAN.md` — Neon SQL migration 0011, `shared/cycle.ts` prediction math, owner-only `/api/data/cycle/*` & `/api/sync/all` integration, and 2-day pre-period push/email reminders
- [ ] `01-02-PLAN.md` — Client sync (`types`, `apiClient`, `useWorkspace`), Her/His `PeriodTrackerCard`, `CycleCalendarSheet`, `CycleSettingsSheet` in `HealthDashboard.tsx`, and `tests/cycle.test.ts`
**Status:** Planned / Ready to execute
