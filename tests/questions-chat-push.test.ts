import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import webpush from 'web-push';
import { pairedCouple, startServer } from './helpers.ts';

const { setTestPushTransport } = await import('../server/pushDelivery.js');
const { sendDueQuestionExpiryReminders } = await import('../server/questions.js');

const vapid = webpush.generateVAPIDKeys();
const TEST_KEYS = {
  p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
  auth: 'tBHItJI5svbpez7KI4CCXg',
};

describe('Questions Chat Handoff, Push Preferences, Privacy & Expiry', () => {
  let srv: Awaited<ReturnType<typeof startServer>>;
  const capturedPushes: Array<{ endpoint: string; payload: any }> = [];

  before(async () => {
    process.env.VAPID_PUBLIC_KEY = vapid.publicKey;
    process.env.VAPID_PRIVATE_KEY = vapid.privateKey;
    process.env.VAPID_SUBJECT = 'mailto:test@duosync.app';
    srv = await startServer();

    setTestPushTransport(async (target, payloadRaw) => {
      capturedPushes.push({ endpoint: target.endpoint, payload: JSON.parse(payloadRaw) });
    });
  });

  after(async () => {
    setTestPushTransport(null);
    await srv.close();
  });

  it('sends privacy-safe notifications on partial/complete, creates exactly one Chat thread, and honours questionPushAlerts toggle', async () => {
    const { a, b } = await pairedCouple(
      srv.base,
      { email: 'qpush-a@example.com', name: 'Kavy', gender: 'male' },
      { email: 'qpush-b@example.com', name: 'Sneha', gender: 'female' }
    );

    // Subscribe both partners to simulated Web Push
    const subA = await a.post('/api/push/subscriptions', {
      endpoint: 'https://fcm.googleapis.com/fcm/send/kavy-test',
      keys: TEST_KEYS,
      device: 'Kavy Phone',
    });
    assert.equal(subA.status, 201);
    const subB = await b.post('/api/push/subscriptions', {
      endpoint: 'https://fcm.googleapis.com/fcm/send/sneha-test',
      keys: TEST_KEYS,
      device: 'Sneha Phone',
    });
    assert.equal(subB.status, 201);

    const ex = await a.get('/api/questions/explore?collection=love-romance&questionType=text');
    const qId = ex.body.questions[0].id;
    const st = await a.post('/api/questions/explore/start', { questionId: qId });
    const sid = st.body.session.id;

    // 1. Kavy answers first -> Sneha receives privacy-safe push + notification
    const secretText = 'SUPER_SECRET_FIRST_ANSWER_123';
    capturedPushes.length = 0;
    const r1 = await a.post(`/api/questions/sessions/${sid}/answer`, { answerText: secretText });
    assert.equal(r1.status, 200);

    const snehaPush = capturedPushes.find((p) => p.endpoint === 'https://fcm.googleapis.com/fcm/send/sneha-test');
    assert.ok(snehaPush, 'Sneha must receive push alert');
    assert.match(snehaPush.payload.title, /Kavy just answered a question/);
    assert.equal(snehaPush.payload.url, `/?open=questions&session=${sid}`);
    assert.equal(JSON.stringify(snehaPush.payload).includes(secretText), false, 'Push payload must NOT spoil answer');

    const bInbox = await b.get('/api/notifications');
    const notif1 = bInbox.body.notifications.find((n: any) => n.type === 'question_answered' && n.payload?.sessionId === sid);
    assert.ok(notif1, 'Sneha inbox must receive question_answered notification');
    assert.equal(JSON.stringify(notif1).includes(secretText), false, 'Notification payload must NOT leak answer text');

    // 2. Sneha answers -> session completes, Kavy receives push + 1 Chat thread created with both seeded answers
    capturedPushes.length = 0;
    const r2 = await b.post(`/api/questions/sessions/${sid}/answer`, { answerText: 'Sneha’s heartfelt reply ❤️' });
    assert.equal(r2.status, 200);
    assert.equal(r2.body.session.status, 'completed');
    const threadId = r2.body.session.chatThreadId;
    assert.ok(threadId);

    const kavyPush = capturedPushes.find((p) => p.endpoint === 'https://fcm.googleapis.com/fcm/send/kavy-test');
    assert.ok(kavyPush);
    assert.match(kavyPush.payload.title, /Sneha just answered your question/);
    assert.equal(kavyPush.payload.url, `/?open=notifications&thread=${threadId}`);

    // Verify Chat thread has both seeded messages cleanly & no duplicate threads
    const threadsRes = await a.get('/api/notifications/threads');
    const qThreads = threadsRes.body.threads.filter((t: any) => t.topicType === 'question_session' && t.contextRef === sid);
    assert.equal(qThreads.length, 1);

    const threadDetail = await a.get(`/api/notifications/threads/${threadId}`);
    assert.equal(threadDetail.status, 200);
    assert.equal(threadDetail.body.messages.length, 2);
    assert.equal(threadDetail.body.messages[0].body, secretText);
    assert.equal(threadDetail.body.messages[1].body, 'Sneha’s heartfelt reply ❤️');

    // 3. Disabling questionPushAlerts suppresses Questions push cleanly
    const prefUpdate = await b.put('/api/push/preferences', { questionPushAlerts: false });
    assert.equal(prefUpdate.status, 200);
    assert.equal(prefUpdate.body.categoryPreferences.questionPushAlerts, false);

    const ex2 = await a.get('/api/questions/explore?collection=deep-talks&questionType=text');
    const st2 = await a.post('/api/questions/explore/start', { questionId: ex2.body.questions[0].id });
    capturedPushes.length = 0;
    await a.post(`/api/questions/sessions/${st2.body.session.id}/answer`, { answerText: 'Checking push toggle' });
    assert.equal(capturedPushes.some((p) => p.endpoint === 'https://fcm.googleapis.com/fcm/send/sneha-test'), false);

    // 4. Cron expiry reminder & 7-day expiry recycling sweep
    await srv.pg.query(
      `UPDATE couple_question_sessions SET expires_at = now() + interval '4 hours' WHERE id = $1`,
      [st2.body.session.id]
    );
    const sweep1 = await sendDueQuestionExpiryReminders(new Date());
    assert.equal(sweep1.reminded, 1);

    await srv.pg.query(
      `UPDATE couple_question_sessions SET expires_at = now() - interval '1 hour' WHERE id = $1`,
      [st2.body.session.id]
    );
    const sweep2 = await sendDueQuestionExpiryReminders(new Date());
    assert.equal(sweep2.expired, 1);
    const expiredSess = await a.get(`/api/questions/sessions/${st2.body.session.id}`);
    assert.equal(expiredSess.body.session.status, 'expired');
  });

  it('service worker safePath permits /?open=questions&session=<uuid> deep links', async () => {
    const handlers: Record<string, (e: any) => void> = {};
    const opened: string[] = [];
    const self = {
      location: { origin: 'https://duosync.test' },
      addEventListener: (t: string, fn: (e: any) => void) => (handlers[t] = fn),
      registration: { showNotification: async () => {} },
      clients: {
        matchAll: async () => [],
        openWindow: async (u: string) => void opened.push(u),
        claim: () => {},
      },
      skipWaiting: () => {},
    };
    vm.runInNewContext(fs.readFileSync(path.resolve(import.meta.dirname, '../public/sw.js'), 'utf8'), {
      self,
      caches: { keys: async () => [], delete: async () => true, open: async () => ({ put: async () => {} }), match: async () => undefined },
      URL,
      fetch: async () => ({ ok: true }),
      Response: class {},
    });

    const sampleUrl = '/?open=questions&session=11111111-2222-4333-8444-555555555555';
    await new Promise<void>((resolve) => {
      handlers.notificationclick({
        notification: { close: () => {}, data: { url: sampleUrl } },
        waitUntil: (p: Promise<unknown>) => p.then(() => resolve()),
      });
    });
    assert.equal(opened[0], sampleUrl);
  });
});
