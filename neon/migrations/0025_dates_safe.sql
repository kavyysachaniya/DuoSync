-- Migration 0025: Secret Safe Album for Couple Date Photos
-- Stores a couple-shared scrypt password hash on workspaces, tracks safe subfolder IDs
-- on date_memories, and marks hidden safe photos on date_memory_photos.

ALTER TABLE workspaces
  ADD COLUMN IF NOT EXISTS safe_password_hash TEXT,
  ADD COLUMN IF NOT EXISTS safe_updated_at TIMESTAMPTZ;

ALTER TABLE date_memories
  ADD COLUMN IF NOT EXISTS safe_drive_folder_id TEXT;

ALTER TABLE date_memory_photos
  ADD COLUMN IF NOT EXISTS is_safe BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS safe_moved_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS date_memory_photos_safe
  ON date_memory_photos(workspace_id, is_safe, safe_moved_at DESC, created_at DESC);
