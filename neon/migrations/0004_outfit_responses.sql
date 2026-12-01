-- Responses to outfit suggestions: every answer is kept, and "remind me again" schedules a reminder.
CREATE TABLE outfit_suggestion_responses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  suggestion_id UUID NOT NULL REFERENCES outfit_suggestions(id) ON DELETE CASCADE,
  responder_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  response TEXT NOT NULL CHECK (response IN ('love', 'maybe_later', 'not_this_one', 'remind_me')),
  remind_at TIMESTAMPTZ,
  reminded_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT response_reminder_has_time CHECK ((response = 'remind_me') = (remind_at IS NOT NULL))
);
CREATE INDEX outfit_responses_suggestion ON outfit_suggestion_responses(suggestion_id, created_at);
CREATE INDEX outfit_responses_pending ON outfit_suggestion_responses(responder_id, remind_at)
  WHERE remind_at IS NOT NULL AND reminded_at IS NULL AND cancelled_at IS NULL;

-- Widened only: every value that was allowed before still is.
ALTER TABLE outfit_suggestions DROP CONSTRAINT outfit_suggestions_reaction_check;
ALTER TABLE outfit_suggestions ADD CONSTRAINT outfit_suggestions_reaction_check
  CHECK (reaction IN ('love', 'like', 'maybe_later', 'not_this_one', 'remind_me'));

ALTER TABLE notifications DROP CONSTRAINT notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('outfit_suggestion', 'partner_joined', 'partner_left', 'inventory_low', 'product_expiring', 'routine_update',
                  'outfit_response', 'outfit_reminder'));
