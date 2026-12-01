# Push notifications and daily reminders

DuoSync uses the browser's own Web Push (VAPID) through the `web-push` package. No Firebase or paid service.

## What is sent
- The daily check-in: "Time for your daily check-in. Log your vitals on DuoSync."
- A partner's outfit suggestion, their answer to yours, and "Remind me again".
- A test message from Account & Settings, to your own devices only.

Turning "Daily Reminders" off stops the daily check-in. "Stop notifications on this device" stops everything on it.
Signing out stops pushes to that browser.

## Parts
| Part | Where |
|---|---|
| Show and open notifications | `public/sw.js` (the existing service worker) |
| Permission and subscription | `src/services/push.ts`, `src/components/Reminders.tsx` |
| Endpoints (`/api/push/*`) | `server/push.ts` |
| Delivery, expired-device clean-up | `server/pushDelivery.ts` |
| Scheduling | `server/reminders.ts`, `server/cron.ts`, `schedules` in `vercel.json` |
| Tables | `neon/migrations/0006_push.sql` |

## Configuration
| Variable | Meaning |
|---|---|
| `VAPID_PUBLIC_KEY` | Given to browsers. |
| `VAPID_PRIVATE_KEY` | Secret. Server only. |
| `VAPID_SUBJECT` | Contact for push services: the site URL (`https://…`) or a `mailto:` address. |
| `CRON_SECRET` | Random, at least 16 characters. Protects `/api/cron/reminders`. |

Without them the app works normally and says notifications are not set up yet.

### Generate the keys (once)
```bash
npx web-push generate-vapid-keys
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"   # CRON_SECRET
```
Keep the same VAPID keys. Changing them invalidates every subscription (browsers re-subscribe the next time the app
is opened).

### Vercel
Project → Settings → Environment Variables → add all four for **Production**, then redeploy. Never commit them.

### Database
`npm run db:migrate` applies `0006_push.sql` (adds two tables).

## Scheduling
`vercel.json` declares a Vercel Schedule that calls `/api/cron/reminders` every 15 minutes with
`Authorization: Bearer <CRON_SECRET>`.
- On the free plan a run starts within 15 minutes after its slot, so reminders arrive up to about 15–30 minutes after
  the chosen time. Vercel Schedules is in beta.
- About 3,000 runs a month; the free plan allows 5,000 across the team.
- Each person is reminded at most once per local date, in their own timezone (daylight saving included). A run that is
  late still delivers within 3 hours; a failed delivery is retried by the next run.
- Check it in Vercel under Schedules: run it manually and expect `{"ok":true,…}`.

## Testing locally
```bash
npm run dev:local
DUOSYNC_API_PROXY=http://localhost:3101 npx vite --port 3100
```
`dev:local` makes throw-away keys and captures messages at `http://localhost:3102/pushes` instead of sending them.
To send real ones from your machine, run it with `DUOSYNC_REAL_PUSH=1`, open `http://localhost:3100` in Chrome,
turn on Daily Reminders in Account & Settings and press "Send test notification".
Run the job by hand: `curl -H "Authorization: Bearer local-cron-secret-0123456789" http://localhost:3101/api/cron/reminders`.

## Testing in production
1. Open the site on the phone. Android: Chrome. iPhone (iOS 16.4+): add to Home Screen first, open it from there.
2. Account & Settings → turn on Daily Reminders → allow notifications.
3. Press "Send test notification". It should arrive; tapping it opens DuoSync.
4. Set the reminder time a few minutes ahead and wait up to about 30 minutes.
5. Have your partner send an outfit suggestion; your phone should be notified.

## Troubleshooting
| Symptom | Check |
|---|---|
| "Notifications are not set up on the server yet" | The four variables, then redeploy. |
| Permission blocked | Allow notifications for the site in browser or phone settings. |
| iPhone offers nothing | The app must be opened from the Home Screen. |
| Test works, daily reminder does not | Vercel → Schedules; `CRON_SECRET` set before the last deploy. |
