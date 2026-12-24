# DuoSync — Planned Future Updates & Enhancements

Saved roadmap of approved future improvements and quality-of-life features — **all 6 items implemented (v4.3.7)** alongside the unified Notification Centre Preferences dropdown.

---

## 1. Same-Day / 2-Hour-Before Upcoming Date Reminders — **Implemented**
- Added `Same-Day / 2h Before` reminder delivery inside [server/dateReminders.ts](server/dateReminders.ts) respecting `Asia/Kolkata` (`planned_time` − 2h, or `09:00 AM` morning alert when time is unset), Surprise Mode masking, and `same_day_notified_at` deduplication.
- Exposed clean toggles in [UpcomingDatesView.tsx](src/components/dates/UpcomingDatesView.tsx) and covered end-to-end in [tests/dates-api.test.ts](tests/dates-api.test.ts).

---

## 2. Inline Accept / Counter-Date Actions in Activity Inbox — **Implemented**
- Added inline **Accept**, **Suggest Date**, **Decline**, and **Chat** controls directly on `date_request` and `date_request_reply` notification cards inside [NotificationInbox.tsx](src/components/NotificationInbox.tsx).
- Kept `DatesDashboard` and Activity cards synced immediately via workspace sync triggers.

---

## 3. Pre-Upload MD5 / Name Deduplication & Smarter 50-Photo Batching — **Implemented**
- Updated [datesUploadQueue.tsx](src/state/datesUploadQueue.tsx) and [MemoryDetailSheet.tsx](src/components/dates/MemoryDetailSheet.tsx) to split selections larger than 50 photos into consecutive 50-photo waves without dropping later items.
- Added pre-upload file name + size deduplication against both `existingPhotos` and already-queued items before initializing Drive uploads.

---

## 4. Persistent Offline Health Retry Queue — **Implemented**
- Updated [healthSyncQueue.ts](src/state/healthSyncQueue.ts) and [useWorkspace.ts](src/state/useWorkspace.ts) to persist unsaved Health updates (`Water`, `Steps`, `Sleep`, `Weight`, `Notes`) to `localStorage` keyed by `userId` and automatically replay them on app startup or when network connectivity returns (`online` event).

---

## 5. Photo Attribution & Romantic Captions in Memories — **Implemented**
- Added `caption` on `date_memory_photos` ([0024_next_updates.sql](neon/migrations/0024_next_updates.sql)) and `uploadedByName` joins in [server/dates.ts](server/dates.ts), with `PATCH /api/dates/photos/:photoId`.
- Surfaced `Added by <Name> · <Date>` attribution and inline caption editing inside [MemoryLightbox.tsx](src/components/dates/MemoryLightbox.tsx) and subtle captions on masonry tiles in [MemoryDetailSheet.tsx](src/components/dates/MemoryDetailSheet.tsx).

---

## 6. Surviving-Partner Cleanup on Account Deletion — **Implemented**
- Updated `DELETE /api/auth/account` in [server/auth.ts](server/auth.ts) to revoke `workspace_google_drive` tokens and clear caches when the last workspace member deletes their account, trash orphaned personal Drive files when a partner remains, and unlock any active `is_surprise` dates created by the departing user.

---

## Bonus: Unified Notification Preferences Dropdown — **Implemented**
- Added [NotificationPersonalizationDropdown.tsx](src/components/NotificationPersonalizationDropdown.tsx) inside [NotificationInbox.tsx](src/components/NotificationInbox.tsx) so users can manage Device Push (`BellToggle` + Test Push), Dates Push & Emails, Daily Vitals Push & Time & Emails, Partner Cycle Alerts & 2-Day Cycle Reminder, Skin Routine Push & Day/Night Times, Fits Push, and Chat Push from one compact dropdown, enforced server-side via `date_push_alerts`, `fit_push_alerts`, and `skin_push_alerts`.
