// Test harness: real Postgres engine (PGlite) running the real migration, real Express app, real HTTP.
process.env.NODE_ENV = 'test';
process.env.DUOSYNC_NO_DOTENV = '1';
process.env.DUOSYNC_EMAIL = 'memory';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123456';
process.env.APP_URL = 'http://localhost:3000';
delete process.env.DATABASE_URL;
delete process.env.NEON_DATABASE_URL;

import fs from 'fs';
import path from 'path';
import type { AddressInfo } from 'net';
import { PGlite } from '@electric-sql/pglite';

const { setTestDatabase, tx } = await import('../server/db.js');
const { seedMessageTemplates } = await import('../server/messageTemplates.js');
const { seedQuestionBank } = await import('../server/questionBankSeed.js');
const { memoryOutbox } = await import('../server/email.js');
const { default: app } = await import('../server/app.js');
const { setTestStorage } = await import('../server/storage.js');

/** In-memory object store standing in for the bucket in automated tests (the real bucket is checked by scripts/storage-check.ts). */
export const memoryBucket = new Map<string, { body: Buffer; contentType: string }>();
setTestStorage({
  async put(key, body, contentType) { memoryBucket.set(key, { body, contentType }); },
  async get(key) { return memoryBucket.get(key) ?? null; },
  async remove(key) { memoryBucket.delete(key); },
  async exists(key) { return memoryBucket.has(key); },
  async signedGetUrl(key) { return `memory://duosync-media/${key}?sig=test`; },
});

export const PASSWORD = 'correct horse battery staple';

let activePg: PGlite | null = null;

export async function startServer() {
  const pg = new PGlite();
  activePg = pg;
  const dir = path.resolve(import.meta.dirname, '../neon/migrations');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
    await pg.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
  }
  setTestDatabase(pg as any);
  await tx(async (q) => {
    await seedMessageTemplates(q);
    await seedQuestionBank(q);
  });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    pg,
    base,
    async close() {
      server.close();
      await pg.close();
    },
  };
}

export interface Reply<T = any> {
  status: number;
  body: T;
  cookie: string | null;
  cookies?: string[];
}

export class Client {
  accessToken: string | null = null;
  refreshCookie: string | null = null;
  constructor(public base: string) {}

  async call<T = any>(
    method: string,
    url: string,
    body?: unknown,
    opts: { auth?: boolean; cookie?: string | null; headers?: Record<string, string> } = {}
  ): Promise<Reply<T>> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-DuoSync-Client': 'web',
      ...opts.headers,
    };
    if (opts.auth !== false && this.accessToken) headers.Authorization = `Bearer ${this.accessToken}`;
    const cookie = opts.cookie === undefined ? this.refreshCookie : opts.cookie;
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(this.base + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const allCookies = res.headers.getSetCookie?.() ?? [];
    const set = allCookies.find((c) => c.startsWith('duosync_rt='));
    const text = await res.text();
    let parsed: any = text;
    try {
      parsed = JSON.parse(text);
    } catch {
      /* non-JSON */
    }
    return { status: res.status, body: parsed, cookie: set ? set.split(';')[0] : null, cookies: allCookies.map((c) => c.split(';')[0]) };
  }
  get = <T = any>(url: string) => this.call<T>('GET', url);
  post = <T = any>(url: string, body?: unknown) => this.call<T>('POST', url, body ?? {});
  put = <T = any>(url: string, body?: unknown) => this.call<T>('PUT', url, body ?? {});
  patch = <T = any>(url: string, body?: unknown) => this.call<T>('PATCH', url, body ?? {});
  del = <T = any>(url: string, body?: unknown) => this.call<T>('DELETE', url, body);

  adopt(reply: Reply) {
    if (reply.body?.accessToken) this.accessToken = reply.body.accessToken;
    if (reply.cookie) this.refreshCookie = reply.cookie;
  }
}

export function lastTokenFor(email: string, param: 'verify' | 'reset'): string {
  for (let i = memoryOutbox.length - 1; i >= 0; i--) {
    const m = memoryOutbox[i];
    if (m.to !== email) continue;
    const match = new RegExp(`[?&]${param}=([^\\s&"]+)`).exec(m.text);
    if (match) return decodeURIComponent(match[1]);
  }
  throw new Error(`No ${param} email found for ${email}`);
}

export { memoryOutbox };

/** Register -> verify email -> sign in. Returns a signed-in client. */
export async function signUp(base: string, email: string, displayName: string, gender: 'male' | 'female' | null) {
  // Fixtures register many accounts from one IP; rate-limit behaviour is covered by its own tests.
  await activePg?.query("DELETE FROM rate_limits WHERE key LIKE 'register:%' OR key LIKE 'login:%'");
  const c = new Client(base);
  const reg = await c.post('/api/auth/register', { email, password: PASSWORD, displayName });
  if (reg.status !== 202) throw new Error(`register failed: ${JSON.stringify(reg.body)}`);
  const ver = await c.post('/api/auth/verify-email', { token: lastTokenFor(email, 'verify') });
  if (ver.status !== 200) throw new Error(`verify failed: ${JSON.stringify(ver.body)}`);
  const login = await c.post('/api/auth/login', { email, password: PASSWORD });
  if (login.status !== 200) throw new Error(`login failed: ${JSON.stringify(login.body)}`);
  c.adopt(login);
  if (gender) {
    const p = await c.put('/api/workspace/profile', { displayName, gender });
    if (p.status !== 200) throw new Error(`profile failed: ${JSON.stringify(p.body)}`);
  }
  return c;
}

/** Two verified, onboarded, paired accounts. `creator` makes the workspace; `joiner` accepts the invite. */
export async function pairedCouple(
  base: string,
  creator: { email: string; name: string; gender: 'male' | 'female' },
  joiner: { email: string; name: string; gender: 'male' | 'female' }
) {
  const a = await signUp(base, creator.email, creator.name, creator.gender);
  const b = await signUp(base, joiner.email, joiner.name, joiner.gender);
  const ws = await a.post('/api/workspace/create');
  if (ws.status !== 201) throw new Error(`create failed: ${JSON.stringify(ws.body)}`);
  const inv = await a.post('/api/workspace/invitations');
  const join = await b.post('/api/workspace/join', { code: inv.body.code });
  if (join.status !== 200) throw new Error(`join failed: ${JSON.stringify(join.body)}`);
  await a.post('/api/workspace/onboarding/complete');
  return { a, b };
}
