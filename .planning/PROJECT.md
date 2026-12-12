# DuoSync

## What This Is

DuoSync is a shared two-partner lifestyle Progressive Web App (React 19 + Vite + TypeScript frontend, Express + Neon PostgreSQL API, Web Push + Nodemailer reminders, Neon Object Storage media). Two partner accounts share one workspace with strict server-enforced ownership, real-time 4-second delta sync, and gender-contextual dashboards (`His Dashboard` / `Her Dashboard`) across Health, Skin, and Fits.

## Core Value

Both partners stay effortlessly in sync across daily health vitals, care routines, and shared outfits with zero clutter, obsidian minimalism, and strict per-account privacy.

## Active Milestone Focus (v3.3.x → v3.4.0)

Integrating a full, supportive Period & Cycle Tracker cleanly at the bottom of Her Health Dashboard (`profile.gender === 'female'`) while preserving DuoSync's two-partner read-only transparency, notification system, and database integrity.

## Constraints & Architecture Invariants

- Server decides identity & authorization via `resolveWorkspaceMember(userId)` — never trust client-supplied user/workspace/gender flags.
- Shared pure domain calculations live in `shared/` and run identically in both client UI and Express API / PGlite tests.
- Obsidian `#000000` / `#0A0A0F` dark surface system with pastel Her accent (`#f4a0c1`), 44px minimum touch targets, `Sheet` dialogs, and zero breaking changes to Health vitals, Skin, or Fits.
- Version stays within `3.x` series (next patch `3.3.1` or minor `3.4.0` matching `package.json`, `package-lock.json`, and `/api`).
