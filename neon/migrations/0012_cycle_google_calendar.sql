-- Direct Google Calendar OAuth connection and tracked synced event ids for Cycle Tracker.
-- Strictly owned per female account; never exposed to partner sync payloads.

CREATE TABLE IF NOT EXISTS user_google_calendars (
  user_id            UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  google_email       TEXT,
  calendar_id        TEXT NOT NULL DEFAULT 'primary',
  refresh_token_enc  TEXT NOT NULL,
  access_token_enc   TEXT,
  token_expires_at   TIMESTAMPTZ,
  sync_enabled       BOOLEAN NOT NULL DEFAULT true,
  last_synced_at     TIMESTAMPTZ,
  last_error         TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS user_cycle_google_events (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind               TEXT NOT NULL CHECK (kind IN ('logged_period', 'predicted_period', 'ovulation')),
  period_id          UUID REFERENCES user_cycle_periods(id) ON DELETE SET NULL,
  event_date_key     TEXT NOT NULL,
  google_event_id    TEXT NOT NULL,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, kind, event_date_key)
);

CREATE INDEX IF NOT EXISTS user_cycle_google_events_user_idx
  ON user_cycle_google_events (user_id, kind);
