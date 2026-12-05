# Environment & operations

## Variables

See [`.env.example`](../.env.example). In production (`NODE_ENV=production` or `VERCEL_ENV=production`) the server refuses to start auth flows without `JWT_SECRET` (≥32 chars), `APP_URL`, and an email provider.

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | Postgres / Neon connection string |
| `JWT_SECRET` | prod | Signs 15-minute access tokens. Dev uses a random per-process secret if unset. |
| `APP_URL` | prod | Base URL for links in verification / reset / reminder emails |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` | alt email | Gmail SMTP sender (`duosync18@gmail.com` + Google App Password; see `EMAIL_SETUP.md`) |
| `RESEND_API_KEY`, `EMAIL_FROM` | prod email | Resend API email delivery (or `EMAIL_FROM` override for Gmail) |
| `EMAIL_VERIFICATION` | no | Normally leave unset: verification is required once Gmail or Resend is configured, and skipped (accounts marked verified at sign-up) until then. `on` / `off` force it either way. |
| `ALLOWED_ORIGINS` | no | Cross-origin API callers (normally empty) |
| `MEDIA_BUCKET`, `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION` | for photos | Neon Object Storage (private bucket). Without them uploads return 503 and items simply have no photo. |

There are no fallback secrets in code. The old `ADMIN_SECRET` and the HTTP reset endpoint are gone.

## Email provider (Resend)

1. Create an account at resend.com and verify your sending domain (DNS records).
2. Create an API key with "Sending access".
3. Set `RESEND_API_KEY` and `EMAIL_FROM="DuoSync <hello@your-domain>"` in Vercel (Production and Preview).
4. Set `APP_URL` to the deployed URL, for example `https://duosync.example.com`.

Delivery is never faked. If Resend rejects a message, the API reports `emailSent: false` and the user can resend after the 60-second cooldown. Without a provider in development, the email body (including the link) is printed to the server console.

## Object storage (Neon)

Photos (profile, wardrobe, outfit covers, skincare) are uploaded through `POST /api/media`. The server checks the real file type from its bytes (JPEG, PNG or WebP only, 2.5 MB max) and writes it to the private bucket at `<kind>/<userId>/<uuid>.<ext>`. Postgres keeps only the key and metadata in `media_objects`. Browsers never see storage credentials. They get presigned GET URLs that last 2 hours, and the server only issues one when the viewer may see the record (the owner, or their current partner). Replacing or deleting a record, or deleting an account, removes the stored object.

Credentials are per branch. In the Neon Console open **Connect → Storage → Parameters only**. Copy `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID` (token_id) and `AWS_SECRET_ACCESS_KEY` into `.env`, or into Vercel for deployments. Then verify against the real bucket:

```bash
npx tsx scripts/storage-check.ts     # upload, HEAD, signed GET, unsigned GET refused, delete
```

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
npm run audit:skin  # with dev:local + vite running: screenshots + layout audit at 320–1440px
DUOSYNC_E2E_TARGET_HOST=<db host> npx tsx scripts/e2e-neon.ts   # real API against the real dev database (creates and deletes throwaway accounts)
```

## Network note

Some networks' DNS servers refuse to resolve `*.neon.tech` database hosts (`getaddrinfo ENOTFOUND`). Public resolvers return them normally. If you hit this locally, switch the machine's DNS to a public resolver such as 1.1.1.1 or 8.8.8.8. Deployed environments are not affected.

## Deploying to Vercel

`vercel.json` routes `/api/*` to the Express app in `api/index.ts` and everything else to the SPA.

Production uses its **own** database and storage credentials, never the development branch:

1. In Neon, create a separate branch or project for production. Use its connection string, and create a storage credential on that branch (credentials are branch-scoped).
2. In Vercel → Project → Settings → Environment Variables, scope **Production** only: `DATABASE_URL` (production), `JWT_SECRET` (new random value, not the dev one), `APP_URL` (the production URL), `RESEND_API_KEY`, `EMAIL_FROM`, `MEDIA_BUCKET` and the four `AWS_*` values from the production branch. Give Preview deployments the development values.
3. Run `npm run db:migrate` once with the production `DATABASE_URL` (never `db:reset`; add that host to `DUOSYNC_PRODUCTION_HOSTS` so reset refuses it).
4. Deploy. Without an email provider, production registration is refused instead of creating accounts that can never be verified.
