-- Support multiple photos per wardrobe piece (keeping image_media_id synced as primary cover image)
ALTER TABLE wardrobe_items
  ADD COLUMN IF NOT EXISTS image_media_ids UUID[] NOT NULL DEFAULT ARRAY[]::UUID[];

UPDATE wardrobe_items
SET image_media_ids = ARRAY[image_media_id]
WHERE image_media_id IS NOT NULL
  AND cardinality(image_media_ids) = 0;
