-- Custom workspace wardrobe colours (reusable named swatches picked from photos or custom inputs)
ALTER TABLE workspaces
  ADD COLUMN IF NOT EXISTS wardrobe_colors JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Persistent user-defined card order across Skincare/Personal Care, Closet items, and Saved Fits
ALTER TABLE care_products
  ADD COLUMN IF NOT EXISTS sort_order INT NOT NULL DEFAULT 0;

ALTER TABLE wardrobe_items
  ADD COLUMN IF NOT EXISTS sort_order INT NOT NULL DEFAULT 0;

ALTER TABLE outfits
  ADD COLUMN IF NOT EXISTS sort_order INT NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS care_products_order ON care_products(owner_user_id, sort_order, created_at DESC);
CREATE INDEX IF NOT EXISTS wardrobe_items_order ON wardrobe_items(owner_user_id, sort_order, created_at DESC);
CREATE INDEX IF NOT EXISTS outfits_order ON outfits(owner_user_id, sort_order, created_at DESC);
