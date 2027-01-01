// Scheduled push reminders for upcoming couple dates & custom checklist items (runs inside /api/cron/reminders).
// All automatic upcoming date reminders run on fixed IST (Asia/Kolkata) at 9:30 PM (2 days before & 1 day before).
import { sql } from './db.js';
import { dateAlertEmail, emailProviderConfigured, sendEmail } from './email.js';
import { bumpUser } from './membership.js';
import { sendPush, vapidConfig } from './pushDelivery.js';
import { CATCH_UP_MINUTES, localClock } from './reminders.js';
import { ymd } from './serialize.js';

export const DATES_REMINDER_TZ = 'Asia/Kolkata';
export const DATES_REMINDER_MINUTES = 21 * 60 + 30; // 9:30 PM IST (16:00 UTC)
export const SAME_DAY_DEFAULT_MINUTES = 9 * 60; // 9:00 AM IST when date has no specific time
export const SAME_DAY_LEAD_MINUTES = 120; // 2 hours before planned_time

function addDaysYmd(baseYmd: string, delta: number): string {
  const dt = new Date(`${baseYmd}T12:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + delta);
  return dt.toISOString().slice(0, 10);
}

/** True if `clockMinutes` is at or after `targetMinutes` within the catch-up window (same calendar day in IST). */
export function isWithinReminderWindow(clockMinutes: number, targetMinutes = DATES_REMINDER_MINUTES): boolean {
  return clockMinutes >= targetMinutes && clockMinutes - targetMinutes <= CATCH_UP_MINUTES;
}

function formatFriendlyTime(hhmm: string | null | undefined): string {
  if (!hhmm || !/^\d{2}:\d{2}$/.test(hhmm)) return '';
  const [hRaw, m] = hhmm.split(':').map(Number);
  const period = hRaw >= 12 ? 'PM' : 'AM';
  const h = hRaw % 12 || 12;
  return `${h}:${String(m).padStart(2, '0')} ${period}`;
}

export interface UpcomingReminderResult {
  due: number;
  sent: number;
  twoDaysSent: number;
  oneDaySent: number;
  sameDaySent: number;
  checklistDue: number;
  checklistSent: number;
}

/** Sends 2-day-before, 1-day-before (9:30 PM IST), and same-day / 2-hour-before upcoming date reminders idempotently. */
export async function sendDueUpcomingDateReminders(now: Date = new Date()): Promise<UpcomingReminderResult> {
  const result: UpcomingReminderResult = {
    due: 0,
    sent: 0,
    twoDaysSent: 0,
    oneDaySent: 0,
    sameDaySent: 0,
    checklistDue: 0,
    checklistSent: 0,
  };
  const pushReady = Boolean(vapidConfig());
  const emailReady = emailProviderConfigured();

  // Fixed Asia/Kolkata timezone (India has no DST; 21:30 IST = 16:00 UTC).
  const clock = localClock(now, DATES_REMINDER_TZ);
  const inNightWindow = isWithinReminderWindow(clock.minutes, DATES_REMINDER_MINUTES);

  if (inNightWindow) {
    const targetTwoDays = addDaysYmd(clock.date, 2);
    const targetOneDay = addDaysYmd(clock.date, 1);

    const rows = await sql`
      SELECT u.id, u.workspace_id, u.created_by, u.title, u.planned_date, u.planned_time, u.venue, u.status,
             u.is_surprise, u.remind_day_before,
             u.two_days_before_notified_at, u.day_before_notified_at
      FROM upcoming_dates u
      WHERE u.status IN ('planned', 'confirmed')
        AND u.remind_day_before = true
        AND (
          (u.planned_date = ${targetTwoDays}::date AND u.two_days_before_notified_at IS NULL)
          OR (u.planned_date = ${targetOneDay}::date AND u.day_before_notified_at IS NULL)
        )`;

    for (const row of rows) {
      const plannedDate = ymd(row.planned_date)!;
      const isTwoDays = plannedDate === targetTwoDays && !row.two_days_before_notified_at;
      const isOneDay = plannedDate === targetOneDay && !row.day_before_notified_at;
      if (!isTwoDays && !isOneDay) continue;

      const kind = isTwoDays ? 'two_days_before' : 'one_day_before';
      const claimed = isTwoDays
        ? await sql`
            UPDATE upcoming_dates SET two_days_before_notified_at = now(), updated_at = now()
            WHERE id = ${row.id} AND two_days_before_notified_at IS NULL
            RETURNING id`
        : await sql`
            UPDATE upcoming_dates SET day_before_notified_at = now(), updated_at = now()
            WHERE id = ${row.id} AND day_before_notified_at IS NULL
            RETURNING id`;
      if (!claimed[0]) continue;

      result.due++;
      const members = await sql`
        SELECT wm.user_id, u.email, coalesce(rp.date_email_alerts, false) AS date_email_alerts
        FROM workspace_members wm
        JOIN users u ON u.id = wm.user_id
        LEFT JOIN reminder_preferences rp ON rp.user_id = wm.user_id
        WHERE wm.workspace_id = ${row.workspace_id}`;

      const deepLinkUrl = `/?open=dates&sub=upcoming&upcomingId=${row.id}`;
      let deliveredAny = false;
      let attemptedFailed = false;
      let hadChannelAttempt = false;

      for (const m of members) {
        const uid = m.user_id as string;
        const hideSurprise = Boolean(row.is_surprise) && uid !== row.created_by;
        const titleLabel = hideSurprise ? 'Mystery Surprise Date' : String(row.title);
        const venueVal = hideSurprise ? '' : String(row.venue || '');
        const venueSuffix = venueVal ? ` · ${venueVal}` : '';
        const friendlyTime = formatFriendlyTime(row.planned_time as string | null);
        const timeSuffix = friendlyTime ? ` at ${friendlyTime}` : '';

        const pushTitle = isTwoDays
          ? hideSurprise
            ? 'DuoSync · Mystery Date Soon'
            : 'DuoSync · 2 Days to Go'
          : hideSurprise
            ? 'DuoSync · Surprise Tomorrow'
            : 'DuoSync · Tomorrow’s Date';

        const body = isTwoDays
          ? hideSurprise
            ? `2 days left until your surprise date${timeSuffix}. Keep your calendar clear!`
            : `In 2 days: ${titleLabel}${timeSuffix}${venueSuffix}. Time to start getting ready!`
          : hideSurprise
            ? `Tomorrow is your surprise date${timeSuffix}!`
            : `Tomorrow: ${titleLabel}${timeSuffix}${venueSuffix}. Almost time!`;

        await sql`
          INSERT INTO notifications (recipient_id, type, payload, dedupe_key)
          VALUES (
            ${uid},
            'date_reminder',
            ${JSON.stringify({
              upcomingId: row.id,
              kind,
              title: titleLabel,
              plannedDate,
              plannedTime: row.planned_time ?? null,
              venue: venueVal,
              when: isTwoDays ? 'in_2_days' : 'tomorrow',
              isSurprise: hideSurprise,
            })}::jsonb,
            ${`date_rem_${isTwoDays ? '2d' : '1d'}:${row.id}:${uid}`}
          )
          ON CONFLICT (recipient_id, dedupe_key) DO NOTHING`;
        await bumpUser(sql, uid);

        if (pushReady) {
          const p = await sendPush(
            uid,
            {
              title: pushTitle,
              body,
              url: deepLinkUrl,
              tag: `date-rem-${isTwoDays ? '2d' : '1d'}:${row.id}`,
              renotify: true,
              actions: [{ action: 'open', title: 'Open Date' }],
            },
            { category: 'dates' }
          );
          if (p.sent > 0 || p.failed > 0) hadChannelAttempt = true;
          if (p.sent > 0) deliveredAny = true;
          else if (p.failed > 0) attemptedFailed = true;
        }
        if (emailReady && m.date_email_alerts && m.email) {
          hadChannelAttempt = true;
          const er = await sendEmail(
            dateAlertEmail({
              to: m.email as string,
              subject: `${isTwoDays ? 'In 2 days' : 'Tomorrow'}: ${titleLabel} — DuoSync`,
              headline: isTwoDays
                ? hideSurprise
                  ? 'Your surprise date is in 2 days'
                  : `2 days until ${titleLabel}`
                : hideSurprise
                  ? 'Your surprise date is tomorrow'
                  : `Tomorrow: ${titleLabel}`,
              bodyLine: body,
              ctaLabel: 'Open Upcoming Date',
              path: deepLinkUrl,
            })
          );
          if (er.delivered) deliveredAny = true;
          else attemptedFailed = true;
        }
      }

      if (deliveredAny || !hadChannelAttempt) {
        result.sent++;
        if (isTwoDays) result.twoDaysSent++;
        else result.oneDaySent++;
      } else if (attemptedFailed) {
        // All push/email attempts failed transiently: release the claim so the next cron sweep retries cleanly.
        if (isTwoDays) {
          await sql`UPDATE upcoming_dates SET two_days_before_notified_at = NULL, updated_at = now() WHERE id = ${row.id}`;
        } else {
          await sql`UPDATE upcoming_dates SET day_before_notified_at = NULL, updated_at = now() WHERE id = ${row.id}`;
        }
      }
    }
  }

  // Same-day / 2-hour-before upcoming date alerts (IST), including early-morning dates (00:00–01:59) the evening before
  const tomorrow = addDaysYmd(clock.date, 1);
  const sameDayRows = await sql`
    SELECT u.id, u.workspace_id, u.created_by, u.title, u.planned_date, u.planned_time, u.venue, u.status,
           u.is_surprise, u.remind_same_day, u.same_day_notified_at
    FROM upcoming_dates u
    WHERE u.status IN ('planned', 'confirmed')
      AND u.remind_same_day = true
      AND u.same_day_notified_at IS NULL
      AND (
        u.planned_date = ${clock.date}::date
        OR (
          u.planned_date = ${tomorrow}::date
          AND u.planned_time IS NOT NULL
          AND u.planned_time < '02:00'
        )
      )`;

  for (const row of sameDayRows) {
    const pt = row.planned_time as string | null;
    const rowPlannedDate = ymd(row.planned_date)!;
    let targetMinutes = SAME_DAY_DEFAULT_MINUTES;
    if (pt && /^\d{2}:\d{2}$/.test(pt)) {
      const [h, m] = pt.split(':').map(Number);
      const leadDiff = h * 60 + m - SAME_DAY_LEAD_MINUTES;
      targetMinutes = rowPlannedDate === tomorrow ? 24 * 60 + leadDiff : Math.max(0, leadDiff);
    } else if (rowPlannedDate === tomorrow) {
      continue;
    }
    if (!isWithinReminderWindow(clock.minutes, targetMinutes)) continue;

    const [claimed] = await sql`
      UPDATE upcoming_dates SET same_day_notified_at = now(), updated_at = now()
      WHERE id = ${row.id} AND same_day_notified_at IS NULL
      RETURNING id`;
    if (!claimed) continue;

    result.due++;
    const plannedDate = ymd(row.planned_date)!;
    const members = await sql`
      SELECT wm.user_id, u.email, coalesce(rp.date_email_alerts, false) AS date_email_alerts
      FROM workspace_members wm
      JOIN users u ON u.id = wm.user_id
      LEFT JOIN reminder_preferences rp ON rp.user_id = wm.user_id
      WHERE wm.workspace_id = ${row.workspace_id}`;

    const deepLinkUrl = `/?open=dates&sub=upcoming&upcomingId=${row.id}`;
    let deliveredAny = false;
    let attemptedFailed = false;
    let hadChannelAttempt = false;

    for (const m of members) {
      const uid = m.user_id as string;
      const hideSurprise = Boolean(row.is_surprise) && uid !== row.created_by;
      const titleLabel = hideSurprise ? 'Mystery Surprise Date' : String(row.title);
      const venueVal = hideSurprise ? '' : String(row.venue || '');
      const venueSuffix = venueVal ? ` · ${venueVal}` : '';
      const friendlyTime = formatFriendlyTime(pt);
      const timeSuffix = friendlyTime ? ` at ${friendlyTime}` : '';

      const pushTitle = hideSurprise ? 'DuoSync · Surprise Date Today' : 'DuoSync · Today’s Date';
      const body = hideSurprise
        ? `Today is your surprise date${timeSuffix}!`
        : friendlyTime
          ? `Coming up soon: ${titleLabel} at ${friendlyTime}${venueSuffix}.`
          : `Today: ${titleLabel}${venueSuffix}. Enjoy your date!`;

      await sql`
        INSERT INTO notifications (recipient_id, type, payload, dedupe_key)
        VALUES (
          ${uid},
          'date_reminder',
          ${JSON.stringify({
            upcomingId: row.id,
            kind: 'same_day',
            title: titleLabel,
            plannedDate,
            plannedTime: pt ?? null,
            venue: venueVal,
            when: friendlyTime ? 'in_2_hours' : 'today',
            isSurprise: hideSurprise,
          })}::jsonb,
          ${`date_rem_0d:${row.id}:${uid}`}
        )
        ON CONFLICT (recipient_id, dedupe_key) DO NOTHING`;
      await bumpUser(sql, uid);

      if (pushReady) {
        const p = await sendPush(
          uid,
          {
            title: pushTitle,
            body,
            url: deepLinkUrl,
            tag: `date-rem-0d:${row.id}`,
            renotify: true,
            actions: [{ action: 'open', title: 'Open Date' }],
          },
          { category: 'dates' }
        );
        if (p.sent > 0 || p.failed > 0) hadChannelAttempt = true;
        if (p.sent > 0) deliveredAny = true;
        else if (p.failed > 0) attemptedFailed = true;
      }
      if (emailReady && m.date_email_alerts && m.email) {
        hadChannelAttempt = true;
        const er = await sendEmail(
          dateAlertEmail({
            to: m.email as string,
            subject: `Today: ${titleLabel} — DuoSync`,
            headline: hideSurprise ? 'Your surprise date is today' : `Today: ${titleLabel}`,
            bodyLine: body,
            ctaLabel: 'Open Upcoming Date',
            path: deepLinkUrl,
          })
        );
        if (er.delivered) deliveredAny = true;
        else attemptedFailed = true;
      }
    }

    if (deliveredAny || !hadChannelAttempt) {
      result.sent++;
      result.sameDaySent++;
    } else if (attemptedFailed) {
      await sql`UPDATE upcoming_dates SET same_day_notified_at = NULL, updated_at = now() WHERE id = ${row.id}`;
    }
  }

  const checklistRes = await sendDueChecklistItemReminders(now);
  result.checklistDue = checklistRes.due;
  result.checklistSent = checklistRes.sent;
  return result;
}

/** Sends custom per-checklist-item reminders respecting notify_scope ('self' | 'both') & Surprise Mode masking. */
export async function sendDueChecklistItemReminders(now: Date = new Date()): Promise<{ due: number; sent: number }> {
  const result = { due: 0, sent: 0 };
  const pushReady = Boolean(vapidConfig());
  const emailReady = emailProviderConfigured();

  const catchUpIso = new Date(now.getTime() - CATCH_UP_MINUTES * 60_000).toISOString();
  const nowIso = now.toISOString();

  const rows = await sql`
    SELECT r.id, r.workspace_id, r.upcoming_date_id, r.checklist_item_id, r.item_text,
           r.created_by AS reminder_creator_id, r.remind_at, r.notify_scope,
           u.title AS date_title, u.planned_date, u.planned_time, u.venue,
           u.status AS date_status, u.is_surprise, u.created_by AS date_creator_id
    FROM date_checklist_reminders r
    JOIN upcoming_dates u ON u.id = r.upcoming_date_id
    WHERE r.notified_at IS NULL
      AND r.cancelled_at IS NULL
      AND u.status IN ('planned', 'confirmed')
      AND r.remind_at <= ${nowIso}::timestamptz
      AND r.remind_at >= ${catchUpIso}::timestamptz`;

  for (const row of rows) {
    const [claimed] = await sql`
      UPDATE date_checklist_reminders
      SET notified_at = now(), updated_at = now()
      WHERE id = ${row.id} AND notified_at IS NULL AND cancelled_at IS NULL
      RETURNING id`;
    if (!claimed) continue;

    result.due++;
    const notifyScope = row.notify_scope === 'both' ? 'both' : 'self';
    const members = await sql`
      SELECT wm.user_id, u.email, coalesce(rp.date_email_alerts, false) AS date_email_alerts
      FROM workspace_members wm
      JOIN users u ON u.id = wm.user_id
      LEFT JOIN reminder_preferences rp ON rp.user_id = wm.user_id
      WHERE wm.workspace_id = ${row.workspace_id}`;

    const recipients =
      notifyScope === 'both'
        ? members
        : members.filter((m) => m.user_id === row.reminder_creator_id);

    const deepLinkUrl = `/?open=dates&sub=upcoming&upcomingId=${row.upcoming_date_id}&check=${encodeURIComponent(String(row.checklist_item_id))}`;
    let deliveredAny = false;
    let attemptedFailed = false;
    let hadChannelAttempt = false;

    for (const m of recipients) {
      const uid = m.user_id as string;
      const hideSurprise = Boolean(row.is_surprise) && uid !== row.date_creator_id;
      const dateTitle = hideSurprise ? 'Mystery Surprise Date' : String(row.date_title);
      const itemText = hideSurprise ? 'Prep step due' : String(row.item_text);
      const body = hideSurprise
        ? 'A prep step is due for your surprise date.'
        : `${itemText} — for ${dateTitle}`;

      await sql`
        INSERT INTO notifications (recipient_id, sender_id, type, payload, dedupe_key)
        VALUES (
          ${uid},
          ${row.reminder_creator_id ?? null},
          'date_reminder',
          ${JSON.stringify({
            upcomingId: row.upcoming_date_id,
            checklistItemId: row.checklist_item_id,
            itemText: hideSurprise ? '' : String(row.item_text),
            kind: 'checklist_item',
            title: dateTitle,
            plannedDate: ymd(row.planned_date),
            plannedTime: row.planned_time ?? null,
            venue: hideSurprise ? '' : String(row.venue || ''),
            isSurprise: hideSurprise,
          })}::jsonb,
          ${`date_chk_rem:${row.id}:${uid}`}
        )
        ON CONFLICT (recipient_id, dedupe_key) DO NOTHING`;
      await bumpUser(sql, uid);

      if (pushReady) {
        const p = await sendPush(
          uid,
          {
            title: 'DuoSync · Prep Reminder',
            body,
            url: deepLinkUrl,
            tag: `date-chk:${row.id}`,
            renotify: true,
            actions: [{ action: 'open', title: 'View Checklist' }],
          },
          { category: 'dates' }
        );
        if (p.sent > 0 || p.failed > 0) hadChannelAttempt = true;
        if (p.sent > 0) deliveredAny = true;
        else if (p.failed > 0) attemptedFailed = true;
      }

      if (emailReady && m.date_email_alerts && m.email) {
        hadChannelAttempt = true;
        const er = await sendEmail(
          dateAlertEmail({
            to: m.email as string,
            subject: `Prep reminder: ${itemText} — DuoSync`,
            headline: hideSurprise ? 'Prep step for your surprise date' : `Prep reminder: ${itemText}`,
            bodyLine: body,
            ctaLabel: 'Open Checklist',
            path: deepLinkUrl,
          })
        );
        if (er.delivered) deliveredAny = true;
        else attemptedFailed = true;
      }
    }

    if (deliveredAny || !hadChannelAttempt) {
      result.sent++;
    } else if (attemptedFailed) {
      await sql`UPDATE date_checklist_reminders SET notified_at = NULL, updated_at = now() WHERE id = ${row.id}`;
    }
  }

  return result;
}
