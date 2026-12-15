-- Migration 0016: Telegram-style message reply references, persistent chat theme, mute & active-chat presence.

ALTER TABLE chat_messages
  ADD COLUMN IF NOT EXISTS reply_to_id UUID REFERENCES chat_messages(id) ON DELETE SET NULL;

ALTER TABLE reminder_preferences
  ADD COLUMN IF NOT EXISTS chat_theme TEXT NOT NULL DEFAULT 'default'
    CHECK (chat_theme IN ('default', 'him_blue', 'her_pink')),
  ADD COLUMN IF NOT EXISTS chat_notifications_enabled BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS active_thread_id UUID REFERENCES chat_threads(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS active_thread_seen_at TIMESTAMPTZ;
