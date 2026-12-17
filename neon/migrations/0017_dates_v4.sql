-- Migration 0017: DuoSync v4.0.0 — Shared Couple Dates Section
-- Includes: Couple-connected Google Drive storage config, Upcoming Dates, Future Date Ideas,
-- interactive Partner Date Requests (counter-proposals), Journal Memories, and Memory Photos.

-- Allow lightweight thumbnail caching in private Neon S3 alongside existing media kinds
ALTER TABLE media_objects DROP CONSTRAINT IF EXISTS media_objects_kind_check;
ALTER TABLE media_objects
  ADD CONSTRAINT media_objects_kind_check
  CHECK (kind IN ('profile', 'wardrobe', 'outfit', 'skincare', 'date_thumb'));

-- Allow date discussion threads inside existing chat_threads
ALTER TABLE chat_threads DROP CONSTRAINT IF EXISTS chat_threads_topic_type_check;
ALTER TABLE chat_threads
  ADD CONSTRAINT chat_threads_topic_type_check
  CHECK (topic_type IN ('care_checkin', 'general', 'date_request'));

-- Allow interactive date notifications inside existing Activity notifications
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check CHECK (
  type IN (
    'outfit_suggestion',
    'outfit_response',
    'outfit_reminder',
    'partner_joined',
    'partner_left',
    'inventory_low',
    'product_expiring',
    'routine_update',
    'partner_cycle_alert',
    'cycle_care_checkin',
    'thread_message',
    'date_request',
    'date_request_reply',
    'date_reminder'
  )
);

-- Dedicated Google Drive OAuth connection per couple workspace (refresh token stored encrypted)
CREATE TABLE IF NOT EXISTS workspace_google_drive (
  workspace_id UUID PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  connected_by UUID REFERENCES users(id) ON DELETE SET NULL,
  google_email TEXT NOT NULL DEFAULT '',
  encrypted_refresh_token TEXT NOT NULL,
  root_folder_id TEXT NOT NULL,
  ideas_folder_id TEXT,
  year_folder_ids JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'connected' CHECK (status IN ('connected', 'needs_reauth', 'disconnected')),
  last_error TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Upcoming / Planned Dates
CREATE TABLE IF NOT EXISTS upcoming_dates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  planned_date DATE NOT NULL,
  planned_time TEXT CHECK (planned_time IS NULL OR planned_time ~ '^\d{2}:\d{2}$'),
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
CREATE INDEX IF NOT EXISTS upcoming_dates_workspace ON upcoming_dates(workspace_id, planned_date ASC, created_at DESC);

-- Future Date Ideas (Shared Wishlist)
CREATE TABLE IF NOT EXISTS date_ideas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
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
CREATE INDEX IF NOT EXISTS date_ideas_workspace ON date_ideas(workspace_id, created_at DESC);

ALTER TABLE upcoming_dates
  DROP CONSTRAINT IF EXISTS upcoming_dates_source_idea_fk;
ALTER TABLE upcoming_dates
  ADD CONSTRAINT upcoming_dates_source_idea_fk
  FOREIGN KEY (source_idea_id) REFERENCES date_ideas(id) ON DELETE SET NULL;

-- Interactive Partner Date Requests (supports counter-proposals)
CREATE TABLE IF NOT EXISTS date_idea_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  idea_id UUID NOT NULL REFERENCES date_ideas(id) ON DELETE CASCADE,
  requester_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  awaiting_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  proposed_date DATE NOT NULL,
  proposed_time TEXT CHECK (proposed_time IS NULL OR proposed_time ~ '^\d{2}:\d{2}$'),
  message TEXT NOT NULL DEFAULT '' CHECK (char_length(message) <= 500),
  response_note TEXT NOT NULL DEFAULT '' CHECK (char_length(response_note) <= 500),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'countered', 'accepted', 'declined', 'cancelled')),
  converted_upcoming_id UUID REFERENCES upcoming_dates(id) ON DELETE SET NULL,
  chat_thread_id UUID REFERENCES chat_threads(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS date_idea_requests_workspace ON date_idea_requests(workspace_id, status, updated_at DESC);

-- Journal / Memories
CREATE TABLE IF NOT EXISTS date_memories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  memory_date DATE NOT NULL,
  memory_time TEXT CHECK (memory_time IS NULL OR memory_time ~ '^\d{2}:\d{2}$'),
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
CREATE INDEX IF NOT EXISTS date_memories_workspace ON date_memories(workspace_id, memory_date DESC, created_at DESC);

-- Memory Gallery Photos (Full-res in Google Drive + lightweight thumb in Neon S3)
CREATE TABLE IF NOT EXISTS date_memory_photos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  memory_id UUID NOT NULL REFERENCES date_memories(id) ON DELETE CASCADE,
  uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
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
CREATE INDEX IF NOT EXISTS date_memory_photos_memory ON date_memory_photos(memory_id, sort_order ASC, created_at ASC);

ALTER TABLE date_memories
  DROP CONSTRAINT IF EXISTS date_memories_cover_photo_fk;
ALTER TABLE date_memories
  ADD CONSTRAINT date_memories_cover_photo_fk
  FOREIGN KEY (cover_photo_id) REFERENCES date_memory_photos(id) ON DELETE SET NULL;
