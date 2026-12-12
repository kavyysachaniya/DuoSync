import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { addDaysUtc, computeCycleSummary } from '../shared/cycle.js';
import type { GoogleCalendarStatus } from '../shared/cycle.js';
import { getAppUrl, getJwtSecret } from './config.js';
import { sql } from './db.js';
import { bumpUser } from './membership.js';
import { HttpError, sha256 } from './security.js';
import { toCyclePeriod, toCycleSettings } from './serialize.js';

export const GCAL_STATE_COOKIE = 'duosync_gcal_state';

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://www.googleapis.com/oauth2/v2/userinfo';
const GOOGLE_CALENDAR_API = 'https://www.googleapis.com/calendar/v3';
const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/calendar.app.created',
  'https://www.googleapis.com/auth/userinfo.email',
].join(' ');

export interface GoogleHttpRequest {
  url: string;
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  headers: Record<string, string>;
  body?: string;
}

export interface GoogleHttpResponse {
  status: number;
  json: any;
}

export type GoogleTransport = (req: GoogleHttpRequest) => Promise<GoogleHttpResponse>;

let customTransport: GoogleTransport | null = null;

/** Replaces outbound Google OAuth/Calendar calls in automated tests. */
export function setTestGoogleTransport(fn: GoogleTransport | null): void {
  customTransport = fn;
}

async function googleRequest(req: GoogleHttpRequest): Promise<GoogleHttpResponse> {
  if (customTransport) return customTransport(req);
  const res = await fetch(req.url, {
    method: req.method,
    headers: req.headers,
    body: req.body,
    signal: AbortSignal.timeout(15_000),
  });
  let json: any = null;
  try {
    const text = await res.text();
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

function oauthConfig() {
  const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) return null;
  return {
    clientId,
    clientSecret,
    redirectUri: `${getAppUrl()}/api/data/cycle/google/callback`,
  };
}

export function isGoogleCalendarConfigured(): boolean {
  return Boolean(oauthConfig());
}

function encryptionKey(): Buffer {
  const base = (process.env.GOOGLE_TOKEN_KEY || '').trim() || getJwtSecret();
  return crypto.createHash('sha256').update(`duosync-gcal-v1:${base}`).digest();
}

export function encryptSecret(plaintext: string): string {
  const key = encryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptSecret(payload: string): string {
  const parts = payload.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Malformed encrypted token');
  }
  const key = encryptionKey();
  const iv = Buffer.from(parts[1], 'base64url');
  const tag = Buffer.from(parts[2], 'base64url');
  const encrypted = Buffer.from(parts[3], 'base64url');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

export function createGoogleConnectUrl(userId: string, nonce: string): string {
  const cfg = oauthConfig();
  if (!cfg) {
    throw new HttpError(
      503,
      'Google Calendar OAuth is not configured on this server yet.',
      'google_calendar_unavailable'
    );
  }
  const state = jwt.sign(
    { purpose: 'gcal_oauth', nonceHash: sha256(nonce) },
    getJwtSecret(),
    { subject: userId, expiresIn: '10m', issuer: 'duosync', audience: 'duosync-web' }
  );
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    response_type: 'code',
    scope: GOOGLE_SCOPES,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });
  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

export function verifyGoogleOAuthState(stateToken: string, nonceCookie: string | null): string {
  if (!stateToken || !nonceCookie) {
    throw new HttpError(400, 'Invalid Google sign-in session. Please try again.', 'invalid_oauth_state');
  }
  let payload: jwt.JwtPayload;
  try {
    payload = jwt.verify(stateToken, getJwtSecret(), {
      issuer: 'duosync',
      audience: 'duosync-web',
    }) as jwt.JwtPayload;
  } catch {
    throw new HttpError(400, 'Expired or invalid Google sign-in state.', 'invalid_oauth_state');
  }
  if (payload.purpose !== 'gcal_oauth' || typeof payload.sub !== 'string' || typeof payload.nonceHash !== 'string') {
    throw new HttpError(400, 'Invalid Google sign-in payload.', 'invalid_oauth_state');
  }
  const actualHash = Buffer.from(sha256(nonceCookie));
  const expectedHash = Buffer.from(payload.nonceHash);
  if (actualHash.length !== expectedHash.length || !crypto.timingSafeEqual(actualHash, expectedHash)) {
    throw new HttpError(400, 'Google sign-in CSRF check failed. Please retry.', 'invalid_oauth_state');
  }
  return payload.sub;
}

export async function getGoogleCalendarStatus(userId: string): Promise<GoogleCalendarStatus> {
  const configured = isGoogleCalendarConfigured();
  const [row] = await sql`
    SELECT google_email, sync_enabled, last_synced_at, last_error
    FROM user_google_calendars
    WHERE user_id = ${userId}`;
  if (!row || row.sync_enabled === false) {
    return { configured, connected: false, email: null, lastSyncedAt: null, lastError: null };
  }
  return {
    configured,
    connected: true,
    email: (row.google_email as string) || null,
    lastSyncedAt: row.last_synced_at ? new Date(row.last_synced_at).toISOString() : null,
    lastError: (row.last_error as string) || null,
  };
}

async function exchangeAuthCode(code: string) {
  const cfg = oauthConfig();
  if (!cfg) {
    throw new HttpError(503, 'Google Calendar OAuth is not configured.', 'google_calendar_unavailable');
  }
  const body = new URLSearchParams({
    code,
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    redirect_uri: cfg.redirectUri,
    grant_type: 'authorization_code',
  }).toString();

  const res = await googleRequest({
    url: GOOGLE_TOKEN_URL,
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (res.status < 200 || res.status >= 300 || !res.json?.access_token) {
    throw new HttpError(502, 'Could not exchange Google authorization code.', 'google_oauth_failed');
  }
  return {
    accessToken: String(res.json.access_token),
    refreshToken: res.json.refresh_token ? String(res.json.refresh_token) : null,
    expiresIn: Number(res.json.expires_in) || 3500,
  };
}

async function refreshAccessToken(refreshToken: string) {
  const cfg = oauthConfig();
  if (!cfg) throw new Error('Google Calendar OAuth is not configured.');
  const body = new URLSearchParams({
    refresh_token: refreshToken,
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    grant_type: 'refresh_token',
  }).toString();

  const res = await googleRequest({
    url: GOOGLE_TOKEN_URL,
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (res.status < 200 || res.status >= 300 || !res.json?.access_token) {
    throw new Error(res.json?.error_description || res.json?.error || 'Google token refresh failed');
  }
  return {
    accessToken: String(res.json.access_token),
    expiresIn: Number(res.json.expires_in) || 3500,
  };
}

async function fetchGoogleEmail(accessToken: string): Promise<string | null> {
  const res = await googleRequest({
    url: GOOGLE_USERINFO_URL,
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status >= 200 && res.status < 300 && typeof res.json?.email === 'string') {
    return res.json.email;
  }
  return null;
}

async function createDedicatedCycleCalendar(accessToken: string): Promise<string> {
  const created = await googleRequest({
    url: `${GOOGLE_CALENDAR_API}/calendars`,
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      summary: 'DuoSync Cycle',
      description: 'Period & cycle predictions synced from DuoSync',
    }),
  });
  if (created.status >= 200 && created.status < 300 && typeof created.json?.id === 'string') {
    const calId = created.json.id as string;
    // Best-effort Flamingo/pastel color in user's Google Calendar list.
    await googleRequest({
      url: `${GOOGLE_CALENDAR_API}/users/me/calendarList/${encodeURIComponent(calId)}?colorRgbFormat=true`,
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ backgroundColor: '#f4a0c1', foregroundColor: '#111111' }),
    }).catch(() => undefined);
    return calId;
  }
  throw new HttpError(502, 'Could not create DuoSync Cycle calendar in Google Calendar.', 'google_calendar_failed');
}

export async function completeGoogleCalendarOAuth(code: string, state: string, nonceCookie: string | null): Promise<string> {
  const userId = verifyGoogleOAuthState(state, nonceCookie);
  const [profile] = await sql`SELECT gender FROM user_profiles WHERE user_id = ${userId}`;
  if (profile?.gender !== 'female') {
    throw new HttpError(403, 'Cycle tracking is only available on Her Dashboard.', 'female_only');
  }

  const tokens = await exchangeAuthCode(code);
  const [existing] = await sql`SELECT refresh_token_enc, calendar_id FROM user_google_calendars WHERE user_id = ${userId}`;
  const refreshToken =
    tokens.refreshToken ?? (existing?.refresh_token_enc ? decryptSecret(existing.refresh_token_enc as string) : null);
  if (!refreshToken) {
    throw new HttpError(400, 'Google did not return an offline refresh token. Please reconnect and allow access.', 'missing_refresh_token');
  }

  const email = await fetchGoogleEmail(tokens.accessToken).catch(() => null);
  let calendarId = (existing?.calendar_id as string) || '';
  if (!calendarId || calendarId === 'primary') {
    calendarId = await createDedicatedCycleCalendar(tokens.accessToken);
  }

  const expiresAt = new Date(Date.now() + tokens.expiresIn * 1000).toISOString();
  await sql`
    INSERT INTO user_google_calendars (
      user_id, google_email, calendar_id, refresh_token_enc, access_token_enc, token_expires_at, sync_enabled, last_error, updated_at
    )
    VALUES (
      ${userId}, ${email}, ${calendarId}, ${encryptSecret(refreshToken)}, ${encryptSecret(tokens.accessToken)}, ${expiresAt}, true, null, now()
    )
    ON CONFLICT (user_id) DO UPDATE SET
      google_email = coalesce(${email}, user_google_calendars.google_email),
      calendar_id = ${calendarId},
      refresh_token_enc = ${encryptSecret(refreshToken)},
      access_token_enc = ${encryptSecret(tokens.accessToken)},
      token_expires_at = ${expiresAt},
      sync_enabled = true,
      last_error = null,
      updated_at = now()`;

  await syncCycleToGoogleCalendar(userId);
  await bumpUser(sql, userId);
  return userId;
}

async function getValidAccessToken(row: Record<string, any>): Promise<string> {
  const expiresAtMs = row.token_expires_at ? new Date(row.token_expires_at).getTime() : 0;
  if (row.access_token_enc && expiresAtMs > Date.now() + 60_000) {
    return decryptSecret(row.access_token_enc as string);
  }
  const refreshToken = decryptSecret(row.refresh_token_enc as string);
  const refreshed = await refreshAccessToken(refreshToken);
  const nextExpiry = new Date(Date.now() + refreshed.expiresIn * 1000).toISOString();
  await sql`
    UPDATE user_google_calendars
    SET access_token_enc = ${encryptSecret(refreshed.accessToken)},
        token_expires_at = ${nextExpiry},
        updated_at = now()
    WHERE user_id = ${row.user_id}`;
  return refreshed.accessToken;
}

interface TargetEvent {
  kind: 'logged_period' | 'predicted_period' | 'ovulation';
  periodId: string | null;
  eventDateKey: string;
  summary: string;
  description: string;
  startDate: string;
  endDateInclusive: string;
}

const syncLocks = new Map<string, Promise<void>>();

/**
 * Syncs logged periods, next predicted period, and predicted ovulation to the user's
 * dedicated Google Calendar. Serialized per user so rapid edits never race.
 */
export async function syncCycleToGoogleCalendar(userId: string): Promise<boolean> {
  const prev = syncLocks.get(userId) ?? Promise.resolve();
  let ok = false;
  const current = prev
    .catch(() => undefined)
    .then(async () => {
      ok = await runSyncForUser(userId);
    });
  syncLocks.set(userId, current);
  try {
    await current;
  } finally {
    if (syncLocks.get(userId) === current) syncLocks.delete(userId);
  }
  return ok;
}

async function runSyncForUser(userId: string): Promise<boolean> {
  const [conn] = await sql`
    SELECT * FROM user_google_calendars WHERE user_id = ${userId} AND sync_enabled = true`;
  if (!conn) return false;
  if (!isGoogleCalendarConfigured()) return false;

  try {
    const accessToken = await getValidAccessToken(conn);
    const calendarId = (conn.calendar_id as string) || 'primary';

    const [[settingsRow], periodRows, trackedRows] = await Promise.all([
      sql`SELECT * FROM user_cycle_settings WHERE user_id = ${userId}`,
      sql`SELECT * FROM user_cycle_periods WHERE user_id = ${userId} ORDER BY start_date DESC LIMIT 12`,
      sql`SELECT * FROM user_cycle_google_events WHERE user_id = ${userId}`,
    ]);

    const periods = periodRows.map(toCyclePeriod);
    const settings = toCycleSettings(settingsRow);
    const today = new Date().toISOString().slice(0, 10);
    const summary = computeCycleSummary(periods, settings, today);

    const targets: TargetEvent[] = [];
    for (const p of periods) {
      const endInclusive =
        p.endDate ?? addDaysUtc(p.startDate, Math.max(0, settings.averagePeriodLength - 1));
      targets.push({
        kind: 'logged_period',
        periodId: p.id,
        eventDateKey: p.id,
        summary: 'Period (DuoSync)',
        description: p.endDate ? 'Logged period synced from DuoSync.' : 'Active logged period synced from DuoSync.',
        startDate: p.startDate,
        endDateInclusive: endInclusive,
      });
    }

    if (summary.nextPeriodStart && summary.nextPeriodEnd) {
      targets.push({
        kind: 'predicted_period',
        periodId: null,
        eventDateKey: 'next',
        summary: 'Predicted Period (DuoSync)',
        description: `Estimated period start from DuoSync (${summary.averages.effectiveCycleLength}-day cycle).`,
        startDate: summary.nextPeriodStart,
        endDateInclusive: summary.nextPeriodEnd,
      });
    }

    if (summary.ovulationDate) {
      targets.push({
        kind: 'ovulation',
        periodId: null,
        eventDateKey: 'next',
        summary: 'Estimated Ovulation (DuoSync)',
        description:
          summary.fertileWindowStart && summary.fertileWindowEnd
            ? `Estimated ovulation day (fertile window ${summary.fertileWindowStart} to ${summary.fertileWindowEnd}).`
            : 'Estimated ovulation day synced from DuoSync.',
        startDate: summary.ovulationDate,
        endDateInclusive: summary.ovulationDate,
      });
    }

    const trackedByKey = new Map<string, Record<string, any>>();
    for (const row of trackedRows) {
      trackedByKey.set(`${row.kind}:${row.event_date_key}`, row);
    }

    const desiredKeys = new Set<string>();
    for (const item of targets) {
      const key = `${item.kind}:${item.eventDateKey}`;
      desiredKeys.add(key);
      const existing = trackedByKey.get(key);
      const body = JSON.stringify({
        summary: item.summary,
        description: item.description,
        start: { date: item.startDate },
        end: { date: addDaysUtc(item.endDateInclusive, 1) },
        transparency: 'transparent',
        visibility: 'private',
      });

      let googleEventId = existing?.google_event_id as string | undefined;
      if (googleEventId) {
        const patched = await googleRequest({
          url: `${GOOGLE_CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(googleEventId)}`,
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body,
        });
        if (patched.status === 404 || patched.status === 410) {
          googleEventId = undefined;
        } else if (patched.status < 200 || patched.status >= 300) {
          throw new Error(`Google Calendar update failed (${patched.status})`);
        }
      }

      if (!googleEventId) {
        const inserted = await googleRequest({
          url: `${GOOGLE_CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events`,
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body,
        });
        if (inserted.status < 200 || inserted.status >= 300 || !inserted.json?.id) {
          throw new Error(`Google Calendar insert failed (${inserted.status})`);
        }
        googleEventId = String(inserted.json.id);
      }

      await sql`
        INSERT INTO user_cycle_google_events (user_id, kind, period_id, event_date_key, google_event_id, updated_at)
        VALUES (${userId}, ${item.kind}, ${item.periodId}, ${item.eventDateKey}, ${googleEventId}, now())
        ON CONFLICT (user_id, kind, event_date_key) DO UPDATE SET
          period_id = ${item.periodId},
          google_event_id = ${googleEventId},
          updated_at = now()`;
    }

    // Delete orphaned events no longer present in desiredTargets.
    for (const [key, row] of trackedByKey.entries()) {
      if (desiredKeys.has(key)) continue;
      await googleRequest({
        url: `${GOOGLE_CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(row.google_event_id as string)}`,
        method: 'DELETE',
        headers: { Authorization: `Bearer ${accessToken}` },
      }).catch(() => undefined);
      await sql`DELETE FROM user_cycle_google_events WHERE id = ${row.id}`;
    }

    await sql`
      UPDATE user_google_calendars
      SET last_synced_at = now(), last_error = null, updated_at = now()
      WHERE user_id = ${userId}`;
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Google Calendar sync failed';
    await sql`
      UPDATE user_google_calendars
      SET last_error = ${msg.slice(0, 240)}, updated_at = now()
      WHERE user_id = ${userId}`.catch(() => undefined);
    return false;
  }
}

/** Triggers background/best-effort sync after cycle mutations without ever breaking period saves. */
export function triggerCycleGoogleSync(userId: string): void {
  if (!isGoogleCalendarConfigured()) return;
  void syncCycleToGoogleCalendar(userId).catch(() => undefined);
}

export async function disconnectGoogleCalendar(userId: string): Promise<void> {
  const [conn] = await sql`SELECT * FROM user_google_calendars WHERE user_id = ${userId}`;
  if (conn && isGoogleCalendarConfigured()) {
    try {
      const accessToken = await getValidAccessToken(conn);
      const calendarId = (conn.calendar_id as string) || 'primary';
      const trackedRows = await sql`
        SELECT google_event_id FROM user_cycle_google_events WHERE user_id = ${userId}`;
      for (const row of trackedRows) {
        await googleRequest({
          url: `${GOOGLE_CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(row.google_event_id as string)}`,
          method: 'DELETE',
          headers: { Authorization: `Bearer ${accessToken}` },
        }).catch(() => undefined);
      }
    } catch {
      /* best-effort cleanup if token already revoked */
    }
  }
  await sql`DELETE FROM user_cycle_google_events WHERE user_id = ${userId}`;
  await sql`DELETE FROM user_google_calendars WHERE user_id = ${userId}`;
  await bumpUser(sql, userId);
}
