-- Granular partner cycle sharing, partner cycle alerts, and couple care check-in notifications.

ALTER TABLE user_cycle_settings
  ADD COLUMN IF NOT EXISTS share_symptoms_with_partner BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS notify_partner_on_log BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS last_partner_reminded_for_start DATE;

ALTER TABLE reminder_preferences
  ADD COLUMN IF NOT EXISTS partner_cycle_alerts BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications
  ADD CONSTRAINT notifications_type_check
  CHECK (
    type IN (
      'outfit_suggestion',
      'partner_joined',
      'partner_left',
      'inventory_low',
      'product_expiring',
      'routine_update',
      'outfit_response',
      'outfit_reminder',
      'partner_cycle_alert',
      'cycle_care_checkin'
    )
  );
