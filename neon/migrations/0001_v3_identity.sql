-- DuoSync v3 baseline: stable user identity, explicit workspace membership,
-- session security, skincare inventory, notifications.
-- Personal rows are owned by users.id. Position/registration order carries no meaning.

CREATE SEQUENCE IF NOT EXISTS sync_version_seq;

-- ── Identity ────────────────────────────────────────────────────────────────
CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  email_verified_at TIMESTAMPTZ,
  password_changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  data_version BIGINT NOT NULL DEFAULT nextval('sync_version_seq'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT users_email_lower CHECK (email = lower(email))
);
CREATE UNIQUE INDEX users_email_key ON users(email);

CREATE TABLE user_profiles (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL DEFAULT '' CHECK (char_length(display_name) <= 50),
  gender TEXT CHECK (gender IN ('male', 'female')),
  weight_unit TEXT NOT NULL DEFAULT 'kg' CHECK (weight_unit IN ('kg', 'lbs')),
  start_weight NUMERIC NOT NULL DEFAULT 0 CHECK (start_weight >= 0),
  target_weight NUMERIC NOT NULL DEFAULT 0 CHECK (target_weight >= 0),
  steps_goal INT NOT NULL DEFAULT 8500 CHECK (steps_goal BETWEEN 0 AND 200000),
  sleep_goal_minutes INT NOT NULL DEFAULT 480 CHECK (sleep_goal_minutes BETWEEN 0 AND 1440),
  water_goal_ml INT NOT NULL DEFAULT 2500 CHECK (water_goal_ml BETWEEN 0 AND 20000),
  onboarding_step TEXT NOT NULL DEFAULT 'profile' CHECK (onboarding_step IN ('profile', 'workspace', 'done')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
COMMENT ON COLUMN user_profiles.gender IS 'NULL means profile incomplete; gender is never inferred. Presentation only, never authorization.';

CREATE TABLE email_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('verify_email', 'reset_password')),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX email_tokens_user_kind ON email_tokens(user_id, kind, created_at DESC);

CREATE TABLE sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id UUID NOT NULL,
  refresh_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revoked_reason TEXT,
  user_agent TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reauth_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user ON sessions(user_id) WHERE revoked_at IS NULL;
CREATE INDEX sessions_family ON sessions(family_id);

CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY,
  window_start TIMESTAMPTZ NOT NULL,
  hits INT NOT NULL
);

-- ── Workspaces & membership ────────────────────────────────────────────────
CREATE TABLE workspaces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  currency TEXT NOT NULL DEFAULT '₹',
  skincare_categories TEXT[] NOT NULL DEFAULT ARRAY['Cleanser','Toner','Serum','Moisturizer','Sunscreen','Lip Care'],
  haircare_categories TEXT[] NOT NULL DEFAULT ARRAY['Shampoo','Conditioner','Hair Mask','Hair Serum','Scalp Oil'],
  bodycare_categories TEXT[] NOT NULL DEFAULT ARRAY['Body Wash','Body Lotion','Body Scrub','Deodorant'],
  wardrobe_categories TEXT[] NOT NULL DEFAULT ARRAY['Shirts','T-Shirts','Polos','Hoodies & Sweats','Knitwear & Sweaters','Jeans','Trousers & Pants','Chinos','Shorts','Cargo Pants','Skirts','Jackets','Coats & Trench','Puffers & Parkas','Blazers & Suits','Sneakers','Boots','Loafers & Formals','Accessories','Bags & Backpacks','Watches'],
  data_version BIGINT NOT NULL DEFAULT nextval('sync_version_seq'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE workspace_members (
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id),
  CONSTRAINT workspace_members_one_workspace_per_user UNIQUE (user_id)
);

-- A couple workspace holds at most two members. Locking the parent row serialises concurrent joins.
CREATE FUNCTION enforce_workspace_capacity() RETURNS trigger AS $$
BEGIN
  PERFORM 1 FROM workspaces WHERE id = NEW.workspace_id FOR UPDATE;
  IF (SELECT count(*) FROM workspace_members WHERE workspace_id = NEW.workspace_id) >= 2 THEN
    RAISE EXCEPTION 'workspace_full';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER workspace_members_capacity BEFORE INSERT ON workspace_members
  FOR EACH ROW EXECUTE FUNCTION enforce_workspace_capacity();

CREATE TABLE workspace_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  inviter_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  used_by UUID REFERENCES users(id) ON DELETE SET NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX workspace_invitations_ws ON workspace_invitations(workspace_id);

-- ── Personal health ────────────────────────────────────────────────────────
CREATE TABLE user_health_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  weight NUMERIC NOT NULL DEFAULT 0 CHECK (weight >= 0),
  steps INT NOT NULL DEFAULT 0 CHECK (steps >= 0),
  sleep_minutes INT NOT NULL DEFAULT 0 CHECK (sleep_minutes BETWEEN 0 AND 1440),
  water_ml INT NOT NULL DEFAULT 0 CHECK (water_ml >= 0),
  note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, date)
);

-- ── Care catalogue + physical units ────────────────────────────────────────
-- care_products = the product. care_product_units = each physical bottle/tube.
CREATE TABLE care_products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES workspaces(id) ON DELETE SET NULL,
  shared BOOLEAN NOT NULL DEFAULT false,
  segment TEXT NOT NULL CHECK (segment IN ('skincare', 'haircare', 'bodycare')),
  sub_category TEXT NOT NULL DEFAULT 'General',
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  brand TEXT NOT NULL DEFAULT '',
  product_type TEXT NOT NULL DEFAULT '',
  size TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL DEFAULT '',
  thumbnail_url TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  routine_time TEXT NOT NULL DEFAULT 'am' CHECK (routine_time IN ('am', 'pm', 'both', 'weekly')),
  schedule_type TEXT NOT NULL DEFAULT 'daily' CHECK (schedule_type IN ('daily', 'weekly')),
  scheduled_days TEXT[] NOT NULL DEFAULT '{}',
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT care_products_shared_needs_ws CHECK (NOT shared OR workspace_id IS NOT NULL)
);
CREATE INDEX care_products_owner ON care_products(owner_user_id);
CREATE INDEX care_products_ws ON care_products(workspace_id) WHERE shared;

CREATE TABLE care_product_units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES care_products(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'sealed' CHECK (status IN ('sealed', 'in_use', 'finished', 'discarded')),
  ordered_on DATE,
  delivered_on DATE,
  opened_on DATE,
  expiry_on DATE,
  finished_on DATE,
  discarded_on DATE,
  remaining_pct SMALLINT CHECK (remaining_pct BETWEEN 0 AND 100),
  batch_no TEXT NOT NULL DEFAULT '',
  price NUMERIC CHECK (price >= 0),
  original_price NUMERIC CHECK (original_price >= 0),
  store TEXT NOT NULL DEFAULT '',
  order_ref TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  estimated_fields TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- impossible lifecycle states are rejected by the database itself
  CONSTRAINT unit_sealed_clean CHECK (status <> 'sealed' OR (opened_on IS NULL AND finished_on IS NULL AND discarded_on IS NULL)),
  CONSTRAINT unit_in_use_clean CHECK (status <> 'in_use' OR (finished_on IS NULL AND discarded_on IS NULL)),
  CONSTRAINT unit_finished_dated CHECK (status <> 'finished' OR (finished_on IS NOT NULL AND discarded_on IS NULL)),
  CONSTRAINT unit_discarded_dated CHECK (status <> 'discarded' OR (discarded_on IS NOT NULL AND finished_on IS NULL)),
  CONSTRAINT unit_delivery_order CHECK (ordered_on IS NULL OR delivered_on IS NULL OR delivered_on >= ordered_on),
  CONSTRAINT unit_finish_order CHECK (opened_on IS NULL OR finished_on IS NULL OR finished_on >= opened_on)
);
CREATE INDEX care_units_product ON care_product_units(product_id, status);

CREATE TABLE care_product_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES care_products(id) ON DELETE CASCADE,
  unit_id UUID REFERENCES care_product_units(id) ON DELETE SET NULL,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  type TEXT NOT NULL CHECK (type IN ('purchased', 'opened', 'finished', 'discarded', 'edited', 'archived', 'restored')),
  occurred_on DATE NOT NULL DEFAULT CURRENT_DATE,
  detail JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX care_events_product ON care_product_events(product_id, created_at);

CREATE TABLE routine_completions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES care_products(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  completed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, product_id, date)
);
CREATE INDEX routine_completions_user_date ON routine_completions(user_id, date);

-- ── Wardrobe ───────────────────────────────────────────────────────────────
CREATE TABLE wardrobe_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES workspaces(id) ON DELETE SET NULL,
  shared BOOLEAN NOT NULL DEFAULT false,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  category TEXT NOT NULL,
  brand TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '',
  size TEXT NOT NULL DEFAULT '',
  season TEXT NOT NULL DEFAULT 'All Season',
  occasion TEXT NOT NULL DEFAULT 'Casual',
  image_url TEXT NOT NULL DEFAULT '',
  thumbnail_url TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT wardrobe_shared_needs_ws CHECK (NOT shared OR workspace_id IS NOT NULL)
);
CREATE INDEX wardrobe_owner ON wardrobe_items(owner_user_id);

CREATE TABLE outfits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES workspaces(id) ON DELETE SET NULL,
  shared BOOLEAN NOT NULL DEFAULT false,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  occasion TEXT NOT NULL DEFAULT 'Casual',
  item_ids UUID[] NOT NULL DEFAULT '{}',
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT outfits_shared_needs_ws CHECK (NOT shared OR workspace_id IS NOT NULL)
);
CREATE INDEX outfits_owner ON outfits(owner_user_id);

-- ── Notifications & outfit suggestions ─────────────────────────────────────
CREATE TABLE notification_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL DEFAULT 'outfit_suggestion',
  sender_gender TEXT NOT NULL CHECK (sender_gender IN ('male', 'female')),
  occasion TEXT,
  body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 240),
  active BOOLEAN NOT NULL DEFAULT true,
  UNIQUE (kind, sender_gender, body)
);

CREATE TABLE outfit_suggestions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  outfit_id UUID NOT NULL REFERENCES outfits(id) ON DELETE CASCADE,
  occasion TEXT NOT NULL CHECK (char_length(occasion) BETWEEN 1 AND 60),
  message TEXT NOT NULL CHECK (char_length(message) BETWEEN 1 AND 240),
  message_source TEXT NOT NULL CHECK (message_source IN ('custom', 'template')),
  template_id UUID REFERENCES notification_templates(id) ON DELETE SET NULL,
  reaction TEXT CHECK (reaction IN ('love', 'like', 'maybe_later')),
  saved_outfit_id UUID REFERENCES outfits(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT suggestion_not_self CHECK (sender_id <> recipient_id)
);
CREATE INDEX outfit_suggestions_recipient ON outfit_suggestions(recipient_id, created_at DESC);

CREATE TABLE notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sender_id UUID REFERENCES users(id) ON DELETE SET NULL,
  type TEXT NOT NULL CHECK (type IN ('outfit_suggestion', 'partner_joined', 'partner_left', 'inventory_low', 'product_expiring', 'routine_update')),
  payload JSONB NOT NULL DEFAULT '{}',
  dedupe_key TEXT NOT NULL,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '90 days',
  UNIQUE (recipient_id, dedupe_key)
);
CREATE INDEX notifications_recipient ON notifications(recipient_id, created_at DESC);
CREATE INDEX notifications_unread ON notifications(recipient_id) WHERE read_at IS NULL;

-- At most one bottle per product is "currently in use"; backups stay sealed.
CREATE UNIQUE INDEX care_units_one_in_use ON care_product_units(product_id) WHERE status = 'in_use';
