-- Change 1: Threaded partner chat foundation, notification thread links, and email opt-in defaults.

CREATE TABLE IF NOT EXISTS chat_threads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  topic_type TEXT NOT NULL DEFAULT 'care_checkin' CHECK (topic_type IN ('care_checkin', 'general')),
  title TEXT NOT NULL DEFAULT '',
  context_ref TEXT NOT NULL DEFAULT '',
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_threads_ws_recent ON chat_threads(workspace_id, last_message_at DESC);

CREATE TABLE IF NOT EXISTS chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id UUID NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_messages_thread ON chat_messages(thread_id, created_at ASC);

ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS thread_id UUID REFERENCES chat_threads(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS notifications_thread ON notifications(thread_id) WHERE thread_id IS NOT NULL;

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
    'thread_message'
  )
);

ALTER TABLE reminder_preferences
  ADD COLUMN IF NOT EXISTS partner_cycle_email_alerts BOOLEAN NOT NULL DEFAULT false;

-- Non-recovery reminder/cycle emails remain off by default until explicitly enabled.
UPDATE reminder_preferences
SET email_enabled = false,
    partner_cycle_email_alerts = false;
