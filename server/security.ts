import crypto from 'crypto';
import { promisify } from 'util';
import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { z, ZodType } from 'zod';
import { isProduction, REFRESH_TOKEN_TTL_SECONDS } from './config.js';
import { sql } from './db.js';

const scrypt = promisify(crypto.scrypt) as (pw: string, salt: Buffer, keylen: number, opts: crypto.ScryptOptions) => Promise<Buffer>;

const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

// ── Errors & handler plumbing ──────────────────────────────────────────────
export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

export function handler(fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler {
  return (req, res, next: NextFunction) => {
    fn(req, res).catch(next);
  };
}

export function parse<T extends ZodType>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    const first = result.error.issues[0];
    const where = first?.path.join('.') || 'request';
    throw new HttpError(400, `Invalid ${where}: ${first?.message ?? 'bad value'}`, 'validation_error');
  }
  return result.data;
}

// ── Passwords ──────────────────────────────────────────────────────────────
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 64, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, keyB64] = parts;
  const expected = Buffer.from(keyB64, 'base64');
  const actual = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
    maxmem: SCRYPT.maxmem,
  });
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

/** Burn comparable time when the account does not exist so timing does not reveal registered emails. */
let dummyHashPromise: Promise<string> | null = null;
export async function fakeVerify(password: string): Promise<void> {
  dummyHashPromise ??= hashPassword('duosync-dummy-password-for-timing');
  await verifyPassword(password, await dummyHashPromise);
}

export function validatePasswordStrength(password: string, email: string): string | null {
  if (password.length < 12) return 'Password must be at least 12 characters long.';
  if (password.length > 128) return 'Password must be at most 128 characters long.';
  if (/^(.)\1+$/.test(password)) return 'Password cannot be a single repeated character.';
  const local = email.split('@')[0]?.toLowerCase();
  if (local && local.length >= 4 && password.toLowerCase().includes(local)) {
    return 'Password must not contain your email name.';
  }
  return null;
}

// ── Tokens ─────────────────────────────────────────────────────────────────
export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

const INVITE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // no 0/O/1/I/L

/** 10 symbols from 31 => ~49.5 bits of CSPRNG entropy, shown as XXXXX-XXXXX. */
export function generateInviteCode(): string {
  let out = '';
  for (let i = 0; i < 10; i++) out += INVITE_ALPHABET[crypto.randomInt(INVITE_ALPHABET.length)];
  return `${out.slice(0, 5)}-${out.slice(5)}`;
}

export function normalizeInviteCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function hashInviteCode(input: string): string {
  return sha256(`invite:${normalizeInviteCode(input)}`);
}

// ── Cookies ────────────────────────────────────────────────────────────────
export const REFRESH_COOKIE = 'duosync_rt';

export function setRefreshCookie(res: Response, value: string): void {
  const attrs = [
    `${REFRESH_COOKIE}=${value}`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/api',
    `Max-Age=${REFRESH_TOKEN_TTL_SECONDS}`,
  ];
  if (isProduction) attrs.push('Secure');
  res.append('Set-Cookie', attrs.join('; '));
}

export function clearRefreshCookie(res: Response): void {
  const attrs = [`${REFRESH_COOKIE}=`, 'HttpOnly', 'SameSite=Strict', 'Path=/api', 'Max-Age=0'];
  if (isProduction) attrs.push('Secure');
  res.append('Set-Cookie', attrs.join('; '));
}

export function readCookie(req: Request, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

// ── Rate limiting (database-backed so it holds across serverless instances) ─
export async function rateLimit(key: string, max: number, windowSeconds: number): Promise<void> {
  const rows = await sql`
    INSERT INTO rate_limits (key, window_start, hits)
    VALUES (${key}, now(), 1)
    ON CONFLICT (key) DO UPDATE SET
      hits = CASE WHEN rate_limits.window_start < now() - make_interval(secs => ${windowSeconds}) THEN 1 ELSE rate_limits.hits + 1 END,
      window_start = CASE WHEN rate_limits.window_start < now() - make_interval(secs => ${windowSeconds}) THEN now() ELSE rate_limits.window_start END
    RETURNING hits
  `;
  if (Number(rows[0]?.hits) > max) {
    throw new HttpError(429, 'Too many attempts. Please wait a few minutes and try again.', 'rate_limited');
  }
}

export function clientIp(req: Request): string {
  // Prefer platform-verified real-ip / rightmost trusted proxy IP over spoofable leftmost X-Forwarded-For.
  const realIp = (req.headers['x-real-ip'] as string | undefined)?.trim();
  return realIp || req.ip || req.socket?.remoteAddress || 'unknown';
}

// ── Shared validators ──────────────────────────────────────────────────────
export const zUuid = z.string().uuid();
export const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');
export const zEmail = z.string().trim().toLowerCase().email().max(254);
