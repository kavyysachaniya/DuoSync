# Phase 1: Period & Cycle Tracker — Context

## Locked Design Decisions (From User)

1. **Placement & Visibility:**
   - Integrated cleanly at the bottom of `HealthDashboard.tsx` ONLY when `profile.gender === 'female'` ("Her Dashboard").
   - Never shown on Male Health Dashboard (`His Dashboard`).
   - Styled seamlessly with DuoSync's `#0A0A0F` obsidian cards, `border-white/[0.08]`, and Her accent (`#f4a0c1`), keeping all 4 existing Health vitals untouched.

2. **Two-Partner Read-Only Mode:**
   - `share_with_partner` defaults to **`true` (ON)**.
   - She can toggle sharing OFF/ON anytime inside Cycle Settings.
   - When ON and He views Her Health Dashboard (`readOnly === true`), he sees a respectful read-only overview (current phase, cycle day / days until next period, optional supportive logged-today summary) with zero edit controls.
   - When OFF, the server MUST NOT return her cycle data in his `GET /api/sync/all` payload, and the partner view cleanly omits the card.
   - Only the female account herself (`self`) may create/update/delete cycle periods, daily logs, or cycle settings (`403 read_only` for partner).

3. **Full Cycle Features:**
   - Start/End period logging for `selectedDate` (plus ability to edit/delete logged periods in Calendar / History sheet).
   - Daily flow intensity (`none` | `spotting` | `light` | `medium` | `heavy`) and symptom chips (`cramps`, `fatigue`, `bloating`, `headache`, `mood_swings`, `tender`, `cravings`, `acne`, etc.).
   - Interactive Calendar sheet showing logged periods, predicted next period dates, and predicted ovulation / fertile window across months, plus past cycle lengths.
   - Custom default cycle length (`21..45`, default `28`) & period length (`2..10`, default `5`), overridden gracefully by rolling average once >=2 completed/started cycles exist.

4. **Pre-Period Reminders:**
   - Opt-in switch (`reminder_enabled`, default `false` or configurable cleanly inside Cycle Settings) sends push notification and/or email (matching her enabled notification channels) **2 days before** her predicted next period start, deduplicated per predicted start date via `last_reminded_for_start`.
