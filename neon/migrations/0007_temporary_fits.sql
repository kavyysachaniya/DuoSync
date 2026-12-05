-- Temporary partner-created fits live in notifications until the recipient chooses to save them.
ALTER TABLE outfits ADD COLUMN IF NOT EXISTS is_temporary BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS outfits_owner_perm ON outfits(owner_user_id) WHERE NOT is_temporary;
