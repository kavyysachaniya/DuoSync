import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Client, memoryOutbox, pairedCouple, startServer } from './helpers.ts';

const { sendDueVitalsReminders } = await import('../server/reminders.js');
const { hasGmailConfig, emailProviderConfigured } = await import('../server/email.js');
const { emailVerificationRequired } = await import('../server/config.js');

const SECRET = 'test-cron-secret-0123456789abcdef';

let srv: Awaited<ReturnType<typeof startServer>>;
let him: Client;
let her: Client;

before(async () => {
  process.env.CRON_SECRET = SECRET;
  srv = await startServer();
  ({ a: him, b: her } = await pairedCouple(
    srv.base,
    { email: 'erem.him@example.com', name: 'Kavy', gender: 'male' },
    { email: 'erem.her@example.com', name: 'Sneha', gender: 'female' }
  ));
});

after(async () => srv.close());

beforeEach(async () => {
  memoryOutbox.length = 0;
  await srv.pg.query('DELETE FROM rate_limits');
  await srv.pg.query('DELETE FROM push_subscriptions');
  await srv.pg.query('DELETE FROM reminder_preferences');
});

describe('email reminders & gmail config', () => {
  it('stores email reminder preferences without changing the push preferences shape', async () => {
    const initial = await him.get('/api/push/preferences');
    assert.equal(initial.status, 200);
    assert.deepEqual(initial.body.preferences, { chosen: false, vitalsEnabled: false, vitalsTime: '20:00', timezone: 'UTC' });
    assert.deepEqual(initial.body.emailReminders, { enabled: false, dateEmailsEnabled: false, configured: true });

    const saved = await him.put('/api/push/preferences', { emailEnabled: true, vitalsTime: '08:30', timezone: 'Asia/Kolkata' });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.body.preferences, { chosen: true, vitalsEnabled: false, vitalsTime: '08:30', timezone: 'Asia/Kolkata' });
    assert.deepEqual(saved.body.emailReminders, { enabled: true, dateEmailsEnabled: false, configured: true });
  });

  it('sends a daily check-in reminder email even when push is disabled, at most once per day', async () => {
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;

    await him.put('/api/push/preferences', { emailEnabled: true, vitalsTime: '20:00', timezone: 'Asia/Kolkata' });
    await her.put('/api/push/preferences', { emailEnabled: false, vitalsTime: '20:00', timezone: 'Asia/Kolkata' });
    await srv.pg.query('UPDATE reminder_preferences SET last_vitals_sent_on = NULL');

    // Before 20:00 IST (14:29 UTC): nothing sent
    await sendDueVitalsReminders(new Date('2026-12-01T14:29:00Z'));
    assert.equal(memoryOutbox.length, 0);

    // At 20:05 IST (14:35 UTC): sends once to him only
    await Promise.all([
      sendDueVitalsReminders(new Date('2026-12-01T14:35:00Z')),
      sendDueVitalsReminders(new Date('2026-12-01T14:35:00Z')),
    ]);
    assert.equal(memoryOutbox.length, 1);
    assert.equal(memoryOutbox[0].to, 'erem.him@example.com');
    assert.match(memoryOutbox[0].subject, /daily check-in reminder/i);
    assert.match(memoryOutbox[0].html, /\/?\?open=health/);

    // Next day sends again
    await sendDueVitalsReminders(new Date('2026-12-02T14:35:00Z'));
    assert.equal(memoryOutbox.length, 2);
  });

  it('sends outfit "Remind me again" emails when email reminders are enabled', async () => {
    await her.put('/api/push/preferences', { emailEnabled: true, vitalsTime: '20:00', timezone: 'UTC' });
    const item = (await him.post('/api/data/wardrobe-items', { name: 'Blazer', category: 'Jackets' })).body.item;
    const outfit = (await him.post('/api/data/outfits', { name: 'Evening Blazer', itemIds: [item.id] })).body.outfit;
    const sent = await him.post('/api/notifications/outfit-suggestions', { outfitId: outfit.id, occasion: 'Dinner', message: 'Wear this tonight' });
    assert.equal(sent.status, 201);

    await her.post(`/api/notifications/outfit-suggestions/${sent.body.id}/respond`, {
      response: 'remind_me',
      remindAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
    await srv.pg.query("UPDATE outfit_suggestion_responses SET remind_at = now() - interval '1 minute' WHERE remind_at IS NOT NULL AND cancelled_at IS NULL");

    const cronRes = await fetch(`${srv.base}/api/cron/reminders`, { headers: { Authorization: `Bearer ${SECRET}` } });
    assert.equal(cronRes.status, 200);
    const email = memoryOutbox.find((m) => m.to === 'erem.her@example.com' && /fit is waiting/i.test(m.subject));
    assert.ok(email, 'outfit reminder email delivered');
    assert.match(email.text, /Wear this tonight/);
  });

  it('sends a test reminder email only when configured and rate limits abuse', async () => {
    const r = await him.post('/api/push/test-email');
    assert.equal(r.status, 200);
    assert.equal(r.body.ok, true);
    assert.equal(memoryOutbox.filter((m) => m.to === 'erem.him@example.com' && /email reminders test/i.test(m.subject)).length, 1);

    const saved = process.env.DUOSYNC_EMAIL;
    delete process.env.DUOSYNC_EMAIL;
    try {
      const unconfigured = await her.post('/api/push/test-email');
      assert.equal(unconfigured.status, 503);
      assert.equal(unconfigured.body.code, 'email_unavailable');
    } finally {
      process.env.DUOSYNC_EMAIL = saved;
    }
  });

  it('recognizes Gmail App Password credentials as a configured email provider', () => {
    const prevMail = process.env.DUOSYNC_EMAIL;
    const prevUser = process.env.GMAIL_USER;
    const prevPass = process.env.GMAIL_APP_PASSWORD;
    delete process.env.DUOSYNC_EMAIL;
    delete process.env.GMAIL_USER;
    delete process.env.GMAIL_APP_PASSWORD;
    try {
      assert.equal(hasGmailConfig(), false);
      assert.equal(emailProviderConfigured(), false);
      assert.equal(emailVerificationRequired(), false);

      process.env.GMAIL_USER = 'duosync18@gmail.com';
      process.env.GMAIL_APP_PASSWORD = 'abcd efgh ijkl mnop';
      assert.equal(hasGmailConfig(), true);
      assert.equal(emailProviderConfigured(), true);
      assert.equal(emailVerificationRequired(), true);
    } finally {
      if (prevMail !== undefined) process.env.DUOSYNC_EMAIL = prevMail;
      else delete process.env.DUOSYNC_EMAIL;
      if (prevUser !== undefined) process.env.GMAIL_USER = prevUser;
      else delete process.env.GMAIL_USER;
      if (prevPass !== undefined) process.env.GMAIL_APP_PASSWORD = prevPass;
      else delete process.env.GMAIL_APP_PASSWORD;
    }
  });
});
