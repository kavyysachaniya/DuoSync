# Requirements

## Milestone: Period & Cycle Tracker (Phase 1)

### Functional Requirements

- [x] **CYC-01 (Schema & Ownership)**: Store cycle periods (`user_cycle_periods`), daily cycle logs (`user_cycle_logs` with `date`, `flow`, `symptoms[]`, `note`), and cycle settings (`user_cycle_settings` with `average_cycle_length`, `average_period_length`, `share_with_partner`, `reminder_enabled`, `last_reminded_for_start`) in Neon PostgreSQL (`neon/migrations/0011_cycle_tracking.sql`). Personal write restricted exclusively to the owner; `share_with_partner` defaults to `TRUE`.
- [x] **CYC-02 (Pure Prediction Engine)**: Implement `shared/cycle.ts` with pure, unit-tested cycle math: rolling average cycle length & period length (using logged periods when >=2 cycles exist, falling back cleanly to saved defaults `28` / `5` days), current cycle day, phase classification (`period` | `follicular` | `ovulation` | `luteal`), predicted next period start/end dates, predicted fertile window & ovulation day, and supportive context labels.
- [x] **CYC-03 (Sync & API Endpoints)**: Expose `GET /api/data/cycle` (optional), sync inclusion in `GET /api/sync/all` (`cycleData` populated for own account and only populated for partner when owner's `gender === 'female'` AND `shareWithPartner === true`), plus owner-only write endpoints: start/end/delete period logs (`POST /api/data/cycle/periods`, `PATCH /api/data/cycle/periods/:id`, `DELETE /api/data/cycle/periods/:id`), upsert daily flow/symptoms/note (`PUT /api/data/cycle/daily`), and update cycle settings (`PUT /api/data/cycle/settings`), each bumping `data_version` cleanly.
- [x] **CYC-04 (Her Health Dashboard Bottom Card & Interactive Sheets)**:
  - Render ONLY on **Her Health Dashboard** (`profile.gender === 'female'`); never render on His Health Dashboard.
  - Positioned cleanly at the bottom of `HealthDashboard.tsx` below the Daily Log Note section using `#0A0A0F` surface, `border-white/[0.08]`, and `#f4a0c1` accents.
  - Glance card shows `CircularProgressRing` (Cycle Day / Period Day), countdown/phase label, 1-tap `Period Started` / `End Period` toggle for `selectedDate`, quick flow pills (`spotting`, `light`, `medium`, `heavy`) + quick symptom chips (`cramps`, `fatigue`, `bloating`, `headache`, `mood_swings`, `tender`, `cravings`), plus triggers for `"Calendar"` sheet (month calendar highlighting logged period days, predicted period window, and fertile/ovulation dates + recent cycles history) and `"Cycle Settings"` sheet (cycle length, period length, **"Share with partner"** switch defaulted ON, **"2-day reminder"** opt-in switch).
  - Partner read-only view (`readOnly === true` when He views Her Health Dashboard): shows a tasteful read-only status/countdown/phase & supportive context card when `shareWithPartner === true`, and hides cycle details cleanly when she toggles sharing OFF.
- [x] **CYC-05 (Pre-Period Opt-In Reminders)**: Integrate cycle reminders into `server/reminders.ts` (`runScheduledReminders`) so when `reminder_enabled === true` AND current local date is cleanly 2 days before (`daysUntilNextPeriod === 2`) the predicted next period start (and not already inside an active period), deduplicated push and/or email notifications are delivered once per predicted start date via `last_reminded_for_start`.

### Non-Functional & Quality Requirements

- [x] **CYC-06 (Verification)**: Full Node test suite covering cycle math (`shared/cycle.ts`), DB constraints & partner privacy API enforcement (`share_with_partner = false` omits from partner `/api/sync/all`, writes rejected on partner with `403 read_only`), and 2-day reminder deduplication; `npm run lint`, `npm test`, and `npm run build` pass cleanly; live Neon migration applied before production deploy.
