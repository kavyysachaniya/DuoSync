import { Router } from 'express';
import { z } from 'zod';
import { Sql, sql, tx } from './db.js';
import { AuthenticatedRequest, auth } from './authn.js';
import { emailProviderConfigured, partnerCycleAlertEmail, sendEmail } from './email.js';
import { buildMe } from './me.js';
import { bumpUser, requireMembership, resolveWorkspaceMember } from './membership.js';
import { sendPush, vapidConfig } from './pushDelivery.js';
import { HttpError, handler, parse, rateLimit, zDate, zUuid } from './security.js';
import { toCycleDailyLog, toCyclePeriod, toCycleSettings } from './serialize.js';
import {
  CYCLE_FLOWS,
  DEFAULT_CYCLE_SETTINGS,
  MAX_CYCLE_LENGTH,
  MAX_PERIOD_LENGTH,
  MIN_CYCLE_LENGTH,
  MIN_PERIOD_LENGTH,
  addDaysUtc,
  computeCycleSummary,
  diffDays,
  formatCycleTag,
  isValidYmd,
  validatePeriodRange,
  type CycleBundle,
} from '../shared/cycle.js';
import { localClock } from './reminders.js';

export const cycleRouter = Router();

const zValidDate = zDate.refine(isValidYmd, 'Invalid calendar date');

function meId(req: unknown): string {
  return auth(req as AuthenticatedRequest).userId;
}

async function requireFemaleOwner(q: Sql, userId: string): Promise<void> {
  const [profile] = await q`SELECT gender FROM user_profiles WHERE user_id = ${userId}`;
  if (profile?.gender !== 'female') {
    throw new HttpError(403, 'Cycle tracking is only available on Her Dashboard.', 'female_only');
  }
}

async function isPartnerCycleReadable(q: Sql, viewerId: string, ownerUserId: string): Promise<boolean> {
  const m = await resolveWorkspaceMember(viewerId, null, q);
  if (!m?.partnerId || m.partnerId !== ownerUserId) return false;
  const [profile] = await q`SELECT gender FROM user_profiles WHERE user_id = ${ownerUserId}`;
  if (profile?.gender !== 'female') return false;
  const [settings] = await q`SELECT share_with_partner FROM user_cycle_settings WHERE user_id = ${ownerUserId}`;
  return settings ? settings.share_with_partner !== false : true;
}

async function lockOwnedPeriod(q: Sql, userId: string, periodId: string) {
  const [row] = await q`SELECT * FROM user_cycle_periods WHERE id = ${periodId} FOR UPDATE`;
  if (!row) throw new HttpError(404, 'Not found.', 'not_found');
  if (row.user_id !== userId) {
    if (await isPartnerCycleReadable(q, userId, row.user_id as string)) {
      throw new HttpError(
        403,
        'This belongs to your partner. You can view it, but only they can change it.',
        'read_only'
      );
    }
    throw new HttpError(404, 'Not found.', 'not_found');
  }
  await requireFemaleOwner(q, userId);
  return row;
}

/**
 * Loads a female user's cycle settings, logged periods, and daily logs.
 * When `isPartnerView` is true, returns null if `share_with_partner` is explicitly false,
 * and masks private reminder preferences.
 */
export async function loadCycleBundle(
  q: Sql,
  targetUserId: string,
  opts?: { isPartnerView?: boolean; viewerUserId?: string }
): Promise<CycleBundle | null> {
  const [settingsRow] = await q`
    SELECT user_id, average_cycle_length, average_period_length,
           share_with_partner, share_symptoms_with_partner,
           reminder_enabled, notify_partner_on_log
    FROM user_cycle_settings
    WHERE user_id = ${targetUserId}`;

  if (opts?.isPartnerView && settingsRow && settingsRow.share_with_partner === false) {
    return null;
  }

  const shareSymptoms = settingsRow ? settingsRow.share_symptoms_with_partner !== false : true;

  const [periodRows, logRows, viewerPrefRow] = await Promise.all([
    q`SELECT * FROM user_cycle_periods WHERE user_id = ${targetUserId} ORDER BY start_date DESC LIMIT 200`,
    opts?.isPartnerView && !shareSymptoms
      ? Promise.resolve([])
      : q`SELECT * FROM user_cycle_logs WHERE user_id = ${targetUserId} AND date >= current_date - 400 ORDER BY date DESC`,
    opts?.isPartnerView && opts.viewerUserId
      ? q`SELECT partner_cycle_alerts, partner_cycle_email_alerts FROM reminder_preferences WHERE user_id = ${opts.viewerUserId}`
      : Promise.resolve([]),
  ]);

  const bundle: CycleBundle = {
    settings: toCycleSettings(settingsRow, { maskPrivate: opts?.isPartnerView }),
    periods: periodRows.map(toCyclePeriod),
    logs: logRows.map(toCycleDailyLog),
  };
  if (opts?.isPartnerView) {
    bundle.partnerCycleAlerts = Boolean(viewerPrefRow[0]?.partner_cycle_alerts);
    bundle.partnerCycleEmailAlerts = Boolean(viewerPrefRow[0]?.partner_cycle_email_alerts);
  }
  return bundle;
}

async function notifyPartnerOfCycleEvent(opts: {
  ownerUserId: string;
  dateStr: string;
  headline: string;
  detail: string;
  tag: string;
}): Promise<void> {
  try {
    const [row] = await sql`
      SELECT wm_other.user_id AS partner_id,
             pu.email AS partner_email,
             coalesce(prp.partner_cycle_email_alerts, false) AS partner_cycle_email_opt_in,
             coalesce(prp.partner_cycle_alerts, false) AS partner_opt_in,
             coalesce(up.display_name, '') AS owner_name,
             coalesce(cs.share_with_partner, true) AS share_with_partner,
             coalesce(cs.notify_partner_on_log, false) AS notify_partner_on_log
      FROM workspace_members wm_self
      JOIN workspace_members wm_other
        ON wm_other.workspace_id = wm_self.workspace_id AND wm_other.user_id <> wm_self.user_id
      JOIN users pu ON pu.id = wm_other.user_id
      LEFT JOIN user_profiles up ON up.user_id = wm_self.user_id
      LEFT JOIN user_cycle_settings cs ON cs.user_id = wm_self.user_id
      LEFT JOIN reminder_preferences prp ON prp.user_id = wm_other.user_id
      WHERE wm_self.user_id = ${opts.ownerUserId}
      LIMIT 1`;

    if (!row || row.share_with_partner === false) return;
    if (!row.notify_partner_on_log && !row.partner_opt_in && !row.partner_cycle_email_opt_in) return;

    const dedupeKey = `${opts.tag}:${opts.ownerUserId}:${opts.dateStr}`;
    // Suppress repeat push buzzes when multiple symptoms/notes are edited in a short burst on the same day.
    const [existingNotif] = await sql`
      SELECT id, payload, created_at
      FROM notifications
      WHERE recipient_id = ${row.partner_id} AND dedupe_key = ${dedupeKey}
      LIMIT 1`;
    const prevCreatedMs = existingNotif?.created_at ? new Date(String(existingNotif.created_at)).getTime() : 0;
    const prevPayload = existingNotif?.payload as { headline?: string; emailSent?: boolean } | undefined;
    const prevHeadline = prevPayload?.headline;
    const withinBurstWindow = Boolean(existingNotif) && Date.now() - prevCreatedMs < 15 * 60_000;
    const shouldSendPush = !withinBurstWindow || prevHeadline !== opts.headline;
    const shouldSendEmail =
      emailProviderConfigured() &&
      Boolean(row.partner_cycle_email_opt_in) &&
      Boolean(row.partner_email) &&
      (shouldSendPush || !prevPayload?.emailSent);

    const ownerName = (row.owner_name as string) || 'Your partner';
    const [inserted] = await sql`
      INSERT INTO notifications (recipient_id, sender_id, type, payload, dedupe_key)
      VALUES (
        ${row.partner_id},
        ${opts.ownerUserId},
        'partner_cycle_alert',
        ${JSON.stringify({
          senderName: ownerName,
          headline: opts.headline,
          detail: opts.detail,
          date: opts.dateStr,
          emailSent: shouldSendEmail || Boolean(prevPayload?.emailSent),
        })}::jsonb,
        ${dedupeKey}
      )
      ON CONFLICT (recipient_id, dedupe_key) DO UPDATE SET
        payload = excluded.payload,
        read_at = null,
        deleted_at = null,
        archived_at = null,
        created_at = now()
      RETURNING id`;
    await bumpUser(sql, row.partner_id as string);

    if (shouldSendPush && vapidConfig() && (row.notify_partner_on_log || row.partner_opt_in)) {
      await sendPush(row.partner_id as string, {
        title: `${ownerName} ${opts.headline}`,
        body: opts.detail,
        url: inserted?.id ? `/?open=notifications&notif=${inserted.id}` : '/?open=notifications',
        tag: dedupeKey,
      });
    }
    if (shouldSendEmail && row.partner_email) {
      await sendEmail(
        partnerCycleAlertEmail(row.partner_email as string, ownerName, opts.headline, opts.detail)
      );
    }
  } catch (err) {
    console.warn('[cycle] partner notification failed:', err instanceof Error ? err.message : err);
  }
}

// ── Cycle snapshot ─────────────────────────────────────────────────────────
cycleRouter.get(
  '/',
  handler(async (req, res) => {
    const userId = meId(req);
    const me = await buildMe(userId);
    const [self, partner] = await Promise.all([
      me.profile?.gender === 'female' ? loadCycleBundle(sql, userId) : Promise.resolve(null),
      me.partner && me.partner.gender === 'female'
        ? loadCycleBundle(sql, me.partner.userId, { isPartnerView: true, viewerUserId: userId })
        : Promise.resolve(null),
    ]);
    res.json({ cycleData: { self, partner } });
  })
);

// ── Settings (owner only) ──────────────────────────────────────────────────
const settingsSchema = z.object({
  averageCycleLength: z.coerce.number().int().min(MIN_CYCLE_LENGTH).max(MAX_CYCLE_LENGTH).optional(),
  averagePeriodLength: z.coerce.number().int().min(MIN_PERIOD_LENGTH).max(MAX_PERIOD_LENGTH).optional(),
  shareWithPartner: z.boolean().optional(),
  shareSymptomsWithPartner: z.boolean().optional(),
  reminderEnabled: z.boolean().optional(),
  notifyPartnerOnLog: z.boolean().optional(),
});

cycleRouter.put(
  '/settings',
  handler(async (req, res) => {
    const userId = meId(req);
    const b = parse(settingsSchema, req.body);
    const settings = await tx(async (q) => {
      await requireFemaleOwner(q, userId);
      const [row] = await q`
        INSERT INTO user_cycle_settings (
          user_id, average_cycle_length, average_period_length,
          share_with_partner, share_symptoms_with_partner,
          reminder_enabled, notify_partner_on_log
        )
        VALUES (
          ${userId},
          ${b.averageCycleLength ?? DEFAULT_CYCLE_SETTINGS.averageCycleLength},
          ${b.averagePeriodLength ?? DEFAULT_CYCLE_SETTINGS.averagePeriodLength},
          ${b.shareWithPartner ?? DEFAULT_CYCLE_SETTINGS.shareWithPartner},
          ${b.shareSymptomsWithPartner ?? DEFAULT_CYCLE_SETTINGS.shareSymptomsWithPartner},
          ${b.reminderEnabled ?? DEFAULT_CYCLE_SETTINGS.reminderEnabled},
          ${b.notifyPartnerOnLog ?? DEFAULT_CYCLE_SETTINGS.notifyPartnerOnLog}
        )
        ON CONFLICT (user_id) DO UPDATE SET
          average_cycle_length = coalesce(${b.averageCycleLength ?? null}, user_cycle_settings.average_cycle_length),
          average_period_length = coalesce(${b.averagePeriodLength ?? null}, user_cycle_settings.average_period_length),
          share_with_partner = coalesce(${b.shareWithPartner ?? null}, user_cycle_settings.share_with_partner),
          share_symptoms_with_partner = coalesce(${b.shareSymptomsWithPartner ?? null}, user_cycle_settings.share_symptoms_with_partner),
          reminder_enabled = coalesce(${b.reminderEnabled ?? null}, user_cycle_settings.reminder_enabled),
          notify_partner_on_log = coalesce(${b.notifyPartnerOnLog ?? null}, user_cycle_settings.notify_partner_on_log),
          updated_at = now()
        RETURNING *`;
      await bumpUser(q, userId);
      return toCycleSettings(row);
    });
    res.json({ settings });
  })
);

// ── Periods (owner only) ───────────────────────────────────────────────────
const periodCreateSchema = z.object({
  startDate: zValidDate,
  endDate: zValidDate.nullable().optional(),
});

async function maxCycleAllowedDate(q: Sql, userId: string): Promise<string> {
  const [pref] = await q`SELECT timezone FROM reminder_preferences WHERE user_id = ${userId}`;
  const tz = typeof pref?.timezone === 'string' && pref.timezone ? pref.timezone : 'Asia/Kolkata';
  const localToday = localClock(new Date(), tz).date;
  const utcTomorrow = addDaysUtc(new Date().toISOString().slice(0, 10), 1);
  return localToday > utcTomorrow ? localToday : utcTomorrow;
}

cycleRouter.post(
  '/periods',
  handler(async (req, res) => {
    const userId = meId(req);
    const b = parse(periodCreateSchema, req.body);
    const endDate = b.endDate ?? null;
    const period = await tx(async (q) => {
      await requireFemaleOwner(q, userId);
      const maxAllowedDate = await maxCycleAllowedDate(q, userId);
      if (b.startDate > maxAllowedDate) {
        throw new HttpError(400, 'Period start date cannot be in the future.', 'future_period_date');
      }
      if (endDate && endDate > maxAllowedDate) {
        throw new HttpError(400, 'Period end date cannot be in the future.', 'future_period_date');
      }

      const [settingsRow] = await q`SELECT average_period_length FROM user_cycle_settings WHERE user_id = ${userId}`;
      const avgLen = Number(settingsRow?.average_period_length || DEFAULT_CYCLE_SETTINGS.averagePeriodLength);

      const existingRows = await q`
        SELECT * FROM user_cycle_periods WHERE user_id = ${userId} ORDER BY start_date ASC FOR UPDATE`;
      const existing = existingRows.map(toCyclePeriod);

      // Auto-close older stale unclosed periods before validating/inserting a newer cycle start
      for (const old of existing) {
        if (old.endDate === null && old.startDate < b.startDate && diffDays(old.startDate, b.startDate) >= avgLen) {
          const maxPossibleEnd = addDaysUtc(b.startDate, -1);
          const inferredEnd = addDaysUtc(old.startDate, Math.max(0, avgLen - 1));
          const closedEnd = inferredEnd <= maxPossibleEnd ? inferredEnd : maxPossibleEnd;
          await q`
            UPDATE user_cycle_periods SET end_date = ${closedEnd}, updated_at = now() WHERE id = ${old.id}`;
          old.endDate = closedEnd;
        }
      }

      const problem = validatePeriodRange(b.startDate, endDate, existing);
      if (problem) {
        const isOverlap = problem.includes('overlaps');
        throw new HttpError(isOverlap ? 409 : 400, problem, isOverlap ? 'period_overlap' : 'invalid_range');
      }
      const [row] = await q`
        INSERT INTO user_cycle_periods (user_id, start_date, end_date)
        VALUES (${userId}, ${b.startDate}, ${endDate})
        RETURNING *`;
      await bumpUser(q, userId);
      return toCyclePeriod(row);
    });
    const recentCutoff = addDaysUtc(new Date().toISOString().slice(0, 10), -3);
    if (b.startDate >= recentCutoff && endDate === null) {
      await notifyPartnerOfCycleEvent({
        ownerUserId: userId,
        dateStr: b.startDate,
        headline: 'started her period',
        detail: 'Extra warmth, hydration, and gentle support go a long way today.',
        tag: 'partner_cycle_start',
      });
    }
    res.status(201).json({ period });
  })
);

const periodUpdateSchema = z.object({
  startDate: zValidDate.optional(),
  endDate: zValidDate.nullable().optional(),
});

cycleRouter.patch(
  '/periods/:id',
  handler(async (req, res) => {
    const userId = meId(req);
    const id = parse(zUuid, req.params.id);
    const b = parse(periodUpdateSchema, req.body);
    const period = await tx(async (q) => {
      const target = await lockOwnedPeriod(q, userId, id);
      const current = toCyclePeriod(target);
      const nextStart = b.startDate !== undefined ? b.startDate : current.startDate;
      const nextEnd = b.endDate !== undefined ? b.endDate : current.endDate;
      const maxAllowedDate = await maxCycleAllowedDate(q, userId);
      if (nextStart > maxAllowedDate) {
        throw new HttpError(400, 'Period start date cannot be in the future.', 'future_period_date');
      }
      if (nextEnd && nextEnd > maxAllowedDate) {
        throw new HttpError(400, 'Period end date cannot be in the future.', 'future_period_date');
      }

      const existingRows = await q`
        SELECT * FROM user_cycle_periods WHERE user_id = ${userId} ORDER BY start_date ASC FOR UPDATE`;
      const existing = existingRows.map(toCyclePeriod);
      const problem = validatePeriodRange(nextStart, nextEnd, existing, id);
      if (problem) {
        const isOverlap = problem.includes('overlaps');
        throw new HttpError(isOverlap ? 409 : 400, problem, isOverlap ? 'period_overlap' : 'invalid_range');
      }

      const [updated] = await q`
        UPDATE user_cycle_periods
        SET start_date = ${nextStart}, end_date = ${nextEnd}, updated_at = now()
        WHERE id = ${id}
        RETURNING *`;
      await bumpUser(q, userId);
      return toCyclePeriod(updated);
    });
    res.json({ period });
  })
);

cycleRouter.delete(
  '/periods/:id',
  handler(async (req, res) => {
    const userId = meId(req);
    const id = parse(zUuid, req.params.id);
    await tx(async (q) => {
      await lockOwnedPeriod(q, userId, id);
      await q`DELETE FROM user_cycle_periods WHERE id = ${id}`;
      await bumpUser(q, userId);
    });
    res.json({ ok: true });
  })
);

// ── Daily flow & symptoms (owner only) ─────────────────────────────────────
const dailySchema = z.object({
  date: zValidDate,
  flow: z.enum(CYCLE_FLOWS).optional(),
  symptoms: z.array(z.string().trim().min(1).max(32)).max(16).optional(),
  note: z.string().trim().max(500).optional(),
});

cycleRouter.put(
  '/daily',
  handler(async (req, res) => {
    const userId = meId(req);
    const b = parse(dailySchema, req.body);
    const log = await tx(async (q) => {
      await requireFemaleOwner(q, userId);
      const maxAllowedDate = await maxCycleAllowedDate(q, userId);
      if (b.date > maxAllowedDate) {
        throw new HttpError(400, 'Cycle log date cannot be in the future.', 'future_cycle_log_date');
      }
      const [row] = await q`
        INSERT INTO user_cycle_logs (user_id, date, flow, symptoms, note)
        VALUES (
          ${userId},
          ${b.date},
          ${b.flow ?? 'none'},
          ${b.symptoms ?? []}::text[],
          ${b.note ?? ''}
        )
        ON CONFLICT (user_id, date) DO UPDATE SET
          flow = coalesce(${b.flow ?? null}, user_cycle_logs.flow),
          symptoms = CASE WHEN ${b.symptoms === undefined} THEN user_cycle_logs.symptoms ELSE ${b.symptoms ?? []}::text[] END,
          note = coalesce(${b.note ?? null}, user_cycle_logs.note),
          updated_at = now()
        RETURNING *`;
      await bumpUser(q, userId);
      return toCycleDailyLog(row);
    });

    // Notify partner gently on any daily check-in (any flow including spotting, any symptom/mood tag, or a note)
    // across all cycle phases, while honoring shareWithPartner and shareSymptomsWithPartner privacy settings.
    const recentCutoff = addDaysUtc(new Date().toISOString().slice(0, 10), -2);
    const hasNote = log.note.trim().length > 0;
    const hasAnyLog = log.flow !== 'none' || log.symptoms.length > 0 || hasNote;
    if (b.date >= recentCutoff && hasAnyLog) {
      const bundle = await loadCycleBundle(sql, userId);
      const symptomsVisible = bundle ? bundle.settings.shareSymptomsWithPartner : true;
      const summary = bundle ? computeCycleSummary(bundle.periods, bundle.settings, b.date, bundle.logs) : null;
      const phaseName =
        summary?.phase && summary.phase !== 'period' ? summary.phaseLabel.toLowerCase() : null;

      let headline = 'logged a daily cycle check-in';
      if (log.flow === 'heavy') {
        headline = 'logged heavy period flow today';
      } else if (log.flow === 'medium' || log.flow === 'light') {
        headline = 'logged period & symptom check-in';
      } else if (log.flow === 'spotting') {
        headline = phaseName ? `logged spotting in her ${phaseName}` : 'logged spotting today';
      } else if (phaseName) {
        headline = `logged a ${phaseName} check-in`;
      }

      const parts: string[] = [];
      if (symptomsVisible) {
        if (log.flow !== 'none') parts.push(`${log.flow} flow`);
        if (log.symptoms.length > 0) parts.push(log.symptoms.slice(0, 4).map(formatCycleTag).join(', '));
        if (hasNote) {
          parts.push(
            parts.length === 0 ? `Note: "${log.note.trim().slice(0, 90)}"` : 'Note added'
          );
        }
      }

      await notifyPartnerOfCycleEvent({
        ownerUserId: userId,
        dateStr: b.date,
        headline,
        detail: parts.length
          ? `Logged: ${parts.join(' · ')}. Send a warm check-in if you can.`
          : symptomsVisible
            ? 'A little extra comfort and support today helps.'
            : 'Logged a daily check-in today. Send a warm note if you can.',
        tag: 'partner_cycle_daily',
      });
    }

    res.json({ log });
  })
);

const partnerAlertsSchema = z
  .object({
    enabled: z.boolean().optional(),
    emailEnabled: z.boolean().optional(),
  })
  .refine((b) => b.enabled !== undefined || b.emailEnabled !== undefined, {
    message: 'Specify at least one partner alert preference.',
  });

// ── Partner alerts preference & 1-Tap Care Check-in ────────────────────────
cycleRouter.put(
  '/partner-alerts',
  handler(async (req, res) => {
    const userId = meId(req);
    const b = parse(partnerAlertsSchema, req.body);
    const saved = await tx(async (q) => {
      const [row] = await q`
        INSERT INTO reminder_preferences (user_id, partner_cycle_alerts, partner_cycle_email_alerts)
        VALUES (${userId}, ${b.enabled ?? false}, ${b.emailEnabled ?? false})
        ON CONFLICT (user_id) DO UPDATE SET
          partner_cycle_alerts = coalesce(${b.enabled ?? null}, reminder_preferences.partner_cycle_alerts),
          partner_cycle_email_alerts = coalesce(${b.emailEnabled ?? null}, reminder_preferences.partner_cycle_email_alerts),
          updated_at = now()
        RETURNING partner_cycle_alerts, partner_cycle_email_alerts`;
      await bumpUser(q, userId);
      return {
        enabled: Boolean(row.partner_cycle_alerts),
        emailEnabled: Boolean(row.partner_cycle_email_alerts),
      };
    });
    res.json({ ok: true, ...saved });
  })
);

const careCheckinSchema = z.object({
  message: z.string().trim().max(240).optional(),
});

cycleRouter.post(
  '/care-checkin',
  handler(async (req, res) => {
    const userId = meId(req);
    await rateLimit(`cycle_care:${userId}`, 10, 3600);
    const b = parse(careCheckinSchema, req.body);

    const outcome = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      if (!m.partnerId) throw new HttpError(409, 'Connect with your partner first.', 'no_partner');
      const recipientId = m.partnerId;

      const [partnerProfile] = await q`
        SELECT gender FROM user_profiles WHERE user_id = ${recipientId}`;
      if (partnerProfile?.gender !== 'female') {
        throw new HttpError(400, 'Care check-ins are sent to Her Health Dashboard.', 'invalid_partner');
      }

      const [senderProfile] = await q`SELECT display_name FROM user_profiles WHERE user_id = ${userId}`;
      const senderName = (senderProfile?.display_name as string) || 'Your partner';
      const message =
        b.message && b.message.trim().length > 0
          ? b.message.trim()
          : 'Thinking of you today — take it easy and let me bring something warm.';
      const todayYmd = new Date().toISOString().slice(0, 10);

      const dedupeKey = `care_checkin:${userId}:${Date.now()}`;
      const [inserted] = await q`
        INSERT INTO notifications (recipient_id, sender_id, type, payload, dedupe_key)
        VALUES (
          ${recipientId},
          ${userId},
          'cycle_care_checkin',
          ${JSON.stringify({
            stage: 'initial',
            senderId: userId,
            senderName,
            message,
            date: todayYmd,
          })}::jsonb,
          ${dedupeKey}
        )
        RETURNING id`;
      await bumpUser(q, recipientId);
      await bumpUser(q, userId);

      return { recipientId, senderName, message, notifId: inserted?.id as string | undefined };
    });

    if (vapidConfig()) {
      await sendPush(outcome.recipientId, {
        title: outcome.message,
        body: '',
        url: outcome.notifId ? `/?open=notifications&notif=${outcome.notifId}` : '/?open=notifications',
        tag: `care:${userId}`,
      }).catch(() => undefined);
    }

    res.status(201).json({ ok: true, message: outcome.message });
  })
);
