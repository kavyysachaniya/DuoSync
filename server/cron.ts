// Endpoints called by the platform's scheduler, not by people.
import crypto from 'crypto';
import { Router } from 'express';
import { HttpError, handler } from './security.js';
import { runScheduledReminders } from './reminders.js';

export const cronRouter = Router();

/** Vercel sends CRON_SECRET as a bearer token. Without a configured secret the job cannot be run at all. */
function requireCronSecret(header: string | undefined): void {
  const secret = process.env.CRON_SECRET || '';
  if (secret.length < 16) throw new HttpError(503, 'Scheduled jobs are not configured on this server.', 'cron_unavailable');
  const given = Buffer.from(header || '');
  const expected = Buffer.from(`Bearer ${secret}`);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
    throw new HttpError(401, 'Not allowed.', 'unauthenticated');
  }
}

cronRouter.get(
  '/reminders',
  handler(async (req, res) => {
    requireCronSecret(req.headers.authorization);
    const result = await runScheduledReminders();
    // Counts only, so a late reminder can be traced in the logs to the run that sent it.
    console.log(`[reminders] due ${result.vitals.due}, sent ${result.vitals.sent}, outfit ${result.outfitReminders}, cycle ${result.cycle.sent}, care ${result.care.sent}, dates 2d:${result.dates.twoDaysSent} 1d:${result.dates.oneDaySent} chk:${result.dates.checklistSent}`);
    res.json({ ok: true, ...result });
  })
);
