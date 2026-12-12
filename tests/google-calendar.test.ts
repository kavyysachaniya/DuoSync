import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Client, pairedCouple, startServer } from './helpers.ts';

const {
  GCAL_STATE_COOKIE,
  decryptSecret,
  encryptSecret,
  setTestGoogleTransport,
} = await import('../server/googleCalendar.js');

interface MockEventRecord {
  id: string;
  calendarId: string;
  summary: string;
  description?: string;
  start: { date: string };
  end: { date: string };
  colorId?: string;
}

describe('Google Calendar cycle OAuth & instant sync', () => {
  let srv: Awaited<ReturnType<typeof startServer>>;
  let him: Client;
  let her: Client;

  let seq = 0;
  let calendars: Record<string, { id: string; summary: string }> = {};
  let events: Record<string, MockEventRecord> = {};
  let googleCalls: { method: string; url: string; body?: string }[] = [];
  let tokenCounter = 0;

  const prevClientId = process.env.GOOGLE_CLIENT_ID;
  const prevClientSecret = process.env.GOOGLE_CLIENT_SECRET;

  before(async () => {
    srv = await startServer();
    ({ a: him, b: her } = await pairedCouple(
      srv.base,
      { email: 'gcal.him@example.com', name: 'Kavy', gender: 'male' },
      { email: 'gcal.her@example.com', name: 'Sneha', gender: 'female' }
    ));

    setTestGoogleTransport(async (req) => {
      googleCalls.push({ method: req.method, url: req.url, body: req.body });

      if (req.url === 'https://oauth2.googleapis.com/token' && req.method === 'POST') {
        const params = new URLSearchParams(req.body || '');
        tokenCounter += 1;
        if (params.get('grant_type') === 'authorization_code') {
          return {
            status: 200,
            json: {
              access_token: `access-tok-${tokenCounter}`,
              refresh_token: 'refresh-tok-secret-value',
              expires_in: 3600,
            },
          };
        }
        if (params.get('grant_type') === 'refresh_token') {
          assert.equal(params.get('refresh_token'), 'refresh-tok-secret-value');
          return {
            status: 200,
            json: {
              access_token: `refreshed-tok-${tokenCounter}`,
              expires_in: 3600,
            },
          };
        }
        return { status: 400, json: { error: 'unsupported_grant_type' } };
      }

      if (req.url === 'https://www.googleapis.com/oauth2/v2/userinfo' && req.method === 'GET') {
        return { status: 200, json: { email: 'sneha.personal@gmail.com' } };
      }

      if (req.url === 'https://www.googleapis.com/calendar/v3/calendars' && req.method === 'POST') {
        const payload = JSON.parse(req.body || '{}');
        const id = `cal-${++seq}`;
        calendars[id] = { id, summary: payload.summary };
        return { status: 200, json: { id, summary: payload.summary } };
      }

      if (req.url.startsWith('https://www.googleapis.com/calendar/v3/users/me/calendarList/') && req.method === 'PATCH') {
        return { status: 200, json: { ok: true } };
      }

      const eventsCreateMatch = req.url.match(
        /^https:\/\/www\.googleapis\.com\/calendar\/v3\/calendars\/([^/]+)\/events$/
      );
      if (eventsCreateMatch && req.method === 'POST') {
        const calId = decodeURIComponent(eventsCreateMatch[1]);
        const payload = JSON.parse(req.body || '{}');
        const id = `evt-${++seq}`;
        events[id] = { id, calendarId: calId, ...payload };
        return { status: 200, json: events[id] };
      }

      const eventItemMatch = req.url.match(
        /^https:\/\/www\.googleapis\.com\/calendar\/v3\/calendars\/([^/]+)\/events\/([^/]+)$/
      );
      if (eventItemMatch && req.method === 'PATCH') {
        const calId = decodeURIComponent(eventItemMatch[1]);
        const evtId = decodeURIComponent(eventItemMatch[2]);
        const payload = JSON.parse(req.body || '{}');
        if (!events[evtId]) return { status: 404, json: { error: 'not_found' } };
        events[evtId] = { ...events[evtId], calendarId: calId, ...payload };
        return { status: 200, json: events[evtId] };
      }

      if (eventItemMatch && req.method === 'DELETE') {
        const evtId = decodeURIComponent(eventItemMatch[2]);
        if (!events[evtId]) return { status: 404, json: { error: 'not_found' } };
        delete events[evtId];
        return { status: 204, json: null };
      }

      return { status: 500, json: { error: `Unexpected Google call: ${req.method} ${req.url}` } };
    });
  });

  after(async () => {
    setTestGoogleTransport(null);
    if (prevClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = prevClientId;
    if (prevClientSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
    else process.env.GOOGLE_CLIENT_SECRET = prevClientSecret;
    await srv.close();
  });

  beforeEach(async () => {
    seq = 0;
    tokenCounter = 0;
    calendars = {};
    events = {};
    googleCalls = [];
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    await srv.pg.query('DELETE FROM rate_limits');
    await srv.pg.query('DELETE FROM user_cycle_google_events');
    await srv.pg.query('DELETE FROM user_google_calendars');
    await srv.pg.query('DELETE FROM user_cycle_logs');
    await srv.pg.query('DELETE FROM user_cycle_periods');
    await srv.pg.query('DELETE FROM user_cycle_settings');
  });

  it('encrypts and decrypts OAuth secrets with AES-256-GCM', () => {
    const cipher = encryptSecret('refresh-secret-token-xyz');
    assert.ok(cipher.startsWith('v1.'));
    assert.ok(!cipher.includes('refresh-secret-token-xyz'));
    assert.equal(decryptSecret(cipher), 'refresh-secret-token-xyz');
    assert.throws(() => decryptSecret('invalid-payload'));
  });

  it('returns 503 when OAuth credentials are unset and enforces female_only on male accounts', async () => {
    const cycleRes = await her.get('/api/data/cycle');
    assert.equal(cycleRes.status, 200);
    assert.equal(cycleRes.body.cycleData.self.googleCalendar.configured, false);
    assert.equal(cycleRes.body.cycleData.self.googleCalendar.connected, false);

    const unconfigured = await her.post('/api/data/cycle/google/connect');
    assert.equal(unconfigured.status, 503);
    assert.equal(unconfigured.body.code, 'google_calendar_unavailable');

    process.env.GOOGLE_CLIENT_ID = 'test-google-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'test-google-client-secret';

    const himConnect = await him.post('/api/data/cycle/google/connect');
    assert.equal(himConnect.status, 403);
    assert.equal(himConnect.body.code, 'female_only');

    const himSync = await him.post('/api/data/cycle/google/sync');
    assert.equal(himSync.status, 403);
    assert.equal(himSync.body.code, 'female_only');

    const himDelete = await him.del('/api/data/cycle/google');
    assert.equal(himDelete.status, 403);
    assert.equal(himDelete.body.code, 'female_only');
  });

  it('handles full OAuth connect, CSRF checks, encrypted token storage, instant sync, refresh, privacy, and disconnect', async () => {
    process.env.GOOGLE_CLIENT_ID = 'test-google-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'test-google-client-secret';

    // Enable partner sharing and log an existing period before connecting Google Calendar.
    assert.equal(
      (await her.put('/api/data/cycle/settings', { shareWithPartner: true, averageCycleLength: 28, averagePeriodLength: 5 }))
        .status,
      200
    );
    const p1 = await her.post('/api/data/cycle/periods', { startDate: '2026-12-01', endDate: '2026-12-05' });
    assert.equal(p1.status, 201);
    const period1Id = p1.body.period.id as string;

    // 1. Initiate OAuth connect and capture CSRF state cookie.
    const connectRes = await fetch(`${srv.base}/api/data/cycle/google/connect`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${her.accessToken}`,
        'Content-Type': 'application/json',
        'X-DuoSync-Client': 'web',
      },
      body: '{}',
    });
    assert.equal(connectRes.status, 200);
    const connectJson = (await connectRes.json()) as { authUrl: string };
    const authUrl = new URL(connectJson.authUrl);
    assert.equal(authUrl.origin + authUrl.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
    assert.equal(authUrl.searchParams.get('client_id'), 'test-google-client-id');
    assert.ok(authUrl.searchParams.get('scope')?.includes('https://www.googleapis.com/auth/calendar.app.created'));
    const state = authUrl.searchParams.get('state') || '';
    assert.ok(state.length > 20);

    const stateSetCookie = connectRes.headers
      .getSetCookie()
      .find((c) => c.startsWith(`${GCAL_STATE_COOKIE}=`));
    assert.ok(stateSetCookie, 'Missing OAuth CSRF state cookie');
    const stateCookiePair = stateSetCookie.split(';')[0];

    // 2. Cancelled OAuth redirects cleanly.
    const cancelRes = await fetch(`${srv.base}/api/data/cycle/google/callback?error=access_denied`, {
      redirect: 'manual',
    });
    assert.equal(cancelRes.status, 302);
    assert.ok(cancelRes.headers.get('location')?.endsWith('/?gcal=cancelled'));

    // 3. Missing state cookie fails CSRF and redirects to error.
    const noCookieRes = await fetch(
      `${srv.base}/api/data/cycle/google/callback?code=auth-code-1&state=${encodeURIComponent(state)}`,
      { redirect: 'manual' }
    );
    assert.equal(noCookieRes.status, 302);
    assert.ok(noCookieRes.headers.get('location')?.endsWith('/?gcal=error'));

    // 4. Valid callback creates dedicated DuoSync Cycle calendar and syncs initial events.
    const cbRes = await fetch(
      `${srv.base}/api/data/cycle/google/callback?code=auth-code-1&state=${encodeURIComponent(state)}`,
      {
        redirect: 'manual',
        headers: { Cookie: stateCookiePair },
      }
    );
    assert.equal(cbRes.status, 302);
    assert.ok(cbRes.headers.get('location')?.endsWith('/?gcal=connected'));

    const calList = Object.values(calendars);
    assert.equal(calList.length, 1);
    assert.equal(calList[0].summary, 'DuoSync Cycle');

    // Verify encrypted token storage in DB (never plaintext).
    const gcalResult = await srv.pg.query<{ google_email: string | null; refresh_token_enc: string }>(
      `SELECT google_email, refresh_token_enc FROM user_google_calendars`
    );
    assert.equal(gcalResult.rows.length, 1);
    assert.equal(gcalResult.rows[0].google_email, 'sneha.personal@gmail.com');
    assert.ok(!gcalResult.rows[0].refresh_token_enc.includes('refresh-tok-secret-value'));
    assert.equal(decryptSecret(gcalResult.rows[0].refresh_token_enc), 'refresh-tok-secret-value');

    // Initial sync should create logged_period, predicted_period, and ovulation events.
    const initialSummaries = Object.values(events).map((e) => e.summary);
    assert.equal(initialSummaries.length, 3);
    assert.ok(initialSummaries.includes('Period (DuoSync)'));
    assert.ok(initialSummaries.includes('Predicted Period (DuoSync)'));
    assert.ok(initialSummaries.includes('Estimated Ovulation (DuoSync)'));

    // 5. Partner /api/sync/all NEVER exposes googleCalendar status.
    const himSyncAll = await him.get('/api/sync/all');
    assert.equal(himSyncAll.status, 200);
    assert.ok(himSyncAll.body.cycleData?.partner);
    assert.equal(himSyncAll.body.cycleData.partner.googleCalendar, undefined);

    const waitUntil = async (check: () => boolean, label: string) => {
      for (let i = 0; i < 40; i += 1) {
        if (check()) return;
        await new Promise((r) => setTimeout(r, 25));
      }
      assert.fail(`Timed out waiting for: ${label}`);
    };

    // 6. Updating a period triggers instant Google Calendar PATCH sync.
    const patchRes = await her.patch(`/api/data/cycle/periods/${period1Id}`, {
      startDate: '2026-12-01',
      endDate: '2026-12-06',
    });
    assert.equal(patchRes.status, 200);
    await waitUntil(
      () => Object.values(events).some((e) => e.summary === 'Period (DuoSync)' && e.end.date === '2026-12-07'),
      'PATCH background Google Calendar sync'
    );
    const updatedPeriodEvt = Object.values(events).find((e) => e.summary === 'Period (DuoSync)');
    assert.ok(updatedPeriodEvt);
    assert.equal(updatedPeriodEvt.start.date, '2026-12-01');
    assert.equal(updatedPeriodEvt.end.date, '2026-12-07');

    // 7. Deleting the period removes its synced Google Calendar event (ON DELETE SET NULL preserved tracking).
    const delRes = await her.del(`/api/data/cycle/periods/${period1Id}`);
    assert.equal(delRes.status, 200);
    await waitUntil(() => Object.keys(events).length === 0, 'DELETE background Google Calendar sync');

    // Re-add a period and expire access token to verify refresh_token flow during manual sync.
    const p2 = await her.post('/api/data/cycle/periods', { startDate: '2026-12-10', endDate: '2026-12-14' });
    assert.equal(p2.status, 201);
    await waitUntil(() => Object.keys(events).length === 3, 'POST background Google Calendar sync');

    await srv.pg.query(`UPDATE user_google_calendars SET token_expires_at = '2020-01-01T00:00:00.000Z'`);
    googleCalls = [];
    const manualSync = await her.post('/api/data/cycle/google/sync');
    assert.equal(manualSync.status, 200);
    assert.equal(manualSync.body.googleCalendar.connected, true);
    assert.ok(
      googleCalls.some(
        (c) => c.url === 'https://oauth2.googleapis.com/token' && (c.body || '').includes('grant_type=refresh_token')
      )
    );

    // 8. Disconnecting deletes events from Google Calendar and clears DB records.
    const disconnectRes = await her.del('/api/data/cycle/google');
    assert.equal(disconnectRes.status, 200);
    assert.equal(disconnectRes.body.googleCalendar.connected, false);
    assert.equal(Object.keys(events).length, 0);

    const remainingRows = await srv.pg.query<{ c: number }>(`SELECT count(*)::int AS c FROM user_google_calendars`);
    assert.equal(remainingRows.rows[0].c, 0);
  });
});
