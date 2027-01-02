// Push subscriptions and reminder preferences. Every route acts only on the signed-in account.
import { Router } from 'express';
import { z } from 'zod';
import { sql } from './db.js';
import { AuthenticatedRequest, auth, requireAuth } from './authn.js';
import { emailProviderConfigured, sendEmail, testReminderEmail } from './email.js';
import { HttpError, handler, parse, rateLimit, zUuid } from './security.js';
import { sendPush, vapidConfig } from './pushDelivery.js';
import { localClock } from './reminders.js';
import { iso } from './serialize.js';

export const pushRouter = Router();
pushRouter.use(requireAuth);

const session = (req: unknown) => auth(req as AuthenticatedRequest);

/** Browsers' push services. The server posts to these addresses, so no other address is ever accepted. */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];

export function isPushEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && PUSH_HOSTS.some((h) => h.test(url.hostname));
  } catch {
    return false;
  }
}

const key = z.string().regex(/^[A-Za-z0-9_\-+/=]+$/, 'not a valid key').min(8).max(200);
const endpoint = z.string().max(1000).refine(isPushEndpoint, 'not a supported push service');
const keys = z.object({ p256dh: key, auth: key });
const device = z.string().trim().max(80);
const MAX_DEVICES = 10;

pushRouter.get(
  '/config',
  handler(async (_req, res) => {
    const config = vapidConfig();
    // Only the public key ever leaves the server.
    res.json({ configured: Boolean(config), publicKey: config?.publicKey ?? null });
  })
);

pushRouter.get(
  '/subscriptions',
  handler(async (req, res) => {
    const { userId } = session(req);
    const rows = await sql`SELECT id, device, active, created_at, updated_at FROM push_subscriptions WHERE user_id = ${userId} ORDER BY created_at`;
    res.json({ subscriptions: rows.map((r) => ({ id: r.id, device: r.device, active: r.active, createdAt: iso(r.created_at), updatedAt: iso(r.updated_at) })) });
  })
);

// Register this browser. Registering again (or under another account on the same browser) updates the one row.
pushRouter.post(
  '/subscriptions',
  handler(async (req, res) => {
    const { userId, sessionId } = session(req);
    const b = parse(z.object({ endpoint, keys, device: device.optional() }), req.body);
    await rateLimit(`push-subscribe:${userId}`, 60, 3600);
    const [row] = await sql`
      INSERT INTO push_subscriptions (user_id, session_family, endpoint, p256dh, auth_secret, device)
      SELECT ${userId}, s.family_id, ${b.endpoint}, ${b.keys.p256dh}, ${b.keys.auth}, ${b.device ?? ''} FROM sessions s WHERE s.id = ${sessionId}
      ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, session_family = excluded.session_family,
        p256dh = excluded.p256dh, auth_secret = excluded.auth_secret, device = excluded.device,
        active = true, failure_count = 0, updated_at = now()
      RETURNING id`;
    // Keep the newest few devices.
    await sql`DELETE FROM push_subscriptions WHERE user_id = ${userId} AND id NOT IN
              (SELECT id FROM push_subscriptions WHERE user_id = ${userId} ORDER BY updated_at DESC LIMIT ${MAX_DEVICES})`;
    res.status(201).json({ id: row.id });
  })
);

pushRouter.put(
  '/subscriptions/:id',
  handler(async (req, res) => {
    const { userId } = session(req);
    const id = parse(zUuid, req.params.id);
    const b = parse(z.object({ keys: keys.optional(), device: device.optional(), active: z.boolean().optional() }), req.body);
    const rows = await sql`
      UPDATE push_subscriptions SET p256dh = coalesce(${b.keys?.p256dh ?? null}, p256dh), auth_secret = coalesce(${b.keys?.auth ?? null}, auth_secret),
        device = coalesce(${b.device ?? null}, device), active = coalesce(${b.active ?? null}, active), failure_count = 0, updated_at = now()
      WHERE id = ${id} AND user_id = ${userId} RETURNING id`;
    if (!rows[0]) throw new HttpError(404, 'Not found.', 'not_found');
    res.json({ ok: true });
  })
);

// Remove this browser. Removing what is not there succeeds too.
pushRouter.delete(
  '/subscriptions',
  handler(async (req, res) => {
    const { userId } = session(req);
    const b = parse(
      z.object({ endpoint: z.string().max(1000) }),
      req.body && typeof req.body === 'object' && 'endpoint' in req.body ? req.body : req.query
    );
    await sql`DELETE FROM push_subscriptions WHERE endpoint = ${b.endpoint} AND user_id = ${userId}`;
    res.json({ ok: true });
  })
);

// A test message, only ever to the caller's own devices.
pushRouter.post(
  '/test',
  handler(async (req, res) => {
    const { userId } = session(req);
    await rateLimit(`push-test:${userId}`, 5, 600);
    if (!vapidConfig()) throw new HttpError(503, 'Push notifications are not configured on this server yet.', 'push_unavailable');
    const outcome = await sendPush(userId, { title: 'DuoSync', body: 'Test notification. Reminders will arrive like this.', url: '/?open=health', tag: 'test' });
    if (!outcome.sent) {
      if (outcome.failed) throw new HttpError(502, 'The notification could not be delivered just now. Try again.', 'push_failed');
      throw new HttpError(409, 'No device is set up to receive notifications yet.', 'no_subscription');
    }
    res.json(outcome);
  })
);

// ── Reminder preference ────────────────────────────────────────────────────
async function preferencesRow(userId: string) {
  const [row] = await sql`
    SELECT vitals_enabled, email_enabled, date_email_alerts, vitals_time, timezone,
           date_push_alerts, fit_push_alerts, skin_push_alerts, question_push_alerts,
           partner_cycle_alerts, partner_cycle_email_alerts, chat_notifications_enabled
    FROM reminder_preferences
    WHERE user_id = ${userId}`;
  return row;
}

function toPreferences(row: Awaited<ReturnType<typeof preferencesRow>>) {
  return {
    /** False until the person has answered the question either way. */
    chosen: Boolean(row),
    vitalsEnabled: Boolean(row?.vitals_enabled),
    vitalsTime: (row?.vitals_time as string) ?? '20:00',
    timezone: (row?.timezone as string) ?? 'UTC',
  };
}

function toCategoryPreferences(row: Awaited<ReturnType<typeof preferencesRow>>) {
  return {
    datePushAlerts: row ? row.date_push_alerts !== false : true,
    fitPushAlerts: row ? row.fit_push_alerts !== false : true,
    skinPushAlerts: row ? row.skin_push_alerts !== false : true,
    questionPushAlerts: row ? row.question_push_alerts !== false : true,
    partnerCycleAlerts: Boolean(row?.partner_cycle_alerts),
    partnerCycleEmailAlerts: Boolean(row?.partner_cycle_email_alerts),
    chatNotificationsEnabled: row ? row.chat_notifications_enabled !== false : true,
  };
}

function toEmailReminders(row: Awaited<ReturnType<typeof preferencesRow>>) {
  return {
    enabled: Boolean(row?.email_enabled),
    dateEmailsEnabled: Boolean(row?.date_email_alerts),
    configured: emailProviderConfigured(),
  };
}

pushRouter.get(
  '/preferences',
  handler(async (req, res) => {
    const row = await preferencesRow(session(req).userId);
    res.json({
      preferences: toPreferences(row),
      emailReminders: toEmailReminders(row),
      categoryPreferences: toCategoryPreferences(row),
    });
  })
);

const timezone = z
  .string()
  .max(64)
  .refine((zone) => {
    try {
      localClock(new Date(), zone);
      return true;
    } catch {
      return false;
    }
  }, 'unknown timezone');

pushRouter.put(
  '/preferences',
  handler(async (req, res) => {
    const { userId } = session(req);
    const b = parse(
      z.object({
        vitalsEnabled: z.boolean().optional(),
        emailEnabled: z.boolean().optional(),
        dateEmailsEnabled: z.boolean().optional(),
        vitalsTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'expected HH:MM').optional(),
        timezone: timezone.optional(),
        datePushAlerts: z.boolean().optional(),
        fitPushAlerts: z.boolean().optional(),
        skinPushAlerts: z.boolean().optional(),
        questionPushAlerts: z.boolean().optional(),
        partnerCycleAlerts: z.boolean().optional(),
        partnerCycleEmailAlerts: z.boolean().optional(),
        chatNotificationsEnabled: z.boolean().optional(),
      }),
      req.body
    );
    const row = await preferencesRow(userId);
    const current = toPreferences(row);
    const currentCats = toCategoryPreferences(row);
    const currentEmail = Boolean(row?.email_enabled);
    const currentDateEmails = Boolean(row?.date_email_alerts);
    const next = {
      enabled: b.vitalsEnabled ?? current.vitalsEnabled,
      emailEnabled: b.emailEnabled ?? currentEmail,
      dateEmailsEnabled: b.dateEmailsEnabled ?? currentDateEmails,
      time: b.vitalsTime ?? current.vitalsTime,
      zone: b.timezone ?? current.timezone,
      datePushAlerts: b.datePushAlerts ?? currentCats.datePushAlerts,
      fitPushAlerts: b.fitPushAlerts ?? currentCats.fitPushAlerts,
      skinPushAlerts: b.skinPushAlerts ?? currentCats.skinPushAlerts,
      questionPushAlerts: b.questionPushAlerts ?? currentCats.questionPushAlerts,
      partnerCycleAlerts: b.partnerCycleAlerts ?? currentCats.partnerCycleAlerts,
      partnerCycleEmailAlerts: b.partnerCycleEmailAlerts ?? currentCats.partnerCycleEmailAlerts,
      chatNotificationsEnabled: b.chatNotificationsEnabled ?? currentCats.chatNotificationsEnabled,
    };
    // If today's time has already gone by, the first reminder is tomorrow's, not one the moment this is saved.
    const clock = localClock(new Date(), next.zone);
    const [h, m] = next.time.split(':').map(Number);
    const ahead = clock.minutes < h * 60 + m;
    const passed = ahead ? null : clock.date;
    // Choosing a new time that is still to come today asks for a reminder then, even if one already went out.
    const rearm = ahead && next.time !== current.vitalsTime;
    const switched =
      next.enabled !== current.vitalsEnabled ||
      next.emailEnabled !== currentEmail ||
      next.time !== current.vitalsTime ||
      next.zone !== current.timezone;
    await sql`
      INSERT INTO reminder_preferences (
        user_id, vitals_enabled, email_enabled, date_email_alerts, vitals_time, timezone, last_vitals_sent_on,
        date_push_alerts, fit_push_alerts, skin_push_alerts, question_push_alerts, partner_cycle_alerts, partner_cycle_email_alerts,
        chat_notifications_enabled
      )
      VALUES (
        ${userId}, ${next.enabled}, ${next.emailEnabled}, ${next.dateEmailsEnabled},
        ${next.time}, ${next.zone}, ${switched ? passed : null},
        ${next.datePushAlerts}, ${next.fitPushAlerts}, ${next.skinPushAlerts}, ${next.questionPushAlerts},
        ${next.partnerCycleAlerts}, ${next.partnerCycleEmailAlerts}, ${next.chatNotificationsEnabled}
      )
      ON CONFLICT (user_id) DO UPDATE SET vitals_enabled = excluded.vitals_enabled,
        email_enabled = excluded.email_enabled,
        date_email_alerts = excluded.date_email_alerts,
        vitals_time = excluded.vitals_time,
        timezone = excluded.timezone,
        date_push_alerts = excluded.date_push_alerts,
        fit_push_alerts = excluded.fit_push_alerts,
        skin_push_alerts = excluded.skin_push_alerts,
        question_push_alerts = excluded.question_push_alerts,
        partner_cycle_alerts = excluded.partner_cycle_alerts,
        partner_cycle_email_alerts = excluded.partner_cycle_email_alerts,
        chat_notifications_enabled = excluded.chat_notifications_enabled,
        last_vitals_sent_on = CASE WHEN ${rearm} THEN NULL ELSE greatest(reminder_preferences.last_vitals_sent_on, excluded.last_vitals_sent_on) END,
        updated_at = now()`;
    const saved = await preferencesRow(userId);
    res.json({
      preferences: toPreferences(saved),
      emailReminders: toEmailReminders(saved),
      categoryPreferences: toCategoryPreferences(saved),
    });
  })
);

// Sends a test reminder email directly to the signed-in user's verified email address.
pushRouter.post(
  '/test-email',
  handler(async (req, res) => {
    const { userId } = session(req);
    await rateLimit(`email-test:${userId}`, 5, 600);
    if (!emailProviderConfigured()) {
      throw new HttpError(503, 'Email delivery is not configured on this server yet.', 'email_unavailable');
    }
    const [user] = await sql`
      SELECT u.email, up.display_name
      FROM users u
      LEFT JOIN user_profiles up ON up.user_id = u.id
      WHERE u.id = ${userId}`;
    if (!user?.email) throw new HttpError(404, 'Account email not found.', 'not_found');
    const delivery = await sendEmail(testReminderEmail(user.email as string, (user.display_name as string) || ''));
    if (!delivery.delivered) {
      throw new HttpError(502, 'The test email could not be delivered right now. Check server email credentials.', 'email_failed');
    }
    res.json({ ok: true });
  })
);
