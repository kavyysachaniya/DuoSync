-- Dedicated completed_at timestamp on upcoming_dates so editing notes, chat, outfits, or reminders
-- after completion never resets the 24-hour visibility countdown.
ALTER TABLE upcoming_dates
  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;

UPDATE upcoming_dates u
SET completed_at = LEAST(
  u.updated_at,
  COALESCE(
    (SELECT m.created_at FROM date_memories m WHERE m.source_upcoming_id = u.id LIMIT 1),
    u.updated_at
  )
)
WHERE u.status = 'completed' AND u.completed_at IS NULL;
