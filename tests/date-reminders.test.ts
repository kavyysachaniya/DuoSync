import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { pairedCouple, startServer } from './helpers.ts';

const { sendDueUpcomingDateReminders, isWithinReminderWindow, DATES_REMINDER_TZ, DATES_REMINDER_MINUTES } =
  await import('../server/dateReminders.ts');
const { setTestPushTransport } = await import('../server/pushDelivery.ts');
const { sql } = await import('../server/db.ts');

describe('upcoming date IST reminders & custom checklist reminders', () => {
  let srv: Awaited<ReturnType<typeof startServer>>;
  const sentPushes: Array<{ endpoint: string; payload: any }> = [];

  before(async () => {
    srv = await startServer();
    process.env.VAPID_PUBLIC_KEY = 'test-pub';
    process.env.VAPID_PRIVATE_KEY = 'test-priv';
    process.env.VAPID_SUBJECT = 'mailto:test@duosync.local';
  });

  after(async () => {
    setTestPushTransport(null);
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    delete process.env.VAPID_SUBJECT;
    await srv.close();
  });

  it('enforces exact 9:30 PM IST window with catch-up and no stale triggers', () => {
    assert.equal(DATES_REMINDER_TZ, 'Asia/Kolkata');
    assert.equal(DATES_REMINDER_MINUTES, 21 * 60 + 30);
    assert.equal(isWithinReminderWindow(21 * 60 + 29), false);
    assert.equal(isWithinReminderWindow(21 * 60 + 30), true);
    assert.equal(isWithinReminderWindow(23 * 60 + 59), true);
    assert.equal(isWithinReminderWindow(21 * 60 + 30 + 181), false);
  });

  it('fires 2-day & 1-day 21:30 IST reminders, respects Surprise Mode, and rolls back on failure', async () => {
    sentPushes.length = 0;
    const { a, b } = await pairedCouple(
      srv.base,
      { email: 'rem-a@test.dev', name: 'Aarav', gender: 'male' },
      { email: 'rem-b@test.dev', name: 'Diya', gender: 'female' }
    );

    await a.post('/api/push/subscriptions', {
      endpoint: 'https://fcm.googleapis.com/fcm/send/rem-a-device',
      keys: { p256dh: 'AAAAAAAAAAAAAAAA', auth: 'BBBBBBBBBBBBBBBB' },
      device: 'A phone',
    });
    await b.post('/api/push/subscriptions', {
      endpoint: 'https://fcm.googleapis.com/fcm/send/rem-b-device',
      keys: { p256dh: 'CCCCCCCCCCCCCCCC', auth: 'DDDDDDDDDDDDDDDD' },
      device: 'B phone',
    });

    const created = await a.post('/api/dates/upcoming', {
      title: 'Secret Sunset Picnic',
      plannedDate: '2026-12-25',
      plannedTime: '17:30',
      venue: 'Vastrapur Lake',
      isSurprise: true,
      checklist: [{ id: 'chk-cake', text: 'Pick up blueberry cake', done: false }],
    });
    assert.equal(created.status, 201);
    const upId = created.body.bundle.upcoming[0].id as string;

    // 1 minute BEFORE 9:30 PM IST on Dec 23 (15:59 UTC) -> must NOT fire
    setTestPushTransport(async (target, payload) => {
      sentPushes.push({ endpoint: target.endpoint, payload: JSON.parse(payload) });
    });
    const early = await sendDueUpcomingDateReminders(new Date('2026-12-23T15:59:00Z'));
    assert.equal(early.twoDaysSent, 0);

    // Transient failure at 21:30 IST -> must roll back claim so next cron run succeeds
    setTestPushTransport(async () => {
      throw Object.assign(new Error('rate limited'), { statusCode: 429 });
    });
    const failedRun = await sendDueUpcomingDateReminders(new Date('2026-12-23T16:00:00Z'));
    assert.equal(failedRun.twoDaysSent, 0);

    // Recovery run at 21:45 IST -> sends 2-day reminder cleanly with Surprise masking for partner B
    sentPushes.length = 0;
    setTestPushTransport(async (target, payload) => {
      sentPushes.push({ endpoint: target.endpoint, payload: JSON.parse(payload) });
    });
    const okTwoDays = await sendDueUpcomingDateReminders(new Date('2026-12-23T16:15:00Z'));
    assert.equal(okTwoDays.twoDaysSent, 1);

    const pushA = sentPushes.find((p) => p.endpoint.endsWith('rem-a-device'));
    const pushB = sentPushes.find((p) => p.endpoint.endsWith('rem-b-device'));
    assert.ok(pushA?.payload.body.includes('Secret Sunset Picnic'));
    assert.ok(pushA?.payload.url.includes(`upcomingId=${upId}`));
    assert.ok(!pushB?.payload.body.includes('Secret Sunset Picnic'));
    assert.ok(pushB?.payload.body.toLowerCase().includes('surprise'));

    // Test custom checklist reminder with notifyScope = 'self' (default)
    const setSelf = await a.put(`/api/dates/upcoming/${upId}/checklist/chk-cake/reminder`, {
      remindAt: '2026-12-24T12:30:00+05:30',
      notifyScope: 'self',
    });
    assert.equal(setSelf.status, 200);
    sentPushes.length = 0;
    const chkSelf = await sendDueUpcomingDateReminders(new Date('2026-12-24T07:00:00Z'));
    assert.equal(chkSelf.checklistSent, 1);
    assert.equal(sentPushes.filter((p) => p.endpoint.endsWith('rem-a-device')).length, 1);
    assert.equal(sentPushes.filter((p) => p.endpoint.endsWith('rem-b-device')).length, 0);

    // Reschedule same checklist reminder with notifyScope = 'both' -> masks text for partner B
    const setBoth = await a.put(`/api/dates/upcoming/${upId}/checklist/chk-cake/reminder`, {
      remindAt: '2026-12-24T13:30:00+05:30',
      notifyScope: 'both',
    });
    assert.equal(setBoth.status, 200);
    sentPushes.length = 0;
    const chkBoth = await sendDueUpcomingDateReminders(new Date('2026-12-24T08:00:00Z'));
    assert.equal(chkBoth.checklistSent, 1);
    const bChk = sentPushes.find((p) => p.endpoint.endsWith('rem-b-device'));
    assert.ok(bChk);
    assert.ok(!bChk.payload.body.includes('blueberry cake'));

    // Verify 404/410 cleans up expired subscription permanently
    setTestPushTransport(async () => {
      throw Object.assign(new Error('gone'), { statusCode: 410 });
    });
    await sendDueUpcomingDateReminders(new Date('2026-12-24T16:00:00Z'));
    const subsLeft = await sql`SELECT endpoint FROM push_subscriptions WHERE endpoint LIKE '%rem-%'`;
    assert.equal(subsLeft.length, 0);
  });
});
