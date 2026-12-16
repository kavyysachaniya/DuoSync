# DuoSync `v4.0.0` — Dates Section Specification

**Status:** Planned — Specification Finalized (Ready for Future Implementation)  
**Target Release:** `v4.0.0` (`scripts/release.ts` / major bump when ready)  
**Purpose:** Create a private, romantic, Apple-like shared relationship space where both partners preserve memories, plan upcoming dates, and collaborate on future date ideas — with full-resolution photo backups stored safely in a dedicated Google Drive account.

---

## 1. Real Codebase & Stack Alignment

Unlike generic boilerplate stacks (Next.js / Prisma), DuoSync runs on:
- **Frontend:** React 19 + TypeScript + Vite + Tailwind v4 + Motion (`motion/react`)
- **Backend API:** Express (`server/`) deployed via Vercel Serverless Functions (`api/index.ts`)
- **Database:** Neon PostgreSQL (`@neondatabase/serverless`) managed via ordered SQL migrations (`neon/migrations/*.sql`, latest is `0016_chat_preferences_and_replies.sql`; this feature starts at `0017_dates_v4.sql`)
- **Media Storage:** Private Neon Object Storage (`@aws-sdk/client-s3` in `server/storage.ts`) tracked via `media_objects`
- **Real-Time / Background:** `workspaces.data_version` sync sequence + `vercel.json` cron (`*/15 * * * *` -> `/api/cron/reminders`) + `NotificationInbox` (`notifications` + `chat_threads`) + Web Push (`web-push`)

All schemas, routes, uploads, and UI specifications below are designed directly for this exact architecture.

---

## 2. Locked Product & Architecture Decisions

| Area | Final Decision |
|---|---|
| **Google Drive Auth** | **Couple-connected Google Drive in DuoSync Settings** (`AccountModal` -> Workspace Settings). Each couple connects one shared/dedicated Google account via OAuth once; encrypted refresh token is stored server-side per workspace in Neon Postgres. |
| **Photo Upload & Display** | **Direct-to-Drive Resumable Upload + Cached Neon S3 Thumbnails.** Backend mints a Google Drive resumable upload URL so full-res phone photos (`4MB–15MB+`) bypass Vercel's `4.5MB` limit cleanly; a lightweight `~80KB` WebP/JPEG thumbnail is cached in private Neon S3 (`media_objects`) for instant gallery grids; full-res originals stream via authenticated `/api/dates/photos/:id/original` (or open in Google Drive). |
| **Main Navigation & Couple Access** | **4th main nav tab** (`Health \| Skin \| Fits \| Dates`). Because Dates is a shared couple space, the top partner switcher turns into a **"Both of Us"** stacked-avatar pill while on `Dates`, and both partners have equal read/write access. |
| **3-Stage Lifecycle** | **Connected 1-tap pipeline:** Accepting a Date Idea Request creates a `Confirmed` **Upcoming Date** (keeping the Idea tagged `Scheduled`). Marking an Upcoming Date `Completed` offers a 1-tap **"Turn into a Memory"** sheet prefilled with title, date/time, venue, and notes so partners only need to add photos. |
| **Partner Requests & Counter-Proposals** | **Full Activity Inbox + Push + Pending Invite card in Dates.** Receivers can **Accept**, **Decline**, or **Suggest another date** (which updates the proposed date/note and passes the turn back cleanly for counter-approval), plus an optional **"Chat about this date"** link into `chat_threads`. |
| **Rename & Delete Sync** | **Track by immutable Drive IDs (`drive_folder_id`, `drive_file_id`).** Renaming a memory updates its Drive folder name (and moves year folders if the year changes). Deleting a photo or memory in DuoSync moves the corresponding Drive file/folder to **Google Drive Trash** (`trashed: true`, 30-day safety net) rather than irreversible hard-delete. |
| **Date Idea Reference Images** | Optional inspiration images for Future Date Ideas also live in Google Drive under `DuoSync Memories/_Ideas/<Idea Title>/` (plus optional Neon S3 thumbnail cache), keeping 100% of Dates images inside the connected Drive. |
| **Upcoming Date Reminders** | Optional **1-day-before** and **same-day / 2-hour-before** push reminder toggle on Upcoming Dates, reusing the existing `/api/cron/reminders` 15-minute cron in `vercel.json` at zero extra cron quota cost. |

---

## 3. Navigation & Shared Couple Space UX

- Extend `TopNavSection` in `src/types.ts` from `'health' | 'skin' | 'wardrobe'` to `'health' | 'skin' | 'wardrobe' | 'dates'`.
- Update the mobile bottom navbar pill in `src/App.tsx` (`grid-cols-4`, indicator width `calc((100% - 12px) / 4)`) and desktop nav bar to add **Dates** (heart/calendar bookmark icon).
- Add `'duosync_dates_active_tab'` (`'memories' | 'upcoming' | 'ideas'`) to `UI_PREF_KEYS` in `src/App.tsx`.
- **Top Header Behavior on `Dates`:**
  - Hide the `His` / `Her` read-only toggle while `activeSection === 'dates'`.
  - Render a soft **"Both of Us"** pill displaying both partner avatars side-by-side (or a single avatar if solo before linking).
  - Visual tone: calm obsidian surface (`#0A0A0F`), hairline `border-white/[0.08]`, soft romantic accents (warm rose/blush & champagne highlights while preserving system fonts & reduced-motion support).

---

## 4. Feature Specification by Sub-Section

### 4.1 Journal / Memories (`memories`)
A living relationship scrapbook of shared experiences, ordered newest-first (with year dividers like `2026`, `2025` and instant search/filter by title, venue, or year).

**Memory Fields (minimal mandatory fields — only `title` or auto-generated `"Untitled Memory"`, everything else optional):**
- **Title** (e.g., `"Marine Drive Sunset"`)
- **Cover Photo** (auto-picks first uploaded photo unless user marks another photo as cover)
- **Date & Optional Time** (`memory_date` `YYYY-MM-DD`, optional `memory_time` `HH:MM`)
- **Location / Venue** (e.g., `"Carter Road, Bandra"`)
- **Where We Went / Summary** (short venue/place notes)
- **What We Did / Moments & Notes** (free-form romantic notes / little highlights)
- **Gallery Photos** (`N` photos attached in Google Drive + cached thumbnails)
- **Optional Source Link** (`source_upcoming_id` if converted from an Upcoming Date)

**Gallery & Lightbox UX:**
- **Quick Photo Drop:** Select 1–10 photos from camera roll -> sequential resumable direct-to-Drive upload with per-photo progress ring -> immediate optimistic gallery display using local/Neon S3 thumbnails.
- **Cover Selection:** 1 tap `"Set as cover"` on any gallery photo.
- **Full-Screen Lightbox:** Swipeable left/right full-screen viewer with smooth spring transitions, double-tap/pinch zoom, caption/note view, `"Load Full Resolution"` / streaming original from `/api/dates/photos/:id/original`, `"Delete"` (moves Drive file to Trash), and `"Open Folder in Google Drive"` button (`webViewLink` fallback).

---

### 4.2 Upcoming / Planned Dates (`upcoming`)
Clean, zero-clutter planner for confirmed and tentative plans.

**Entry Fields:**
- **Title / Planned Activity** (e.g., `"Pottery Workshop + Coffee"`)
- **Date & Optional Time** (`planned_date`, `planned_time`)
- **Destination / Venue** (optional)
- **Notes / Outfit / Prep Details** (optional)
- **Status:** `'planned' | 'confirmed' | 'completed'`
- **Reminder Toggle:** `remind_day_before` (boolean, default `true`), `remind_same_day` (boolean, default `true`)
- **Optional Origin:** `source_idea_id` (linked back to the Future Date Idea if converted)

**Key Interactions:**
- Tapping status toggles smoothly between `Planned`, `Confirmed`, and `Completed`.
- When marked **`Completed`**, an inline card prompt offers **1-tap `"Preserve as Memory ✨"`**: creates a `date_memories` draft prefilled with title, date, time, venue, and notes, switches cleanly to `Memories`, and opens the photo uploader right away.

---

### 4.3 Future Date Ideas & Partner Requests (`ideas`)
A shared wishlist of places, activities, and dreams either partner saves — before a date is locked in.

**Idea Fields:**
- **Title** (required, concise)
- **Optional Reference Image** (stored in Drive `_Ideas/<Title>/` + Neon S3 thumbnail; not forced)
- **Description / Why It Sounds Fun** (optional)
- **Estimated Budget** (optional text or amount in workspace currency, e.g. `₹1,500`)
- **Category / Vibe Tags & Notes** (optional, e.g., `Cozy`, `Food`, `Outdoors`, `Weekend`)
- **Status Badge:** `'wishlist' | 'requested' | 'scheduled'` (`scheduled` badge stays visible once accepted into Upcoming so wishlist history feels rewarding)

**Partner Date Request Flow ("Make this our next date?"):**
1. Partner taps **"Invite Partner"** on any Idea.
2. Sheet opens with:
   - Proposed Date (required) + Optional Time
   - Personal Message (prefilled warm placeholder like *"I've been wanting to visit this place with you. Can we make this our next date? ❤️"*, editable)
3. Sending creates:
   - A `date_idea_requests` row (`status: 'pending'`, `awaiting_user_id: partnerId`)
   - An actionable notification in partner's **`Activity` Inbox** + **Web Push** alert (respecting push prefs; email off by default)
   - A **"Pending Invite"** card pinned at the top of `Dates` for both partners
4. **Partner Response Options (Inside Activity Notification OR Dates Pending Invite Card):**
   - **Accept ❤️:** Marks request `accepted`, automatically creates a `Confirmed` `upcoming_dates` entry prefilled with the Idea details + accepted date/time, updates Idea badge to `scheduled`, and pushes confirmation notification back to sender.
   - **Suggest Another Date 📅:** Lets responder propose `proposed_date`, optional `proposed_time`, and a sweet note; updates `status: 'countered'` and flips `awaiting_user_id` back to the original requester so they can Accept or counter smoothly.
   - **Decline Gently:** Marks `declined` with optional note and returns Idea cleanly to `wishlist`.
   - **Chat About This Date 💬:** Optional 1-tap button to open/create a contextual thread in `chat_threads`.

---

## 5. Google Drive Storage, OAuth & Privacy Architecture

### 5.1 Folder Hierarchy in the Shared Google Drive
```text
DuoSync Memories/                       (stored workspace.drive_root_folder_id)
├── 2026/                               (drive_year_folders JSON map / lookup)
│   ├── First Date/                     (memory.drive_folder_id)
│   │   ├── cover.jpg                   (photo.drive_file_id)
│   │   ├── photo-1.jpg
│   │   └── photo-2.jpg
│   └── Valentine's Day/
│       └── ...
├── 2027/
│   └── ...
└── _Ideas/                             (optional Date Idea reference images)
    └── Rooftop Pottery/
        └── ref-1.jpg
```
- **Folder & File Collision Safety:** Always store & mutate by **Google Drive IDs** (`drive_root_folder_id`, `drive_folder_id`, `drive_file_id`), never assuming unique folder names. If two memories share a title, Drive allows same-named folders with unique IDs cleanly (or append short suffix if desired).
- **Rename / Year Move Sync:** Editing a memory's title calls `files.update(driveFolderId, { name })`. Changing its year creates/finds the target year folder under `DuoSync Memories/` and updates `addParents` / `removeParents`.
- **Trash on Delete:** Deleting a photo or memory sets `trashed: true` via Google Drive API (`files.update`), giving a 30-day recovery bin inside Google Drive, and deletes the corresponding Neon S3 thumbnail object cleanly.

### 5.2 OAuth Setup, Token Security & 7-Day Token Pitfall Prevention
- **OAuth Scope:** Prefer **`https://www.googleapis.com/auth/drive.file`** (only sees & manages folders/files DuoSync itself creates, never touches unrelated Drive files on the Google account!). Request `access_type=offline` and `prompt=consent`.
- **Important Google Cloud Console Requirement:** In Google Cloud Console, set OAuth Consent Screen to **In Production** (or verified) rather than leaving it in *Testing*; apps left in *Testing* revoke refresh tokens every **7 days**. (An unverified external Production app only prompts a one-time `"Go to DuoSync (unsafe)"` screen when connecting the couple's dedicated Drive account, and issues a permanent refresh token.)
- **Server-Side Encryption:** Encrypt `refresh_token` at rest in Postgres using AES-256-GCM (`DATES_DRIVE_TOKEN_KEY` / server secret in Vercel env) before storing in `workspace_google_drive`. Never send Google OAuth tokens or client secrets to the browser.
- **CSRF-Safe OAuth Connect Flow:** `GET /api/dates/drive/connect` verifies user session + workspace membership, signs a short-lived HMAC `state` cookie/token (`workspaceId`, `userId`, `nonce`), and redirects to Google OAuth -> `GET /api/dates/drive/callback` verifies `state`, exchanges code, ensures `DuoSync Memories/` folder exists, saves encrypted token + connected email/display info, and returns safely to DuoSync Settings.

### 5.3 Resumable Full-Res Uploads + Authenticated Previews
1. **Upload Init (`POST /api/dates/photos/upload-init`):**
   - Authenticated DuoSync endpoint checks workspace membership & memory/idea ownership.
   - Server uses cached short-lived Google Access Token to start a Google Drive Resumable Upload session (`POST https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable`, passing `Origin` header from DuoSync's `APP_URL` so Google returns `Access-Control-Allow-Origin`).
   - Returns `{ uploadUrl, targetName }` plus a presigned/direct thumbnail upload slot (or accepts thumbnail in `/complete`).
2. **Browser Direct Upload:**
   - Browser `PUT`s the original full-res file straight to Google Drive `uploadUrl` (no Vercel `4.5MB` limit!). Note: update `vercel.json` `Content-Security-Policy` `connect-src` if needed, or ensure `https:` already covers `https://www.googleapis.com` (currently `connect-src 'self' https:` in `vercel.json` already allows `https:`!).
   - Browser generates a tiny client-side WebP/JPEG thumbnail (`max 640px`, `~50–100KB`).
3. **Upload Complete (`POST /api/dates/photos/upload-complete`):**
   - Browser sends `{ memoryId | ideaId, driveFileId, fileName, mimeType, byteSize, width, height, thumbnailBase64OrMediaId }`.
   - Backend verifies `driveFileId` actually lives inside that workspace's Drive folder via `files.get`, stores the lightweight thumbnail in private Neon S3 (`media_objects`), inserts `date_memory_photos`, and bumps `workspaces.data_version`.
4. **Private Previews Without Public Links:**
   - **Grid / Feed:** Uses short-lived signed Neon S3 thumbnail URLs (2-hour TTL, cached in browser cleanly via existing `storage.ts` `signedGetUrl`).
   - **Lightbox Full-Res:** Streams through authenticated `/api/dates/photos/:photoId/original` (Express verifies DuoSync Bearer token/membership and pipes Google Drive `alt=media` with `Cache-Control: private, max-age=3600` & `Range` support).
   - **Fallback Link:** Always stores Google Drive folder URL (`https://drive.google.com/drive/folders/<drive_folder_id>`) cleanly as `"Open in Google Drive"`.
   - **Offline/Testability:** Define a clean `DriveStorageDriver` interface (just like `StorageDriver` in `server/storage.ts`) with `setTestDriveDriver()` so automated `PGlite` tests run 100% offline with zero Google network calls.

---

## 6. Database Schema Design (`neon/migrations/0017_dates_v4.sql`)

```sql
-- Expand media_objects kind CHECK constraint so lightweight Date thumbnails can live in Neon S3
ALTER TABLE media_objects DROP CONSTRAINT IF EXISTS media_objects_kind_check;
ALTER TABLE media_objects
  ADD CONSTRAINT media_objects_kind_check
  CHECK (kind IN ('profile', 'wardrobe', 'outfit', 'skincare', 'date_thumb'));

-- Dedicated Google Drive OAuth connection per couple workspace (tokens encrypted at rest)
CREATE TABLE workspace_google_drive (
  workspace_id UUID PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  connected_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  google_email TEXT NOT NULL DEFAULT '',
  encrypted_refresh_token TEXT NOT NULL,
  root_folder_id TEXT NOT NULL,
  ideas_folder_id TEXT,
  year_folder_ids JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'connected' CHECK (status IN ('connected', 'needs_reauth', 'disconnected')),
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 1. Upcoming / Planned Dates
CREATE TABLE upcoming_dates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  planned_date DATE NOT NULL,
  planned_time TEXT CHECK (planned_time ~ '^\d{2}:\d{2}$'),
  venue TEXT NOT NULL DEFAULT '' CHECK (char_length(venue) <= 160),
  description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'confirmed', 'completed')),
  remind_day_before BOOLEAN NOT NULL DEFAULT TRUE,
  remind_same_day BOOLEAN NOT NULL DEFAULT TRUE,
  day_before_notified_at TIMESTAMPTZ,
  same_day_notified_at TIMESTAMPTZ,
  source_idea_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX upcoming_dates_workspace ON upcoming_dates(workspace_id, planned_date ASC);

-- 2. Future Date Ideas (Wishlist)
CREATE TABLE date_ideas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
  estimated_budget TEXT NOT NULL DEFAULT '' CHECK (char_length(estimated_budget) <= 60),
  notes TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 1000),
  vibe_tags TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
  status TEXT NOT NULL DEFAULT 'wishlist' CHECK (status IN ('wishlist', 'requested', 'scheduled')),
  ref_drive_folder_id TEXT,
  ref_drive_file_id TEXT,
  ref_thumb_media_id UUID REFERENCES media_objects(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX date_ideas_workspace ON date_ideas(workspace_id, created_at DESC);

ALTER TABLE upcoming_dates
  ADD CONSTRAINT upcoming_dates_source_idea_fk
  FOREIGN KEY (source_idea_id) REFERENCES date_ideas(id) ON DELETE SET NULL;

-- 3. Interactive Partner Date Requests (supports counter-proposals)
CREATE TABLE date_idea_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  idea_id UUID NOT NULL REFERENCES date_ideas(id) ON DELETE CASCADE,
  requester_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  awaiting_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  proposed_date DATE NOT NULL,
  proposed_time TEXT CHECK (proposed_time ~ '^\d{2}:\d{2}$'),
  message TEXT NOT NULL DEFAULT '' CHECK (char_length(message) <= 500),
  response_note TEXT NOT NULL DEFAULT '' CHECK (char_length(response_note) <= 500),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'countered', 'accepted', 'declined', 'cancelled')),
  converted_upcoming_id UUID REFERENCES upcoming_dates(id) ON DELETE SET NULL,
  chat_thread_id UUID REFERENCES chat_threads(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX date_idea_requests_workspace ON date_idea_requests(workspace_id, status, updated_at DESC);

-- 4. Journal / Memories
CREATE TABLE date_memories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  memory_date DATE NOT NULL,
  memory_time TEXT CHECK (memory_time ~ '^\d{2}:\d{2}$'),
  venue TEXT NOT NULL DEFAULT '' CHECK (char_length(venue) <= 160),
  where_went TEXT NOT NULL DEFAULT '' CHECK (char_length(where_went) <= 500),
  description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 4000),
  moments TEXT NOT NULL DEFAULT '' CHECK (char_length(moments) <= 2000),
  drive_folder_id TEXT,
  cover_photo_id UUID,
  source_upcoming_id UUID REFERENCES upcoming_dates(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX date_memories_workspace ON date_memories(workspace_id, memory_date DESC);

-- 5. Memory Gallery Photos (Full-res in Google Drive + fast thumb in Neon S3)
CREATE TABLE date_memory_photos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  memory_id UUID NOT NULL REFERENCES date_memories(id) ON DELETE CASCADE,
  uploaded_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  drive_file_id TEXT NOT NULL,
  file_name TEXT NOT NULL DEFAULT '' CHECK (char_length(file_name) <= 200),
  mime_type TEXT NOT NULL DEFAULT 'image/jpeg',
  byte_size BIGINT NOT NULL DEFAULT 0,
  width INT,
  height INT,
  thumb_media_id UUID REFERENCES media_objects(id) ON DELETE SET NULL,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX date_memory_photos_memory ON date_memory_photos(memory_id, sort_order ASC, created_at ASC);

ALTER TABLE date_memories
  ADD CONSTRAINT date_memories_cover_photo_fk
  FOREIGN KEY (cover_photo_id) REFERENCES date_memory_photos(id) ON DELETE SET NULL;
```

*(Note: also extend `notifications.kind` CHECK constraint if needed to include `'date_request' | 'date_request_reply' | 'date_reminder'`, preserving existing notification delete & Activity Inbox sorting behavior.)*

---

## 7. Backend Modules & API Endpoints (`server/`)

### New Server Modules
- `server/googleDrive.ts`: OAuth URL generation, signed HMAC `state`, token exchange & AES-256-GCM encryption helper, token refresh cache, folder hierarchy resolution (`DuoSync Memories/<Year>/<Memory>/` and `_Ideas/`), resumable upload session init, file verify, folder/file rename, trash (`trashed: true`), media stream download + `DriveStorageDriver` test double injection.
- `server/dates.ts`: Zod-validated CRUD & workflow endpoints scoped cleanly by `requireWorkspaceMember(req)`.
- `server/dateReminders.ts`: Hooked inside existing `server/cron.ts` `/api/cron/reminders` loop to dispatch 1-day-before and same-day Upcoming Date push notifications idempotently (`day_before_notified_at` / `same_day_notified_at`).

### Planned API Routes
- `GET /api/dates/bundle` — Returns Drive connection summary, memories (with signed thumbnail URLs & cover info), upcoming dates, date ideas, and active requests. *(Also include a lightweight flag/summary in `/api/sync` or hydrate seamlessly when Dates is opened so initial app boot remains ultra-fast.)*
- `GET /api/dates/drive/connect` | `GET /api/dates/drive/callback` | `POST /api/dates/drive/disconnect`
- `POST /api/dates/memories` | `PATCH /api/dates/memories/:id` | `DELETE /api/dates/memories/:id` (trashes Drive folder + cleans S3 thumbs)
- `POST /api/dates/photos/upload-init` | `POST /api/dates/photos/upload-complete` | `PATCH /api/dates/memories/:id/cover` | `DELETE /api/dates/photos/:photoId` (trashes Drive file) | `GET /api/dates/photos/:photoId/original` (authenticated stream)
- `POST /api/dates/upcoming` | `PATCH /api/dates/upcoming/:id` | `DELETE /api/dates/upcoming/:id` | `POST /api/dates/upcoming/:id/to-memory`
- `POST /api/dates/ideas` | `PATCH /api/dates/ideas/:id` | `DELETE /api/dates/ideas/:id`
- `POST /api/dates/ideas/:id/request` | `POST /api/dates/requests/:id/respond` (`accept` | `counter` | `decline` | `cancel`)

---

## 8. Frontend Components (`src/components/dates/`)

Lazy-load `DatesDashboard` cleanly inside `src/App.tsx` (matching `HealthDashboard`, `SkinDashboard`, `WardrobeDashboard` with matching `DashboardFallback` skeleton):
- `DatesDashboard.tsx` — Top `"Memories | Upcoming | Ideas"` smooth sliding segment pill + Pending Date Request banner + Google Drive status banner if not yet connected.
- `MemoriesGrid.tsx` — Editorial photo cards grouped by year (`2026`, `2025`...) with search filter, cover photo, date/venue overlay, and 1-tap `+ Add Memory`.
- `MemoryDetailSheet.tsx` — Scrapbook detail view, multi-photo gallery uploader (with per-file upload progress + cover selection), Drive link, inline edit, and full-screen `MemoryLightbox.tsx`.
- `UpcomingDatesView.tsx` — Minimal timeline list with `Planned / Confirmed / Completed` pills, reminder toggle, and `"Preserve as Memory ✨"` CTA on Completed items.
- `DateIdeasView.tsx` — Wishlist cards with optional budget/tags/ref thumbnail, `+ Add Idea`, and `"Invite Partner ❤️"` button.
- `DateRequestModal.tsx` — Sweet partner proposal / counter-proposal sheet (Date picker, optional time, personal love note).
- **Updates to existing components:**
  - `AccountModal.tsx` -> Workspace Settings section: **Shared Google Drive** connect/disconnect card showing connected Google account email + folder status.
  - `NotificationInbox.tsx` -> Render actionable **`date_request` / `date_request_reply` / `date_reminder`** Activity cards with Accept / Counter-date / Decline buttons right inside Activity + optional Jump-to-Chat.

---

## 9. Implementation Phases & Verification Plan for `v4.0.0`

1. **Phase 1 — Foundation & Schema:** Migration `0017_dates_v4.sql`, AES token helper, `server/googleDrive.ts` + offline mock `DriveStorageDriver`, `server/dates.ts` core CRUD + `tests/dates-api.test.ts` (PGlite).
2. **Phase 2 — Google Drive OAuth & Resumable Photo Pipeline:** Connect/callback routes, Settings UI in `AccountModal`, direct browser resumable upload + S3 thumbnail pipeline, `/original` streaming endpoint, rename & Trash sync tests.
3. **Phase 3 — Dates UI (Memories, Upcoming, Ideas) & Lifecycle:** Lazy `DatesDashboard`, 4-tab nav integration + `"Both of Us"` header pill, `MemoryLightbox`, 1-tap `Idea -> Upcoming -> Memory` conversions.
4. **Phase 4 — Partner Requests, Activity Integration & Reminders:** `date_idea_requests` counter-proposal state machine, `NotificationInbox` cards, `server/dateReminders.ts` cron hook, `README.md` + `v4.0.0` release verification (`npm run lint`, `npm run build`, full `npm test`).
