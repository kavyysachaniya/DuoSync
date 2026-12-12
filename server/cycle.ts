import { Router } from 'express';
import { z } from 'zod';
import { Sql, sql, tx } from './db.js';
import { AuthenticatedRequest, auth } from './authn.js';
import { getAppUrl, isProduction } from './config.js';
import { buildMe } from './me.js';
import {
  GCAL_STATE_COOKIE,
  completeGoogleCalendarOAuth,
  createGoogleConnectUrl,
  disconnectGoogleCalendar,
  getGoogleCalendarStatus,
  syncCycleToGoogleCalendar,
  triggerCycleGoogleSync,
} from './googleCalendar.js';
import { bumpUser, resolveWorkspaceMember } from './membership.js';
import { HttpError, handler, parse, randomToken, readCookie, zDate, zUuid } from './security.js';
import { toCycleDailyLog, toCyclePeriod, toCycleSettings } from './serialize.js';
import {
  CYCLE_FLOWS,
  DEFAULT_CYCLE_SETTINGS,
  MAX_CYCLE_LENGTH,
  MAX_PERIOD_LENGTH,
  MIN_CYCLE_LENGTH,
  MIN_PERIOD_LENGTH,
  isValidYmd,
  validatePeriodRange,
  type CycleBundle,
} from '../shared/cycle.js';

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
  opts?: { isPartnerView?: boolean }
): Promise<CycleBundle | null> {
  const [settingsRow] = await q`
    SELECT user_id, average_cycle_length, average_period_length, share_with_partner, reminder_enabled
    FROM user_cycle_settings
    WHERE user_id = ${targetUserId}`;

  if (opts?.isPartnerView && settingsRow && settingsRow.share_with_partner === false) {
    return null;
  }

  const [periodRows, logRows] = await Promise.all([
    q`SELECT * FROM user_cycle_periods WHERE user_id = ${targetUserId} ORDER BY start_date DESC LIMIT 200`,
    q`SELECT * FROM user_cycle_logs WHERE user_id = ${targetUserId} AND date >= current_date - 400 ORDER BY date DESC`,
  ]);

  const base: CycleBundle = {
    settings: toCycleSettings(settingsRow, { maskPrivate: opts?.isPartnerView }),
    periods: periodRows.map(toCyclePeriod),
    logs: logRows.map(toCycleDailyLog),
  };
  if (!opts?.isPartnerView) {
    base.googleCalendar = await getGoogleCalendarStatus(targetUserId);
  }
  return base;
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
        ? loadCycleBundle(sql, me.partner.userId, { isPartnerView: true })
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
  reminderEnabled: z.boolean().optional(),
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
          user_id, average_cycle_length, average_period_length, share_with_partner, reminder_enabled
        )
        VALUES (
          ${userId},
          ${b.averageCycleLength ?? DEFAULT_CYCLE_SETTINGS.averageCycleLength},
          ${b.averagePeriodLength ?? DEFAULT_CYCLE_SETTINGS.averagePeriodLength},
          ${b.shareWithPartner ?? DEFAULT_CYCLE_SETTINGS.shareWithPartner},
          ${b.reminderEnabled ?? DEFAULT_CYCLE_SETTINGS.reminderEnabled}
        )
        ON CONFLICT (user_id) DO UPDATE SET
          average_cycle_length = coalesce(${b.averageCycleLength ?? null}, user_cycle_settings.average_cycle_length),
          average_period_length = coalesce(${b.averagePeriodLength ?? null}, user_cycle_settings.average_period_length),
          share_with_partner = coalesce(${b.shareWithPartner ?? null}, user_cycle_settings.share_with_partner),
          reminder_enabled = coalesce(${b.reminderEnabled ?? null}, user_cycle_settings.reminder_enabled),
          updated_at = now()
        RETURNING *`;
      await bumpUser(q, userId);
      return toCycleSettings(row);
    });
    triggerCycleGoogleSync(userId);
    res.json({ settings });
  })
);

// ── Periods (owner only) ───────────────────────────────────────────────────
const periodCreateSchema = z.object({
  startDate: zValidDate,
  endDate: zValidDate.nullable().optional(),
});

cycleRouter.post(
  '/periods',
  handler(async (req, res) => {
    const userId = meId(req);
    const b = parse(periodCreateSchema, req.body);
    const endDate = b.endDate ?? null;
    const period = await tx(async (q) => {
      await requireFemaleOwner(q, userId);
      const existingRows = await q`
        SELECT * FROM user_cycle_periods WHERE user_id = ${userId} ORDER BY start_date ASC FOR UPDATE`;
      const existing = existingRows.map(toCyclePeriod);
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
    triggerCycleGoogleSync(userId);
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
    triggerCycleGoogleSync(userId);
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
    triggerCycleGoogleSync(userId);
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
    res.json({ log });
  })
);

// ── Google Calendar OAuth & Sync (owner only) ──────────────────────────────
function setGcalStateCookie(res: any, value: string): void {
  const attrs = [`${GCAL_STATE_COOKIE}=${value}`, 'HttpOnly', 'SameSite=Lax', 'Path=/api', 'Max-Age=600'];
  if (isProduction) attrs.push('Secure');
  res.append('Set-Cookie', attrs.join('; '));
}

function clearGcalStateCookie(res: any): void {
  const attrs = [`${GCAL_STATE_COOKIE}=`, 'HttpOnly', 'SameSite=Lax', 'Path=/api', 'Max-Age=0'];
  if (isProduction) attrs.push('Secure');
  res.append('Set-Cookie', attrs.join('; '));
}

export const googleOAuthCallbackHandler = handler(async (req, res) => {
  const appUrl = getAppUrl();
  const nonceCookie = readCookie(req, GCAL_STATE_COOKIE);
  clearGcalStateCookie(res);

  if (typeof req.query.error === 'string' && req.query.error) {
    const code = req.query.error === 'access_denied' ? 'cancelled' : 'error';
    res.redirect(302, `${appUrl}/?gcal=${code}`);
    return;
  }

  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const state = typeof req.query.state === 'string' ? req.query.state : '';
  if (!code || !state) {
    res.redirect(302, `${appUrl}/?gcal=error`);
    return;
  }

  try {
    await completeGoogleCalendarOAuth(code, state, nonceCookie);
    res.redirect(302, `${appUrl}/?gcal=connected`);
  } catch (err) {
    console.error('[googleCalendar] callback failed:', err instanceof Error ? err.message : err);
    res.redirect(302, `${appUrl}/?gcal=error`);
  }
});

cycleRouter.post(
  '/google/connect',
  handler(async (req, res) => {
    const userId = meId(req);
    await requireFemaleOwner(sql, userId);
    const nonce = randomToken(24);
    const authUrl = createGoogleConnectUrl(userId, nonce);
    setGcalStateCookie(res, nonce);
    res.json({ authUrl });
  })
);

cycleRouter.post(
  '/google/sync',
  handler(async (req, res) => {
    const userId = meId(req);
    await requireFemaleOwner(sql, userId);
    const ok = await syncCycleToGoogleCalendar(userId);
    await bumpUser(sql, userId);
    const googleCalendar = await getGoogleCalendarStatus(userId);
    res.json({ ok, googleCalendar });
  })
);

cycleRouter.delete(
  '/google',
  handler(async (req, res) => {
    const userId = meId(req);
    await requireFemaleOwner(sql, userId);
    await disconnectGoogleCalendar(userId);
    const googleCalendar = await getGoogleCalendarStatus(userId);
    res.json({ ok: true, googleCalendar });
  })
);
