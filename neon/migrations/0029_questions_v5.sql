-- DuoSync v5.0.0: Questions & Connection Update
-- Safe, additive migration preserving all existing couple data.

-- 1. Global Question Bank (separate from couple sessions)
CREATE TABLE IF NOT EXISTS question_bank_versions (
  version INT PRIMARY KEY,
  notes TEXT NOT NULL DEFAULT '',
  question_count INT NOT NULL DEFAULT 0,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS question_collections (
  slug TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  sort_order INT NOT NULL DEFAULT 0,
  is_intimacy BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS question_subcategories (
  slug TEXT PRIMARY KEY,
  collection_slug TEXT NOT NULL REFERENCES question_collections(slug) ON DELETE CASCADE,
  title TEXT NOT NULL,
  intimacy_level TEXT CHECK (intimacy_level IS NULL OR intimacy_level IN ('soft', 'romantic', 'spicy', 'deep_intimacy')),
  sort_order INT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS question_subcategories_col_idx ON question_subcategories(collection_slug, sort_order);

CREATE TABLE IF NOT EXISTS questions (
  id TEXT PRIMARY KEY,
  collection_slug TEXT NOT NULL REFERENCES question_collections(slug) ON DELETE CASCADE,
  subcategory_slug TEXT NOT NULL REFERENCES question_subcategories(slug) ON DELETE CASCADE,
  question_type TEXT NOT NULL CHECK (question_type IN ('text', 'wml', 'photo')),
  intimacy_level TEXT CHECK (intimacy_level IS NULL OR intimacy_level IN ('soft', 'romantic', 'spicy', 'deep_intimacy')),
  prompt TEXT NOT NULL CHECK (char_length(prompt) BETWEEN 4 AND 400),
  prompt_hash TEXT NOT NULL UNIQUE,
  is_surprise_eligible BOOLEAN NOT NULL DEFAULT true,
  active BOOLEAN NOT NULL DEFAULT true,
  pack_version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS questions_active_cat_idx
  ON questions(collection_slug, subcategory_slug, active)
  WHERE active = true;

-- 2. Shared Couple Question Sessions & Partner Answers
CREATE TABLE IF NOT EXISTS couple_question_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('daily', 'explore')),
  allocated_date_ist DATE,
  slot_number SMALLINT CHECK (slot_number IS NULL OR slot_number BETWEEN 1 AND 3),
  initiated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'partial', 'completed', 'expired')),
  first_answered_by UUID REFERENCES users(id) ON DELETE SET NULL,
  first_answered_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  chat_thread_id UUID UNIQUE REFERENCES chat_threads(id) ON DELETE SET NULL,
  drive_folder_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Atomic race-free Daily 3 allocation guarantee per couple & IST day
CREATE UNIQUE INDEX IF NOT EXISTS couple_question_daily_slot_uniq
  ON couple_question_sessions(workspace_id, allocated_date_ist, slot_number)
  WHERE allocated_date_ist IS NOT NULL AND slot_number IS NOT NULL;

-- Prevent duplicate active (available/partial) sessions for the same question in a couple workspace
CREATE UNIQUE INDEX IF NOT EXISTS couple_question_active_q_uniq
  ON couple_question_sessions(workspace_id, question_id)
  WHERE status IN ('available', 'partial');

CREATE INDEX IF NOT EXISTS couple_question_sessions_ws_status_idx
  ON couple_question_sessions(workspace_id, status, allocated_date_ist DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS couple_question_sessions_history_idx
  ON couple_question_sessions(workspace_id, completed_at DESC)
  WHERE status = 'completed';

CREATE INDEX IF NOT EXISTS couple_question_sessions_expiry_idx
  ON couple_question_sessions(workspace_id, expires_at)
  WHERE status = 'partial' AND expires_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS couple_question_answers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES couple_question_sessions(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  answer_text TEXT NOT NULL DEFAULT '' CHECK (char_length(answer_text) <= 2000),
  selected_partner_id UUID REFERENCES users(id) ON DELETE SET NULL,
  drive_file_id TEXT,
  file_name TEXT NOT NULL DEFAULT '',
  mime_type TEXT NOT NULL DEFAULT '',
  byte_size BIGINT NOT NULL DEFAULT 0 CHECK (byte_size >= 0),
  width INT,
  height INT,
  thumb_media_id UUID REFERENCES media_objects(id) ON DELETE SET NULL,
  answered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  edited_at TIMESTAMPTZ,
  CONSTRAINT couple_question_answers_session_user_uniq UNIQUE (session_id, user_id)
);
CREATE INDEX IF NOT EXISTS couple_question_answers_user_idx
  ON couple_question_answers(workspace_id, user_id, answered_at DESC);

-- 3. Daily 3 Per-Partner Quota (Asia/Kolkata day)
CREATE TABLE IF NOT EXISTS daily_question_usage (
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date_ist DATE NOT NULL,
  answered_count INT NOT NULL DEFAULT 0 CHECK (answered_count BETWEEN 0 AND 3),
  PRIMARY KEY (workspace_id, user_id, date_ist)
);

-- 4. Per-Couple Question Exposure & Hybrid Recycling Cooldown
CREATE TABLE IF NOT EXISTS couple_question_exposure (
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  last_served_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_completed_at TIMESTAMPTZ,
  cooldown_until TIMESTAMPTZ NOT NULL DEFAULT now(),
  times_served INT NOT NULL DEFAULT 1,
  PRIMARY KEY (workspace_id, question_id)
);
CREATE INDEX IF NOT EXISTS couple_question_exposure_cd_idx
  ON couple_question_exposure(workspace_id, cooldown_until);

-- 5. Daily Connection Streaks & 1/month Recovery Token
CREATE TABLE IF NOT EXISTS couple_question_streaks (
  workspace_id UUID PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  current_streak INT NOT NULL DEFAULT 0 CHECK (current_streak >= 0),
  longest_streak INT NOT NULL DEFAULT 0 CHECK (longest_streak >= 0),
  last_completed_date_ist DATE,
  streak_before_break INT NOT NULL DEFAULT 0 CHECK (streak_before_break >= 0),
  recoverable_until_ist DATE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS couple_streak_completions (
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  date_ist DATE NOT NULL,
  session_id UUID REFERENCES couple_question_sessions(id) ON DELETE SET NULL,
  recovered BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY (workspace_id, date_ist)
);

CREATE TABLE IF NOT EXISTS couple_streak_recoveries (
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  month_ym TEXT NOT NULL CHECK (month_ym ~ '^\d{4}-\d{2}$'),
  recovered_date_ist DATE NOT NULL,
  restored_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, month_ym)
);

-- 6. Extend existing Chat, Notification, Media, Drive & Preferences tables cleanly
ALTER TABLE workspace_google_drive
  ADD COLUMN IF NOT EXISTS questions_folder_id TEXT;

ALTER TABLE reminder_preferences
  ADD COLUMN IF NOT EXISTS question_push_alerts BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE media_objects DROP CONSTRAINT IF EXISTS media_objects_kind_check;
ALTER TABLE media_objects
  ADD CONSTRAINT media_objects_kind_check
  CHECK (kind IN ('profile', 'wardrobe', 'outfit', 'skincare', 'date_thumb', 'question_thumb'));

ALTER TABLE chat_threads DROP CONSTRAINT IF EXISTS chat_threads_topic_type_check;
ALTER TABLE chat_threads
  ADD CONSTRAINT chat_threads_topic_type_check
  CHECK (topic_type IN ('care_checkin', 'general', 'date_request', 'upcoming_date', 'date_memory', 'date_idea', 'question_session'));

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
    'date_reminder',
    'date_fit_request',
    'question_answered',
    'question_completed',
    'question_daily_ready',
    'question_expiring'
  )
);
