-- Change 2: Day/Night care routine completions and customizable per-weekday reminder schedules.

ALTER TABLE routine_completions
  ADD COLUMN IF NOT EXISTS slot TEXT NOT NULL DEFAULT 'day' CHECK (slot IN ('day', 'night'));

ALTER TABLE routine_completions
  DROP CONSTRAINT IF EXISTS routine_completions_user_id_product_id_date_key;

ALTER TABLE routine_completions
  DROP CONSTRAINT IF EXISTS routine_completions_user_product_date_slot_key;

ALTER TABLE routine_completions
  ADD CONSTRAINT routine_completions_user_product_date_slot_key
  UNIQUE (user_id, product_id, date, slot);

CREATE TABLE IF NOT EXISTS care_routine_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  slot TEXT NOT NULL CHECK (slot IN ('day', 'night')),
  enabled BOOLEAN NOT NULL DEFAULT true,
  remind_enabled BOOLEAN NOT NULL DEFAULT false,
  time_hhmm TEXT NOT NULL DEFAULT '21:30' CHECK (time_hhmm ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  days_of_week SMALLINT[] NOT NULL DEFAULT '{0,1,2,3,4,5,6}',
  selected_product_ids UUID[] NOT NULL DEFAULT '{}',
  highlighted_product_id UUID REFERENCES care_products(id) ON DELETE SET NULL,
  last_sent_on DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, slot)
);

CREATE INDEX IF NOT EXISTS care_routine_schedules_user ON care_routine_schedules(user_id);
