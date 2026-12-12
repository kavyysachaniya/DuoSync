-- Phase 1: Period & cycle tracking (strictly per-account, owner-written, opt-in partner sharing).

CREATE TABLE user_cycle_settings (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  average_cycle_length SMALLINT NOT NULL DEFAULT 28 CHECK (average_cycle_length BETWEEN 21 AND 45),
  average_period_length SMALLINT NOT NULL DEFAULT 5 CHECK (average_period_length BETWEEN 2 AND 10),
  share_with_partner BOOLEAN NOT NULL DEFAULT true,
  reminder_enabled BOOLEAN NOT NULL DEFAULT false,
  last_reminded_for_start DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE user_cycle_periods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  start_date DATE NOT NULL,
  end_date DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, start_date),
  CONSTRAINT cycle_periods_valid_range CHECK (end_date IS NULL OR end_date >= start_date),
  -- Max 20 inclusive days (start_date..end_date) matches validatePeriodRange in shared/cycle.ts.
  CONSTRAINT cycle_periods_max_span CHECK (end_date IS NULL OR (end_date - start_date) <= 19)
);
CREATE INDEX user_cycle_periods_user_start ON user_cycle_periods(user_id, start_date DESC);

CREATE TABLE user_cycle_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  flow TEXT NOT NULL DEFAULT 'none' CHECK (flow IN ('none', 'spotting', 'light', 'medium', 'heavy')),
  symptoms TEXT[] NOT NULL DEFAULT '{}',
  note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, date)
);
CREATE INDEX user_cycle_logs_user_date ON user_cycle_logs(user_id, date DESC);
