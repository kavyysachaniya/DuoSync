-- Change 4: Per-weekday routine customizations (selected products & highlighted product per day of week).

ALTER TABLE care_routine_schedules
  ADD COLUMN IF NOT EXISTS day_plans JSONB NOT NULL DEFAULT '{}'::jsonb;
