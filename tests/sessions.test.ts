// Staying signed in: restarts, deployments, retries, lost replies, theft and failures.
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'net';
import jwt from 'jsonwebtoken';
import { Client, PASSWORD, signUp, startServer } from './helpers.ts';

const { default: app } = await import('../server/app.js');
const { setTestDatabase } = await import('../server/db.js');

let srv: Awaited<ReturnType<typeof startServer>>;
before(async () => {
  srv = await startServer();
});
after(async () => srv.close());
beforeEach(async () => {
  await srv.pg.query('DELETE FROM rate_limits');
});

let n = 0;
const user = () => signUp(srv.base, `sess${++n}@example.com`, 'Sess', 'female');
const refresh = (c: Client, cookie = c.refreshCookie) => c.call('POST', '/api/auth/refresh', {}, { auth: false, cookie });
const cleared = (cookie: string | null) => cookie === 'duosync_rt=';
const sessionOf = (cookie: string) => cookie.split('=')[1].split('.')[0];
/** Moves a rotation into the past, beyond the retry grace period. */
const age = async (seconds = 60) => {
  await srv.pg.query(`UPDATE sessions SET revoked_at = revoked_at - interval '${seconds} seconds' WHERE revoked_at IS NOT NULL`);
  await srv.pg.query(`UPDATE sessions SET created_at = created_at - interval '${seconds} seconds'`);
};

describe('staying signed in', () => {
  it('survives a server restart and a new deployment with the same secret', async () => {
    const c = await user();
    const second = app.listen(0); // a fresh server process in front of the same database
    const elsewhere = new Client(`http://127.0.0.1:${(second.address() as AddressInfo).port}`);
    elsewhere.accessToken = c.accessToken;
    assert.equal((await elsewhere.get('/api/auth/me')).status, 200, 'access token still valid');
    const r = await refresh(elsewhere, c.refreshCookie);
    assert.equal(r.status, 200, 'refresh token still valid');
    second.close();
    // nothing about the app version is part of a session
    assert.equal(Object.keys(jwt.decode(r.body.accessToken) as object).sort().join(), 'exp,iat,iss,sid,sub');
  });

  it('even a changed signing secret only costs one silent refresh', async () => {
    const c = await user();
    const original = process.env.JWT_SECRET;
    process.env.JWT_SECRET = 'a-different-secret-a-different-secret-0000';
    try {
      const me = await c.get('/api/auth/me');
      assert.equal(me.status, 401);
      assert.equal(me.body.code, 'token_expired');
      assert.equal((await refresh(c)).status, 200, 'sessions live in the database, not in the secret');
    } finally {
      process.env.JWT_SECRET = original;
    }
  });

  it('renews an expired access token from the refresh token', async () => {
    const c = await user();
    const claims = jwt.decode(c.accessToken!) as { sid: string; sub: string };
    c.accessToken = jwt.sign({ sid: claims.sid, exp: Math.floor(Date.now() / 1000) - 60 }, process.env.JWT_SECRET!, { subject: claims.sub, issuer: 'duosync' });
    assert.equal((await c.get('/api/auth/me')).body.code, 'token_expired');
    const r = await refresh(c);
    assert.equal(r.status, 200);
    c.adopt(r);
    assert.equal((await c.get('/api/auth/me')).status, 200);
  });

  it('lets one of two simultaneous refreshes win and never clears the winner’s cookie', async () => {
    const c = await user();
    const [x, y] = await Promise.all([refresh(c), refresh(c)]);
    const [won, lost] = x.status === 200 ? [x, y] : [y, x];
    assert.equal(won.status, 200);
    assert.equal(lost.status, 409);
    assert.equal(lost.body.code, 'refresh_retry');
    assert.equal(lost.cookie, null, 'the loser sends no cookie header at all');
    assert.equal((await refresh(c, won.cookie)).status, 200);
  });

  it('recovers when the reply carrying the new token was lost', async () => {
    const c = await user();
    const lostReply = await refresh(c); // the app never receives this
    assert.equal(lostReply.status, 200);
    assert.equal((await refresh(c)).status, 409, 'an immediate retry waits');
    await age();
    const retry = await refresh(c);
    assert.equal(retry.status, 200, JSON.stringify(retry.body));
    assert.equal((await refresh(c, retry.cookie)).status, 200);
  });

  it('can lose several replies in a row', async () => {
    const c = await user();
    for (let i = 0; i < 3; i++) {
      assert.equal((await refresh(c)).status, 200, `attempt ${i}`);
      await age();
    }
  });

  it('treats a used token as theft once its replacement has been used', async () => {
    const c = await user();
    const first = c.refreshCookie!;
    const second = (await refresh(c)).cookie!;
    const third = (await refresh(c, second)).cookie!;
    await age();
    const replay = await refresh(c, first);
    assert.equal(replay.status, 401);
    assert.ok(cleared(replay.cookie));
    assert.equal((await refresh(c, third)).status, 401, 'the whole family is ended');
  });

  it('ends the family if a token that was set aside comes back', async () => {
    const c = await user();
    const first = c.refreshCookie!;
    const setAside = (await refresh(c)).cookie!;
    await age();
    const current = (await refresh(c, first)).cookie!; // recovery replaces `setAside`
    assert.equal((await refresh(c, setAside)).status, 401);
    assert.equal((await refresh(c, current)).status, 401);
  });

  it('does not recover after the recovery window', async () => {
    const c = await user();
    await refresh(c);
    await age(25 * 3600);
    const late = await refresh(c);
    assert.equal(late.status, 401);
    assert.ok(cleared(late.cookie));
  });

  it('signs out for revoked, logged-out and expired sessions', async () => {
    const revoked = await user();
    await srv.pg.query(`UPDATE sessions SET revoked_at = now(), revoked_reason = 'logout_all' WHERE id = '${sessionOf(revoked.refreshCookie!)}'`);
    const a = await refresh(revoked);
    assert.deepEqual([a.status, cleared(a.cookie)], [401, true]);
    assert.equal((await revoked.get('/api/auth/me')).body.code, 'session_revoked');

    const leaver = await user();
    const kept = leaver.refreshCookie!;
    assert.equal((await leaver.call('POST', '/api/auth/logout', {})).status, 200);
    assert.equal((await refresh(leaver, kept)).status, 401);

    const old = await user();
    await srv.pg.query(`UPDATE sessions SET expires_at = now() - interval '1 second' WHERE id = '${sessionOf(old.refreshCookie!)}'`);
    const c = await refresh(old);
    assert.deepEqual([c.status, cleared(c.cookie)], [401, true]);
  });

  it('keeps the other devices when one signs out', async () => {
    const phone = await user();
    const laptop = new Client(srv.base);
    laptop.adopt(await laptop.post('/api/auth/login', { email: `sess${n}@example.com`, password: PASSWORD }));
    await phone.call('POST', '/api/auth/logout', {});
    assert.equal((await refresh(laptop)).status, 200);
  });

  /** Wraps the database so that chosen statements fail, as during an outage. */
  async function withFailure<T>(fails: (text: string) => boolean, run: () => Promise<T>): Promise<T> {
    const guard = (q: { query(t: string, p?: unknown[]): Promise<any> }) => ({
      query: (t: string, p?: unknown[]) => (fails(t) ? Promise.reject(new Error('database unavailable')) : q.query(t, p)),
    });
    setTestDatabase({ ...guard(srv.pg as any), transaction: (fn: any) => (srv.pg as any).transaction((t: any) => fn(guard(t))) } as any);
    const log = console.error;
    console.error = () => {};
    try {
      return await run();
    } finally {
      console.error = log;
      setTestDatabase(srv.pg as any);
    }
  }

  it('keeps the cookie when the database fails during rotation, and rotates nothing', async () => {
    const c = await user();
    for (const failing of [/FROM sessions WHERE id/, /INSERT INTO sessions/, /SET replaced_by/]) {
      const r = await withFailure((t) => failing.test(t), () => refresh(c));
      assert.equal(r.status, 500, String(failing));
      assert.equal(r.cookie, null, 'no cookie header');
    }
    assert.equal((await refresh(c)).status, 200, 'the same token still works');
  });

  it('hands over the new cookie even if loading the profile then fails', async () => {
    const c = await user();
    const r = await withFailure((t) => /FROM user_profiles/.test(t), () => refresh(c));
    assert.equal(r.status, 500);
    assert.ok(r.cookie && !cleared(r.cookie) && r.cookie !== c.refreshCookie);
    assert.equal((await refresh(c, r.cookie)).status, 200);
  });

  it('answers 500, not signed-out, when the session check itself fails', async () => {
    const c = await user();
    const r = await withFailure((t) => /FROM sessions s JOIN users/.test(t), () => c.get('/api/auth/me'));
    assert.equal(r.status, 500);
  });

  it('lists active devices and lets a user revoke another device session without signing out self', async () => {
    const phone = await user();
    const email = `sess${n}@example.com`;
    const laptop = new Client(srv.base);
    laptop.adopt(await laptop.post('/api/auth/login', { email, password: PASSWORD }));

    const list = await phone.get('/api/auth/sessions');
    assert.equal(list.status, 200);
    assert.equal(list.body.sessions.length, 2);
    const current = list.body.sessions.find((s: any) => s.isCurrent);
    const other = list.body.sessions.find((s: any) => !s.isCurrent);
    assert.ok(current && other);

    const selfRevoke = await phone.del(`/api/auth/sessions/${current.id}`);
    assert.equal(selfRevoke.status, 400);

    const rev = await phone.del(`/api/auth/sessions/${other.id}`);
    assert.equal(rev.status, 200);
    assert.equal((await refresh(laptop)).status, 401);
    assert.equal((await phone.get('/api/auth/me')).status, 200);
  });
});
