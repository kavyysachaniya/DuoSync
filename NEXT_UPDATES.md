# DuoSync — Planned Future Updates & Enhancements

Saved roadmap of approved future improvements and quality-of-life features to build next.

---

## 1. Same-Day / 2-Hour-Before Upcoming Date Reminders
**Status:** Schema & API flags (`remind_same_day`, `same_day_notified_at`) already exist in PostgreSQL and `server/dates.ts`.  
**Remaining Work:**
- Add `Same-Day / 2h Before` reminder logic inside [server/dateReminders.ts](server/dateReminders.ts) respecting each partner's `Asia/Kolkata` (or profile) timezone and planned time (`planned_time`, defaulting to morning summary when time is unset).
- Expose a clean toggle in [UpcomingDatesView.tsx](src/components/dates/UpcomingDatesView.tsx) alongside the existing reminder settings.
- Add end-to-end reminder delivery and deduplication tests in `tests/dates-api.test.ts`.

---

## 2. Inline Accept / Counter-Date Actions in Activity Inbox
**Status:** Currently tapping a Date Invite or Counter-Proposal notification in [NotificationInbox.tsx](src/components/NotificationInbox.tsx) closes the inbox and jumps to `Dates`.  
**Planned Enhancement:**
- Render inline **Accept**, **Suggest Another Date**, **Decline**, and **Chat** controls directly on `date_request` and `date_request_reply` notification cards inside the Activity inbox.
- Keep `DatesDashboard` pending invite cards and Activity cards live-synced via `workspaces.data_version`.

---

## 3. Pre-Upload MD5 / Name Deduplication & Smarter 50-Photo Batching
**Status:** Batch upload cap is now 50 photos with a soft info notice if more than 50 are picked.  
**Planned Enhancement:**
- Automatically split selections larger than 50 files into consecutive 50-photo waves instead of stopping after the first 50.
- Compute lightweight file size/hash checks against existing `date_memory_photos` before uploading to Drive so re-picking the exact same photo warns or skips duplicates automatically.

---

## 4. Persistent Offline Health Retry Queue
**Status:** [healthSyncQueue.ts](src/state/healthSyncQueue.ts) now automatically retries transient network/5xx failures up to 2 times in memory.  
**Planned Enhancement:**
- Persist unsaved Health updates (Water, Steps, Sleep, Weight, Notes) to `localStorage` keyed by `userId` and replay them automatically when the PWA regains connectivity or launches after offline edits.

---

## 5. Photo Attribution & Romantic Captions in Memories
- Show who uploaded each memory photo (`Kavy` / `Sneha`) and capture timestamp inside [MemoryLightbox.tsx](src/components/dates/MemoryLightbox.tsx) and [MemoryDetailSheet.tsx](src/components/dates/MemoryDetailSheet.tsx).
- Add an optional per-photo caption / memory snippet saved alongside each `date_memory_photos` record.

---

## 6. Surviving-Partner Cleanup on Account Deletion
- Inside `DELETE /api/auth/account` ([server/auth.ts](server/auth.ts)):
  - Revoke and remove `workspace_google_drive` tokens if the deleting user is the last remaining workspace member.
  - Trash/remove the deleted user's personal `drive_file_id`s when removing their media.
  - Reassign or unlock any `is_surprise` dates (`created_by` becoming `NULL`) so the surviving partner is never permanently locked out of editing or deleting them.
