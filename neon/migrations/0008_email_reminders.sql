-- Opt-in email delivery for daily vitals check-ins and scheduled fit reminders.
ALTER TABLE reminder_preferences
  ADD COLUMN IF NOT EXISTS email_enabled BOOLEAN NOT NULL DEFAULT false;
