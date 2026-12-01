-- A deleted notification is hidden, not removed: reminders are de-duplicated by key, so removing the row would let the
-- next sync create the same notice again.
ALTER TABLE notifications ADD COLUMN deleted_at TIMESTAMPTZ;
