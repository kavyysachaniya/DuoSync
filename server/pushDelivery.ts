// Sending Web Push messages. Nothing here ever throws to its caller: a failed push never fails the action behind it.
import webpush from 'web-push';
import { sql } from './db.js';

export interface PushMessage {
  title: string;
  body: string;
  /** Where tapping it leads: "/", "/?open=notifications", "/?open=health", "/?open=dates&sub=upcoming&upcomingId=...". */
  url: string;
  /** Messages with the same tag replace each other on the device. */
  tag?: string;
  /** Re-alert the user when replacing a notification with the same tag. */
  renotify?: boolean;
  /** Optional action buttons shown by supporting browsers. */
  actions?: Array<{ action: string; title: string }>;
}

export interface PushTarget {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

type Transport = (target: PushTarget, payload: string, vapid: VapidConfig) => Promise<void>;

/** A push service answers 404 or 410 for a subscription that no longer exists. */
const GONE = new Set([404, 410]);
const MAX_FAILURES = 8;
const TIMEOUT_MS = 6000;
const TTL_SECONDS = 12 * 60 * 60;
const TRANSIENT_RETRY_DELAY_MS = 350;

function isTransientPushError(status: number | undefined): boolean {
  return status === undefined || status === 408 || status === 429 || status >= 500;
}

const realTransport: Transport = async (target, payload, vapid) => {
  // High urgency: a phone that is idle (Android Doze) holds back normal-priority messages until it next wakes.
  await webpush.sendNotification(target, payload, { vapidDetails: vapid, TTL: TTL_SECONDS, timeout: TIMEOUT_MS, urgency: 'high' });
};
let transport: Transport = realTransport;

/** Tests and the local dev server capture pushes instead of sending them. */
export function setTestPushTransport(fake: Transport | null): void {
  transport = fake ?? realTransport;
}

/** The server's push identity, or null while it has not been configured. */
export function vapidConfig(): VapidConfig | null {
  const publicKey = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = (process.env.VAPID_SUBJECT || '').trim();
  if (!publicKey || !privateKey || !/^(mailto:|https:\/\/)/.test(subject)) return null;
  return { publicKey, privateKey, subject };
}

export interface PushOutcome {
  sent: number;
  removed: number;
  failed: number;
}

export interface PushSendOptions {
  category?: 'dates' | 'fits' | 'skin' | 'questions';
}

export async function isPushCategoryEnabled(userId: string, category?: PushSendOptions['category']): Promise<boolean> {
  if (!category) return true;
  try {
    const [pref] = await sql`
      SELECT date_push_alerts, fit_push_alerts, skin_push_alerts, question_push_alerts
      FROM reminder_preferences
      WHERE user_id = ${userId}`;
    if (!pref) return true;
    if (category === 'dates') return pref.date_push_alerts !== false;
    if (category === 'fits') return pref.fit_push_alerts !== false;
    if (category === 'questions') return pref.question_push_alerts !== false;
    return pref.skin_push_alerts !== false;
  } catch {
    return true;
  }
}

/** Sends one message to every device of `userId` that is still signed in. */
export async function sendPush(userId: string, message: PushMessage, opts?: PushSendOptions): Promise<PushOutcome> {
  const outcome: PushOutcome = { sent: 0, removed: 0, failed: 0 };
  const vapid = vapidConfig();
  if (!vapid) return outcome;
  if (!(await isPushCategoryEnabled(userId, opts?.category))) return outcome;
  try {
    const devices = await sql`
      SELECT p.id, p.endpoint, p.p256dh, p.auth_secret FROM push_subscriptions p
      WHERE p.user_id = ${userId} AND p.active
        AND EXISTS (SELECT 1 FROM sessions s WHERE s.family_id = p.session_family AND s.user_id = p.user_id
                    AND s.revoked_at IS NULL AND s.expires_at > now())`;
    const payload = JSON.stringify(message);
    await Promise.all(
      devices.map(async (d) => {
        const target: PushTarget = { endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth_secret } };
        let lastErr: unknown = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            await transport(target, payload, vapid);
            outcome.sent++;
            await sql`UPDATE push_subscriptions SET failure_count = 0, updated_at = now() WHERE id = ${d.id} AND failure_count > 0`;
            return;
          } catch (err) {
            lastErr = err;
            const status = (err as { statusCode?: number }).statusCode;
            if (status && GONE.has(status)) {
              outcome.removed++;
              await sql`DELETE FROM push_subscriptions WHERE id = ${d.id}`;
              return;
            }
            if (attempt === 0 && isTransientPushError(status)) {
              await new Promise((r) => setTimeout(r, TRANSIENT_RETRY_DELAY_MS));
              continue;
            }
            break;
          }
        }
        const status = (lastErr as { statusCode?: number } | null)?.statusCode;
        outcome.failed++;
        // Only the status is logged: endpoints and keys are secrets.
        console.error(`[push] delivery failed (${status ?? 'no response'})`);
        await sql`UPDATE push_subscriptions SET failure_count = failure_count + 1,
                  active = failure_count + 1 < ${MAX_FAILURES}, updated_at = now() WHERE id = ${d.id}`;
      })
    );
  } catch (err) {
    console.error('[push] could not send', err instanceof Error ? err.message : err);
  }
  return outcome;
}
