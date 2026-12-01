# Releasing DuoSync

## Version numbers

- `package.json` `version` is the only place the version is set.
- The app shows it in Account & Settings (injected at build time by `vite.config.ts`).
- The API reports it at `GET /api` (read from `package.json` by `server/app.ts`).
- `package-lock.json` repeats it; the release script keeps the two in step.

Sequence: `3.1.0 → 3.1.1 → … → 3.1.9 → 3.2.0 → … → 3.9.9`. The script stops there: `4.0.0` is reserved for the
Dates section and is written by hand when that ships.

A new version marks a **release** (something deployed to users). Development saves, tests and builds never change it.

## Release steps

1. Make sure `npm run lint`, `npm test` and `npm run build` pass.
2. `npm run release` (preview with `npm run release -- --dry-run`). Skip this for 3.1.0, which is already set.
3. If the release adds files in `neon/migrations`, apply them **before** deploying: `npm run db:migrate`.
   Migrations only add things, so the version that is already live keeps working.
4. If the release adds environment variables, set them in Vercel first (see `.env.example`).
5. Commit, merge to `main` and push. Vercel deploys `main`.
6. Check the deployment: `GET /api` shows the new version.

Rolling back: redeploy the previous build in Vercel. Database changes stay; they are additive.
Deployments never sign anyone out as long as `JWT_SECRET` stays the same.
