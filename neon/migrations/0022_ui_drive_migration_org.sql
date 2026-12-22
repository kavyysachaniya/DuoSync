-- Migration 0022:
-- 1. Direct multi-outfit storage on date_memories (supporting multiple outfits & both partners)
-- 2. Structured Google Drive linking + SHA-256 deduplication on media_objects (Skincare & Fits)
-- 3. Staged zero-downtime Google Drive account migration & structured folder cache

ALTER TABLE date_memories
  ADD COLUMN IF NOT EXISTS planned_outfits JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE media_objects
  ADD COLUMN IF NOT EXISTS content_sha256 TEXT,
  ADD COLUMN IF NOT EXISTS drive_file_id TEXT,
  ADD COLUMN IF NOT EXISTS drive_folder_id TEXT;

CREATE INDEX IF NOT EXISTS media_objects_sha256_idx
  ON media_objects (owner_user_id, content_sha256)
  WHERE content_sha256 IS NOT NULL;

ALTER TABLE workspace_google_drive
  ADD COLUMN IF NOT EXISTS structured_folder_ids JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS pending_migration JSONB;
