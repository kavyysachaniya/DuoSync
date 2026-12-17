-- Migration 0019: Dates <-> Fits integration, Per-Date Checklist, Surprise Mode, Context Chats, and Opt-in Date Emails

ALTER TABLE upcoming_dates
  ADD COLUMN IF NOT EXISTS is_surprise BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS checklist JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS planned_outfits JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS fit_request JSONB,
  ADD COLUMN IF NOT EXISTS chat_thread_id UUID REFERENCES chat_threads(id) ON DELETE SET NULL;

ALTER TABLE date_memories
  ADD COLUMN IF NOT EXISTS chat_thread_id UUID REFERENCES chat_threads(id) ON DELETE SET NULL;

ALTER TABLE date_ideas
  ADD COLUMN IF NOT EXISTS chat_thread_id UUID REFERENCES chat_threads(id) ON DELETE SET NULL;

ALTER TABLE chat_threads DROP CONSTRAINT IF EXISTS chat_threads_topic_type_check;
ALTER TABLE chat_threads
  ADD CONSTRAINT chat_threads_topic_type_check
  CHECK (topic_type IN ('care_checkin', 'general', 'date_request', 'upcoming_date', 'date_memory', 'date_idea'));

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check CHECK (
  type IN (
    'outfit_suggestion',
    'outfit_response',
    'outfit_reminder',
    'partner_joined',
    'partner_left',
    'inventory_low',
    'product_expiring',
    'routine_update',
    'partner_cycle_alert',
    'cycle_care_checkin',
    'thread_message',
    'date_request',
    'date_request_reply',
    'date_reminder',
    'date_fit_request'
  )
);

ALTER TABLE reminder_preferences
  ADD COLUMN IF NOT EXISTS date_email_alerts BOOLEAN NOT NULL DEFAULT false;
