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
  // Every deployed environment (preview builds too) needs the one stable secret. A generated one would differ between
  // server instances and change on every deployment.
  if (isProduction || process.env.VERCEL) {
    throw new Error('JWT_SECRET must be set to a random string of at least 32 characters on a deployed server.');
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
 * Whether new accounts must verify their email before signing in.
 * - EMAIL_VERIFICATION=on / off forces it either way.
 * - Otherwise it follows the email setup: required as soon as an email provider is configured
 *   (Resend or Gmail App Password), skipped while there is no way to send the email.
 * When skipped, accounts are marked verified at registration.
 */
export function emailVerificationRequired(): boolean {
  const flag = (process.env.EMAIL_VERIFICATION || '').trim().toLowerCase();
  if (flag === 'off') return false;
  if (flag === 'on') return true;
  const hasResend = Boolean((process.env.RESEND_API_KEY || '').trim() && (process.env.EMAIL_FROM || '').trim());
  const hasGmail = Boolean((process.env.GMAIL_USER || '').trim() && (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, ''));
  return hasResend || hasGmail || process.env.DUOSYNC_EMAIL === 'memory';
}

if (!emailVerificationRequired() && !isTest) {
  console.warn('[config] Email verification is off (no email provider configured, or EMAIL_VERIFICATION=off).');
}
