/**
 * Local development API on an in-process Postgres (PGlite). No Neon connection is made or needed.
 *   npx tsx scripts/dev-local.ts          (API on :3101, mail outbox on :3102)
 *   DUOSYNC_API_PROXY=http://localhost:3101 npx vite --port 3100
 * Verification emails are captured in memory and exposed at http://localhost:3102/outbox for local testing only.
 */
process.env.DUOSYNC_NO_DOTENV = '1'; // never read .env (and so never see a real DATABASE_URL)
process.env.DUOSYNC_EMAIL = 'memory';
process.env.APP_URL = process.env.APP_URL || 'http://localhost:3000';
delete process.env.DATABASE_URL;
delete process.env.NEON_DATABASE_URL;
process.env.CRON_SECRET = process.env.CRON_SECRET || 'local-cron-secret-0123456789';

import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { PGlite } from '@electric-sql/pglite';

const { setTestDatabase, tx, sql } = await import('../server/db.js');
const { seedMessageTemplates } = await import('../server/messageTemplates.js');
const { memoryOutbox } = await import('../server/email.js');
const { default: app } = await import('../server/app.js');
const { setTestStorage } = await import('../server/storage.js');
const { setTestPushTransport } = await import('../server/pushDelivery.js');
const { default: webpush } = await import('web-push');

// Push: throw-away keys. Messages are captured at http://localhost:3102/pushes unless DUOSYNC_REAL_PUSH=1.
const keys = webpush.generateVAPIDKeys();
process.env.VAPID_PUBLIC_KEY ||= keys.publicKey;
process.env.VAPID_PRIVATE_KEY ||= keys.privateKey;
process.env.VAPID_SUBJECT ||= 'https://localhost';
const pushes: { endpoint: string; message: unknown }[] = [];
if (!process.env.DUOSYNC_REAL_PUSH) {
  setTestPushTransport(async (target, payload) => void pushes.push({ endpoint: target.endpoint, message: JSON.parse(payload) }));
}

// Local stand-in for the private bucket so photos work offline; served from the dev helper port.
const objects = new Map<string, { body: Buffer; contentType: string }>();
setTestStorage({
  async put(key, body, contentType) { objects.set(key, { body, contentType }); },
  async get(key) { return objects.get(key) ?? null; },
  async remove(key) { objects.delete(key); },
  async exists(key) { return objects.has(key); },
  async signedGetUrl(key) { return `http://localhost:3102/media/${encodeURI(key)}`; },
});

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pg = new PGlite();
for (const f of fs.readdirSync(path.join(root, 'neon/migrations')).filter((x) => x.endsWith('.sql')).sort()) {
  await pg.exec(fs.readFileSync(path.join(root, 'neon/migrations', f), 'utf8'));
}
setTestDatabase(pg as any);
await tx(async (q) => {
  await seedMessageTemplates(q);
});

app.listen(3101, () => console.log('API (PGlite) on http://localhost:3101'));
http
  .createServer(async (req, res) => {
    if (req.url?.startsWith('/media/')) {
      const obj = objects.get(decodeURI(req.url.slice('/media/'.length)));
      if (!obj) { res.statusCode = 404; return void res.end(); }
      res.setHeader('Content-Type', obj.contentType);
      return void res.end(obj.body);
    }
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/outbox') return void res.end(JSON.stringify(memoryOutbox));
    if (req.url === '/pushes') return void res.end(JSON.stringify(pushes));
    if (req.url === '/reset-limits') {
      await sql`DELETE FROM rate_limits`;
      return void res.end('{"ok":true}');
    }
    res.statusCode = 404;
    res.end('{}');
  })
  .listen(3102, () => console.log('Dev mail outbox on http://localhost:3102/outbox'));
