# DuoSync

A mobile-first app for two people: each partner has their own account and dashboard for daily health, a personal care shelf with per-bottle inventory, and a closet where you can send each other outfit ideas.

## What it does

- **Two real accounts per couple.** Each person registers, verifies their email and signs in separately. A private, single-use invitation code links them into one workspace.
- **His Dashboard / Her Dashboard.** You always see your own dashboard first and can switch to your partner's in read-only mode. Labels come from each person's saved gender, which is never used for permissions.
- **Health.** Weight, steps, sleep and water with daily goals and 7-day trends.
- **Care inventory.** Each product tracks every physical bottle: sealed backups, the one in use, finished and discarded bottles. It records purchase history (dates, price, store, order ref), shows a lifecycle timeline, flags low stock and expiry, and calculates usage duration only from real dates. It plugs into your AM/PM and weekly routine.
- **Fits.** Closet, outfits, and *suggest an outfit to your partner* with an occasion and either your own message or a varied suggested note. Suggestions land in a persistent activity inbox with unread badges, reactions and "save outfit".
- **Security.** Email verification, scrypt passwords (12+ characters), HttpOnly rotating refresh tokens with theft detection, logout-all, password reset, re-authentication before account deletion, database-backed rate limiting, and membership checks on every private endpoint.

## Stack

React 19 + TypeScript + Vite + Tailwind v4 + Motion · Express API on Vercel Functions · Neon Postgres + Neon Object Storage (private bucket, signed URLs) · Zod validation · Resend for email.

## Getting started

```bash
npm install
cp .env.example .env        # fill in DATABASE_URL (use a dev branch), JWT_SECRET, APP_URL
npm run db:migrate          # applies neon/migrations/*.sql
npm run dev                 # http://localhost:3000
```

No database handy? Run everything in-process:

```bash
npm run dev:local                                    # API + PGlite on :3101, mail outbox on :3102
DUOSYNC_API_PROXY=http://localhost:3101 npx vite --port 3100
```

## Scripts

| Command | What it does |
|---|---|
| `npm run lint` | Type-check |
| `npm test` | 75 API integration tests (identity, pairing, sessions, inventory, Fits, media rules) on an in-process Postgres |
| `npx tsx scripts/e2e-neon.ts` | Real API against the real dev database (needs `DUOSYNC_E2E_TARGET_HOST`) |
| `npx tsx scripts/storage-check.ts` | Upload/read/delete against the real private bucket |
| `npm run build` | Production build |
| `npm run db:migrate` | Apply pending migrations (never destructive) |
| `npm run db:reset` | **Guarded** reset of a disposable database (see docs) |
| `npm run audit:skin` | Browser screenshots + layout audit at 320–1440px (needs `dev:local` + vite) |

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): identity model, authorization, sessions, pairing, sync, skincare inventory, notifications, UI system
- [docs/ENV_SETUP.md](docs/ENV_SETUP.md): environment variables, email provider, migrations, safe reset, deployment

## Project layout

```
server/        Express API (auth, workspace, data, notifications, sync, upload)
shared/        Logic shared by API and UI (inventory lifecycle rules)
neon/migrations/  SQL schema
src/           React app (design/ motion tokens, components/ui primitives, state/ sync hook)
scripts/       migrate, guarded reset, local dev server, UI audit
tests/         API integration tests
```
