# DuoSync 3.1.0 implementation tracker

Branch `release/3.1.0`. One release at the end; nothing deploys until every task passes its tests.
Gate for each task: `npm run lint`, `npm test`, `npm run build`, plus a small browser check for UI changes.

**Overall progress: 8/8 tasks completed (100%)**

| ID | Task | Priority | Complexity | Status | % |
|---|---|---|---|---|---|
| T1 | Application versioning | High | Easy | Completed | 100 |
| T2 | Photo adjustment and rotation | Medium | Easy–Medium | Completed | 100 |
| T3 | Notification deletion | Medium | Easy–Medium | Completed | 100 |
| T4 | Skincare bottle undo | High | Medium | Completed | 100 |
| T5 | Outfit suggestion responses | Medium | Medium–Hard | Completed | 100 |
| T6 | Persistent login / sign-out bug | Critical | Hard | Completed | 100 |
| T7 | Web Push and daily reminders | High | Hard | Completed | 100 |
| T8 | Stability and screen glitches | High | Hard | Completed | 100 |

## Task details

### T1 — Application versioning
- Files changed: `shared/version.ts`, `scripts/release.ts`, `docs/RELEASING.md`, `server/app.ts`, `package.json`, `package-lock.json`, `tests/version.test.ts`
- Tests passed: lint, build, 121/121 tests (3 new: bump sequence, 3.9.9 limit, API = package version); `npm run release -- --dry-run` shows 3.1.0 -> 3.1.1
- Blockers / dependencies: none

### T2 — Photo adjustment and rotation
- Files changed: `src/utils/cropMath.ts`, `src/utils/imageCropper.ts`, `src/components/forms/PhotoAdjustSheet.tsx`, `forms/photo.tsx`, `skin/ProductDetailSheet.tsx`, `AccountModal.tsx`, `tests/crop-math.test.ts`
- Tests passed: lint, build, 126/126 tests (5 new crop geometry); browser 34/34 at 390x844 and 320x568: nothing uploads before confirm, cancel, drag, zoom, rotation visible in saved pixels, 750x1000 and 800x800 output
- Blockers / dependencies: none

### T3 — Notification deletion
- Files changed: `neon/migrations/0003_notification_delete.sql`, `server/notifications.ts`, `server/me.ts`, `SwipeToDelete.tsx`, `NotificationInbox.tsx`, `App.tsx`, `apiClient.ts`, `tests/notifications.test.ts`
- Tests passed: lint, build, 130/130 tests (4 new: ownership, persistence, unread count, not re-created by sync); browser 14/14: touch swipe, delete only on button press, mouse hover and keyboard alternative. Also fixed the inbox refetch loop (found in audit, T8)
- Blockers / dependencies: migration `0003` must be applied before release

### T4 — Skincare bottle undo
- Files changed: `shared/inventory.ts`, `server/data.ts`, `apiClient.ts`, `useWorkspace.ts`, `ProductDetailSheet.tsx`, `UnitSheets.tsx`, `tests/bottle-undo.test.ts` (no migration)
- Tests passed: lint, build, 136/136 tests (6 new: restore, history, repeat, swap, finish-and-open reversal, ownership); browser 11/11: Undo, swap question, cancel, persistence after refresh
- Blockers / dependencies: none

### T5 — Outfit suggestion responses
- Files changed: `neon/migrations/0004_outfit_responses.sql`, `server/notifications.ts`, `server/outfitReminders.ts`, `server/sync.ts`, `server/data.ts`, `SuggestionDetail.tsx`, `NotificationInbox.tsx`, `types.ts`, `apiClient.ts`, `utils/remindTimes.ts`, tests
- Tests passed: lint, build, 147/147 tests (11 new: both directions, history, duplicates, reminders due/not due/cancelled, ownership, legacy call); browser 15/15 at 390 and layout at 320. Reminder delivery while the app is closed arrives with T7
- Blockers / dependencies: migration `0004`; builds on T3

### T6 — Persistent login / sign-out bug
- Files changed: `neon/migrations/0005_session_rotation.sql`, `server/authn.ts`, `server/auth.ts`, `server/config.ts`, `apiClient.ts`, `App.tsx`, `tests/sessions.test.ts`, `tests/api-client.test.ts`, `tests/security.test.ts` (replay test now uses the new token first)
- Tests passed: lint, build, 170/170 tests (23 new: restart, new instance, expired access token, concurrent and lost refresh, replay, revoked, logout, expired, database failure, client outcomes); browser 14/14: offline and 502 outages, two tabs, revoked session, explicit logout
- Blockers / dependencies: migration `0005`

### T7 — Web Push and daily reminders
- Files changed: `neon/migrations/0006_push.sql`, `server/push.ts`, `server/pushDelivery.ts`, `server/reminders.ts`, `server/cron.ts`, `server/notifications.ts`, `server/outfitReminders.ts`, `public/sw.js`, `services/push.ts`, `components/Reminders.tsx`, onboarding, account, `vercel.json`, `.env.example`, `docs/PUSH_NOTIFICATIONS.md`, tests; added `web-push`
- Tests passed: lint, build, 194/194 tests (24 new); browser 18/18 (setup, account, denied, taps, sign-out); real delivery 3/3 in desktop Chrome on localhost (FCM subscription, send, notification shown). First subscription on a new profile took 44 s, so the wait limit is 60 s
- Real-device test (Chrome on Android, 2026-12-01, after 3.1.1): test notification arrived at once; the daily reminder set for 5:25 PM IST arrived on time (server record shows it sent that day)
- Blockers / dependencies: migration `0006`; `VAPID_*` and `CRON_SECRET` in Vercel; real-device test only possible after release

### T8 — Stability and screen glitches
- Files changed: `App.tsx`, `design/hooks.ts` (the inbox refetch loop was fixed with T3)
- Tests passed: lint, build, 194/194 tests; browser stress run: 216 rapid actions leave one screen, no duplicate dialogs, no console errors, one heartbeat when idle, tapped notification replaces open sheets, late sync cannot undo a sign-out; midnight rollover 2/2
- Blockers / dependencies: runs last, over everything above

## Release checklist
- [x] Confirm `.env` points to the live database (read-only check: both live test accounts found)
- [ ] Neon backup branch — skipped by owner’s decision (the connected Neon account cannot see the live project; changes are add-only)
- [x] `npm run db:migrate` (0003–0006) on 2026-12-01; row counts identical before and after
- [x] Vercel variables: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `CRON_SECRET` (added by owner)
- [x] Merge to `main`, push, confirm deployment, version and schedule
- [x] Real-device push test (completes T7)
