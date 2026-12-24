-- 1. Romantic per-photo captions for Memory Gallery Photos
ALTER TABLE date_memory_photos
  ADD COLUMN IF NOT EXISTS caption TEXT NOT NULL DEFAULT '' CHECK (char_length(caption) <= 500);

-- 2. Granular per-category push personalization preferences
ALTER TABLE reminder_preferences
  ADD COLUMN IF NOT EXISTS date_push_alerts BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS fit_push_alerts BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS skin_push_alerts BOOLEAN NOT NULL DEFAULT true;
