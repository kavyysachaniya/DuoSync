-- Migration 0026: Separate cover photo tracking for Secret Safe view of a Memory
ALTER TABLE date_memories
  ADD COLUMN IF NOT EXISTS safe_cover_photo_id UUID REFERENCES date_memory_photos(id) ON DELETE SET NULL;
