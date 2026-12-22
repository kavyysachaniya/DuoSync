import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { matchesColour, resolveColourHex } from '../shared/colour.ts';
import { computeCycleSummary, DEFAULT_CYCLE_SETTINGS, validatePeriodRange } from '../shared/cycle.ts';
import { computeRelationshipMilestones, formatTime12h } from '../shared/dates.ts';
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
  });
});
