-- Migration 0018: Shared Couple Space Name & extensible custom details on Dates entries

ALTER TABLE workspaces
  ADD COLUMN IF NOT EXISTS couple_name TEXT NOT NULL DEFAULT ''
  CHECK (char_length(couple_name) <= 50);

ALTER TABLE date_memories
  ADD COLUMN IF NOT EXISTS custom_fields JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE upcoming_dates
  ADD COLUMN IF NOT EXISTS custom_fields JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE date_ideas
  ADD COLUMN IF NOT EXISTS custom_fields JSONB NOT NULL DEFAULT '[]'::jsonb;
