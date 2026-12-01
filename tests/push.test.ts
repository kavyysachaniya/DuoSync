// Web Push: subscriptions, ownership, delivery, the scheduled job, timezones and daylight saving.
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import webpush from 'web-push';
import { Client, PASSWORD, pairedCouple, signUp, startServer } from './helpers.ts';

const { setTestPushTransport } = await import('../server/pushDelivery.js');
const { dueDate, localClock, sendDueVitalsReminders, VITALS_MESSAGE } = await import('../server/reminders.js');
const { isPushEndpoint } = await import('../server/push.js');

const vapid = webpush.generateVAPIDKeys();
const SECRET = 'test-cron-secret-0123456789abcdef';
const configure = () => {
  process.env.VAPID_PUBLIC_KEY = vapid.publicKey;
  process.env.VAPID_PRIVATE_KEY = vapid.privateKey;
  process.env.VAPID_SUBJECT = 'https://duosync.test';
  process.env.CRON_SECRET = SECRET;
};

let srv: Awaited<ReturnType<typeof startServer>>;
let him: Client;
let her: Client;
let sent: { endpoint: string; message: any }[] = [];
/** endpoint -> the status the pretend push service answers with */
let failures = new Map<string, number>();

before(async () => {
  configure();
  srv = await startServer();
  ({ a: him, b: her } = await pairedCouple(srv.base, { email: 'push.him@example.com', name: 'Kavy', gender: 'male' }, { email: 'push.her@example.com', name: 'Sneha', gender: 'female' }));
  setTestPushTransport(async (target, payload) => {
    const status = failures.get(target.endpoint);
    if (status) throw Object.assign(new Error('push failed'), { statusCode: status });
    sent.push({ endpoint: target.endpoint, message: JSON.parse(payload) });
  });
});
after(async () => {
  setTestPushTransport(null);
  await srv.close();
});
beforeEach(async () => {
  configure();
  sent = [];
  failures = new Map();
  await srv.pg.query('DELETE FROM rate_limits');
  await srv.pg.query('DELETE FROM push_subscriptions');
  await srv.pg.query('DELETE FROM reminder_preferences');
});

const endpoint = (name: string) => `https://fcm.googleapis.com/fcm/send/${name}`;
const keys = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };
const subscribe = (c: Client, name: string) => c.post('/api/push/subscriptions', { endpoint: endpoint(name), keys, device: 'Chrome on Android' });
const rows = async () => (await srv.pg.query('SELECT u.email, p.endpoint, p.active, p.failure_count FROM push_subscriptions p JOIN users u ON u.id = p.user_id ORDER BY p.endpoint')).rows as any[];
const prefs = (c: Client, body: Record<string, unknown>) => c.put('/api/push/preferences', body);
const cron = (header?: string) => fetch(`${srv.base}/api/cron/reminders`, { headers: header ? { Authorization: header } : {} });

describe('push subscriptions', () => {
  it('needs a signed-in account and only accepts real push services', async () => {
    const anonymous = new Client(srv.base);
    for (const [method, url] of [['GET', '/api/push/config'], ['POST', '/api/push/subscriptions'], ['DELETE', '/api/push/subscriptions'], ['POST', '/api/push/test'], ['GET', '/api/push/preferences'], ['PUT', '/api/push/preferences']]) {
      assert.equal((await anonymous.call(method, url, method === 'GET' ? undefined : {})).status, 401, `${method} ${url}`);
    }
    for (const bad of ['http://fcm.googleapis.com/x', 'https://localhost/x', 'https://evil.example.com/x', 'https://fcm.googleapis.com.evil.com/x', 'https://user@fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'https://169.254.169.254/latest']) {
      assert.equal(isPushEndpoint(bad), false, bad);
      assert.equal((await him.post('/api/push/subscriptions', { endpoint: bad, keys })).status, 400, bad);
    }
    for (const good of ['https://fcm.googleapis.com/fcm/send/a', 'https://updates.push.services.mozilla.com/wpush/v2/a', 'https://web.push.apple.com/QA', 'https://db5p.notify.windows.com/w/?token=a']) assert.equal(isPushEndpoint(good), true, good);
    assert.equal((await him.post('/api/push/subscriptions', { endpoint: endpoint('k'), keys: { p256dh: 'short', auth: '!' } })).status, 400);
    assert.equal((await rows()).length, 0);
  });

  it('keeps one row per browser, several per person, and moves a browser that changes account', async () => {
    assert.equal((await subscribe(him, 'phone')).status, 201);
    await subscribe(him, 'phone');
    await subscribe(him, 'laptop');
    assert.equal((await rows()).length, 2);
    await subscribe(her, 'phone');
    assert.deepEqual((await rows()).map((r) => r.email), ['push.him@example.com', 'push.her@example.com']);
  });

  it('never returns secrets, only to be changed or removed by its owner', async () => {
    const { body } = await subscribe(him, 'mine');
    const listed = JSON.stringify([(await him.get('/api/push/subscriptions')).body, (await him.get('/api/push/config')).body]);
    assert.ok(!listed.includes(keys.auth) && !listed.includes(keys.p256dh) && !listed.includes(vapid.privateKey));
    assert.ok(listed.includes(vapid.publicKey));
    assert.equal((await her.put(`/api/push/subscriptions/${body.id}`, { active: false })).status, 404);
    await her.del('/api/push/subscriptions', { endpoint: endpoint('mine') });
    assert.equal((await rows())[0].active, true);
    assert.equal((await her.get('/api/push/subscriptions')).body.subscriptions.length, 0);
    assert.equal((await him.put(`/api/push/subscriptions/${body.id}`, { active: false })).status, 200);
    assert.equal((await rows())[0].active, false);
    assert.equal((await him.del('/api/push/subscriptions', { endpoint: endpoint('mine') })).status, 200);
    assert.equal((await rows()).length, 0);
  });
});

describe('delivery', () => {
  it('sends a test only to the caller’s own devices', async () => {
    await subscribe(him, 'his');
    await subscribe(her, 'hers');
    const r = await him.post('/api/push/test');
    assert.equal(r.status, 200);
    assert.deepEqual(sent.map((s) => s.endpoint), [endpoint('his')]);
  });

  it('says so when nothing is set up or the server has no keys', async () => {
    assert.equal((await him.post('/api/push/test')).body.code, 'no_subscription');
    delete process.env.VAPID_PRIVATE_KEY;
    assert.equal((await him.post('/api/push/test')).status, 503);
    assert.deepEqual((await him.get('/api/push/config')).body, { configured: false, publicKey: null });
  });

  it('removes expired subscriptions and counts other failures until it gives up', async () => {
    await subscribe(him, 'gone');
    await subscribe(him, 'flaky');
    await subscribe(him, 'fine');
    failures.set(endpoint('gone'), 410).set(endpoint('flaky'), 500);
    const log = console.error;
    console.error = () => {};
    try {
      const r = await him.post('/api/push/test');
      assert.deepEqual(r.body, { sent: 1, removed: 1, failed: 1 });
      assert.deepEqual((await rows()).map((x) => [x.endpoint.split('/').pop(), x.failure_count]), [['fine', 0], ['flaky', 1]]);
      for (let i = 0; i < 7; i++) {
        await srv.pg.query('DELETE FROM rate_limits');
        await him.post('/api/push/test');
      }
    } finally {
      console.error = log;
    }
    assert.equal((await rows()).find((x) => x.endpoint.endsWith('flaky')).active, false);
  });

  it('stops pushing to a browser once its sign-in ends', async () => {
    const phone = new Client(srv.base);
    phone.adopt(await phone.post('/api/auth/login', { email: 'push.him@example.com', password: PASSWORD }));
    await subscribe(phone, 'phone-session');
    await him.post('/api/push/test');
    assert.equal(sent.length, 1);
    await phone.call('POST', '/api/auth/logout', {});
    sent = [];
    assert.equal((await him.post('/api/push/test')).body.code, 'no_subscription');
    // renewing the same sign-in keeps pushes flowing
    const laptop = new Client(srv.base);
    laptop.adopt(await laptop.post('/api/auth/login', { email: 'push.him@example.com', password: PASSWORD }));
    await subscribe(laptop, 'laptop-session');
    laptop.adopt(await laptop.call('POST', '/api/auth/refresh', {}, { auth: false }));
    await him.post('/api/push/test');
    assert.deepEqual(sent.map((s) => s.endpoint), [endpoint('laptop-session')]);
  });

  it('pushes outfit suggestions, answers and reminders to the right person, without failing the action', async () => {
    await subscribe(him, 'him');
    await subscribe(her, 'her');
    const item = (await him.post('/api/data/wardrobe-items', { name: 'Top', category: 'Shirts' })).body.item;
    const outfit = (await him.post('/api/data/outfits', { name: 'Look', itemIds: [item.id] })).body.outfit;
    const s = await him.post('/api/notifications/outfit-suggestions', { outfitId: outfit.id, message: 'Tonight?' });
    assert.deepEqual(sent.map((p) => [p.endpoint, p.message.title, p.message.url]), [[endpoint('her'), 'Kavy wants you to wear this', '/?open=notifications']]);
    sent = [];
    await her.post(`/api/notifications/outfit-suggestions/${s.body.id}/respond`, { response: 'love' });
    await her.post(`/api/notifications/outfit-suggestions/${s.body.id}/respond`, { response: 'love' });
    assert.deepEqual(sent.map((p) => [p.endpoint, p.message.body]), [[endpoint('him'), 'Sneha loved it ❤️']], 'once, despite the repeat');
    await her.post(`/api/notifications/outfit-suggestions/${s.body.id}/respond`, { response: 'remind_me', remindAt: new Date(Date.now() + 3_600_000).toISOString() });
    await srv.pg.query("UPDATE outfit_suggestion_responses SET remind_at = now() - interval '1 minute' WHERE remind_at IS NOT NULL AND cancelled_at IS NULL");
    sent = [];
    assert.equal((await cron(`Bearer ${SECRET}`)).status, 200);
    assert.deepEqual(sent.map((p) => p.endpoint), [endpoint('her')]);
    assert.match(sent[0].message.body, /Kavy’s fit is waiting/);

    failures.set(endpoint('her'), 500);
    const log = console.error;
    console.error = () => {};
    try {
      assert.equal((await him.post('/api/notifications/outfit-suggestions', { outfitId: outfit.id, message: 'Again' })).status, 201);
    } finally {
      console.error = log;
    }
  });
});

describe('reminder preference', () => {
  it('starts unanswered, validates input, and belongs to one account', async () => {
    assert.deepEqual((await him.get('/api/push/preferences')).body.preferences, { chosen: false, vitalsEnabled: false, vitalsTime: '20:00', timezone: 'UTC' });
    for (const bad of [{ vitalsTime: '24:00' }, { vitalsTime: '8pm' }, { timezone: 'Mars/Olympus' }, { vitalsEnabled: 'yes' }]) assert.equal((await prefs(him, bad)).status, 400, JSON.stringify(bad));
    const saved = await prefs(him, { vitalsEnabled: true, vitalsTime: '07:30', timezone: 'Asia/Kolkata' });
    assert.deepEqual(saved.body.preferences, { chosen: true, vitalsEnabled: true, vitalsTime: '07:30', timezone: 'Asia/Kolkata' });
    assert.equal((await her.get('/api/push/preferences')).body.preferences.chosen, false);
  });

  it('a new later time today asks for a reminder again; saving the same or a past time does not', async () => {
    await subscribe(him, 'rearm');
    const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
    // A timezone where it is mid-morning to mid-evening now, so "later today" and "earlier today" both exist.
    const zone = ['UTC', 'Asia/Kolkata', 'America/Los_Angeles', 'Pacific/Auckland'].find((z) => {
      const m = localClock(new Date(), z).minutes;
      return m > 120 && m < 24 * 60 - 180;
    })!;
    const now = localClock(new Date(), zone);
    const sentToday = () => srv.pg.query(`UPDATE reminder_preferences SET last_vitals_sent_on = '${now.date}'`);
    const last = async () => ((await srv.pg.query('SELECT last_vitals_sent_on::text AS d FROM reminder_preferences')).rows[0] as any).d;
    await prefs(him, { vitalsEnabled: true, vitalsTime: hhmm(now.minutes - 60), timezone: zone });
    await sentToday();
    await prefs(him, { vitalsTime: hhmm(now.minutes - 60) });
    assert.equal(await last(), now.date, 'same time');
    await prefs(him, { vitalsTime: hhmm(now.minutes - 30) });
    assert.equal(await last(), now.date, 'another time already past');
    await prefs(him, { vitalsTime: hhmm(now.minutes + 60) });
    assert.equal(await last(), null, 'a later time today');
  });

  it('does not fire the moment it is saved for a time already past today', async () => {
    await subscribe(him, 'now');
    const clock = localClock(new Date(), 'UTC');
    const earlier = Math.max(0, clock.minutes - 5);
    await prefs(him, { vitalsEnabled: true, vitalsTime: `${String(Math.floor(earlier / 60)).padStart(2, '0')}:${String(earlier % 60).padStart(2, '0')}`, timezone: 'UTC' });
    await sendDueVitalsReminders();
    assert.equal(sent.length, 0);
  });
});

describe('daily reminders', () => {
  const at = (iso: string) => new Date(iso);
  async function person(c: Client, name: string, time: string, timezone: string, enabled = true) {
    await subscribe(c, name);
    await prefs(c, { vitalsEnabled: enabled, vitalsTime: time, timezone });
    await srv.pg.query(`UPDATE reminder_preferences SET last_vitals_sent_on = NULL WHERE user_id = (SELECT user_id FROM push_subscriptions WHERE endpoint = '${endpoint(name)}')`);
  }

  it('is due at the chosen local time, catches up a little, and not before', () => {
    assert.equal(dueDate(at('2026-12-01T14:29:00Z'), 'Asia/Kolkata', '20:00'), null); // 19:59 there
    assert.equal(dueDate(at('2026-12-01T14:30:00Z'), 'Asia/Kolkata', '20:00'), '2026-12-01');
    assert.equal(dueDate(at('2026-12-01T17:30:00Z'), 'Asia/Kolkata', '20:00'), '2026-12-01'); // 3 h late
    assert.equal(dueDate(at('2026-12-01T17:45:00Z'), 'Asia/Kolkata', '20:00'), null);
    // chosen just before midnight, run just after it: still yesterday's reminder
    assert.equal(dueDate(at('2026-12-02T00:05:00Z'), 'UTC', '23:50'), '2026-12-01');
  });

  it('follows daylight-saving changes', () => {
    // New York springs forward on 8 March 2026: 02:30 never happens, so it arrives just after the jump.
    assert.equal(dueDate(at('2026-03-08T06:45:00Z'), 'America/New_York', '02:30'), null); // 01:45
    assert.equal(dueDate(at('2026-03-08T07:00:00Z'), 'America/New_York', '02:30'), '2026-03-08'); // 03:00
    // The same wall-clock time is a different instant in summer and winter.
    assert.equal(dueDate(at('2026-07-01T12:00:00Z'), 'America/New_York', '08:00'), '2026-07-01');
    assert.equal(dueDate(at('2026-12-01T12:00:00Z'), 'America/New_York', '08:00'), null);
    assert.equal(dueDate(at('2026-12-01T13:00:00Z'), 'America/New_York', '08:00'), '2026-12-01');
  });

  it('sends one a day to each person in their own timezone, even when runs overlap', async () => {
    await person(him, 'india', '20:00', 'Asia/Kolkata');
    await person(her, 'london', '20:00', 'Europe/London');
    const run = (iso: string) => sendDueVitalsReminders(at(iso));
    await Promise.all([run('2026-12-01T14:31:00Z'), run('2026-12-01T14:31:00Z')]);
    await run('2026-12-01T14:45:00Z');
    assert.deepEqual(sent.map((s) => s.endpoint), [endpoint('india')]);
    assert.deepEqual(sent[0].message, VITALS_MESSAGE);
    await run('2026-12-01T20:00:00Z');
    assert.deepEqual(sent.map((s) => s.endpoint), [endpoint('india'), endpoint('london')]);
    await run('2026-12-02T14:31:00Z');
    assert.equal(sent.length, 3, 'again the next day');
  });

  it('sends only once through the repeated hour when clocks fall back', async () => {
    await person(him, 'ny', '01:30', 'America/New_York');
    await sendDueVitalsReminders(at('2026-11-01T05:30:00Z')); // first 01:30
    await sendDueVitalsReminders(at('2026-11-01T06:30:00Z')); // 01:30 again
    assert.equal(sent.length, 1);
  });

  it('leaves out people who opted out or have no active device', async () => {
    await person(him, 'off', '09:00', 'UTC', false);
    await person(her, 'inactive', '09:00', 'UTC');
    await srv.pg.query('UPDATE push_subscriptions SET active = false WHERE endpoint LIKE \'%inactive\'');
    await sendDueVitalsReminders(at('2026-12-01T09:05:00Z'));
    assert.equal(sent.length, 0);
  });

  it('tries again after a failed delivery, and not after an expired subscription', async () => {
    await person(him, 'retry', '09:00', 'UTC');
    failures.set(endpoint('retry'), 503);
    const log = console.error;
    console.error = () => {};
    try {
      await sendDueVitalsReminders(at('2026-12-01T09:00:00Z'));
    } finally {
      console.error = log;
    }
    failures.clear();
    await sendDueVitalsReminders(at('2026-12-01T09:15:00Z'));
    assert.equal(sent.length, 1);

    await person(her, 'expired', '09:00', 'UTC');
    failures.set(endpoint('expired'), 404);
    await sendDueVitalsReminders(at('2026-12-02T09:00:00Z'));
    assert.equal((await rows()).some((r) => r.endpoint.endsWith('expired')), false);
  });

  it('marks nothing as sent while the server cannot send', async () => {
    await person(him, 'nokeys', '09:00', 'UTC');
    delete process.env.VAPID_PUBLIC_KEY;
    await sendDueVitalsReminders(at('2026-12-01T09:00:00Z'));
    configure();
    await sendDueVitalsReminders(at('2026-12-01T09:15:00Z'));
    assert.equal(sent.length, 1);
  });

  it('protects the scheduled job with the secret', async () => {
    assert.equal((await cron()).status, 401);
    assert.equal((await cron('Bearer wrong')).status, 401);
    assert.equal((await cron(SECRET)).status, 401);
    assert.equal((await him.get('/api/cron/reminders')).status, 401, 'a signed-in user is not the scheduler');
    assert.equal((await cron(`Bearer ${SECRET}`)).status, 200);
    delete process.env.CRON_SECRET;
    assert.equal((await cron('Bearer ')).status, 503);
  });
});

describe('signing up', () => {
  it('works unchanged without any reminder choice', async () => {
    const c = await signUp(srv.base, 'push.new@example.com', 'New', 'male');
    assert.equal((await c.get('/api/auth/me')).status, 200);
  });
});
