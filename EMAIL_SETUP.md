# Free email setup for DuoSync

DuoSync sends two kinds of email: **confirm your email** (new accounts) and **reset your password**. The app already
supports [Resend](https://resend.com), so no code is needed to send them.

**Cost:** Resend's free plan allows 100 emails a day and 3,000 a month (checked December 2026).
**You need:** a domain you own, such as `kavysachaniya.com`. Without one, Resend cannot email your partner or other
users. See [No domain](#no-domain).

---

## Read this first

- **Confirmation switches on by itself.** Once the key and sender address are set, new accounts must confirm their
  email before they can sign in. Existing accounts are not affected.
- **Only want password-reset emails?** Also set `EMAIL_VERIFICATION` to `off`.
- **Two buttons are missing from the app.** There is no "Forgot password?" button and no "Resend confirmation email"
  button. The server and the reset screen exist; the buttons do not. Add them before turning email on, otherwise
  nobody can ask for a reset, and someone whose confirmation email is lost has no way to get another.

---

## Setup

### 1. Create a Resend account
Sign up at [resend.com](https://resend.com).

### 2. Add your domain
In Resend: **Domains → Add Domain**. Use a subdomain, for example `mail.kavysachaniya.com`, so that email problems
never affect your main website's domain.

### 3. Add the DNS records
Resend now shows a few DNS records. Add each one, exactly as shown, wherever your domain's DNS is managed
(the registrar you bought it from, or Vercel → Domains if its nameservers point to Vercel).

- Copy the **type**, **name** and **value** of every record. Some DNS panels add your domain to the name
  automatically, so check you do not end up with it twice.
- Then press **Verify** in Resend. It usually takes minutes, sometimes a few hours.
- Optional, helps delivery: a TXT record named `_dmarc` for the same domain with the value `v=DMARC1; p=none;`

### 4. Create an API key
In Resend: **API Keys → Create API Key**. Permission: **Sending access**. Copy the key; it is shown only once.

Never paste the key into a chat or commit it to git.

### 5. Add the variables in Vercel
Vercel → project `duo-sync` → **Settings → Environment Variables** → environment **Production**.

| Name | Value |
|---|---|
| `RESEND_API_KEY` | the key from step 4 |
| `EMAIL_FROM` | `DuoSync <hello@mail.kavysachaniya.com>` (an address on the domain you verified) |
| `APP_URL` | `https://duosync18.vercel.app` (check it exists; email links are built from it) |
| `EMAIL_VERIFICATION` | optional: `off` to send reset emails without requiring confirmation |

The sender address does not need a real mailbox for sending. People cannot reply to it unless you create one.

### 6. Redeploy
Variables apply only to new deployments: Vercel → **Deployments** → newest one → **⋯ → Redeploy**.

---

## Test it

1. On the live site, create an account with a second email address of yours.
2. A "Verify your DuoSync email" message should arrive. Check the spam folder too.
3. Open its link, then sign in.
4. In Resend → **Emails** you can see whether each message was delivered.

Confirmation links work once and for 24 hours; reset links work once and for 1 hour. The app waits 60 seconds before
sending the same person another one.

## If something goes wrong

| What you see | Likely cause |
|---|---|
| "Email delivery is not configured on this server" | `RESEND_API_KEY` or `EMAIL_FROM` missing, or no redeploy after adding them |
| No email arrives | Domain not verified yet, or `EMAIL_FROM` is on a different domain. Vercel → Logs shows `[email] Resend rejected message` with the reason |
| Link opens the wrong site or fails | `APP_URL` is wrong |
| Sending stops for the day | The 100-a-day free limit was reached |

## Turning it off again
Remove `RESEND_API_KEY` and `EMAIL_FROM` (or set `EMAIL_VERIFICATION` to `off`) and redeploy.

An account created while confirmation was on, and never confirmed, still cannot sign in. Completing a password reset
also confirms the email, once the "Forgot password?" button exists.

## No domain?
- **Buy one** (a small yearly fee, so not free).
- **Send from a Gmail account** with an app password: free and no domain, but limited to a few hundred emails a day
  and it needs a code change in DuoSync (`server/email.ts` only speaks to Resend today).
