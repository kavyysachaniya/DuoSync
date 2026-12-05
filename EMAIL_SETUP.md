# Email Setup for DuoSync (`duosync18@gmail.com` & Resend)

DuoSync sends three kinds of email:
1. **Forgot password / Reset password** — triggered from the **Forgot password?** button on the Sign In screen (`1 hour`, single-use link).
2. **Daily & outfit reminders** — triggered on schedule (`/api/cron/reminders`) when a user enables **Email Reminders** in **Account & Settings → App Preferences** (or during onboarding).
3. **Confirm your email** — sent when new accounts sign up (when email verification is enabled).

DuoSync supports **Gmail SMTP (App Password)** using `duosync18@gmail.com` with no custom domain required, or **Resend** if you have a custom domain.

---

## Read This First

- **Email verification toggles automatically.** Once either `GMAIL_USER` + `GMAIL_APP_PASSWORD` or `RESEND_API_KEY` + `EMAIL_FROM` is set, new sign-ups are asked to confirm their email before signing in. Existing already-verified accounts are not affected.
- **Only want Forgot Password + Email Reminders without verification?** Also set `EMAIL_VERIFICATION=off` in Vercel environment variables.
- **Keep secrets out of Git.** Never commit `GMAIL_APP_PASSWORD`, `RESEND_API_KEY`, `CRON_SECRET`, or `.env`.

---

## Option A: Free Gmail Setup (`duosync18@gmail.com`) — No Domain Needed

### 1. Turn on 2-Step Verification on `duosync18@gmail.com`
1. Sign into the Google Account for `duosync18@gmail.com` at [myaccount.google.com](https://myaccount.google.com).
2. Go to **Security → How you sign in to Google → 2-Step Verification** and turn it **ON** (Google requires this before generating App Passwords).

### 2. Generate a Google App Password
1. In Google Account search (or **Security → 2-Step Verification → App passwords**), open **App passwords**.
2. Enter an app name such as `DuoSync` and click **Create**.
3. Copy the 16-character App Password (spaces do not matter; DuoSync strips spaces automatically). Keep it secret.

> Note: Gmail free accounts typically allow up to ~500 emails/day, which is more than enough for personal/couple notifications, password resets, and reminders.

### 3. Add the Variables in Vercel
Go to **Vercel → DuoSync project → Settings → Environment Variables** (add for **Production**, and Preview if desired):

| Name | Value | Required |
|---|---|---|
| `GMAIL_USER` | `duosync18@gmail.com` | Yes (for Gmail) |
| `GMAIL_APP_PASSWORD` | 16-character App Password from Step 2 | Yes (for Gmail) |
| `EMAIL_FROM` | `DuoSync <duosync18@gmail.com>` | Optional (defaults to `DuoSync <GMAIL_USER>`) |
| `APP_URL` | `https://duosync18.vercel.app` (your live URL; builds links) | Yes |
| `CRON_SECRET` | Random string ≥ 16 chars (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`) | Yes for scheduled reminders |
| `EMAIL_VERIFICATION` | `off` to skip sign-up verification while keeping Reset & Reminders active | Optional |

### 4. Apply Database Migration & Redeploy
If updating from an earlier version, ensure database migrations (`0008_email_reminders.sql`) are applied:
```bash
npm run db:migrate
```
Then trigger a redeploy in **Vercel → Deployments → ⋯ → Redeploy** so the new environment variables take effect.

---

## Option B: Resend Setup (Optional Custom Domain)

If you own a domain (e.g. `kavysachaniya.com`), you can send via [Resend](https://resend.com) (free tier: 100 emails/day, 3,000/month):

1. Create an account at [resend.com](https://resend.com).
2. **Domains → Add Domain** (use a subdomain like `mail.yourdomain.com`) and add the DNS records at your registrar/Vercel DNS, then verify.
3. **API Keys → Create API Key** (Sending access).
4. Set in Vercel:
   - `RESEND_API_KEY` = your Resend API key
   - `EMAIL_FROM` = `DuoSync <hello@mail.yourdomain.com>`
   - `APP_URL`, `CRON_SECRET`, and optional `EMAIL_VERIFICATION` as above.

*(If both Resend and Gmail variables are set at the same time, Resend takes priority.)*

---

## Scheduled Daily & Fit Email Reminders

`vercel.json` configures a Vercel Schedule hitting `/api/cron/reminders` every 15 minutes with `Authorization: Bearer <CRON_SECRET>`:
- **Daily Check-in Reminders**: Users who switch **Email Reminders** ON in **Account & Settings → App Preferences** receive one check-in email per day around their chosen **Reminder time** in their saved timezone.
- **Fit Reminders ("Remind me again")**: When a user taps **Remind me again** on a partner's fit suggestion notification and has **Email Reminders** ON, an email reminder is delivered when due alongside in-app/push alerts.

---

## Testing Everything

1. **Test Reminder Emails**:
   - Open DuoSync → **Account & Settings → App Preferences**.
   - Turn ON **Email Reminders**.
   - Tap **Send test email** and confirm `"DuoSync email reminders test"` arrives in your inbox.
2. **Test Forgot Password**:
   - Sign out (or open an incognito window), go to **Sign In**, tap **Forgot password?**, enter an existing account email, and submit.
   - Check the email inbox for `"Reset your DuoSync password"`, click the button, set a new ≥ 12-char password, and sign in.
3. **Test Verification (if `EMAIL_VERIFICATION` is not `off`)**:
   - Create an account with an alternate email → open `"Verify your DuoSync email"` → click **Verify email** (or use **Resend verification email** on Sign In if lost).

---

## Troubleshooting

| Symptom | Likely Cause & Fix |
|---|---|
| `"Email delivery is not configured on this server yet."` | `GMAIL_USER` + `GMAIL_APP_PASSWORD` (or `RESEND_API_KEY` + `EMAIL_FROM`) missing in Vercel, or server was not redeployed after adding them. |
| `[email] Gmail SMTP delivery failed: Invalid login` | Using regular Gmail password instead of a 16-character Google **App Password**, or 2-Step Verification is disabled on `duosync18@gmail.com`. |
| Forgot password link opens the wrong URL or fails | Check `APP_URL` matches your live HTTPS URL with no trailing slash. |
| Scheduled email reminders don't arrive | Check `CRON_SECRET` is set in Vercel, Vercel Schedules is active, and **Email Reminders** switch is turned ON in Account & Settings. |
