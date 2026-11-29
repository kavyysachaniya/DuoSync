import { getAppUrl, isProduction } from './config.js';

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface EmailResult {
  delivered: boolean;
  provider: 'resend' | 'memory' | 'console' | 'none';
}

/** Test-only capture. Populated only when DUOSYNC_EMAIL=memory. */
export const memoryOutbox: OutgoingEmail[] = [];

export function emailProviderConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM) || process.env.DUOSYNC_EMAIL === 'memory';
}

/**
 * Sends through Resend when RESEND_API_KEY + EMAIL_FROM are set.
 * Never reports success it did not get: `delivered` is true only when the provider accepted the message.
 */
export async function sendEmail(message: OutgoingEmail): Promise<EmailResult> {
  if (process.env.DUOSYNC_EMAIL === 'memory' && !isProduction) {
    memoryOutbox.push(message);
    return { delivered: true, provider: 'memory' };
  }
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (key && from) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to: [message.to], subject: message.subject, text: message.text, html: message.html }),
      });
      if (!res.ok) {
        console.error('[email] Resend rejected message:', res.status, await res.text().catch(() => ''));
        return { delivered: false, provider: 'resend' };
      }
      return { delivered: true, provider: 'resend' };
    } catch (err) {
      console.error('[email] Resend request failed:', err);
      return { delivered: false, provider: 'resend' };
    }
  }
  if (!isProduction) {
    console.log(`[email:dev] No provider configured. Message to ${message.to}: ${message.subject}\n${message.text}`);
    return { delivered: false, provider: 'console' };
  }
  console.error('[email] No email provider configured (RESEND_API_KEY / EMAIL_FROM).');
  return { delivered: false, provider: 'none' };
}

function layout(title: string, body: string, cta: { label: string; url: string }): string {
  return `<!doctype html><html><body style="margin:0;background:#0b0b0d;font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#f4f4f5">
<div style="max-width:480px;margin:0 auto;padding:40px 24px">
<h1 style="font-size:22px;margin:0 0 12px">${title}</h1>
<p style="font-size:15px;line-height:1.6;color:#a1a1aa;margin:0 0 24px">${body}</p>
<a href="${cta.url}" style="display:inline-block;background:#f4f4f5;color:#0b0b0d;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:12px">${cta.label}</a>
<p style="font-size:12px;color:#71717a;margin:28px 0 0;line-height:1.5">If the button does not work, paste this link into your browser:<br>${cta.url}</p>
</div></body></html>`;
}

export function verificationEmail(to: string, token: string): OutgoingEmail {
  const url = `${getAppUrl()}/?verify=${encodeURIComponent(token)}`;
  return {
    to,
    subject: 'Verify your DuoSync email',
    text: `Confirm your email to finish creating your DuoSync account (link valid for 24 hours):\n${url}\n\nIf you did not sign up, ignore this email.`,
    html: layout('Confirm your email', 'Tap below to finish creating your DuoSync account. This link works once and expires in 24 hours.', {
      label: 'Verify email',
      url,
    }),
  };
}

export function passwordResetEmail(to: string, token: string): OutgoingEmail {
  const url = `${getAppUrl()}/?reset=${encodeURIComponent(token)}`;
  return {
    to,
    subject: 'Reset your DuoSync password',
    text: `Reset your DuoSync password (link valid for 1 hour, works once):\n${url}\n\nIf you did not ask for this, ignore this email.`,
    html: layout('Reset your password', 'Use the button below to choose a new password. This link works once and expires in 1 hour.', {
      label: 'Reset password',
      url,
    }),
  };
}
