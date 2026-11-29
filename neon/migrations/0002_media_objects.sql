-- Media lives in Neon Object Storage (private bucket). Postgres stores only object keys and metadata.
CREATE TABLE media_objects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('profile', 'wardrobe', 'outfit', 'skincare')),
  object_key TEXT NOT NULL UNIQUE,
  content_type TEXT NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  byte_size INT NOT NULL CHECK (byte_size BETWEEN 1 AND 5242880),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- key layout is <kind>/<owner_user_id>/<file id>.<ext>; the owner segment must match the owner column
  CONSTRAINT media_key_matches_owner CHECK (object_key LIKE kind || '/' || owner_user_id::text || '/%')
);
CREATE INDEX media_objects_owner ON media_objects(owner_user_id);

ALTER TABLE user_profiles ADD COLUMN avatar_media_id UUID REFERENCES media_objects(id) ON DELETE SET NULL;

-- Inline image columns are replaced by references to stored objects. (Applied to a freshly reset database.)
ALTER TABLE care_products DROP COLUMN image_url, DROP COLUMN thumbnail_url,
  ADD COLUMN image_media_id UUID REFERENCES media_objects(id) ON DELETE SET NULL;
ALTER TABLE wardrobe_items DROP COLUMN image_url, DROP COLUMN thumbnail_url,
  ADD COLUMN image_media_id UUID REFERENCES media_objects(id) ON DELETE SET NULL;
ALTER TABLE outfits ADD COLUMN cover_media_id UUID REFERENCES media_objects(id) ON DELETE SET NULL;
