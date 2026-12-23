-- Support archiving notifications without deleting them (hide from Inbox, preserve for Archived view & dedupe).
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
