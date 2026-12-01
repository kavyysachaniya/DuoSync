-- Web Push: one row per browser that agreed to notifications, and each person's reminder preference.
CREATE TABLE push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- The sign-in this browser registered under: when that ends (sign-out, password change), pushes to it stop.
  session_family UUID NOT NULL,
  endpoint TEXT NOT NULL UNIQUE CHECK (char_length(endpoint) BETWEEN 10 AND 1000),
  p256dh TEXT NOT NULL,
  auth_secret TEXT NOT NULL,
  device TEXT NOT NULL DEFAULT '' CHECK (char_length(device) <= 80),
  active BOOLEAN NOT NULL DEFAULT true,
  failure_count INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX push_subscriptions_user ON push_subscriptions(user_id) WHERE active;

CREATE TABLE reminder_preferences (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  vitals_enabled BOOLEAN NOT NULL DEFAULT false,
  vitals_time TEXT NOT NULL DEFAULT '20:00' CHECK (vitals_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  -- IANA name, such as Asia/Kolkata, so daylight-saving changes are followed.
  timezone TEXT NOT NULL DEFAULT 'UTC' CHECK (char_length(timezone) BETWEEN 1 AND 64),
  -- The local date whose reminder has been sent: at most one a day.
  last_vitals_sent_on DATE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
