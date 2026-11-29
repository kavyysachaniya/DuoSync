/**
 * Real Neon Object Storage check against the configured private bucket (no mocks).
 *   npx tsx scripts/storage-check.ts
 * Uploads a tiny PNG, verifies it via HEAD and a presigned GET, confirms an unsigned GET is refused,
 * then deletes it and confirms it is gone. Prints no credentials.
 */
import crypto from 'crypto';
import '../server/config.js';
import { mediaBucket, storage, storageConfigured } from '../server/storage.js';
import { solidPng } from '../tests/png.js';

async function main() {
  if (!storageConfigured()) {
    console.error('Object storage is not configured: set AWS_ENDPOINT_URL_S3, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION (and MEDIA_BUCKET).');
    process.exit(2);
  }
  const endpoint = new URL(process.env.AWS_ENDPOINT_URL_S3!);
  console.log(`Bucket "${mediaBucket()}" at ${endpoint.host}`);
  const key = `healthcheck/${crypto.randomUUID()}.png`;
  const body = solidPng(4, 4, [10, 120, 200]);
  const s = storage();

  await s.put(key, body, 'image/png');
  console.log('upload: ok');
  console.log('head:', (await s.exists(key)) ? 'ok' : 'MISSING');

  const signed = await s.signedGetUrl(key);
  const got = await fetch(signed);
  const bytes = Buffer.from(await got.arrayBuffer());
  console.log(`signed GET: ${got.status} ${bytes.equals(body) ? 'bytes match' : 'BYTES DIFFER'}`);

  const unsigned = await fetch(signed.split('?')[0]);
  console.log(`unsigned GET: ${unsigned.status} ${unsigned.status >= 400 ? '(private, as expected)' : 'WARNING: bucket is publicly readable'}`);

  await s.remove(key);
  console.log('delete:', (await s.exists(key)) ? 'STILL PRESENT' : 'ok');
}

main().catch((err) => {
  console.error('Storage check failed:', err?.name || '', err?.message || err);
  process.exit(1);
});
