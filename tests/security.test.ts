import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Client, PASSWORD, lastTokenFor, memoryOutbox, signUp, startServer } from './helpers.ts';

let srv: Awaited<ReturnType<typeof startServer>>;
before(async () => {
  srv = await startServer();
});
after(async () => srv.close());

const resetLimits = () => srv.pg.query('DELETE FROM rate_limits');

describe('email verification', () => {
  it('unverified accounts cannot sign in or reach private endpoints', async () => {
    const c = new Client(srv.base);
    const reg = await c.post('/api/auth/register', { email: 'unv@example.com', password: PASSWORD });
    assert.equal(reg.status, 202);
    assert.equal(reg.body.emailSent, true);
    assert.equal(reg.body.accessToken, undefined, 'registration never issues a session');
    const login = await c.post('/api/auth/login', { email: 'unv@example.com', password: PASSWORD });
    assert.equal(login.status, 403);
    assert.equal(login.body.code, 'email_not_verified');
    assert.equal((await c.get('/api/sync/all')).status, 401);
  });

  it('a session whose user is not verified is still refused by the middleware', async () => {
    const c = await signUp(srv.base, 'late.unverify@example.com', 'L', 'male');
    await srv.pg.query("UPDATE users SET email_verified_at = NULL WHERE email = 'late.unverify@example.com'");
    const r = await c.get('/api/sync/all');
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'email_not_verified');
  });

  it('verification tokens are single-use', async () => {
    await resetLimits();
    const c = new Client(srv.base);
    await c.post('/api/auth/register', { email: 'once@example.com', password: PASSWORD });
    const token = lastTokenFor('once@example.com', 'verify');
    assert.equal((await c.post('/api/auth/verify-email', { token })).status, 200);
    const again = await c.post('/api/auth/verify-email', { token });
    assert.equal(again.status, 400);
    assert.equal(again.body.code, 'token_invalid');
  });

  it('expired tokens are rejected', async () => {
    await resetLimits();
    const c = new Client(srv.base);
    await c.post('/api/auth/register', { email: 'expired@example.com', password: PASSWORD });
    const token = lastTokenFor('expired@example.com', 'verify');
    await srv.pg.query("UPDATE email_tokens SET expires_at = now() - interval '1 second'");
    assert.equal((await c.post('/api/auth/verify-email', { token })).status, 400);
    const login = await c.post('/api/auth/login', { email: 'expired@example.com', password: PASSWORD });
    assert.equal(login.status, 403);
  });

  it('tokens are stored hashed and garbage tokens are rejected', async () => {
    const token = lastTokenFor('expired@example.com', 'verify');
    const rows = (await srv.pg.query('SELECT token_hash FROM email_tokens')).rows as any[];
    assert.ok(rows.every((r) => r.token_hash !== token));
    assert.equal((await new Client(srv.base).post('/api/auth/verify-email', { token: 'x'.repeat(40) })).status, 400);
  });

  it('resend is rate-limited by a cooldown and does not reveal whether the account exists', async () => {
    await resetLimits();
    const c = new Client(srv.base);
    await c.post('/api/auth/register', { email: 'cool@example.com', password: PASSWORD });
    const before = memoryOutbox.filter((m) => m.to === 'cool@example.com').length;
    const r = await c.post('/api/auth/resend-verification', { email: 'cool@example.com' });
    assert.equal(r.status, 200);
    assert.equal(r.body.emailSent, false, 'second email inside the cooldown window is not sent');
    assert.equal(memoryOutbox.filter((m) => m.to === 'cool@example.com').length, before);
    await srv.pg.query("UPDATE email_tokens SET created_at = now() - interval '2 minutes'");
    const r2 = await c.post('/api/auth/resend-verification', { email: 'cool@example.com' });
    assert.equal(r2.body.emailSent, true);
    // old link is replaced by the new one
    const unknown = await c.post('/api/auth/resend-verification', { email: 'nobody@example.com' });
    assert.equal(unknown.status, 200);
    assert.equal(unknown.body.ok, true);
  });
});

describe('verification switch', () => {
  it('without an email provider (or with EMAIL_VERIFICATION=off) new accounts sign in immediately', async () => {
    const saved = process.env.DUOSYNC_EMAIL;
    delete process.env.DUOSYNC_EMAIL; // no provider configured
    try {
      await resetLimits();
      const c = new Client(srv.base);
      const reg = await c.post('/api/auth/register', { email: 'noprovider@example.com', password: PASSWORD });
      assert.equal(reg.body.needsVerification, false);
      assert.equal((await c.post('/api/auth/login', { email: 'noprovider@example.com', password: PASSWORD })).status, 200);
      process.env.EMAIL_VERIFICATION = 'on';
      const forced = await c.post('/api/auth/register', { email: 'forcedon@example.com', password: PASSWORD });
      assert.equal(forced.body.needsVerification, true, 'EMAIL_VERIFICATION=on forces it even without a provider');
    } finally {
      process.env.DUOSYNC_EMAIL = saved;
      delete process.env.EMAIL_VERIFICATION;
    }
  });

  it('EMAIL_VERIFICATION=off lets a new account sign in immediately; with a provider it stays on', async () => {
    await resetLimits();
    process.env.EMAIL_VERIFICATION = 'off';
    try {
      const c = new Client(srv.base);
      const reg = await c.post('/api/auth/register', { email: 'noverify@example.com', password: PASSWORD });
      assert.equal(reg.status, 202);
      assert.equal(reg.body.needsVerification, false);
      assert.equal(reg.body.emailSent, false);
      assert.equal(memoryOutbox.some((m) => m.to === 'noverify@example.com'), false, 'no email is sent');
      assert.equal((await c.post('/api/auth/login', { email: 'noverify@example.com', password: PASSWORD })).status, 200);
    } finally {
      delete process.env.EMAIL_VERIFICATION;
    }
    const d = new Client(srv.base);
    const reg2 = await d.post('/api/auth/register', { email: 'verifyon@example.com', password: PASSWORD });
    assert.equal(reg2.body.needsVerification, true);
    assert.equal((await d.post('/api/auth/login', { email: 'verifyon@example.com', password: PASSWORD })).status, 403);
  });
});

describe('passwords & login', () => {
  it('rejects short, repetitive and email-derived passwords', async () => {
    await resetLimits();
    const c = new Client(srv.base);
    for (const password of ['short', '12345678901', 'aaaaaaaaaaaaaaaa', 'jordansmith-pass']) {
      const r = await c.post('/api/auth/register', { email: 'jordansmith@example.com', password });
      assert.equal(r.status, 400, password);
      assert.equal(r.body.code, 'weak_password');
    }
  });

  it('wrong password and unknown account give the same answer', async () => {
    await resetLimits();
    await signUp(srv.base, 'real@example.com', 'Real', 'male');
    const c = new Client(srv.base);
    const wrong = await c.post('/api/auth/login', { email: 'real@example.com', password: 'not the password!!' });
    const unknown = await c.post('/api/auth/login', { email: 'ghost@example.com', password: 'not the password!!' });
    assert.equal(wrong.status, 401);
    assert.equal(unknown.status, 401);
    assert.equal(wrong.body.error, unknown.body.error);
  });

  it('stored hashes are salted scrypt, never the password', async () => {
    const rows = (await srv.pg.query("SELECT password_hash FROM users WHERE email = 'real@example.com'")).rows as any[];
    assert.match(rows[0].password_hash, /^scrypt\$/);
    assert.ok(!rows[0].password_hash.includes(PASSWORD));
  });

  it('repeated failures are throttled', async () => {
    await resetLimits();
    const c = new Client(srv.base);
    let last = 0;
    for (let i = 0; i < 10; i++) last = (await c.post('/api/auth/login', { email: 'real@example.com', password: 'wrong wrong wrong' })).status;
    assert.equal(last, 429);
  });
});

describe('sessions', () => {
  it('refresh cookie is HttpOnly + SameSite=Strict and no token is needed in localStorage', async () => {
    await resetLimits();
    const raw = await fetch(srv.base + '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'real@example.com', password: PASSWORD }),
    });
    const set = raw.headers.getSetCookie().find((c) => c.startsWith('duosync_rt='))!;
    assert.match(set, /HttpOnly/);
    assert.match(set, /SameSite=Strict/);
  });

  it('forged, tampered and unsigned tokens are rejected', async () => {
    const c = await signUp(srv.base, 'tamper@example.com', 'T', 'male');
    const good = c.accessToken!;
    const [h, p, s] = good.split('.');
    const forged = new Client(srv.base);
    forged.accessToken = `${h}.${p}.${s.slice(0, -2)}aa`;
    assert.equal((await forged.get('/api/sync/all')).status, 401);
    const none = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    forged.accessToken = `${none}.${p}.`;
    assert.equal((await forged.get('/api/sync/all')).status, 401);
    forged.accessToken = 'garbage';
    assert.equal((await forged.get('/api/sync/all')).status, 401);
  });

  it('refresh rotates the token; replaying the old one revokes the whole family', async () => {
    await resetLimits();
    const c = await signUp(srv.base, 'rotate@example.com', 'R', 'female');
    const oldCookie = c.refreshCookie!;
    const r1 = await c.call('POST', '/api/auth/refresh', {}, { auth: false });
    assert.equal(r1.status, 200);
    assert.ok(r1.cookie && r1.cookie !== oldCookie, 'a new refresh token is issued');
    assert.ok(r1.body.accessToken);
    c.adopt(r1);
    assert.equal((await c.get('/api/sync/poll')).status, 200);

    // Outside the double-tab grace window the rotated token must not work again.
    // The new token is used, so the old one can no longer be explained by a lost reply.
    const used = await c.call('POST', '/api/auth/refresh', {}, { auth: false, cookie: r1.cookie });
    assert.equal(used.status, 200);
    await srv.pg.query("UPDATE sessions SET revoked_at = now() - interval '1 minute' WHERE revoked_reason = 'rotated'");
    await srv.pg.query("UPDATE sessions SET created_at = created_at - interval '1 minute'");
    const replay = await c.call('POST', '/api/auth/refresh', {}, { auth: false, cookie: oldCookie });
    assert.equal(replay.status, 401);
    const afterReplay = await c.call('POST', '/api/auth/refresh', {}, { auth: false, cookie: r1.cookie });
    assert.equal(afterReplay.status, 401, 'the legitimate descendant is revoked too (token theft assumed)');
    assert.equal((await c.get('/api/sync/poll')).status, 401);
  });

  it('refresh requires the client header and a cookie', async () => {
    const c = new Client(srv.base);
    assert.equal((await c.call('POST', '/api/auth/refresh', {}, { auth: false, cookie: null })).status, 401);
    const raw = await fetch(srv.base + '/api/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(raw.status, 400);
  });

  it('logout invalidates the access token and the refresh token immediately', async () => {
    await resetLimits();
    const c = await signUp(srv.base, 'bye@example.com', 'B', 'male');
    const cookie = c.refreshCookie!;
    assert.equal((await c.get('/api/sync/poll')).status, 200);
    assert.equal((await c.post('/api/auth/logout')).status, 200);
    assert.equal((await c.get('/api/sync/poll')).status, 401);
    assert.equal((await c.call('POST', '/api/auth/refresh', {}, { auth: false, cookie })).status, 401);
  });

  it('logout-all signs out every device', async () => {
    await resetLimits();
    const phone = await signUp(srv.base, 'multi@example.com', 'M', 'female');
    const laptop = new Client(srv.base);
    laptop.adopt(await laptop.post('/api/auth/login', { email: 'multi@example.com', password: PASSWORD }));
    assert.equal((await laptop.get('/api/sync/poll')).status, 200);
    assert.equal((await phone.post('/api/auth/logout-all')).status, 200);
    assert.equal((await laptop.get('/api/sync/poll')).status, 401);
    assert.equal((await phone.get('/api/sync/poll')).status, 401);
  });

  it('changing the password signs out other devices but keeps this one', async () => {
    await resetLimits();
    const phone = await signUp(srv.base, 'chg@example.com', 'C', 'male');
    const laptop = new Client(srv.base);
    laptop.adopt(await laptop.post('/api/auth/login', { email: 'chg@example.com', password: PASSWORD }));
    const bad = await phone.post('/api/auth/change-password', { currentPassword: 'nope nope nope', newPassword: 'a brand new passphrase' });
    assert.equal(bad.status, 401);
    const ok = await phone.post('/api/auth/change-password', { currentPassword: PASSWORD, newPassword: 'a brand new passphrase' });
    assert.equal(ok.status, 200);
    phone.adopt(ok);
    assert.equal((await phone.get('/api/sync/poll')).status, 200);
    assert.equal((await laptop.get('/api/sync/poll')).status, 401);
    assert.equal((await new Client(srv.base).post('/api/auth/login', { email: 'chg@example.com', password: PASSWORD })).status, 401);
    assert.equal((await new Client(srv.base).post('/api/auth/login', { email: 'chg@example.com', password: 'a brand new passphrase' })).status, 200);
  });
});

describe('password reset', () => {
  it('works once, enforces strength, ends all sessions, and never leaks whether the account exists', async () => {
    await resetLimits();
    const phone = await signUp(srv.base, 'forgot@example.com', 'F', 'female');
    const c = new Client(srv.base);
    const unknown = await c.post('/api/auth/forgot-password', { email: 'who@example.com' });
    const known = await c.post('/api/auth/forgot-password', { email: 'forgot@example.com' });
    assert.equal(unknown.status, 200);
    assert.deepEqual(unknown.body, known.body);
    assert.equal(memoryOutbox.some((m) => m.to === 'who@example.com'), false);

    const token = lastTokenFor('forgot@example.com', 'reset');
    const weak = await c.post('/api/auth/reset-password', { token, password: 'short' });
    assert.equal(weak.status, 400);
    const done = await c.post('/api/auth/reset-password', { token, password: 'a totally new passphrase' });
    assert.equal(done.status, 200);

    assert.equal((await c.post('/api/auth/reset-password', { token, password: 'another new passphrase' })).status, 400, 'single use');
    assert.equal((await phone.get('/api/sync/poll')).status, 401, 'existing sessions are revoked');
    assert.equal((await c.post('/api/auth/login', { email: 'forgot@example.com', password: PASSWORD })).status, 401);
    assert.equal((await c.post('/api/auth/login', { email: 'forgot@example.com', password: 'a totally new passphrase' })).status, 200);
  });

  it('expired reset links are rejected', async () => {
    await resetLimits();
    const c = new Client(srv.base);
    await c.post('/api/auth/forgot-password', { email: 'forgot@example.com' });
    const token = lastTokenFor('forgot@example.com', 'reset');
    await srv.pg.query("UPDATE email_tokens SET expires_at = now() - interval '1 second' WHERE kind = 'reset_password'");
    assert.equal((await c.post('/api/auth/reset-password', { token, password: 'yet another passphrase' })).status, 400);
  });
});

describe('surface area', () => {
  it('there is no HTTP reset endpoint, with or without the old keys', async () => {
    const c = new Client(srv.base);
    for (const headers of [{}, { 'x-admin-key': 'duosync-reset-2026' }]) {
      const res = await fetch(srv.base + '/api/admin/reset', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: '{"adminKey":"duosync-reset-2026"}' });
      assert.equal(res.status, 404);
    }
    assert.equal(c.base.length > 0, true);
  });

  it('private routes all demand authentication', async () => {
    const c = new Client(srv.base);
    const routes: [string, string][] = [
      ['GET', '/api/sync/all'], ['GET', '/api/sync/poll'], ['GET', '/api/notifications'], ['GET', '/api/auth/me'],
      ['PUT', '/api/data/health-log'], ['POST', '/api/data/care-products'], ['POST', '/api/data/outfits'],
      ['POST', '/api/workspace/create'], ['POST', '/api/workspace/join'], ['POST', '/api/media'], ['GET', '/api/media/00000000-0000-0000-0000-000000000000/url'], ['PUT', '/api/media/avatar'],
      ['POST', '/api/notifications/outfit-suggestions'], ['DELETE', '/api/auth/account'],
    ];
    for (const [method, url] of routes) {
      const r = await c.call(method, url, method === 'GET' ? undefined : {}, { auth: false, cookie: null });
      assert.equal(r.status, 401, `${method} ${url}`);
    }
  });

  it('does not send permissive CORS headers', async () => {
    const res = await fetch(srv.base + '/api/auth/login', { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' } });
    assert.equal(res.headers.get('access-control-allow-origin'), null);
  });
});
