-- Migration 0021: Upcoming date 2d/1d IST reminders, checklist item reminders, Drive edit versions, and Skin checklist snoozes.

-- 1. Automatic 2-day-before 9:30 PM IST reminder claim column on upcoming_dates
--    (existing day_before_notified_at tracks the 1-day-before 9:30 PM IST reminder)
ALTER TABLE upcoming_dates
  ADD COLUMN IF NOT EXISTS two_days_before_notified_at TIMESTAMPTZ;

-- 2. Cache-busting version columns for in-place Google Drive photo edits
ALTER TABLE date_memory_photos
  ADD COLUMN IF NOT EXISTS photo_version INT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

ALTER TABLE date_ideas
  ADD COLUMN IF NOT EXISTS ref_photo_version INT NOT NULL DEFAULT 1;

-- 3. Independent custom reminders per upcoming date checklist item
CREATE TABLE IF NOT EXISTS date_checklist_reminders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  upcoming_date_id UUID NOT NULL REFERENCES upcoming_dates(id) ON DELETE CASCADE,
  checklist_item_id TEXT NOT NULL,
  item_text TEXT NOT NULL CHECK (char_length(btrim(item_text)) BETWEEN 1 AND 120),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  remind_at TIMESTAMPTZ NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  notify_scope TEXT NOT NULL DEFAULT 'self' CHECK (notify_scope IN ('self', 'both')),
  notified_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (upcoming_date_id, checklist_item_id)
);

CREATE INDEX IF NOT EXISTS date_checklist_reminders_due
  ON date_checklist_reminders (remind_at)
  WHERE notified_at IS NULL AND cancelled_at IS NULL;

CREATE INDEX IF NOT EXISTS date_checklist_reminders_upcoming
  ON date_checklist_reminders (upcoming_date_id);

-- 4. Persisted "Remind Tomorrow" snoozes for Skin Day/Night checklist
CREATE TABLE IF NOT EXISTS care_routine_snoozes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES care_products(id) ON DELETE CASCADE,
  slot TEXT NOT NULL CHECK (slot IN ('day', 'night')),
  from_date DATE NOT NULL,
  target_date DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, product_id, slot, from_date)
);

CREATE INDEX IF NOT EXISTS care_routine_snoozes_user_dates
  ON care_routine_snoozes (user_id, from_date, target_date);
