# Environment & operations

## Variables

See [`.env.example`](../.env.example). In production (`NODE_ENV=production` or `VERCEL_ENV=production`) the server refuses to start auth flows without `JWT_SECRET` (≥32 chars), `APP_URL`, and an email provider.

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | Postgres / Neon connection string |
| `JWT_SECRET` | prod | Signs 15-minute access tokens. Dev uses a random per-process secret if unset. |
| `APP_URL` | prod | Base URL for links in verification / reset emails |
| `RESEND_API_KEY`, `EMAIL_FROM` | prod | Email delivery |
| `ALLOWED_ORIGINS` | no | Cross-origin API callers (normally empty) |
| `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` or `CLOUDINARY_*` | no | Image storage |

There are no fallback secrets in code. The old `ADMIN_SECRET` and the HTTP reset endpoint are gone.

## Email provider (Resend)

1. Create an account at resend.com and verify your sending domain (DNS records).
2. Create an API key with "Sending access".
3. Set `RESEND_API_KEY` and `EMAIL_FROM="DuoSync <hello@your-domain>"` in Vercel (Production and Preview).
4. Set `APP_URL` to the deployed URL, for example `https://duosync.example.com`.

Delivery is never faked. If Resend rejects a message, the API reports `emailSent: false` and the user can resend after the 60-second cooldown. Without a provider in development, the email body (including the link) is printed to the server console.

## Database migrations

Schema lives in `neon/migrations/*.sql` and is applied in order, recorded in `schema_migrations`:

```bash
npm run db:migrate
```

`migrate` never drops anything. It refuses to run on a database that still has the pre-v3 `partner1/partner2` schema; such a database needs the guarded reset below.

## Resetting a development database

`scripts/reset-database.ts` erases all users, workspaces, memberships, invitations, personal records, notifications and sessions, keeps the schema, then re-applies migrations. It refuses unless **every** condition holds:

- `CONFIRM_DUOSYNC_RESET=YES`
- `DUOSYNC_RESET_TARGET_HOST` equals the exact host it prints for `DATABASE_URL`
- `NODE_ENV`, `VERCEL_ENV` and `DUOSYNC_ENV` are not `production`
- the host is not listed in `DUOSYNC_PRODUCTION_HOSTS`, and neither host nor database name contains "prod"

```bash
npm run db:reset                       # prints the target and why it refuses
CONFIRM_DUOSYNC_RESET=YES DUOSYNC_RESET_TARGET_HOST=ep-xxxx-pooler.region.aws.neon.tech npm run db:reset
```

Recommended: create a Neon branch for development, point a local `.env` at it, and reset only that branch.

## Local development without any database

```bash
npm run dev:local                                   # API on :3101 with in-process Postgres (PGlite), mail outbox on :3102
DUOSYNC_API_PROXY=http://localhost:3101 npx vite --port 3100
```

`dev:local` never reads `.env`, so it cannot reach a real database. Verification emails can be read at `http://localhost:3102/outbox`.

## Checks

```bash
npm run lint       # TypeScript
npm test           # API integration tests on PGlite (identity, security, skincare, Fits)
npm run build
npm run audit:ui   # with dev:local + vite running: screenshots + layout audit at 320–1440px
```

## Deploying to Vercel

`vercel.json` routes `/api/*` to the Express app in `api/index.ts` and everything else to the SPA. Set the variables above, run `npm run db:migrate` against the production database once, then deploy.
