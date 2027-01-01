/**
 * End-to-end check of the real API against the real configured database (and real object storage when configured).
 *   DUOSYNC_E2E_TARGET_HOST=<exact DATABASE_URL host> npx tsx scripts/e2e-neon.ts
 * Creates throwaway accounts (e2e-*@example.test) and deletes them through the API at the end, even on failure.
 * Verification emails are captured in-process because no email provider is required for this check; nothing is sent.
 * Refuses to run in production or against any host other than the one named.
 */
process.env.DUOSYNC_EMAIL = 'memory';
import crypto from 'crypto';
import type { AddressInfo } from 'net';
import '../server/config.js';
import { describeDatabaseTarget } from '../server/db.js';
import { storageConfigured } from '../server/storage.js';
import { pngDataUrl } from '../tests/png.js';

const target = describeDatabaseTarget();
if (!target) throw new Error('DATABASE_URL is not set.');
if ([process.env.NODE_ENV, process.env.VERCEL_ENV, process.env.DUOSYNC_ENV].some((v) => v?.toLowerCase() === 'production')) {
  throw new Error('Refusing to run e2e in a production environment.');
}
if (process.env.DUOSYNC_E2E_TARGET_HOST !== target.host) {
  console.error(`Set DUOSYNC_E2E_TARGET_HOST=${target.host} to confirm the database to test against.`);
  process.exit(2);
}

const { memoryOutbox } = await import('../server/email.js');
const { default: app } = await import('../server/app.js');
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const PASSWORD = `e2e ${crypto.randomBytes(9).toString('base64url')} passphrase`;
const tag = crypto.randomBytes(4).toString('hex');

type Result = { step: string; ok: boolean; detail?: string };
const results: Result[] = [];
const check = (step: string, ok: boolean, detail?: string) => {
  results.push({ step, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${step}${detail ? ` (${detail})` : ''}`);
};

class C {
  token: string | null = null;
  cookie: string | null = null;
  displayName = '';
  async call(method: string, url: string, body?: unknown) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json', 'X-DuoSync-Client': 'web' };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    if (this.cookie) headers.Cookie = this.cookie;
    const res = await fetch(base + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.getSetCookie().find((c) => c.startsWith('duosync_rt='));
    if (set) this.cookie = set.split(';')[0];
    const json: any = await res.json().catch(() => ({}));
    if (json.accessToken) this.token = json.accessToken;
    return { status: res.status, body: json };
  }
}

const created: C[] = [];
async function account(name: string, gender: 'male' | 'female') {
  const email = `e2e-${tag}-${name.toLowerCase()}@example.test`;
  const c = new C();
  c.displayName = name;
  created.push(c);
  const reg = await c.call('POST', '/api/auth/register', { email, password: PASSWORD, displayName: name });
  check(`register ${name}`, reg.status === 202, `emailSent=${reg.body.emailSent}`);
  const blocked = await c.call('POST', '/api/auth/login', { email, password: PASSWORD });
  check(`unverified ${name} cannot sign in`, blocked.status === 403);
  const mail = [...memoryOutbox].reverse().find((m) => m.to === email)!;
  const token = decodeURIComponent(/verify=([^\s&]+)/.exec(mail.text)![1]);
  check(`verify ${name}`, (await c.call('POST', '/api/auth/verify-email', { token })).status === 200);
  check(`verification link single-use`, (await c.call('POST', '/api/auth/verify-email', { token })).status === 400);
  check(`login ${name}`, (await c.call('POST', '/api/auth/login', { email, password: PASSWORD })).status === 200);
  const p = await c.call('PUT', '/api/workspace/profile', { displayName: name, gender, startWeight: 70, targetWeight: 65 });
  check(`profile + gender ${name}`, p.status === 200 && p.body.me.profile.gender === gender);
  return c;
}

const today = new Date().toISOString().slice(0, 10);
try {
  console.log(`Target: ${target.database} @ ${target.host}\n`);
  const her = await account('Asha', 'female');
  const him = await account('Ravi', 'male');

  check('workspace created', (await her.call('POST', '/api/workspace/create')).status === 201);
  const inv = await her.call('POST', '/api/workspace/invitations');
  check('invitation issued', inv.status === 201 && /^[A-Z0-9]{5}-[A-Z0-9]{5}$/.test(inv.body.code));
  const preview = await him.call('POST', '/api/workspace/invitations/preview', { code: inv.body.code });
  check('invitation preview shows inviter', preview.body?.inviter?.displayName === 'Asha');
  check('join accepted', (await him.call('POST', '/api/workspace/join', { code: inv.body.code })).status === 200);
  check('invitation cannot be reused', (await him.call('POST', '/api/workspace/join', { code: inv.body.code })).status >= 400);
  await her.call('POST', '/api/workspace/onboarding/complete');

  const meHim = (await him.call('GET', '/api/auth/me')).body.me;
  check('own vs partner identity', meHim.profile.gender === 'male' && meHim.partner.displayName === 'Asha' && meHim.partner.gender === 'female');

  await him.call('PUT', '/api/data/health-log', { date: today, weight: 72.5, steps: 8100 });
  await her.call('PUT', '/api/data/health-log', { date: today, weight: 58.2, steps: 9400 });
  const syncHim = (await him.call('GET', '/api/sync/all')).body;
  check('health persisted, own + partner read-only view',
    syncHim.healthLogs.some((l: any) => l.profileSlot === 'self' && Number(l.weight) === 72.5) &&
    syncHim.healthLogs.some((l: any) => l.profileSlot === 'partner' && Number(l.weight) === 58.2));

  const prod = await her.call('POST', '/api/data/care-products', {
    segment: 'skincare', name: 'E2E Serum', brand: 'Test', units: [{ status: 'in_use', quantity: 3, orderedOn: today, openedOn: today, price: 499, store: 'E2E' }],
  });
  const units = prod.body.product?.units ?? [];
  check('product with 3 bottles + purchase history', prod.status === 201 && units.length === 3 && units.every((u: any) => u.store === 'E2E'));
  const inUse = units.find((u: any) => u.status === 'in_use');
  const sealed = units.find((u: any) => u.status === 'sealed');
  check('cannot open a backup while one is in use', (await her.call('POST', `/api/data/care-units/${sealed.id}/open`, { date: today })).status === 409);
  const fin = await her.call('POST', `/api/data/care-units/${inUse.id}/finish`, { date: today });
  check('finish bottle (history kept, backups offered)', fin.status === 200 && fin.body.needsBackup === true && fin.body.backupsAvailable === 2);
  check('open sealed backup', (await her.call('POST', `/api/data/care-units/${sealed.id}/open`, { date: today })).status === 200);
  check('partner cannot modify her bottles', (await him.call('POST', `/api/data/care-units/${sealed.id}/finish`, {})).status === 403);

  let imageMediaId: string | null = null;
  if (storageConfigured()) {
    const up = await him.call('POST', '/api/media', { kind: 'wardrobe', data: pngDataUrl([30, 60, 140]) });
    check('real bucket upload', up.status === 201, up.body.error);
    imageMediaId = up.body.media?.id ?? null;
    if (up.body.media?.url) {
      const got = await fetch(up.body.media.url);
      check('real bucket retrieval via signed URL', got.ok && (got.headers.get('content-type') || '').includes('image/png'), String(got.status));
    }
  } else {
    check('real bucket upload', false, 'SKIPPED: object storage credentials are not configured');
  }
  const item = await him.call('POST', '/api/data/wardrobe-items', { name: 'E2E Shirt', category: 'Shirts', imageMediaId });
  const outfit = await him.call('POST', '/api/data/outfits', { name: 'E2E Look', occasion: 'Dinner', itemIds: [item.body.item.id] });
  check('wardrobe item + outfit', item.status === 201 && outfit.status === 201);
  if (imageMediaId) {
    const herView = (await her.call('GET', '/api/sync/all')).body.wardrobeItems.find((i: any) => i.id === item.body.item.id);
    check('partner receives a signed image URL', Boolean(herView?.imageUrl));
  }

  const sent = await him.call('POST', '/api/notifications/outfit-suggestions', { outfitId: outfit.body.outfit.id, occasion: 'Dinner' });
  check('outfit suggestion sent (template message)', sent.status === 201 && sent.body.message.length > 0);
  const inbox = (await her.call('GET', '/api/notifications')).body;
  const n = inbox.notifications.find((x: any) => x.suggestion?.id === sent.body.id);
  check('notification delivered unread with stored message', Boolean(n) && !n.read && n.suggestion.message === sent.body.message);
  check('sender cannot mark it read', (await him.call('POST', `/api/notifications/${n.id}/read`)).status === 404);
  await her.call('POST', `/api/notifications/${n.id}/read`);
  check('read state persisted', (await her.call('GET', '/api/notifications')).body.notifications.find((x: any) => x.id === n.id).read === true);

  const stranger = await account('Eve', 'female');
  const sx = (await stranger.call('GET', '/api/sync/all')).body;
  check('cross-workspace isolation', sx.careProducts.length === 0 && sx.wardrobeItems.length === 0 && sx.healthLogs.length === 0);
  check('stranger cannot edit', (await stranger.call('PUT', `/api/data/care-products/${prod.body.product.id}`, { name: 'x' })).status === 404);

  const oldCookie = him.cookie;
  const refreshed = await him.call('POST', '/api/auth/refresh');
  check('session restore via refresh cookie', refreshed.status === 200 && refreshed.body.me?.user?.id === meHim.user.id);
  check('logout', (await him.call('POST', '/api/auth/logout')).status === 200);
  const after = new C();
  after.cookie = oldCookie;
  check('revoked session cannot refresh', (await after.call('POST', '/api/auth/refresh')).status === 401);
  him.token = null;
  him.cookie = null;
  const email = `e2e-${tag}-ravi@example.test`;
  check('login again after logout', (await him.call('POST', '/api/auth/login', { email, password: PASSWORD })).status === 200);
} catch (err) {
  check('unexpected error', false, err instanceof Error ? err.message : String(err));
} finally {
  // Remove every throwaway account (and, through the API, its stored files).
  let cleaned = 0;
  for (const c of created) {
    if (!c.token && !c.cookie) continue;
    if (!c.token) await c.call('POST', '/api/auth/refresh');
    if ((await c.call('POST', '/api/auth/reauth', { password: PASSWORD })).status === 200 &&
        (await c.call('DELETE', '/api/auth/account', { confirm: 'DELETE MY ACCOUNT', confirmName: c.displayName })).status === 200) cleaned++;
  }
  console.log(`\nCleanup: deleted ${cleaned}/${created.length} test accounts.`);
  server.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`${results.length - failed.length}/${results.length} checks passed.`);
  process.exit(failed.length ? 1 : 0);
}
