// The daily "log your vitals" reminder: who is due now, in their own timezone, and sending it once via push and/or email.
import { sql } from './db.js';
import {
  careRoutineReminderEmail,
  cycleReminderEmail,
  emailProviderConfigured,
  partnerCycleReminderEmail,
  sendEmail,
  vitalsReminderEmail,
} from './email.js';
import { bumpUser } from './membership.js';
import { createDueOutfitReminders, pushOutfitReminders } from './outfitReminders.js';
import { sendPush, vapidConfig } from './pushDelivery.js';
import { sendDueUpcomingDateReminders } from './dateReminders.js';
import { sendDueQuestionExpiryReminders } from './questions.js';
import { toCareRoutineSchedule, toCyclePeriod, toCycleSettings, ymd } from './serialize.js';
import { resolveCareDayPlan } from '../shared/careRoutines.js';
import { computeCycleSummary } from '../shared/cycle.js';

export const VITALS_MESSAGE = {
  title: 'DuoSync',
  body: 'Time for your daily check-in. Log your vitals on DuoSync.',
  url: '/?open=health',
  tag: 'vitals-reminder',
};

export const CYCLE_REMINDER_MESSAGE = {
  title: 'DuoSync',
  body: 'Heads up: your next period is predicted in 2 days.',
  url: '/?open=health&cycle=1',
  tag: 'cycle-reminder',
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

/** Sends every vitals reminder that is due (push notifications and/or email). Safe to run repeatedly or concurrently. */
export async function sendDueVitalsReminders(now: Date = new Date()): Promise<{ due: number; sent: number }> {
  const result = { due: 0, sent: 0 };
  const pushReady = Boolean(vapidConfig());
  const emailReady = emailProviderConfigured();
  if (!pushReady && !emailReady) return result; // nothing is marked as sent while nothing can send
  const people = await sql`
    SELECT r.user_id, r.vitals_enabled, r.email_enabled, r.vitals_time, r.timezone,
           r.last_vitals_sent_on::text AS last_sent, u.email, up.display_name
    FROM reminder_preferences r
    JOIN users u ON u.id = r.user_id
    LEFT JOIN user_profiles up ON up.user_id = r.user_id
    WHERE (r.vitals_enabled AND ${pushReady} AND EXISTS (SELECT 1 FROM push_subscriptions p WHERE p.user_id = r.user_id AND p.active))
       OR (r.email_enabled AND ${emailReady})`;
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
      WHERE user_id = ${person.user_id}
        AND (vitals_enabled OR email_enabled)
        AND (last_vitals_sent_on IS NULL OR last_vitals_sent_on < ${date})
      RETURNING user_id`;
    if (!claimed[0]) continue;
    result.due++;

    let deliveredAny = false;
    let attemptedFailed = false;

    if (person.vitals_enabled && pushReady) {
      const delivery = await sendPush(person.user_id, VITALS_MESSAGE);
      if (delivery.sent > 0) deliveredAny = true;
      else if (delivery.failed > 0) attemptedFailed = true;
    }

    if (person.email_enabled && emailReady && person.email) {
      const emailRes = await sendEmail(vitalsReminderEmail(person.email, person.display_name || ''));
      if (emailRes.delivered) deliveredAny = true;
      else attemptedFailed = true;
    }

    if (deliveredAny) {
      result.sent++;
    } else if (attemptedFailed) {
      // Delivery failed across every attempted channel: give the day back so the next run tries again.
      await sql`UPDATE reminder_preferences SET last_vitals_sent_on = ${person.last_sent ?? null}
                WHERE user_id = ${person.user_id} AND last_vitals_sent_on = ${date}`;
    }
  }
  return result;
}

/** Sends opt-in 2-day pre-period reminders (to her, and to partner if enabled), deduplicated per predicted start date. */
export async function sendDueCycleReminders(now: Date = new Date()): Promise<{ due: number; sent: number }> {
  const result = { due: 0, sent: 0 };
  const pushReady = Boolean(vapidConfig());
  const emailReady = emailProviderConfigured();
  if (!pushReady && !emailReady) return result;

  const candidates = await sql`
    SELECT s.user_id, s.average_cycle_length, s.average_period_length,
           s.share_with_partner, s.reminder_enabled, s.notify_partner_on_log,
           s.last_reminded_for_start::text AS last_reminded_for_start,
           s.last_partner_reminded_for_start::text AS last_partner_reminded_for_start,
           u.email, up.display_name,
           coalesce(rp.timezone, 'UTC') AS timezone,
           coalesce(rp.email_enabled, false) AS email_enabled,
           EXISTS (SELECT 1 FROM push_subscriptions p WHERE p.user_id = s.user_id AND p.active) AS has_push
    FROM user_cycle_settings s
    JOIN users u ON u.id = s.user_id
    JOIN user_profiles up ON up.user_id = s.user_id AND up.gender = 'female'
    LEFT JOIN reminder_preferences rp ON rp.user_id = s.user_id`;

  if (candidates.length === 0) return result;

  const candidateIds = candidates.map((c) => c.user_id as string);
  const [allPeriodRows, allPartnerRows] = await Promise.all([
    sql`SELECT * FROM user_cycle_periods WHERE user_id = ANY(${candidateIds}::uuid[]) ORDER BY start_date ASC`,
    sql`
      SELECT wm_self.user_id AS owner_id,
             wm_other.user_id AS partner_id,
             pu.email AS partner_email,
             coalesce(prp.partner_cycle_email_alerts, false) AS partner_email_enabled,
             coalesce(prp.partner_cycle_alerts, false) AS partner_opt_in,
             EXISTS (SELECT 1 FROM push_subscriptions pp WHERE pp.user_id = wm_other.user_id AND pp.active) AS partner_has_push
      FROM workspace_members wm_self
      JOIN workspace_members wm_other
        ON wm_other.workspace_id = wm_self.workspace_id AND wm_other.user_id <> wm_self.user_id
      JOIN users pu ON pu.id = wm_other.user_id
      LEFT JOIN reminder_preferences prp ON prp.user_id = wm_other.user_id
      WHERE wm_self.user_id = ANY(${candidateIds}::uuid[])`,
  ]);

  const periodsByUser = new Map<string, ReturnType<typeof toCyclePeriod>[]>();
  for (const row of allPeriodRows) {
    const uid = row.user_id as string;
    const list = periodsByUser.get(uid);
    const parsed = toCyclePeriod(row);
    if (list) list.push(parsed);
    else periodsByUser.set(uid, [parsed]);
  }
  const partnerByOwner = new Map<string, Record<string, any>>();
  for (const pr of allPartnerRows) {
    partnerByOwner.set(pr.owner_id as string, pr);
  }

  for (const person of candidates) {
    let todayLocal: string;
    try {
      todayLocal = localClock(now, person.timezone || 'UTC').date;
    } catch {
      todayLocal = localClock(now, 'UTC').date;
    }

    const periods = periodsByUser.get(person.user_id as string) ?? [];
    const settings = toCycleSettings(person);
    const summary = computeCycleSummary(periods, settings, todayLocal);

    if (!summary.nextPeriodStart || summary.activePeriod !== null || summary.daysUntilNextPeriod !== 2) {
      continue;
    }

    // 1. Self 2-day reminder
    const prevReminded = ymd(person.last_reminded_for_start);
    const selfChannelReady =
      person.reminder_enabled === true &&
      ((pushReady && person.has_push) || (emailReady && person.email_enabled && person.email));

    if (selfChannelReady && prevReminded !== summary.nextPeriodStart) {
      const claimed = await sql`
        UPDATE user_cycle_settings
        SET last_reminded_for_start = ${summary.nextPeriodStart}::date, updated_at = now()
        WHERE user_id = ${person.user_id}
          AND reminder_enabled = true
          AND (last_reminded_for_start IS NULL OR last_reminded_for_start <> ${summary.nextPeriodStart}::date)
        RETURNING user_id`;
      if (claimed[0]) {
        result.due++;
        let deliveredAny = false;
        let attemptedFailed = false;

        if (pushReady && person.has_push) {
          const delivery = await sendPush(person.user_id, CYCLE_REMINDER_MESSAGE);
          if (delivery.sent > 0) deliveredAny = true;
          else if (delivery.failed > 0) attemptedFailed = true;
        }

        if (emailReady && person.email_enabled && person.email) {
          const emailRes = await sendEmail(
            cycleReminderEmail(person.email, person.display_name || '', summary.nextPeriodStart)
          );
          if (emailRes.delivered) deliveredAny = true;
          else attemptedFailed = true;
        }

        if (deliveredAny) {
          result.sent++;
        } else if (attemptedFailed) {
          await sql`
            UPDATE user_cycle_settings
            SET last_reminded_for_start = ${prevReminded}::date, updated_at = now()
            WHERE user_id = ${person.user_id}
              AND last_reminded_for_start = ${summary.nextPeriodStart}::date`;
        }
      }
    }

    // 2. Partner 2-day pre-period heads-up (when shared and opted in by her or partner)
    const prevPartnerReminded = ymd(person.last_partner_reminded_for_start);
    if (person.share_with_partner !== false && prevPartnerReminded !== summary.nextPeriodStart) {
      const partnerRow = partnerByOwner.get(person.user_id as string);

      const pushAllowed = Boolean((person.notify_partner_on_log || partnerRow?.partner_opt_in) && pushReady && partnerRow?.partner_has_push);
      const emailAllowed = Boolean(partnerRow?.partner_email_enabled && emailReady && partnerRow?.partner_email);
      const partnerChannelReady = Boolean(partnerRow && (pushAllowed || emailAllowed));

      if (partnerRow && partnerChannelReady) {
        const claimedPartner = await sql`
          UPDATE user_cycle_settings
          SET last_partner_reminded_for_start = ${summary.nextPeriodStart}::date, updated_at = now()
          WHERE user_id = ${person.user_id}
            AND share_with_partner = true
            AND (last_partner_reminded_for_start IS NULL OR last_partner_reminded_for_start <> ${summary.nextPeriodStart}::date)
          RETURNING user_id`;

        if (claimedPartner[0]) {
          result.due++;
          const herName = (person.display_name as string) || 'Your partner';
          let partnerDelivered = false;
          let partnerFailed = false;

          const [notifRow] = await sql`
            INSERT INTO notifications (recipient_id, sender_id, type, payload, dedupe_key)
            VALUES (
              ${partnerRow.partner_id},
              ${person.user_id},
              'partner_cycle_alert',
              ${JSON.stringify({
                senderName: herName,
                headline: 'period expected in 2 days',
                detail: 'A little extra warmth, rest support, and patience can go a long way.',
                date: summary.nextPeriodStart,
              })}::jsonb,
              ${`partner_cycle_pre:${person.user_id}:${summary.nextPeriodStart}`}
            )
            ON CONFLICT (recipient_id, dedupe_key) DO NOTHING
            RETURNING id`;
          if (notifRow?.id) await bumpUser(sql, partnerRow.partner_id as string);

          if (pushAllowed) {
            const pDel = await sendPush(partnerRow.partner_id, {
              title: 'DuoSync',
              body: `Heads up: ${herName}’s next period is expected in 2 days.`,
              url: notifRow?.id ? `/?open=notifications&notif=${notifRow.id}` : '/?open=health&who=partner&cycle=1',
              tag: `partner-cycle-pre:${summary.nextPeriodStart}`,
            });
            if (pDel.sent > 0) partnerDelivered = true;
            else if (pDel.failed > 0) partnerFailed = true;
          }

          if (emailAllowed) {
            const eRes = await sendEmail(
              partnerCycleReminderEmail(partnerRow.partner_email, herName, summary.nextPeriodStart)
            );
            if (eRes.delivered) partnerDelivered = true;
            else partnerFailed = true;
          }

          if (partnerDelivered) {
            result.sent++;
          } else if (partnerFailed) {
            await sql`
              UPDATE user_cycle_settings
              SET last_partner_reminded_for_start = ${prevPartnerReminded}::date, updated_at = now()
              WHERE user_id = ${person.user_id}
                AND last_partner_reminded_for_start = ${summary.nextPeriodStart}::date`;
          }
        }
      }
    }
  }

  return result;
}

/** Sends Day/Night personal-care routine reminders matching the user's weekday and highlighted product. */
export async function sendDueCareRoutineReminders(now: Date = new Date()): Promise<{ due: number; sent: number }> {
  const result = { due: 0, sent: 0 };
  const pushReady = Boolean(vapidConfig());
  const emailReady = emailProviderConfigured();
  if (!pushReady && !emailReady) return result;

  const rows = await sql`
    SELECT s.*, s.last_sent_on::text AS last_sent,
           u.email,
           coalesce(rp.timezone, 'UTC') AS timezone,
           coalesce(rp.email_enabled, false) AS email_enabled,
           EXISTS (SELECT 1 FROM push_subscriptions p WHERE p.user_id = s.user_id AND p.active) AS has_push
    FROM care_routine_schedules s
    JOIN users u ON u.id = s.user_id
    LEFT JOIN reminder_preferences rp ON rp.user_id = s.user_id
    WHERE s.enabled = true AND s.remind_enabled = true
      AND (
        (${pushReady} AND EXISTS (SELECT 1 FROM push_subscriptions p WHERE p.user_id = s.user_id AND p.active))
        OR (${emailReady} AND coalesce(rp.email_enabled, false))
      )`;

  for (const row of rows) {
    const tz = (row.timezone as string) || 'UTC';
    let date: string | null;
    try {
      date = dueDate(now, tz, row.time_hhmm as string);
    } catch {
      continue;
    }
    if (!date || (row.last_sent && row.last_sent >= date)) continue;

    const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
    const allowedDays = Array.isArray(row.days_of_week) ? row.days_of_week.map(Number) : [];
    if (!allowedDays.includes(weekday)) continue;

    const claimed = await sql`
      UPDATE care_routine_schedules
      SET last_sent_on = ${date}::date, updated_at = now()
      WHERE user_id = ${row.user_id}
        AND slot = ${row.slot}
        AND remind_enabled = true
        AND (last_sent_on IS NULL OR last_sent_on < ${date}::date)
      RETURNING user_id`;
    if (!claimed[0]) continue;
    result.due++;

    const shelfRows = await sql`
      SELECT cp.id, cp.name, cp.routine_time, cp.schedule_type, cp.scheduled_days, cp.archived_at
      FROM care_products cp
      LEFT JOIN workspace_members wm ON wm.user_id = ${row.user_id}
      WHERE cp.archived_at IS NULL
        AND (cp.owner_user_id = ${row.user_id} OR (cp.shared = true AND cp.workspace_id = wm.workspace_id))`;
    const userProducts = shelfRows.map((p) => ({
      id: p.id as string,
      name: p.name as string,
      routineTime: (p.routine_time as 'am' | 'pm' | 'both' | 'weekly') || 'am',
      scheduleType: (p.schedule_type as 'daily' | 'weekly') || 'daily',
      scheduledDays: Array.isArray(p.scheduled_days) ? (p.scheduled_days as string[]) : [],
      archivedAt: p.archived_at ? String(p.archived_at) : null,
    }));

    const schedule = toCareRoutineSchedule(row);
    const dayPlan = resolveCareDayPlan(schedule, userProducts, weekday, schedule.slot);
    const routineName = row.slot === 'night' ? 'Night Routine' : 'Day Routine';
    const weekdayShort = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][weekday] ?? '';
    const highlightName =
      userProducts.find((p) => p.id === dayPlan.highlightedProductId)?.name ?? null;
    const selectedCount = dayPlan.selectedProductIds.length;
    const body = highlightName
      ? selectedCount > 1
        ? `${weekdayShort} ${routineName} — Highlight: ${highlightName} (+${selectedCount - 1} more). Tap to open checklist!`
        : `${weekdayShort} ${routineName} — Highlight: ${highlightName}. Tap to open checklist!`
      : selectedCount > 0
        ? `${weekdayShort} ${routineName} — ${selectedCount} ${selectedCount === 1 ? 'product' : 'products'} ready. Tap to check off!`
        : `Time for your ${weekdayShort} ${routineName} on DuoSync.`;

    let deliveredAny = false;
    let attemptedFailed = false;

    if (pushReady && row.has_push) {
      const delivery = await sendPush(
        row.user_id as string,
        {
          title: `DuoSync · ${routineName}`,
          body,
          url: `/?open=skin&routine=${row.slot}`,
          tag: `care-routine:${row.slot}`,
        },
        { category: 'skin' }
      );
      if (delivery.sent > 0) deliveredAny = true;
      else if (delivery.failed > 0) attemptedFailed = true;
    }

    if (emailReady && row.email_enabled && row.email) {
      const emailRes = await sendEmail(
        careRoutineReminderEmail(row.email as string, routineName, highlightName, body)
      );
      if (emailRes.delivered) deliveredAny = true;
      else attemptedFailed = true;
    }

    if (deliveredAny) {
      result.sent++;
    } else if (attemptedFailed) {
      await sql`
        UPDATE care_routine_schedules
        SET last_sent_on = ${row.last_sent ?? null}::date, updated_at = now()
        WHERE user_id = ${row.user_id} AND slot = ${row.slot} AND last_sent_on = ${date}::date`;
    }
  }

  return result;
}

async function safeSweep<T>(label: string, fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    console.error(`[cron] ${label} failed:`, err instanceof Error ? err.message : err);
    return fallback;
  }
}

/** Everything the scheduled job does (runs inside the single Vercel cron sweep). */
export async function runScheduledReminders(now: Date = new Date()) {
  const vitals = await safeSweep('vitals', () => sendDueVitalsReminders(now), { due: 0, sent: 0 });
  const outfit = await safeSweep('outfits', () => createDueOutfitReminders(), []);
  if (outfit.length > 0) await safeSweep('outfit-push', () => pushOutfitReminders(outfit), undefined);
  const cycle = await safeSweep('cycle', () => sendDueCycleReminders(now), { due: 0, sent: 0 });
  const care = await safeSweep('care', () => sendDueCareRoutineReminders(now), { due: 0, sent: 0 });
  const dates = await safeSweep('dates', () => sendDueUpcomingDateReminders(now), {
    due: 0,
    sent: 0,
    twoDaysSent: 0,
    oneDaySent: 0,
    sameDaySent: 0,
    checklistDue: 0,
    checklistSent: 0,
  });
  const questions = await safeSweep('questions', () => sendDueQuestionExpiryReminders(now), {
    expired: 0,
    reminded: 0,
  });
  // Periodic expired-row cleanup so sessions, email tokens, and rate-limit buckets don't grow unbounded
  await safeSweep(
    'housekeeping',
    async () => {
      await Promise.all([
        sql`DELETE FROM rate_limits WHERE window_start < now() - interval '2 days'`,
        sql`DELETE FROM email_tokens WHERE expires_at < now() - interval '1 day'`,
        sql`DELETE FROM sessions WHERE (revoked_at IS NOT NULL OR expires_at < now()) AND expires_at < now() - interval '7 days'`,
        sql`DELETE FROM notifications WHERE expires_at < now() OR (deleted_at IS NOT NULL AND deleted_at < now() - interval '7 days')`,
      ]);
    },
    undefined
  );
  return { vitals, outfitReminders: outfit.length, cycle, care, dates, questions };
}
