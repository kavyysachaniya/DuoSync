// Scheduled push reminders for upcoming planned & confirmed couple dates (runs inside existing /api/cron/reminders).
import { sql } from './db.js';
import { bumpUser } from './membership.js';
import { sendPush, vapidConfig } from './pushDelivery.js';
import { localClock } from './reminders.js';
import { ymd } from './serialize.js';

function addDaysYmd(baseYmd: string, delta: number): string {
  const dt = new Date(`${baseYmd}T12:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + delta);
  return dt.toISOString().slice(0, 10);
}

/** Sends 1-day-before and same-day upcoming date push reminders + Activity notices idempotently. */
export async function sendDueUpcomingDateReminders(now: Date = new Date()): Promise<{ due: number; sent: number }> {
  const result = { due: 0, sent: 0 };
  const pushReady = Boolean(vapidConfig());

  const rows = await sql`
    SELECT u.id, u.workspace_id, u.title, u.planned_date, u.planned_time, u.venue, u.status,
           u.remind_day_before, u.remind_same_day,
           u.day_before_notified_at, u.same_day_notified_at,
           coalesce((
             SELECT rp.timezone FROM workspace_members wm
             JOIN reminder_preferences rp ON rp.user_id = wm.user_id
             WHERE wm.workspace_id = u.workspace_id
             ORDER BY wm.joined_at ASC LIMIT 1
           ), 'UTC') AS timezone
    FROM upcoming_dates u
    WHERE u.status IN ('planned', 'confirmed')
      AND (
        (u.remind_day_before AND u.day_before_notified_at IS NULL)
        OR (u.remind_same_day AND u.same_day_notified_at IS NULL)
      )`;

  for (const row of rows) {
    const tz = (row.timezone as string) || 'UTC';
    let clock: { date: string; minutes: number };
    try {
      clock = localClock(now, tz);
    } catch {
      clock = localClock(now, 'UTC');
    }

    const plannedDate = ymd(row.planned_date)!;
    const tomorrow = addDaysYmd(clock.date, 1);
    const members = await sql`
      SELECT user_id FROM workspace_members WHERE workspace_id = ${row.workspace_id}`;
    if (!members.length) continue;

    // 1. 1-day-before reminder (after 09:00 local)
    if (row.remind_day_before && !row.day_before_notified_at && plannedDate === tomorrow && clock.minutes >= 9 * 60) {
      const [claimed] = await sql`
        UPDATE upcoming_dates SET day_before_notified_at = now(), updated_at = now()
        WHERE id = ${row.id} AND day_before_notified_at IS NULL
        RETURNING id`;
      if (claimed) {
        result.due++;
        const venueSuffix = row.venue ? ` · ${row.venue}` : '';
        const timeSuffix = row.planned_time ? ` at ${row.planned_time}` : '';
        const body = `Tomorrow: ${row.title}${timeSuffix}${venueSuffix} ❤️`;
        let deliveredAny = false;
        for (const m of members) {
          const uid = m.user_id as string;
          await sql`
            INSERT INTO notifications (recipient_id, type, payload, dedupe_key)
            VALUES (
              ${uid},
              'date_reminder',
              ${JSON.stringify({
                upcomingId: row.id,
                title: row.title,
                plannedDate,
                plannedTime: row.planned_time ?? null,
                venue: row.venue || '',
                when: 'tomorrow',
              })}::jsonb,
              ${`date_rem_prev:${row.id}:${uid}`}
            )
            ON CONFLICT (recipient_id, dedupe_key) DO NOTHING`;
          await bumpUser(sql, uid);
          if (pushReady) {
            const p = await sendPush(uid, {
              title: 'DuoSync · Date Tomorrow',
              body,
              url: '/?open=dates',
              tag: `date-rem-prev:${row.id}`,
            });
            if (p.sent > 0) deliveredAny = true;
          }
        }
        if (deliveredAny || !pushReady) result.sent++;
      }
    }

    // 2. Same-day reminder (at 08:30 local, or within 2h of plannedTime if set later in the day)
    if (row.remind_same_day && !row.same_day_notified_at && plannedDate === clock.date) {
      let dueNow = clock.minutes >= 8 * 60 + 30;
      if (row.planned_time && /^\d{2}:\d{2}$/.test(row.planned_time as string)) {
        const [h, min] = (row.planned_time as string).split(':').map(Number);
        const targetMins = h * 60 + min;
        // Fire within 2h before planned time (or immediately if planned time is earlier and >= 08:00)
        dueNow = clock.minutes >= Math.max(8 * 60, targetMins - 120) && clock.minutes <= targetMins + 60;
      }
      if (dueNow) {
        const [claimed] = await sql`
          UPDATE upcoming_dates SET same_day_notified_at = now(), updated_at = now()
          WHERE id = ${row.id} AND same_day_notified_at IS NULL
          RETURNING id`;
        if (claimed) {
          result.due++;
          const venueSuffix = row.venue ? ` at ${row.venue}` : '';
          const timeSuffix = row.planned_time ? ` (${row.planned_time})` : '';
          const body = `Today is your date: ${row.title}${timeSuffix}${venueSuffix} ✨`;
          let deliveredAny = false;
          for (const m of members) {
            const uid = m.user_id as string;
            await sql`
              INSERT INTO notifications (recipient_id, type, payload, dedupe_key)
              VALUES (
                ${uid},
                'date_reminder',
                ${JSON.stringify({
                  upcomingId: row.id,
                  title: row.title,
                  plannedDate,
                  plannedTime: row.planned_time ?? null,
                  venue: row.venue || '',
                  when: 'today',
                })}::jsonb,
                ${`date_rem_day:${row.id}:${uid}`}
              )
              ON CONFLICT (recipient_id, dedupe_key) DO NOTHING`;
            await bumpUser(sql, uid);
            if (pushReady) {
              const p = await sendPush(uid, {
                title: 'DuoSync · Date Day ❤️',
                body,
                url: '/?open=dates',
                tag: `date-rem-day:${row.id}`,
              });
              if (p.sent > 0) deliveredAny = true;
            }
          }
          if (deliveredAny || !pushReady) result.sent++;
        }
      }
    }
  }

  return result;
}
