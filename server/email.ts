import nodemailer from 'nodemailer';
import { getAppUrl, isProduction } from './config.js';

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface EmailResult {
  delivered: boolean;
  provider: 'resend' | 'gmail' | 'memory' | 'console' | 'none';
}

/** Test-only capture. Populated only when DUOSYNC_EMAIL=memory. */
export const memoryOutbox: OutgoingEmail[] = [];

type EmailTransport = (message: OutgoingEmail) => Promise<EmailResult>;
let testTransport: EmailTransport | null = null;

/** Tests can intercept email delivery without opening network sockets. */
export function setTestEmailTransport(fake: EmailTransport | null): void {
  testTransport = fake;
}

export function hasResendConfig(): boolean {
  return Boolean((process.env.RESEND_API_KEY || '').trim() && (process.env.EMAIL_FROM || '').trim());
}

export function hasGmailConfig(): boolean {
  const user = (process.env.GMAIL_USER || '').trim();
  const pass = (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '');
  return Boolean(user && pass);
}

export function emailProviderConfigured(): boolean {
  return hasResendConfig() || hasGmailConfig() || (process.env.DUOSYNC_EMAIL === 'memory' && !isProduction);
}

type GmailTransporter = ReturnType<typeof nodemailer.createTransport>;

let cachedGmailKey = '';
let cachedGmailTransporter: GmailTransporter | null = null;

function getGmailTransporter(user: string, pass: string): GmailTransporter {
  const cacheKey = `${user}\0${pass}`;
  if (!cachedGmailTransporter || cachedGmailKey !== cacheKey) {
    cachedGmailTransporter = nodemailer.createTransport({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      connectionTimeout: 10_000,
      socketTimeout: 10_000,
      auth: { user, pass },
    });
    cachedGmailKey = cacheKey;
  }
  return cachedGmailTransporter;
}

/**
 * Sends via Resend (when RESEND_API_KEY + EMAIL_FROM are set) or Gmail SMTP
 * (when GMAIL_USER + GMAIL_APP_PASSWORD are set).
 * Never reports success it did not get: `delivered` is true only when accepted.
 */
export async function sendEmail(message: OutgoingEmail): Promise<EmailResult> {
  if (testTransport && !isProduction) {
    return testTransport(message);
  }
  if (process.env.DUOSYNC_EMAIL === 'memory' && !isProduction) {
    memoryOutbox.push(message);
    return { delivered: true, provider: 'memory' };
  }
  if (hasResendConfig()) {
    const key = process.env.RESEND_API_KEY!.trim();
    const from = process.env.EMAIL_FROM!.trim();
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to: [message.to], subject: message.subject, text: message.text, html: message.html }),
        signal: AbortSignal.timeout(10_000),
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
  if (hasGmailConfig()) {
    const user = process.env.GMAIL_USER!.trim();
    const pass = process.env.GMAIL_APP_PASSWORD!.replace(/\s+/g, '');
    const configuredFrom = (process.env.EMAIL_FROM || '').trim();
    const from = configuredFrom || `DuoSync <${user}>`;
    try {
      const transporter = getGmailTransporter(user, pass);
      await transporter.sendMail({
        from,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
      });
      return { delivered: true, provider: 'gmail' };
    } catch (err) {
      console.error('[email] Gmail SMTP delivery failed:', err instanceof Error ? err.message : err);
      return { delivered: false, provider: 'gmail' };
    }
  }
  if (!isProduction) {
    console.log(`[email:dev] No provider configured. Message to ${message.to}: ${message.subject}\n${message.text}`);
    return { delivered: false, provider: 'console' };
  }
  console.error('[email] No email provider configured (GMAIL_USER/GMAIL_APP_PASSWORD or RESEND_API_KEY/EMAIL_FROM).');
  return { delivered: false, provider: 'none' };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function layout(title: string, bodyHtml: string, cta: { label: string; url: string }, footerNote?: string): string {
  return `<!doctype html><html><body style="margin:0;background:#0b0b0d;font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#f4f4f5">
<div style="max-width:480px;margin:0 auto;padding:40px 24px">
<h1 style="font-size:22px;margin:0 0 12px">${escapeHtml(title)}</h1>
<p style="font-size:15px;line-height:1.6;color:#a1a1aa;margin:0 0 24px">${bodyHtml}</p>
<a href="${escapeHtml(cta.url)}" style="display:inline-block;background:#f4f4f5;color:#0b0b0d;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:12px">${escapeHtml(cta.label)}</a>
<p style="font-size:12px;color:#71717a;margin:28px 0 0;line-height:1.5">${footerNote ? `${escapeHtml(footerNote)}<br><br>` : ''}If the button does not work, paste this link into your browser:<br>${escapeHtml(cta.url)}</p>
</div></body></html>`;
}

export function verificationEmail(to: string, token: string): OutgoingEmail {
  const url = `${getAppUrl()}/?verify=${encodeURIComponent(token)}`;
  return {
    to,
    subject: 'Verify your DuoSync email',
    text: `Confirm your email to finish creating your DuoSync account (link valid for 24 hours):\n${url}\n\nIf you did not sign up, ignore this email.`,
    html: layout(
      'Confirm your email',
      escapeHtml('Tap below to finish creating your DuoSync account. This link works once and expires in 24 hours.'),
      { label: 'Verify email', url }
    ),
  };
}

export function passwordResetEmail(to: string, token: string): OutgoingEmail {
  const url = `${getAppUrl()}/?reset=${encodeURIComponent(token)}`;
  return {
    to,
    subject: 'Reset your DuoSync password',
    text: `Reset your DuoSync password (link valid for 1 hour, works once):\n${url}\n\nIf you did not ask for this, ignore this email.`,
    html: layout(
      'Reset your password',
      escapeHtml('Use the button below to choose a new password. This link works once and expires in 1 hour.'),
      { label: 'Reset password', url }
    ),
  };
}

export function vitalsReminderEmail(to: string, displayName?: string): OutgoingEmail {
  const url = `${getAppUrl()}/?open=health`;
  const greeting = displayName?.trim() ? `Hi ${displayName.trim()}, time` : 'Time';
  const body = `${greeting} for your daily check-in. Log today’s weight, steps, sleep and hydration on DuoSync.`;
  return {
    to,
    subject: 'Daily check-in reminder — DuoSync',
    text: `${body}\n\nOpen Health Dashboard:\n${url}\n\nYou can manage email reminders in DuoSync → Account & Settings.`,
    html: layout(
      'Time for your daily check-in',
      escapeHtml(body),
      { label: 'Open Health Dashboard', url },
      'You can adjust or turn off email reminders anytime in Account & Settings.'
    ),
  };
}

export function outfitReminderEmail(to: string, senderName: string, message: string, occasion?: string): OutgoingEmail {
  const url = `${getAppUrl()}/?open=notifications`;
  const who = senderName.trim() || 'Your partner';
  const occText = occasion && occasion !== '-' ? ` for ${occasion}` : '';
  const body = `${who}’s fit suggestion${occText} is waiting for your answer: “${message}”`;
  return {
    to,
    subject: `Reminder: ${who}’s fit is waiting — DuoSync`,
    text: `${body}\n\nOpen Notifications:\n${url}`,
    html: layout(
      `Reminder: ${who}’s fit is waiting`,
      escapeHtml(body),
      { label: 'Open Notifications', url },
      'You asked DuoSync to remind you about this fit.'
    ),
  };
}

export function testReminderEmail(to: string, displayName?: string): OutgoingEmail {
  const url = `${getAppUrl()}/?open=health`;
  const greeting = displayName?.trim() ? `Hi ${displayName.trim()}, your` : 'Your';
  const body = `${greeting} DuoSync email reminders are active. Daily check-ins and fit reminders will be delivered to this inbox.`;
  return {
    to,
    subject: 'DuoSync email reminders test',
    text: `${body}\n\nOpen DuoSync:\n${url}`,
    html: layout('Email reminders are ready', escapeHtml(body), { label: 'Open DuoSync', url }),
  };
}

export function cycleReminderEmail(to: string, displayName: string, predictedStartDate: string): OutgoingEmail {
  const url = `${getAppUrl()}/?open=health`;
  const greeting = displayName.trim() ? `Hi ${displayName.trim()},` : 'Hi there,';
  const body = `${greeting} your next period is expected in 2 days (${predictedStartDate}). Take care and check in anytime on DuoSync.`;
  return {
    to,
    subject: 'Cycle check-in — period expected in 2 days',
    text: `${body}\n\nOpen Health Dashboard:\n${url}\n\nYou can manage cycle reminder settings in DuoSync → Health Dashboard → Cycle Settings.`,
    html: layout(
      'Period expected in 2 days',
      escapeHtml(body),
      { label: 'Open Health Dashboard', url },
      'You can adjust or turn off cycle reminders anytime in Health Dashboard → Cycle Settings.'
    ),
  };
}

export function partnerCycleReminderEmail(
  to: string,
  partnerName: string,
  predictedStartDate: string
): OutgoingEmail {
  const url = `${getAppUrl()}/?open=health`;
  const who = partnerName.trim() || 'your partner';
  const body = `Heads up: ${who}’s next period is predicted in 2 days (${predictedStartDate}). A little extra warmth, rest support, and patience can go a long way.`;
  return {
    to,
    subject: `Heads up for ${who} — period expected in 2 days`,
    text: `${body}\n\nOpen Health Dashboard:\n${url}\n\nYou can manage partner cycle alerts anytime on DuoSync.`,
    html: layout(
      'Cycle heads-up',
      escapeHtml(body),
      { label: 'Open Health Dashboard', url },
      'Manage partner cycle alerts anytime in DuoSync → Cycle.'
    ),
  };
}

export function partnerCycleAlertEmail(
  to: string,
  partnerName: string,
  headline: string,
  detail: string
): OutgoingEmail {
  const url = `${getAppUrl()}/?open=health`;
  const who = partnerName.trim() || 'Your partner';
  const cleanHeadline = headline.trim() || 'shared a cycle update';
  const cleanDetail = detail.trim() || 'Open DuoSync to check in and send support.';
  const textBody = `${who} ${cleanHeadline}.\n\n${cleanDetail}\n\nOpen Health Dashboard:\n${url}`;
  const htmlBody = `<p style="margin:0 0 12px">${escapeHtml(`${who} ${cleanHeadline}.`)}</p><p style="margin:0;color:#d4d4d8">${escapeHtml(cleanDetail)}</p>`;
  return {
    to,
    subject: `${who} ${cleanHeadline} — DuoSync`,
    text: textBody,
    html: layout(
      `${who} · Cycle Update`,
      htmlBody,
      { label: 'Send a Care Check-in', url },
      'Sent because partner cycle email alerts are enabled in DuoSync.'
    ),
  };
}

export function careRoutineReminderEmail(
  to: string,
  routineName: string,
  highlightedProduct: string | null,
  bodyLine: string
): OutgoingEmail {
  const url = `${getAppUrl()}/?open=skin`;
  const subject = highlightedProduct
    ? `${routineName}: ${highlightedProduct} — DuoSync`
    : `${routineName} reminder — DuoSync`;
  return {
    to,
    subject,
    text: `${bodyLine}\n\nOpen Care Routine:\n${url}`,
    html: layout(
      routineName,
      escapeHtml(bodyLine),
      { label: 'Open Care Checklist', url },
      'Sent because routine email reminders are enabled in DuoSync.'
    ),
  };
}

export function dateAlertEmail(opts: {
  to: string;
  subject: string;
  headline: string;
  bodyLine: string;
  ctaLabel?: string;
  path?: string;
}): OutgoingEmail {
  const url = `${getAppUrl()}${opts.path || '/?open=dates'}`;
  const label = opts.ctaLabel || 'Open Dates';
  return {
    to: opts.to,
    subject: opts.subject,
    text: `${opts.headline}\n\n${opts.bodyLine}\n\n${label}:\n${url}`,
    html: layout(
      opts.headline,
      escapeHtml(opts.bodyLine),
      { label, url },
      'Sent because Date email alerts are enabled in DuoSync Settings.'
    ),
  };
}
