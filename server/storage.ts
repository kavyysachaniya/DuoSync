import crypto from 'crypto';
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import './config.js';

/**
 * Neon Object Storage (S3-compatible, branch-scoped endpoint). Credentials come from server-side env only:
 *   AWS_ENDPOINT_URL_S3, AWS_ACCESS_KEY_ID (Neon token_id), AWS_SECRET_ACCESS_KEY (s3_secret_access_key), AWS_REGION
 *   MEDIA_BUCKET (default duosync-media, private)
 * Nothing here is ever sent to the browser except short-lived presigned GET URLs.
 */
export interface StorageDriver {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  get?(key: string): Promise<{ body: Buffer; contentType: string } | null>;
  remove(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
  signedGetUrl(key: string): Promise<string>;
}

/** Signed URLs live 2h but are signed at the start of the hour, so the same URL is reused (and browser-cached) within an hour. */
const URL_TTL_SECONDS = 2 * 60 * 60;

let testDriver: StorageDriver | null = null;
let s3Driver: StorageDriver | null = null;

export function isTestStorage(): boolean {
  return Boolean(testDriver);
}

export function setTestStorage(driver: StorageDriver | null): void {
  testDriver = driver;
}

export function mediaBucket(): string {
  return process.env.MEDIA_BUCKET || 'duosync-media';
}

export function storageConfigured(): boolean {
  if (testDriver) return true;
  return Boolean(process.env.AWS_ENDPOINT_URL_S3 && process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY);
}

function createS3Driver(): StorageDriver {
  const client = new S3Client({
    region: process.env.AWS_REGION || 'ap-southeast-1',
    endpoint: process.env.AWS_ENDPOINT_URL_S3,
    credentials: { accessKeyId: process.env.AWS_ACCESS_KEY_ID!, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY! },
    forcePathStyle: true, // required by Neon for custom S3 endpoints
  });
  const Bucket = mediaBucket();
  return {
    async put(key, body, contentType) {
      await client.send(new PutObjectCommand({ Bucket, Key: key, Body: body, ContentType: contentType, CacheControl: 'private, max-age=3600' }));
    },
    async get(key) {
      try {
        const resp = await client.send(new GetObjectCommand({ Bucket, Key: key }));
        if (!resp.Body) return null;
        const bytes = await resp.Body.transformToByteArray();
        return { body: Buffer.from(bytes), contentType: resp.ContentType || 'application/octet-stream' };
      } catch (err: any) {
        if (err?.$metadata?.httpStatusCode === 404 || err?.name === 'NoSuchKey' || err?.name === 'NotFound') return null;
        throw err;
      }
    },
    async remove(key) {
      await client.send(new DeleteObjectCommand({ Bucket, Key: key }));
    },
    async exists(key) {
      try {
        await client.send(new HeadObjectCommand({ Bucket, Key: key }));
        return true;
      } catch (err: any) {
        if (err?.$metadata?.httpStatusCode === 404 || err?.name === 'NotFound') return false;
        throw err;
      }
    },
    async signedGetUrl(key) {
      const hour = new Date();
      hour.setUTCMinutes(0, 0, 0);
      return getSignedUrl(client, new GetObjectCommand({ Bucket, Key: key }), { expiresIn: URL_TTL_SECONDS, signingDate: hour });
    },
  };
}

export function storage(): StorageDriver {
  if (testDriver) return testDriver;
  if (!storageConfigured()) throw new Error('Object storage is not configured.');
  if (!s3Driver) s3Driver = createS3Driver();
  return s3Driver;
}

// ── Validation ─────────────────────────────────────────────────────────────
export const MAX_MEDIA_BYTES = 2_500_000;
export type MediaKind = 'profile' | 'wardrobe' | 'outfit' | 'skincare' | 'date_thumb' | 'question_thumb';

/** Detects the real type from magic bytes; the declared type is never trusted on its own. */
export function sniffImageType(buf: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } as const;

export function buildObjectKey(kind: MediaKind, userId: string, contentType: keyof typeof EXT): string {
  return `${kind}/${userId}/${crypto.randomUUID()}.${EXT[contentType]}`;
}
