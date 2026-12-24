// "Remind me again": turns due reminders into a notification for the person who asked.
// Called from the app's own heartbeat and from the scheduled job, so it must be safe to run at any time, twice over.
import { tx } from './db.js';
import { emailProviderConfigured, outfitReminderEmail, sendEmail } from './email.js';
import { bumpUser } from './membership.js';
import { sendPush } from './pushDelivery.js';

export interface FiredReminder {
  userId: string;
  senderName: string;
  recipientEmail?: string;
  message?: string;
  occasion?: string;
  emailEnabled?: boolean;
}

/** Also tells the person's phone and (if enabled) email inbox. */
export async function pushOutfitReminders(fired: FiredReminder[]): Promise<void> {
  const canEmail = emailProviderConfigured();
  await Promise.all(
    fired.map(async (r) => {
      await sendPush(
        r.userId,
        {
          title: 'DuoSync',
          body: `Reminder: ${r.senderName || 'your partner'}’s fit is waiting for your answer.`,
          url: '/?open=notifications',
          tag: 'outfit-reminder',
        },
        { category: 'fits' }
      );
      if (canEmail && r.emailEnabled && r.recipientEmail) {
        await sendEmail(outfitReminderEmail(r.recipientEmail, r.senderName, r.message || '', r.occasion));
      }
    })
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
      RETURNING r.id, r.responder_id, s.id AS suggestion_id, s.sender_id, s.outfit_id, s.message, s.occasion`;
    const fired: FiredReminder[] = [];
    for (const row of due) {
      const [sender] = await q`SELECT display_name FROM user_profiles WHERE user_id = ${row.sender_id}`;
      const [recipient] = await q`
        SELECT u.email, coalesce(rp.email_enabled, false) AS email_enabled
        FROM users u
        LEFT JOIN reminder_preferences rp ON rp.user_id = u.id
        WHERE u.id = ${row.responder_id}`;
      const senderName = (sender?.display_name as string) ?? '';
      await q`
        INSERT INTO notifications (recipient_id, sender_id, type, payload, dedupe_key)
        VALUES (${row.responder_id}, ${row.sender_id}, 'outfit_reminder',
          ${JSON.stringify({ suggestionId: row.suggestion_id, outfitId: row.outfit_id, message: row.message, senderName })}::jsonb,
          ${`outfit_reminder:${row.id}`})
        ON CONFLICT (recipient_id, dedupe_key) DO NOTHING`;
      await bumpUser(q, row.responder_id);
      fired.push({
        userId: row.responder_id as string,
        senderName,
        recipientEmail: (recipient?.email as string) || undefined,
        message: (row.message as string) || '',
        occasion: (row.occasion as string) || '',
        emailEnabled: Boolean(recipient?.email_enabled),
      });
    }
    return fired;
  });
}
