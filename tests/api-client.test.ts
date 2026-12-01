// The browser's side of staying signed in, against a scripted server.
import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { api, onSessionEnded, refreshTiming, resetAuthState, ApiError } from '../src/services/apiClient.ts';

type Step = { status: number; body?: unknown } | 'offline';
let script: Record<string, Step[]> = {};
let calls: string[] = [];
let ended = 0;
onSessionEnded(() => ended++);

const realFetch = globalThis.fetch;
const fake = (async (url: string) => {
  calls.push(url);
  const step = script[url]?.length > 1 ? script[url].shift()! : script[url]?.[0];
  if (!step || step === 'offline') throw new TypeError('fetch failed');
  return new Response(JSON.stringify(step.body ?? {}), { status: step.status });
}) as typeof fetch;

const REFRESH = '/api/auth/refresh';
const ME = '/api/auth/me';
const good = { status: 200, body: { accessToken: 'new', me: { user: { id: 'u1' } } } };
const gone = { status: 401, body: { code: 'refresh_invalid', error: 'Session expired.' } };

describe('api client session handling', () => {
  beforeEach(() => {
    globalThis.fetch = fake;
    script = {};
    calls = [];
    ended = 0;
    resetAuthState();
    refreshTiming.busy = [1, 1, 1];
    refreshTiming.offline = [1, 1];
  });
  const refreshes = () => calls.filter((c) => c === REFRESH).length;

  it('restores a session, reports signed out, and reports unreachable separately', async () => {
    script[REFRESH] = [good];
    assert.deepEqual(await api.auth.restore(), { status: 'signed_in', me: { user: { id: 'u1' } } });
    resetAuthState();
    script[REFRESH] = [gone];
    assert.deepEqual(await api.auth.restore(), { status: 'signed_out' });
    for (const failure of ['offline', { status: 500 }, { status: 503 }, { status: 429 }] as Step[]) {
      resetAuthState();
      script[REFRESH] = [failure];
      assert.deepEqual(await api.auth.restore(), { status: 'unavailable' }, JSON.stringify(failure));
    }
    assert.equal(ended, 0);
  });

  it('retries a busy or briefly failing server', async () => {
    script[REFRESH] = [{ status: 409, body: { code: 'refresh_retry' } }, { status: 502 }, good];
    assert.equal((await api.auth.restore()).status, 'signed_in');
    assert.equal(refreshes(), 3);
  });

  for (const [name, failure] of [['the network drops', 'offline'], ['the server errors', { status: 500 }]] as [string, Step][]) {
    it(`does not sign out when ${name} while renewing`, async () => {
      script[ME] = [{ status: 401, body: { code: 'token_expired' } }];
      script[REFRESH] = [good, failure];
      await api.auth.restore();
      await assert.rejects(api.auth.me(), (e: ApiError) => e.code === 'unreachable');
      assert.equal(ended, 0);
      // and carries on once the server is back
      script[REFRESH] = [good];
      script[ME] = [{ status: 200, body: { me: { user: { id: 'u1' } } } }];
      await api.auth.me();
      assert.equal(ended, 0);
    });
  }

  it('renews an expired access token and repeats the request', async () => {
    script[REFRESH] = [good];
    script[ME] = [{ status: 401, body: { code: 'token_expired' } }, { status: 200, body: { me: { user: { id: 'u1' } } } }];
    await api.auth.restore();
    assert.equal((await api.auth.me()).user.id, 'u1');
    assert.equal(ended, 0);
  });

  it('signs out only when the server says the session is over', async () => {
    script[REFRESH] = [good, gone];
    script[ME] = [{ status: 401, body: { code: 'session_revoked' } }];
    await api.auth.restore();
    await assert.rejects(api.auth.me());
    assert.equal(ended, 1);
  });

  it('shares one refresh between simultaneous requests', async () => {
    script[REFRESH] = [good];
    script[ME] = [{ status: 200, body: { me: {} } }];
    await Promise.all([api.auth.me(), api.auth.me(), api.auth.me()]);
    assert.equal(refreshes(), 1);
  });

  it('keeps a wrong-password answer from ending the session', async () => {
    script[REFRESH] = [good];
    script['/api/auth/reauth'] = [{ status: 401, body: { code: 'invalid_credentials', error: 'Password is incorrect.' } }];
    await api.auth.restore();
    await assert.rejects(api.auth.reauth('nope'), /incorrect/);
    assert.equal(ended, 0);
    assert.equal(refreshes(), 1);
  });

  it('restores the real fetch', () => {
    globalThis.fetch = realFetch;
  });
});
