import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

// Load .env.local then .env (local files never override real environment variables).
if (!process.env.DUOSYNC_NO_DOTENV) ['.env.local', '.env'].forEach((file) => {
  const fullPath = path.resolve(process.cwd(), file);
  if (fs.existsSync(fullPath)) dotenv.config({ path: fullPath });
});

export const isProduction =
  process.env.VERCEL_ENV === 'production' || process.env.NODE_ENV === 'production';

export const isTest = process.env.NODE_ENV === 'test';

let ephemeralSecret: string | null = null;

/** Signing secret for access tokens. Required in production; dev gets a per-process random secret. */
export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (secret && secret.length >= 32) return secret;
  if (isProduction) {
    throw new Error('JWT_SECRET must be set to a random string of at least 32 characters in production.');
  }
  if (!ephemeralSecret) {
    ephemeralSecret = crypto.randomBytes(48).toString('hex');
    if (!isTest) {
      console.warn('[config] JWT_SECRET not set (or too short). Using an ephemeral dev secret; access tokens reset on restart.');
    }
  }
  return ephemeralSecret;
}

export function getAppUrl(): string {
  const url = process.env.APP_URL;
  if (url) return url.replace(/\/+$/, '');
  if (isProduction) throw new Error('APP_URL must be set in production (used for email links).');
  return 'http://localhost:3000';
}

export function getAllowedOrigins(): string[] {
  return (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;
export const VERIFY_TOKEN_TTL_SECONDS = 24 * 60 * 60;
export const RESET_TOKEN_TTL_SECONDS = 60 * 60;
export const INVITE_TTL_SECONDS = 48 * 60 * 60;
export const RESEND_COOLDOWN_SECONDS = 60;
export const REAUTH_WINDOW_SECONDS = 10 * 60;

/**
 * Email verification is on unless EMAIL_VERIFICATION=off is set explicitly (e.g. before an email provider exists).
 * When off, new accounts are marked verified at registration. Remove the variable to turn verification back on.
 */
export function emailVerificationRequired(): boolean {
  return (process.env.EMAIL_VERIFICATION || '').trim().toLowerCase() !== 'off';
}

if (!emailVerificationRequired() && !isTest) {
  console.warn('[config] EMAIL_VERIFICATION=off: new accounts are not email-verified.');
}
