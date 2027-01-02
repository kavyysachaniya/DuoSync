-- Safe-only private memories / notes flag on date_memories (supports zero-photo love letters & isolated Safe drafts).
ALTER TABLE date_memories
  ADD COLUMN IF NOT EXISTS is_safe BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS date_memories_workspace_safe_idx
  ON date_memories (workspace_id, is_safe)
  WHERE is_safe = true;
