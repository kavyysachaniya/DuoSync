import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { matchesColour, resolveColourHex } from '../shared/colour.ts';
import { computeCycleSummary, DEFAULT_CYCLE_SETTINGS, validatePeriodRange } from '../shared/cycle.ts';
import { computeRelationshipMilestones, buildDateIcsContent, formatTime12h, isExpiredCompletedUpcoming } from '../shared/dates.ts';
import { packPills } from '../shared/careProduct.ts';
import { panCrop, centredCrop, rotatedPresetRatioKey, resolveAspectAfterRotate } from '../src/utils/cropMath.ts';
import { toParts } from '../src/utils/timeParts.ts';
import { withBackgroundWorkLock } from '../src/utils/bgTaskNotification.ts';
import { createHealthSyncQueue } from '../src/state/healthSyncQueue.ts';
import { readCookie } from '../server/security.ts';
import { pairedCouple, startServer, type Client } from './helpers.ts';

describe('Wave 1–4 security, shared domain & API regressions', () => {
  it('handles Feb 29 anniversaries, out-of-bounds HH:MM, colour word boundaries, and strict rgb()', () => {
    const leap = computeRelationshipMilestones('2024-02-29', '2027-02-01');
    assert.ok(leap);
    assert.equal(leap.nextMilestoneDate, '2027-02-28');

    assert.equal(formatTime12h('25:99'), '');
    assert.equal(formatTime12h('00:05'), '12:05 AM');
    assert.equal(formatTime12h('13:45'), '1:45 PM');

    assert.equal(matchesColour('Textured Cotton', 'Red'), false);
    assert.equal(matchesColour('Off-White', 'White'), true);
    assert.equal(matchesColour('Navy', 'Navy Blue'), true);

    assert.equal(resolveColourHex('rgb(12, 34, 56)'), 'rgb(12, 34, 56)');
    assert.equal(resolveColourHex('rgb(bad;background:url(x))'), null);
  });

  it('keeps >14d overdue cycles honest and catches overlaps against open-ended periods', () => {
    const overdue = computeCycleSummary(
      [{ id: 'p1', startDate: '2026-01-01', endDate: '2026-01-05' }],
      DEFAULT_CYCLE_SETTINGS,
      '2026-02-20'
    );
    assert.equal(overdue.phase, 'luteal');
    assert.equal(overdue.phaseLabel, 'Late / Awaiting period');
    assert.ok((overdue.daysUntilNextPeriod ?? 0) < -14);

    const openPeriods = [{ id: 'p-open', startDate: '2026-12-01', endDate: null }];
    assert.ok(validatePeriodRange('2026-12-03', '2026-12-07', openPeriods)?.includes('overlaps'));
    assert.equal(validatePeriodRange('2026-12-28', null, openPeriods), null);
  });

  it('returns null instead of throwing on malformed percent-encoded cookies', () => {
    const fakeReq = { headers: { cookie: 'duosync_drive_nonce=%E0%A4%A; duosync_rt=abc123' } } as any;
    assert.equal(readCookie(fakeReq, 'duosync_drive_nonce'), null);
    assert.equal(readCookie(fakeReq, 'duosync_rt'), 'abc123');
  });

  it('guards date math across month-end, short cycle fertile windows, crop pan NaN, timeParts, packPills, and health queue stalling', async () => {
    const mar = computeRelationshipMilestones('2025-01-31', '2025-03-01');
    assert.ok(mar);
    assert.ok(mar.days >= 0, `days must never be negative, got ${mar.days}`);
    assert.equal(mar.label.includes('-'), false);

    const ics = buildDateIcsContent({
      id: 'd1',
      title: 'Long dinner plan',
      plannedDate: 'bad-date',
      description: 'x'.repeat(120),
    });
    assert.ok(ics.includes('BEGIN:VCALENDAR'));

    const shortCycle = computeCycleSummary(
      [{ id: 'p1', startDate: '2026-01-01', endDate: '2026-01-16' }],
      { ...DEFAULT_CYCLE_SETTINGS, averageCycleLength: 21, averagePeriodLength: 16 },
      '2026-01-18'
    );
    assert.ok(shortCycle.fertileWindowStart! <= shortCycle.fertileWindowEnd!);
    assert.ok(shortCycle.phaseWindows.fertileStartDay <= shortCycle.phaseWindows.fertileEndDay);
    assert.ok(shortCycle.phaseWindows.ovulationDay >= shortCycle.phaseWindows.fertileStartDay);
    assert.ok(shortCycle.phaseWindows.ovulationDay <= shortCycle.phaseWindows.fertileEndDay);

    assert.deepEqual(toParts(''), { hour: 12, minute: 0, period: 'AM' });
    assert.deepEqual(toParts('bad:xx'), { hour: 12, minute: 0, period: 'AM' });

    const panned = panCrop({ width: 400, height: 300 }, centredCrop({ width: 400, height: 300 }), 4 / 3, 10, 10, 0);
    assert.ok(Number.isFinite(panned.cx) && Number.isFinite(panned.cy));

    assert.deepEqual(packPills([10, Number.NaN], 0, 4), [0, 1]);

    // Verify different health field tapped mid-flight flushes cleanly instead of stranding
    let releaseFirst!: () => void;
    let persistCalls = 0;
    const sentFields: string[] = [];
    const q = createHealthSyncQueue({
      debounceMs: 10,
      onPatchSelfLog: () => {},
      persist: async (date, upd) => {
        persistCalls += 1;
        sentFields.push(...Object.keys(upd));
        if (persistCalls === 1) {
          await new Promise<void>((r) => {
            releaseFirst = r;
          });
        }
        return { log: { id: 'l1', ownerUserId: 'u1', profileSlot: 'self', date, weight: 0, steps: 0, sleepMinutes: 0, waterMl: 0, note: '', ...upd } };
      },
    });
    const pw = q.enqueue('2026-12-12', { weight: 65 });
    await new Promise((r) => setTimeout(r, 25));
    const ps = q.enqueue('2026-12-12', { steps: 5000 });
    await new Promise((r) => setTimeout(r, 25));
    releaseFirst();
    await Promise.all([pw, ps]);
    assert.ok(sentFields.includes('weight') && sentFields.includes('steps'));
    assert.equal(q.isIdle(), true);

    // Verify withBackgroundWorkLock propagates errors once without double execution
    let runs = 0;
    await assert.rejects(
      withBackgroundWorkLock('test-lock', async () => {
        runs += 1;
        throw new Error('boom');
      }),
      /boom/
    );
    assert.equal(runs, 1);
  });

  describe('chat window & notification clamping', () => {
    let srv: Awaited<ReturnType<typeof startServer>>;
    let a: Client;
    let b: Client;

    before(async () => {
      srv = await startServer();
      ({ a, b } = await pairedCouple(
        srv.base,
        { email: 'reg.her@example.com', name: 'Sneha', gender: 'female' },
        { email: 'reg.him@example.com', name: 'Kavy', gender: 'male' }
      ));
    });

    after(async () => {
      await srv.close();
    });

    it('returns the newest 150 chat messages in chronological order, blocks unverified seed spoofing, and deletes threads cleanly', async () => {
      const bMe = await b.get('/api/auth/me');
      const bId = bMe.body.me.user.id as string;
      const aMe = await a.get('/api/auth/me');
      const aId = aMe.body.me.user.id as string;

      const threadRes = await a.post('/api/notifications/threads', {
        topicType: 'general',
        title: 'Quick chat',
        seedMessages: [{ senderId: bId, body: 'unverified-seed' }],
        initialMessage: 'msg-1',
      });
      assert.equal(threadRes.status, 201);
      const threadId = threadRes.body.threadId as string;

      // Without a verified sourceNotificationId, seed attribution must stay on caller A
      const initialFetch = await b.get(`/api/notifications/threads/${threadId}`);
      assert.equal(initialFetch.status, 200);
      assert.equal(initialFetch.body.messages[0].senderId, aId);

      const thread2Res = await a.post('/api/notifications/threads', {
        topicType: 'general',
        title: 'Window check',
        initialMessage: 'msg-156',
      });
      assert.equal(thread2Res.status, 201);
      const thread2Id = thread2Res.body.threadId as string;

      // Seed 155 earlier messages cleanly in chronological order BEFORE msg-156 -> 156 total -> newest 150 = msg-7..msg-156
      const baseMs = Date.now() - 300_000;
      for (let i = 1; i <= 155; i++) {
        const sender = i % 2 === 0 ? bId : aId;
        await srv.pg.query(
          `INSERT INTO chat_messages (thread_id, sender_id, body, created_at) VALUES ($1, $2, $3, $4)`,
          [thread2Id, sender, `msg-${i}`, new Date(baseMs + i * 1000).toISOString()]
        );
      }

      const fetchRes = await b.get(`/api/notifications/threads/${thread2Id}`);
      assert.equal(fetchRes.status, 200);
      assert.equal(fetchRes.body.messages.length, 150);
      assert.equal(fetchRes.body.messages[0].body, 'msg-7');
      assert.equal(fetchRes.body.messages[149].body, 'msg-156');

      const clampedInbox = await b.get('/api/notifications?limit=99999');
      assert.equal(clampedInbox.status, 200);

      const delRes = await a.del(`/api/notifications/threads/${threadId}`);
      assert.equal(delRes.status, 200);
    });

    it('rejects future PATCH /periods/:id and PUT /daily, defaults remindSameDay=true, supports query DELETE, and hydrates settled dateRequestStatus', async () => {
      assert.equal(rotatedPresetRatioKey('16:9'), '9:16');
      assert.equal(rotatedPresetRatioKey('9:16'), '16:9');
      assert.equal(rotatedPresetRatioKey('1:1'), '1:1');
      assert.equal(rotatedPresetRatioKey('orig'), 'orig');
      assert.ok(Math.abs(resolveAspectAfterRotate('9:16', 90, { width: 1600, height: 900 }) - 9 / 16) < 0.001);
      assert.ok(Math.abs(resolveAspectAfterRotate('orig', 90, { width: 1600, height: 900 }) - 900 / 1600) < 0.001);

      const nowMs = Date.parse('2027-01-02T12:00:00Z');
      assert.equal(isExpiredCompletedUpcoming({ status: 'completed', updatedAt: '2027-01-01T12:00:00Z' }, nowMs), true);
      assert.equal(isExpiredCompletedUpcoming({ status: 'completed', updatedAt: '2027-01-01T12:00:01Z' }, nowMs), false);
      assert.equal(isExpiredCompletedUpcoming({ status: 'confirmed', updatedAt: '2026-12-01T00:00:00Z' }, nowMs), false);

      // Verify cycle future guards + upcoming defaults + query DELETE + settled date_request using paired couple (a=female, b=male)
      const futureDate = '2035-06-15';
      const todayStr = new Date().toISOString().slice(0, 10);

      const pRes = await a.post('/api/data/cycle/periods', { startDate: todayStr });
      assert.equal(pRes.status, 201);
      const pid = pRes.body.period.id;

      const futurePatch = await a.patch(`/api/data/cycle/periods/${pid}`, { endDate: futureDate });
      assert.equal(futurePatch.status, 400);
      assert.equal(futurePatch.body.code, 'future_period_date');

      const futureDaily = await a.put('/api/data/cycle/daily', { date: futureDate, flow: 'light' });
      assert.equal(futureDaily.status, 400);
      assert.equal(futureDaily.body.code, 'future_cycle_log_date');

      const upRes = await a.post('/api/dates/upcoming', { title: 'Default reminder test', plannedDate: futureDate });
      assert.equal(upRes.status, 201);
      const created = upRes.body.bundle.upcoming.find((u: any) => u.title === 'Default reminder test');
      assert.equal(created?.remindSameDay, true);

      const delSnooze = await a.del(
        `/api/data/care-snooze?productId=00000000-0000-4000-8000-000000000001&slot=day&fromDate=${todayStr}`
      );
      assert.equal(delSnooze.status, 200);

      const delSub = await a.del('/api/push/subscriptions?endpoint=https%3A%2F%2Fexample.com%2Fpush%2F1');
      assert.equal(delSub.status, 200);

      const ideaRes = await a.post('/api/dates/ideas', { title: 'Sunset Walk' });
      assert.equal(ideaRes.status, 201);
      const ideaId = ideaRes.body.bundle.ideas[0].id;
      const reqRes = await a.post(`/api/dates/ideas/${ideaId}/request`, { proposedDate: futureDate });
      assert.equal(reqRes.status, 201);
      const reqId = reqRes.body.bundle.requests[0].id;

      const inboxBefore = await b.get('/api/notifications');
      assert.equal(inboxBefore.status, 200);
      const drNotifBefore = inboxBefore.body.notifications.find((n: any) => n.type === 'date_request' && n.payload?.requestId === reqId);
      assert.equal(drNotifBefore?.dateRequestStatus, 'pending');
      assert.equal(drNotifBefore?.dateRequestAwaitingMe, true);

      const acceptRes = await b.post(`/api/dates/requests/${reqId}/respond`, { action: 'accept' });
      assert.equal(acceptRes.status, 200);

      const inboxAfter = await b.get('/api/notifications');
      assert.equal(inboxAfter.status, 200);
      const drNotifAfter = inboxAfter.body.notifications.find((n: any) => n.type === 'date_request' && n.payload?.requestId === reqId);
      assert.equal(drNotifAfter?.dateRequestStatus, 'accepted');
    });
  });
});
