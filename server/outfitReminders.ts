// "Remind me again": turns due reminders into a notification for the person who asked.
// Called from the app's own heartbeat and from the scheduled job, so it must be safe to run at any time, twice over.
import { tx } from './db.js';
import { bumpUser } from './membership.js';
import { sendPush } from './pushDelivery.js';

export interface FiredReminder {
  userId: string;
  senderName: string;
}

/** Also tells the person's phone. */
export async function pushOutfitReminders(fired: FiredReminder[]): Promise<void> {
  await Promise.all(
    fired.map((r) => sendPush(r.userId, { title: 'DuoSync', body: `Reminder: ${r.senderName || 'your partner'}’s fit is waiting for your answer.`, url: '/?open=notifications', tag: 'outfit-reminder' }))
  );
}

/** Fires every due reminder, or only `userId`'s. Each one fires exactly once. */
export async function createDueOutfitReminders(userId: string | null = null): Promise<FiredReminder[]> {
  return tx(async (q) => {
    // Claiming and reading are one statement, so a concurrent run finds nothing left to do.
    const due = await q`
      UPDATE outfit_suggestion_responses r SET reminded_at = now()
      FROM outfit_suggestions s
      WHERE r.suggestion_id = s.id AND r.remind_at <= now() AND r.reminded_at IS NULL AND r.cancelled_at IS NULL
        AND (${userId}::uuid IS NULL OR r.responder_id = ${userId}::uuid)
      RETURNING r.id, r.responder_id, s.id AS suggestion_id, s.sender_id, s.outfit_id, s.message`;
    const fired: FiredReminder[] = [];
    for (const row of due) {
      const [sender] = await q`SELECT display_name FROM user_profiles WHERE user_id = ${row.sender_id}`;
      const senderName = (sender?.display_name as string) ?? '';
      await q`
        INSERT INTO notifications (recipient_id, sender_id, type, payload, dedupe_key)
        VALUES (${row.responder_id}, ${row.sender_id}, 'outfit_reminder',
          ${JSON.stringify({ suggestionId: row.suggestion_id, outfitId: row.outfit_id, message: row.message, senderName })}::jsonb,
          ${`outfit_reminder:${row.id}`})
        ON CONFLICT (recipient_id, dedupe_key) DO NOTHING`;
      await bumpUser(q, row.responder_id);
      fired.push({ userId: row.responder_id as string, senderName });
    }
    return fired;
  });
}
