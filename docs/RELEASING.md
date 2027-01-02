# Releasing DuoSync

## Version numbers

- `package.json` `version` is the single source of truth for the release version.
- The app displays it in Account & Settings (injected at build time by `vite.config.ts`).
- The API reports it at `GET /api` (read from `package.json` by `server/app.ts`).
- `package-lock.json` repeats it in two places; `npm run release` keeps everything in step.

Sequence (`shared/version.ts`):
- `3.x` legacy series: `3.1.0 → 3.1.1 → … → 3.9.9`
- `4.x` Dates series: `3.9.9 → 4.0.0 → 4.0.1 → … → 4.9.9`
- `5.x` Questions & Connection series: `4.9.9 → 5.0.0 → 5.0.1 → … → 5.9.9`

Each bump advances patch `0–9` and then rolls to the next minor (`4.0.9 → 4.1.0`).
Every production push/deployment to `main` is a **release** and must bump the version once with `npm run release` before committing and pushing. Local development saves, tests, and local builds never change it.

## Release steps

1. Make sure `npm run lint`, `npm test`, and `npm run build` pass.
2. Bump the version **before committing**: run `npm run release` (or preview first with `npm run release -- --dry-run`). If multiple commits/pushes shipped without bumping, run `npm run release` once per missed release to stay in sync.
3. Keep the version note in `README.md` aligned if needed.
4. New `neon/migrations/*.sql` files are applied automatically during production builds (`npm run build`), or manually beforehand with `npm run db:migrate`. Migrations are additive so live instances stay compatible.
5. If the release adds environment variables, set them in Vercel first (see `.env.example`).
6. Commit (`package.json` and `package-lock.json` included), merge to `main`, and push. Vercel deploys `main`.
7. Check the deployment: `GET /api` and Account & Settings show the new version.

Rolling back: redeploy the previous build in Vercel. Database changes stay; they are additive.
Deployments never sign anyone out as long as `JWT_SECRET` stays the same.
