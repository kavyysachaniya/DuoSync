import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import webpush from 'web-push';
import {
  CYCLE_PHASES_GUIDE,
  CYCLE_TRACK_CATEGORIES,
  DEFAULT_CYCLE_SETTINGS,
  classifyCycleCalendarDay,
  computeCrossMetricPhaseContext,
  computeCycleStripsHistory,
  computeCycleSummary,
  computePhaseSymptomInsights,
  formatCycleTag,
  validatePeriodRange,
  type CyclePeriodData,
} from '../shared/cycle.ts';
import { Client, memoryOutbox, pairedCouple, startServer } from './helpers.ts';

const { setTestPushTransport } = await import('../server/pushDelivery.js');
const { runScheduledReminders, sendDueCycleReminders } = await import('../server/reminders.js');

const vapid = webpush.generateVAPIDKeys();
const SECRET = 'test-cron-secret-0123456789abcdef';

describe('cycle prediction math (shared/cycle.ts)', () => {
  it('falls back to saved settings (28/5) when 0 or 1 period is logged', () => {
    const empty = computeCycleSummary([], DEFAULT_CYCLE_SETTINGS, '2026-12-12');
    assert.equal(empty.cycleDay, null);
    assert.equal(empty.phase, null);
    assert.equal(empty.nextPeriodStart, null);
    assert.equal(empty.averages.effectiveCycleLength, 28);
    assert.equal(empty.averages.usedRollingCycleAverage, false);

    const onePeriod: CyclePeriodData[] = [
      { id: 'p1', startDate: '2026-12-01', endDate: '2026-12-05' },
    ];
    const sum = computeCycleSummary(onePeriod, DEFAULT_CYCLE_SETTINGS, '2026-12-14');
    assert.equal(sum.cycleDay, 14);
    assert.equal(sum.nextPeriodStart, '2026-12-29');
    assert.equal(sum.nextPeriodEnd, '2027-01-02');
    assert.equal(sum.ovulationDate, '2026-12-15');
    assert.equal(sum.fertileWindowStart, '2026-12-10');
    assert.equal(sum.fertileWindowEnd, '2026-12-16');
    assert.equal(sum.phase, 'ovulation');
    assert.equal(sum.daysUntilNextPeriod, 15);
    assert.equal(sum.averages.usedRollingCycleAverage, false);
  });

  it('uses rolling averages when >=2 valid cycles are logged and classifies calendar days', () => {
    const periods: CyclePeriodData[] = [
      { id: 'p1', startDate: '2026-09-01', endDate: '2026-09-04' }, // 4d, next start +30
      { id: 'p2', startDate: '2026-10-01', endDate: '2026-10-04' }, // 4d, next start +30
      { id: 'p3', startDate: '2026-10-31', endDate: null },
    ];
    const sum = computeCycleSummary(periods, DEFAULT_CYCLE_SETTINGS, '2026-11-02');
    assert.equal(sum.averages.usedRollingCycleAverage, true);
    assert.equal(sum.averages.effectiveCycleLength, 30);
    assert.equal(sum.averages.usedRollingPeriodAverage, true);
    assert.equal(sum.averages.effectivePeriodLength, 4);
    assert.equal(sum.phase, 'period');
    assert.equal(sum.nextPeriodStart, '2026-11-30');
    assert.equal(sum.ovulationDate, '2026-11-16');

    assert.equal(classifyCycleCalendarDay('2026-11-02', periods, sum), 'logged_period');
    assert.equal(classifyCycleCalendarDay('2026-11-30', periods, sum), 'predicted_period');
    assert.equal(classifyCycleCalendarDay('2026-11-16', periods, sum), 'ovulation');
    assert.equal(classifyCycleCalendarDay('2026-11-13', periods, sum), 'fertile');
    assert.equal(classifyCycleCalendarDay('2026-11-22', periods, sum), null);
  });

  it('rejects overlapping and >20-day period ranges cleanly', () => {
    const existing: CyclePeriodData[] = [
      { id: 'p1', startDate: '2026-12-01', endDate: '2026-12-05' },
    ];
    assert.ok(validatePeriodRange('2026-12-04', '2026-12-08', existing)?.includes('overlaps'));
    assert.ok(validatePeriodRange('2026-12-10', '2026-12-08', existing)?.includes('before'));
    assert.ok(validatePeriodRange('2026-12-10', '2026-12-30', existing)?.includes('exceed 20'));
    assert.equal(validatePeriodRange('2026-12-10', '2026-12-29', existing), null);
  });

  it('provides all 4 cycle phases guide metadata and categorized symptom labels', () => {
    assert.deepEqual(
      CYCLE_PHASES_GUIDE.map((p) => p.phase),
      ['period', 'follicular', 'ovulation', 'luteal']
    );
    assert.equal(CYCLE_TRACK_CATEGORIES.length, 4);
    assert.equal(formatCycleTag('mood_swings'), 'Mood swings');
    assert.equal(formatCycleTag('high_energy'), 'High energy');
    assert.equal(formatCycleTag('backache'), 'Backache');
  });

  it('transitions an unclosed period through follicular, ovulation, and luteal instead of sticking in period', () => {
    const openPeriod: CyclePeriodData[] = [
      { id: 'p-open', startDate: '2026-12-12', endDate: null },
    ];
    // Day 1..5 = period
    assert.equal(computeCycleSummary(openPeriod, DEFAULT_CYCLE_SETTINGS, '2026-12-13').phase, 'period');
    assert.equal(computeCycleSummary(openPeriod, DEFAULT_CYCLE_SETTINGS, '2026-12-16').phase, 'period');
    // Day 6 = follicular
    assert.equal(computeCycleSummary(openPeriod, DEFAULT_CYCLE_SETTINGS, '2026-12-17').phase, 'follicular');
    // Day 13 (Dec 24) = ovulation window (NOT Period Day 13)
    const day13 = computeCycleSummary(openPeriod, DEFAULT_CYCLE_SETTINGS, '2026-12-24');
    assert.equal(day13.cycleDay, 13);
    assert.equal(day13.phase, 'ovulation');
    // Day 20 = luteal
    assert.equal(computeCycleSummary(openPeriod, DEFAULT_CYCLE_SETTINGS, '2026-12-31').phase, 'luteal');
    // Explicit heavy/medium flow log on Day 6 extends period phase cleanly
    const withFlow = computeCycleSummary(openPeriod, DEFAULT_CYCLE_SETTINGS, '2026-12-17', [
      { id: 'l1', date: '2026-12-17', flow: 'medium', symptoms: [], note: '' },
    ]);
    assert.equal(withFlow.phase, 'period');
  });

  it('uses recency-weighted outlier-damped averages and computes confidence', () => {
    // Cycle lengths: 26 (oldest), 30, 30, 31 (newest) -> weighted mean leans toward 30/31
    const periods: CyclePeriodData[] = [
      { id: 'c1', startDate: '2026-06-01', endDate: '2026-06-05' },
      { id: 'c2', startDate: '2026-06-27', endDate: '2026-07-01' }, // +26
      { id: 'c3', startDate: '2026-07-27', endDate: '2026-07-31' }, // +30
      { id: 'c4', startDate: '2026-08-26', endDate: '2026-08-30' }, // +30
      { id: 'c5', startDate: '2026-09-26', endDate: '2026-09-30' }, // +31
    ];
    const sum = computeCycleSummary(periods, DEFAULT_CYCLE_SETTINGS, '2026-09-27');
    assert.equal(sum.averages.usedRollingCycleAverage, true);
    assert.equal(sum.averages.effectiveCycleLength, 30);
    assert.equal(sum.averages.cycleVariabilityDays, 5);
    assert.equal(sum.averages.cycleSpanMin, 26);
    assert.equal(sum.averages.cycleSpanMax, 31);
  });

  it('tracks exact 4-day period duration, clear_fluid ovulation shift, phase symptom patterns & cross-metric health stats', () => {
    const fourDayPeriod: CyclePeriodData[] = [
      { id: 'p4', startDate: '2026-12-01', endDate: '2026-12-04' },
    ];
    const logs = [
      { id: 'l1', date: '2026-12-01', flow: 'heavy' as const, symptoms: ['cramps'], note: '' },
      { id: 'l2', date: '2026-12-13', flow: 'none' as const, symptoms: ['clear_fluid'], note: '' },
    ];
    const sum = computeCycleSummary(fourDayPeriod, DEFAULT_CYCLE_SETTINGS, '2026-12-02', logs);
    assert.equal(sum.currentPeriodLength, 4);
    assert.equal(sum.phaseWindows?.periodEndDay, 4);
    assert.equal(sum.ovulationMethod, 'logged_signal');
    assert.equal(sum.ovulationDate, '2026-12-14');

    const insights = computePhaseSymptomInsights(fourDayPeriod, DEFAULT_CYCLE_SETTINGS, logs);
    assert.equal(insights[0].tag, 'cramps');
    assert.equal(insights[0].dominantPhase, 'period');
    assert.equal(insights[0].minDay, 1);

    const strips = computeCycleStripsHistory(fourDayPeriod, DEFAULT_CYCLE_SETTINGS);
    assert.equal(strips.length, 1);
    assert.equal(strips[0].periodDays, 4);

    const cross = computeCrossMetricPhaseContext(
      fourDayPeriod,
      DEFAULT_CYCLE_SETTINGS,
      logs,
      {
        '2026-12-01': { date: '2026-12-01', sleepMinutes: 420, waterMl: 2500, steps: 5000, weight: 55.2 },
        '2026-12-08': { date: '2026-12-08', sleepMinutes: 480, waterMl: 2000, steps: 8000, weight: 54.8 },
      },
      2500
    );
    const periodStat = cross.find((c) => c.phase === 'period');
    const folStat = cross.find((c) => c.phase === 'follicular');
    assert.equal(periodStat?.avgSleepMinutes, 420);
    assert.equal(periodStat?.waterGoalHitPct, 100);
    assert.equal(folStat?.avgSteps, 8000);
  });

  it('exposes curated discharge, mood, physical, and energy tags for phase-wise tracking', () => {
    const ids = CYCLE_TRACK_CATEGORIES.map((c) => c.id);
    assert.deepEqual(ids, ['discharge', 'mood', 'physical', 'energy']);
    assert.equal(formatCycleTag('clear_fluid'), 'Egg-white / Clear');
    assert.equal(formatCycleTag('ovulation_pain'), 'Ovulation twinge');
    assert.equal(formatCycleTag('confident'), 'Confident');
    assert.equal(formatCycleTag('focused'), 'Clear mind');
  });
});

describe('cycle API, PGlite constraints, partner privacy, and 2-day reminders', () => {
  let srv: Awaited<ReturnType<typeof startServer>>;
  let him: Client;
  let her: Client;
  let pushSent: { endpoint: string; message: any }[] = [];

  before(async () => {
    process.env.VAPID_PUBLIC_KEY = vapid.publicKey;
    process.env.VAPID_PRIVATE_KEY = vapid.privateKey;
    process.env.VAPID_SUBJECT = 'https://duosync.test';
    process.env.CRON_SECRET = SECRET;

    srv = await startServer();
    ({ a: him, b: her } = await pairedCouple(
      srv.base,
      { email: 'cycle.him@example.com', name: 'Kavy', gender: 'male' },
      { email: 'cycle.her@example.com', name: 'Sneha', gender: 'female' }
    ));

    setTestPushTransport(async (target, payload) => {
      pushSent.push({ endpoint: target.endpoint, message: JSON.parse(payload) });
    });
  });

  after(async () => {
    setTestPushTransport(null);
    await srv.close();
  });

  beforeEach(async () => {
    memoryOutbox.length = 0;
    pushSent = [];
    await srv.pg.query('DELETE FROM rate_limits');
    await srv.pg.query('DELETE FROM notifications');
    await srv.pg.query('DELETE FROM user_cycle_logs');
    await srv.pg.query('DELETE FROM user_cycle_periods');
    await srv.pg.query('DELETE FROM user_cycle_settings');
    await srv.pg.query('DELETE FROM push_subscriptions');
    await srv.pg.query('DELETE FROM reminder_preferences');
  });

  it('enforces PostgreSQL schema CHECK and UNIQUE constraints in PGlite', async () => {
    const [{ id: herId }] = (await srv.pg.query(`SELECT id FROM users WHERE email = 'cycle.her@example.com'`)).rows as { id: string }[];

    await assert.rejects(
      srv.pg.query(`INSERT INTO user_cycle_settings (user_id, average_cycle_length) VALUES ($1, 18)`, [herId])
    );
    await assert.rejects(
      srv.pg.query(`INSERT INTO user_cycle_settings (user_id, average_period_length) VALUES ($1, 15)`, [herId])
    );
    await assert.rejects(
      srv.pg.query(
        `INSERT INTO user_cycle_periods (user_id, start_date, end_date) VALUES ($1, '2026-12-01', '2026-12-25')`,
        [herId]
      )
    );
    await assert.rejects(
      srv.pg.query(
        `INSERT INTO user_cycle_logs (user_id, date, flow) VALUES ($1, '2026-12-01', 'extreme')`,
        [herId]
      )
    );
  });

  it('enforces owner-only writes and live /api/sync/all partner visibility toggle', async () => {
    const startRes = await her.post('/api/data/cycle/periods', { startDate: '2026-12-01' });
    assert.equal(startRes.status, 201);
    const periodId = startRes.body.period.id;

    const endRes = await her.patch(`/api/data/cycle/periods/${periodId}`, { endDate: '2026-12-05' });
    assert.equal(endRes.status, 200);
    assert.equal(endRes.body.period.endDate, '2026-12-05');

    const dailyRes = await her.put('/api/data/cycle/daily', {
      date: '2026-12-02',
      flow: 'medium',
      symptoms: ['cramps', 'fatigue'],
      note: 'Warm tea helped',
    });
    assert.equal(dailyRes.status, 200);
    assert.deepEqual(dailyRes.body.log.symptoms, ['cramps', 'fatigue']);

    // By default (shareWithPartner: true), Him sees Her cycle data + daily logs read-only, while His own self is null
    const himSyncOn = await him.get('/api/sync/all');
    assert.equal(himSyncOn.status, 200);
    assert.equal(himSyncOn.body.cycleData.self, null);
    assert.equal(himSyncOn.body.cycleData.partner.periods.length, 1);
    assert.equal(himSyncOn.body.cycleData.partner.logs.length, 1);
    assert.deepEqual(himSyncOn.body.cycleData.partner.logs[0].symptoms, ['cramps', 'fatigue']);
    assert.equal(himSyncOn.body.cycleData.partner.logs[0].note, 'Warm tea helped');
    assert.equal(himSyncOn.body.cycleData.partner.settings.shareWithPartner, true);
    assert.equal(himSyncOn.body.cycleData.partner.settings.reminderEnabled, false);

    // Partner cannot mutate Her period or write male cycle logs
    const himPatch = await him.patch(`/api/data/cycle/periods/${periodId}`, { endDate: '2026-12-06' });
    assert.equal(himPatch.status, 403);
    assert.equal(himPatch.body.code, 'read_only');

    const himPost = await him.post('/api/data/cycle/periods', { startDate: '2026-12-10' });
    assert.equal(himPost.status, 403);
    assert.equal(himPost.body.code, 'female_only');

    const pollBefore = (await him.get('/api/sync/poll')).body.version;

    // Her turns sharing OFF -> poll bumps and Him's sync/all omits partner cycleData completely
    const hideRes = await her.put('/api/data/cycle/settings', { shareWithPartner: false });
    assert.equal(hideRes.status, 200);
    assert.equal(hideRes.body.settings.shareWithPartner, false);

    const pollAfter = (await him.get('/api/sync/poll')).body.version;
    assert.ok(pollAfter > pollBefore);

    const himSyncOff = await him.get('/api/sync/all');
    assert.equal(himSyncOff.body.cycleData.partner, null);

    // While hidden, PATCH/DELETE returns 404 not_found rather than leaking existence
    const hiddenPatch = await him.del(`/api/data/cycle/periods/${periodId}`);
    assert.equal(hiddenPatch.status, 404);
  });

  it('delivers 2-day pre-period push and email reminders once per predicted start date', async () => {
    const subRes = await her.post('/api/push/subscriptions', {
      endpoint: 'https://fcm.googleapis.com/fcm/send/her-cycle-device',
      keys: {
        p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
        auth: 'tBHItJI5svbpez7KI4CCXg',
      },
      device: 'Her Pixel',
    });
    assert.equal(subRes.status, 201);

    const prefRes = await her.put('/api/push/preferences', {
      emailEnabled: true,
      vitalsTime: '09:00',
      timezone: 'UTC',
    });
    assert.equal(prefRes.status, 200);

    // Period started 2026-11-16, default 28-day cycle -> next predicted start is 2026-12-14.
    // Two days before = 2026-12-12.
    await her.post('/api/data/cycle/periods', {
      startDate: '2026-11-16',
      endDate: '2026-11-20',
    });

    // Disabled by default -> sends nothing
    const rDisabled = await sendDueCycleReminders(new Date('2026-12-12T10:00:00Z'));
    assert.equal(rDisabled.sent, 0);
    assert.equal(pushSent.length, 0);
    assert.equal(memoryOutbox.length, 0);

    // Enable reminder -> 3 days before (Dec 11) sends nothing
    await her.put('/api/data/cycle/settings', { reminderEnabled: true });
    const rEarly = await sendDueCycleReminders(new Date('2026-12-11T10:00:00Z'));
    assert.equal(rEarly.sent, 0);

    // On Dec 12 (exactly 2 days before Dec 14): concurrent runs deliver exactly 1 push + 1 email
    const [r1, r2] = await Promise.all([
      sendDueCycleReminders(new Date('2026-12-12T10:00:00Z')),
      sendDueCycleReminders(new Date('2026-12-12T10:01:00Z')),
    ]);
    assert.equal(r1.sent + r2.sent, 1);
    assert.equal(pushSent.length, 1);
    assert.equal(memoryOutbox.length, 1);
    assert.ok(memoryOutbox[0].subject.includes('predicted') || memoryOutbox[0].text.includes('2026-12-14'));

    // Re-running on same cycle sends 0 duplicates
    const rDup = await runScheduledReminders(new Date('2026-12-12T14:00:00Z'));
    assert.equal(rDup.cycle.sent, 0);
    assert.equal(pushSent.length, 1);
    assert.equal(memoryOutbox.length, 1);
  });

  it('logs historical old period ranges and extended mood/energy tags cleanly', async () => {
    const oldP1 = await her.post('/api/data/cycle/periods', {
      startDate: '2026-08-10',
      endDate: '2026-08-14',
    });
    assert.equal(oldP1.status, 201);

    const oldP2 = await her.post('/api/data/cycle/periods', {
      startDate: '2026-09-09',
      endDate: '2026-09-13',
    });
    assert.equal(oldP2.status, 201);

    const logRes = await her.put('/api/data/cycle/daily', {
      date: '2026-08-11',
      flow: 'heavy',
      symptoms: ['backache', 'low_energy', 'calm', 'cravings'],
      note: 'Rest day with heating pad',
    });
    assert.equal(logRes.status, 200);
    assert.deepEqual(logRes.body.log.symptoms, ['backache', 'low_energy', 'calm', 'cravings']);

    const snapshot = await her.get('/api/data/cycle');
    assert.equal(snapshot.status, 200);
    assert.equal(snapshot.body.cycleData.self.periods.length, 2);
  });

  it('supports granular symptom privacy, partner period-log alerts, and 1-tap care check-ins', async () => {
    // 1. Partner toggles his own partner_cycle_alerts preference on
    const prefRes = await him.put('/api/data/cycle/partner-alerts', { enabled: true });
    assert.equal(prefRes.status, 200);
    assert.equal(prefRes.body.enabled, true);

    const today = new Date().toISOString().slice(0, 10);
    await her.post('/api/data/cycle/periods', { startDate: today });
    await her.put('/api/data/cycle/daily', {
      date: today,
      flow: 'heavy',
      symptoms: ['cramps', 'sensitive'],
      note: 'Rest day',
    });

    // Partner sees partnerCycleAlerts=true & partner_cycle_alert notifications in his inbox
    const himInbox = await him.get('/api/notifications');
    assert.equal(himInbox.status, 200);
    assert.ok(
      himInbox.body.notifications.some((n: { type: string }) => n.type === 'partner_cycle_alert')
    );

    const himCycleOn = await him.get('/api/sync/all');
    assert.equal(himCycleOn.body.cycleData.partner.partnerCycleAlerts, true);
    assert.equal(himCycleOn.body.cycleData.partner.logs.length, 1);

    // 2. Turn 1: Partner sends a Care Check-in straight to Her notifications (no chat thread yet!)
    const careRes = await him.post('/api/data/cycle/care-checkin', {
      message: 'Bringing warm tea soon',
    });
    assert.equal(careRes.status, 201);
    assert.equal(careRes.body.threadId, undefined);
    const herInbox = await her.get('/api/notifications');
    assert.equal(herInbox.status, 200);
    const careNotif = herInbox.body.notifications.find(
      (n: { type: string; payload?: { message?: string; stage?: string }; threadId?: string | null }) =>
        n.type === 'cycle_care_checkin' && n.payload?.message === 'Bringing warm tea soon'
    );
    assert.ok(careNotif);
    assert.equal(careNotif.threadId, null);
    assert.equal(careNotif.payload?.stage, 'initial');
    assert.equal((await her.get('/api/notifications/threads')).body.threads.length, 0);

    // 2b. Turn 2: She replies normally -> Him gets a normal notification, still NO chat opened yet
    const careReplyRes = await her.post('/api/notifications/care-reply', {
      sourceNotificationId: careNotif.id,
      message: 'Thank you, resting right now!',
    });
    assert.equal(careReplyRes.status, 201);
    assert.equal((await him.get('/api/notifications/threads')).body.threads.length, 0);

    const himInbox2 = await him.get('/api/notifications');
    const replyNotif = himInbox2.body.notifications.find(
      (n: { type: string; threadId?: string | null; payload?: { message?: string; stage?: string; originalMessage?: string } }) =>
        n.type === 'cycle_care_checkin' &&
        n.payload?.stage === 'replied' &&
        n.payload?.message === 'Thank you, resting right now!'
    );
    assert.ok(replyNotif);
    assert.equal(replyNotif.threadId, null);
    assert.equal(replyNotif.payload?.originalMessage, 'Bringing warm tea soon');

    // 2c. Turn 3: Him wants to reply to her reply -> NOW promotes all turns into a Chat Thread
    const chatStart = await him.post('/api/notifications/threads', {
      topicType: 'care_checkin',
      title: 'Period Care Note',
      seedMessages: [
        { senderId: replyNotif.payload.originalSenderId, body: replyNotif.payload.originalMessage },
        { senderId: replyNotif.payload.senderId, body: replyNotif.payload.message },
      ],
      initialMessage: 'Omw with ginger tea!',
      sourceNotificationId: replyNotif.id,
    });
    assert.equal(chatStart.status, 201);
    assert.ok(chatStart.body.threadId);

    const himThread = await him.get(`/api/notifications/threads/${chatStart.body.threadId}`);
    assert.equal(himThread.status, 200);
    assert.deepEqual(
      himThread.body.messages.map((m: { body: string }) => m.body),
      ['Bringing warm tea soon', 'Thank you, resting right now!', 'Omw with ginger tea!']
    );

    const herInbox2 = await her.get('/api/notifications');
    assert.ok(
      herInbox2.body.notifications.some(
        (n: { type: string; threadId?: string | null; payload?: { message?: string } }) =>
          n.type === 'thread_message' &&
          n.threadId === chatStart.body.threadId &&
          n.payload?.message === 'Omw with ginger tea!'
      )
    );

    const himThreadsList = await him.get('/api/notifications/threads');
    assert.equal(himThreadsList.status, 200);
    assert.equal(himThreadsList.body.threads.length, 1);

    // 2d. Chat themes, mute preferences, in-chat notification suppression, content-only push, reply quote & delete
    const prefSave = await her.put('/api/notifications/chat-preferences', {
      chatTheme: 'her_pink',
      chatNotificationsEnabled: true,
    });
    assert.equal(prefSave.status, 200);
    assert.equal(prefSave.body.chatTheme, 'her_pink');
    assert.equal(prefSave.body.chatNotificationsEnabled, true);

    const { setTestPushTransport } = await import('../server/pushDelivery.js');
    const webpush = (await import('web-push')).default;
    const keys = webpush.generateVAPIDKeys();
    process.env.VAPID_PUBLIC_KEY = keys.publicKey;
    process.env.VAPID_PRIVATE_KEY = keys.privateKey;
    process.env.VAPID_SUBJECT = 'mailto:test@duosync.app';
    await her.post('/api/push/subscriptions', {
      endpoint: 'https://fcm.googleapis.com/fcm/send/her-chat-test',
      keys: {
        p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
        auth: 'tBHItJI5svbpez7KI4CCXg',
      },
      device: 'Test Chrome',
    });

    const chatPushes: Array<{ title: string; body: string; tag?: string; url?: string }> = [];
    setTestPushTransport(async (_t, payload) => {
      chatPushes.push(JSON.parse(payload));
    });
    try {
      // Her opens the thread (active presence set): incoming message from Him must NOT push or add notification
      await her.get(`/api/notifications/threads/${chatStart.body.threadId}`);
      const quietMsg = await him.post(`/api/notifications/threads/${chatStart.body.threadId}/messages`, {
        body: 'Quiet in-chat msg',
      });
      assert.equal(quietMsg.status, 201);
      assert.equal(chatPushes.length, 0);
      assert.equal(
        (await her.get('/api/notifications')).body.notifications.some(
          (n: any) => n.payload?.message === 'Quiet in-chat msg'
        ),
        false
      );

      // Her leaves the chat -> Him sends a Telegram reply quote -> push fires with content ONLY (empty body)
      await her.put('/api/notifications/chat-presence', { threadId: null });
      const quotedMsg = await him.post(`/api/notifications/threads/${chatStart.body.threadId}/messages`, {
        body: 'Outside chat ping',
        replyToId: quietMsg.body.message.id,
      });
      assert.equal(quotedMsg.status, 201);
      assert.equal(quotedMsg.body.message.replyTo?.id, quietMsg.body.message.id);
      assert.equal(quotedMsg.body.message.replyTo?.body, 'Quiet in-chat msg');
      assert.equal(chatPushes.length, 1);
      assert.equal(chatPushes[0].title, 'Outside chat ping');
      assert.equal(chatPushes[0].body, '');
      assert.equal(chatPushes[0].tag, `thread-msg:${quotedMsg.body.message.id}`);
      assert.equal(chatPushes[0].url, `/?open=notifications&thread=${chatStart.body.threadId}`);

      // Sending consecutive messages stacks with unique thread-msg tags instead of overwriting
      const followA = await him.post(`/api/notifications/threads/${chatStart.body.threadId}/messages`, {
        body: 'hello',
      });
      const followB = await him.post(`/api/notifications/threads/${chatStart.body.threadId}/messages`, {
        body: 'hi',
      });
      assert.equal(chatPushes.length, 3);
      assert.notEqual(chatPushes[1].tag, chatPushes[2].tag);
      assert.equal(chatPushes[1].tag, `thread-msg:${followA.body.message.id}`);
      assert.equal(chatPushes[2].tag, `thread-msg:${followB.body.message.id}`);

      // Unread thread messages show in Activity before reading, and disappear from Activity once thread is read
      const activityBefore = await her.get('/api/notifications');
      assert.ok(activityBefore.body.notifications.some((n: any) => n.type === 'thread_message'));
      assert.equal((await her.get(`/api/notifications/threads/${chatStart.body.threadId}`)).status, 200);
      const activityAfter = await her.get('/api/notifications');
      assert.equal(
        activityAfter.body.notifications.some((n: any) => n.type === 'thread_message'),
        false,
        'seen thread_message notifications must hide from Activity while thread history stays in Chats'
      );
      assert.equal(
        (await her.get(`/api/notifications/threads/${chatStart.body.threadId}`)).body.messages.length >= 3,
        true
      );

      // Sender can unsend their own single message; partner cannot delete another user's message
      const partnerDel = await her.del(`/api/notifications/threads/${chatStart.body.threadId}/messages/${followB.body.message.id}`);
      assert.equal(partnerDel.status, 403);
      const selfDel = await him.del(`/api/notifications/threads/${chatStart.body.threadId}/messages/${followB.body.message.id}`);
      assert.equal(selfDel.status, 200);
      const afterUnsend = await her.get(`/api/notifications/threads/${chatStart.body.threadId}`);
      assert.equal(afterUnsend.body.messages.some((m: any) => m.id === followB.body.message.id), false);

      // Delete chat clears thread & messages from DB cleanly
      const delRes = await him.del(`/api/notifications/threads/${chatStart.body.threadId}`);
      assert.equal(delRes.status, 200);
      assert.equal((await him.get('/api/notifications/threads')).body.threads.length, 0);
    } finally {
      setTestPushTransport(null);
    }

    // 2c. Partner email alerts default to false; explicit opt-in sends rich partner cycle alert email
    assert.equal(himCycleOn.body.cycleData.partner.partnerCycleEmailAlerts, false);
    assert.equal(memoryOutbox.length, 0);
    const optEmail = await him.put('/api/data/cycle/partner-alerts', { emailEnabled: true });
    assert.equal(optEmail.status, 200);
    assert.equal(optEmail.body.emailEnabled, true);
    await her.put('/api/data/cycle/daily', { date: today, flow: 'heavy', symptoms: ['cramps'] });
    assert.equal(memoryOutbox.length, 1);
    assert.ok(memoryOutbox[0].text.includes('Cramps') || memoryOutbox[0].text.includes('heavy flow'));

    // 3. Her turns OFF shareSymptomsWithPartner -> Him still sees period dates/phase, logs=[]
    const hideSym = await her.put('/api/data/cycle/settings', { shareSymptomsWithPartner: false });
    assert.equal(hideSym.status, 200);
    assert.equal(hideSym.body.settings.shareSymptomsWithPartner, false);

    const himSyncMasked = await him.get('/api/sync/all');
    assert.equal(himSyncMasked.body.cycleData.partner.periods.length, 1);
    assert.equal(himSyncMasked.body.cycleData.partner.settings.shareSymptomsWithPartner, false);
    assert.equal(himSyncMasked.body.cycleData.partner.logs.length, 0);
  });

  it('notifies partner on every daily cycle log across non-period phases, spotting, mild tags, and notes', async () => {
    await him.put('/api/data/cycle/partner-alerts', { enabled: true });

    // Create a completed period 10 days ago so today is clearly in a non-period phase (follicular / ovulation)
    const now = new Date();
    const ymdDaysAgo = (d: number) => {
      const copy = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - d));
      return copy.toISOString().slice(0, 10);
    };
    const today = ymdDaysAgo(0);
    const yesterday = ymdDaysAgo(1);
    await her.post('/api/data/cycle/periods', {
      startDate: ymdDaysAgo(10),
      endDate: ymdDaysAgo(6),
    });

    // 1. Mild / positive mood & energy check-in on today (non-period day, flow='none')
    const mildRes = await her.put('/api/data/cycle/daily', {
      date: today,
      flow: 'none',
      symptoms: ['happy', 'clear_fluid'],
      note: '',
    });
    assert.equal(mildRes.status, 200);

    const himInbox1 = await him.get('/api/notifications');
    const dailyAlert1 = himInbox1.body.notifications.find(
      (n: any) => n.type === 'partner_cycle_alert' && n.payload?.date === today
    );
    assert.ok(dailyAlert1, 'Partner must receive notification on non-period phase mild check-in');
    assert.ok(dailyAlert1.payload?.headline?.includes('check-in'));
    assert.ok(dailyAlert1.payload?.detail?.includes('Happy'));

    // 2. Spotting on yesterday also notifies partner
    await her.put('/api/data/cycle/daily', {
      date: yesterday,
      flow: 'spotting',
      symptoms: [],
      note: '',
    });
    const himInbox2 = await him.get('/api/notifications');
    const spottingAlert = himInbox2.body.notifications.find(
      (n: any) => n.type === 'partner_cycle_alert' && n.payload?.date === yesterday
    );
    assert.ok(spottingAlert, 'Partner must receive notification for spotting');
    assert.ok(spottingAlert.payload?.headline?.includes('spotting'));

    // 3. Note-only check-in (flow='none', symptoms=[]) notifies partner cleanly
    await her.put('/api/data/cycle/daily', {
      date: today,
      flow: 'none',
      symptoms: [],
      note: 'Warm evening walk helped a lot',
    });
    const himInbox3 = await him.get('/api/notifications');
    const noteAlert = himInbox3.body.notifications.find(
      (n: any) => n.type === 'partner_cycle_alert' && n.payload?.date === today
    );
    assert.ok(noteAlert, 'Partner must receive notification for daily note-only log');
    assert.ok(noteAlert.payload?.detail?.includes('Warm evening walk helped a lot'));

    // 4. With shareSymptomsWithPartner=false, partner is still notified but private symptoms/notes stay masked
    await her.put('/api/data/cycle/settings', { shareSymptomsWithPartner: false });
    await her.put('/api/data/cycle/daily', {
      date: today,
      flow: 'none',
      symptoms: ['cravings'],
      note: 'Secret diary note',
    });
    const himInbox4 = await him.get('/api/notifications');
    const maskedAlert = himInbox4.body.notifications.find(
      (n: any) => n.type === 'partner_cycle_alert' && n.payload?.date === today
    );
    assert.ok(maskedAlert);
    assert.equal(maskedAlert.payload?.detail?.includes('Secret diary note'), false);
    assert.equal(maskedAlert.payload?.detail?.includes('Cravings'), false);

    // 5. Rapid edits on the same headline within 15m update inbox payload without buzzing duplicate pushes
    const { setTestPushTransport } = await import('../server/pushDelivery.js');
    const webpush = (await import('web-push')).default;
    const keys = webpush.generateVAPIDKeys();
    process.env.VAPID_PUBLIC_KEY = keys.publicKey;
    process.env.VAPID_PRIVATE_KEY = keys.privateKey;
    process.env.VAPID_SUBJECT = 'mailto:test@duosync.app';
    await him.post('/api/push/subscriptions', {
      endpoint: 'https://fcm.googleapis.com/fcm/send/him-cycle-debounce',
      keys: {
        p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
        auth: 'tBHItJI5svbpez7KI4CCXg',
      },
      device: 'Test Chrome',
    });
    const pushed: string[] = [];
    setTestPushTransport(async (_t, payload) => {
      pushed.push(JSON.parse(payload).title);
    });
    try {
      await her.put('/api/data/cycle/settings', { shareSymptomsWithPartner: true });
      const threeDaysAgo = ymdDaysAgo(2);
      await her.put('/api/data/cycle/daily', { date: threeDaysAgo, flow: 'none', symptoms: ['happy'], note: '' });
      await her.put('/api/data/cycle/daily', { date: threeDaysAgo, flow: 'none', symptoms: ['happy', 'energetic'], note: '' });
      assert.equal(pushed.length, 1);
    } finally {
      setTestPushTransport(null);
    }
  });
});

describe('cycle prediction v2 (MAD outliers, shift adaptation & personal luteal)', () => {
  it('filters isolated long-cycle outliers via MAD and keeps uncertainty tight', () => {
    // Starts producing intervals: 28, 28, 45 (stress outlier), 29, 28
    const periods: CyclePeriodData[] = [
      { id: 'm1', startDate: '2026-01-01', endDate: '2026-01-05' },
      { id: 'm2', startDate: '2026-01-29', endDate: '2026-02-02' }, // +28
      { id: 'm3', startDate: '2026-02-26', endDate: '2026-03-02' }, // +28
      { id: 'm4', startDate: '2026-04-12', endDate: '2026-04-16' }, // +45 outlier
      { id: 'm5', startDate: '2026-05-11', endDate: '2026-05-15' }, // +29
      { id: 'm6', startDate: '2026-06-08', endDate: '2026-06-12' }, // +28
    ];
    const sum = computeCycleSummary(periods, DEFAULT_CYCLE_SETTINGS, '2026-06-10');
    assert.equal(sum.averages.effectiveCycleLength, 28);
    assert.equal(sum.averages.predictionUncertaintyDays, 1);
    assert.equal(sum.averages.predictionConfidence, 'high');
  });

  it('detects sustained cycle-length shifts and adapts faster with shorter luteal fallback', () => {
    // Shifted from ~33d early cycles down to steady 24d recent cycles
    const periods: CyclePeriodData[] = [
      { id: 's1', startDate: '2026-01-01', endDate: '2026-01-05' },
      { id: 's2', startDate: '2026-02-02', endDate: '2026-02-06' }, // +32
      { id: 's3', startDate: '2026-03-07', endDate: '2026-03-11' }, // +33
      { id: 's4', startDate: '2026-03-31', endDate: '2026-04-03' }, // +24
      { id: 's5', startDate: '2026-04-24', endDate: '2026-04-27' }, // +24
      { id: 's6', startDate: '2026-05-18', endDate: '2026-05-21' }, // +24
    ];
    const sum = computeCycleSummary(periods, DEFAULT_CYCLE_SETTINGS, '2026-05-20');
    assert.equal(sum.averages.recentShiftDetected, true);
    assert.equal(sum.averages.effectiveCycleLength, 24);
    assert.equal(sum.averages.estimatedLutealLength, 12);
    assert.equal(sum.nextPeriodStart, '2026-06-11');
  });

  it('learns personal luteal length from historical ovulation cues and ranks multi-cue current signals', () => {
    // 28d completed cycles where ovulation happened on day 17 -> 11-day personal luteal phase
    const periods: CyclePeriodData[] = [
      { id: 'l1', startDate: '2026-01-01', endDate: '2026-01-05' },
      { id: 'l2', startDate: '2026-01-29', endDate: '2026-02-02' }, // +28
      { id: 'l3', startDate: '2026-02-26', endDate: '2026-03-02' }, // +28
    ];
    const logs = [
      { id: 'lg1', date: '2026-01-17', flow: 'none' as const, symptoms: ['clear_fluid'], note: '' }, // ov Jan 18 -> 11d before Jan 29
      { id: 'lg2', date: '2026-02-15', flow: 'none' as const, symptoms: ['ovulation_pain'], note: '' }, // ov Feb 15 -> 11d before Feb 26
      // Current cycle has both weak watery early and strong clear_fluid + ovulation_pain later
      { id: 'lg3', date: '2026-03-07', flow: 'none' as const, symptoms: ['watery'], note: '' },
      { id: 'lg4', date: '2026-03-13', flow: 'none' as const, symptoms: ['clear_fluid', 'ovulation_pain'], note: '' },
    ];
    const sum = computeCycleSummary(periods, DEFAULT_CYCLE_SETTINGS, '2026-03-10', logs);
    assert.equal(sum.averages.usedPersonalLutealLength, true);
    assert.equal(sum.averages.estimatedLutealLength, 11);
    assert.equal(sum.ovulationMethod, 'logged_signal');
    assert.equal(sum.ovulationDate, '2026-03-14');
  });
});
