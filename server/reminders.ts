// The daily "log your vitals" reminder: who is due now, in their own timezone, and sending it once.
import { sql } from './db.js';
import { createDueOutfitReminders, pushOutfitReminders } from './outfitReminders.js';
import { sendPush, vapidConfig } from './pushDelivery.js';

export const VITALS_MESSAGE = {
  title: 'DuoSync',
  body: 'Time for your daily check-in. Log your vitals on DuoSync.',
  url: '/?open=health',
  tag: 'vitals-reminder',
};

/** A late or missed run still delivers within this long after the chosen time. */
export const CATCH_UP_MINUTES = 180;

/** The date and minute of the day that clocks show in `timeZone` at `now`. Throws for an unknown zone. */
export function localClock(now: Date, timeZone: string): { date: string; minutes: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(now)
      .map((p) => [p.type, p.value])
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

/**
 * The local date whose reminder should go out now, or null. Compared against clock time, so a time skipped by a
 * daylight-saving change is delivered just after it, and a repeated one is limited to once by the caller's date claim.
 */
export function dueDate(now: Date, timeZone: string, time: string): string | null {
  const clock = localClock(now, timeZone);
  const [hours, minutes] = time.split(':').map(Number);
  let since = clock.minutes - (hours * 60 + minutes);
  let date = clock.date;
  if (since < 0) {
    // Perhaps yesterday's reminder, chosen shortly before midnight.
    since += 24 * 60;
    date = new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  }
  return since <= CATCH_UP_MINUTES ? date : null;
}

/** Sends every vitals reminder that is due. Safe to run repeatedly or concurrently. */
export async function sendDueVitalsReminders(now: Date = new Date()): Promise<{ due: number; sent: number }> {
  const result = { due: 0, sent: 0 };
  if (!vapidConfig()) return result; // nothing is marked as sent while nothing can be
  const people = await sql`
    SELECT r.user_id, r.vitals_time, r.timezone, r.last_vitals_sent_on::text AS last_sent
    FROM reminder_preferences r
    WHERE r.vitals_enabled AND EXISTS (SELECT 1 FROM push_subscriptions p WHERE p.user_id = r.user_id AND p.active)`;
  for (const person of people) {
    let date: string | null;
    try {
      date = dueDate(now, person.timezone, person.vitals_time);
    } catch {
      continue; // an unusable timezone must not stop everyone else's reminders
    }
    if (!date || (person.last_sent && person.last_sent >= date)) continue;
    // Claim the day first: of two runs, only one gets a row back.
    const claimed = await sql`
      UPDATE reminder_preferences SET last_vitals_sent_on = ${date}
      WHERE user_id = ${person.user_id} AND vitals_enabled AND (last_vitals_sent_on IS NULL OR last_vitals_sent_on < ${date})
      RETURNING user_id`;
    if (!claimed[0]) continue;
    result.due++;
    const delivery = await sendPush(person.user_id, VITALS_MESSAGE);
    if (delivery.sent > 0) result.sent++;
    else if (delivery.failed > 0) {
      // The push service could not take it: give the day back so the next run tries again.
      await sql`UPDATE reminder_preferences SET last_vitals_sent_on = ${person.last_sent ?? null}
                WHERE user_id = ${person.user_id} AND last_vitals_sent_on = ${date}`;
    }
  }
  return result;
}

/** Everything the scheduled job does. */
export async function runScheduledReminders(now: Date = new Date()) {
  const vitals = await sendDueVitalsReminders(now);
  const outfit = await createDueOutfitReminders();
  await pushOutfitReminders(outfit);
  return { vitals, outfitReminders: outfit.length };
}
