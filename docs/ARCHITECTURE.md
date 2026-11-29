# DuoSync architecture

## Identity model

- **One account = one `users` row** with an immutable UUID. A `user_profiles` row holds display name, goals and `gender` (`male` | `female` | NULL).
- **Gender is presentation only.** It decides the label: a male user's dashboard is "His Dashboard", a female user's is "Her Dashboard". It never decides authorization. NULL means the profile is incomplete; it is never guessed from a name or email.
- **Workspaces** group exactly two accounts through `workspace_members (workspace_id, user_id, role)`. A trigger caps membership at two, and a unique constraint keeps each user in at most one workspace. Who created the workspace or registered first carries no meaning.
- **Personal records are owned by user id**: `user_health_logs.user_id`, `care_products.owner_user_id`, `routine_completions.user_id`, `wardrobe_items.owner_user_id`, `outfits.owner_user_id`.
- **Sharing is explicit**: products, wardrobe items and outfits have `shared` + `workspace_id`. A check constraint requires a workspace for shared rows.

`server/membership.ts → resolveWorkspaceMember(userId, workspaceId?)` is the single authority for "who is this user's partner". Every private route uses it with the session's user id. Client-supplied owner, user, workspace or gender values are never trusted.

| Operation | Rule |
|---|---|
| Read a personal record | owner, or the owner's current workspace partner |
| Write a personal record | owner only |
| Write a shared record | either member of that workspace; only the owner may un-share |
| Health log / routine tick | always written to the caller's own account (no owner field is accepted) |

The API returns rows with a view-relative `profileSlot` (`self` / `partner` / `shared`) computed per request. The UI shows your own dashboard first and your partner's second (read-only). Switching dashboards never changes the session.

## Authentication & sessions

- Passwords: scrypt (N=16384, r=8, 64-byte key, random salt). At least 12 characters. Can't be a single repeated character or contain the email name.
- Email verification is required before a session is issued. Tokens are 256-bit random, stored as SHA-256, single-use (consumed atomically), expire after 24 hours, and resend has a 60-second cooldown. Verification is a POST from the app, so mail scanners that prefetch links cannot consume it.
- Password reset: 1-hour single-use token. On success all sessions are revoked.
- Sessions: a 15-minute HS256 access token held **in memory only**, plus a rotating refresh token in an `HttpOnly; SameSite=Strict; Path=/api` cookie (`Secure` in production). The refresh token is `<sessionId>.<secret>`, and only the hash is stored. Each refresh rotates it. Presenting an already-rotated token outside a 10-second double-tab grace window revokes the whole session family (theft detection).
- Every authenticated request also checks the server-side session row, so logout, logout-all, password change and reset take effect immediately.
- Account deletion requires re-entering the password within the last 10 minutes plus the literal confirmation `DELETE MY ACCOUNT`. The partner keeps their account, personal data and the workspace.
- Rate limits are stored in the database (they hold across serverless instances) for register, login (per IP and per email), resend, forgot/reset, invitations, uploads and suggestions.
- No permissive CORS. Security headers on every API response. Errors are mapped centrally, and database constraint failures become 4xx without leaking SQL.

## Pairing

1. A verified member creates an invitation. The server generates a 10-symbol CSPRNG code (`XXXXX-XXXXX`, about 49 bits) and stores only its hash, valid for 48 hours. Creating a new one revokes the old.
2. The joiner (verified, profile complete, not already in a workspace) previews the code and sees the inviter's name and masked email.
3. The joiner explicitly accepts. In one transaction the invitation is claimed (`UPDATE … WHERE used_at IS NULL … RETURNING`), membership is inserted (the capacity trigger locks the workspace row), and the inviter is notified.

Invalid, expired, reused, self, duplicate and concurrent attempts are rejected. Unlinking removes membership only: shared items revert to their owners and nobody's account is deleted.

## Synchronisation

Each user and workspace row has a `data_version` drawn from one Postgres sequence, and every mutation bumps it. `GET /api/sync/poll` returns `max(my version, partner's version, workspace version)`, scoped by membership. The client polls every 4 seconds while visible, and refetches `GET /api/sync/all` only when the version differs. `sync/all` reads the version *before* the data, so a concurrent write always triggers another fetch. Responses for a different account than the one currently signed in are discarded. Sign-out and account switches clear all private browser state.

## Skincare inventory

- `care_products` is the catalogue entry (name, brand, category, size, image, routine schedule).
- `care_product_units` holds each physical bottle: status `sealed | in_use | finished | discarded`, ordered / delivered / opened / expiry / finished / discarded dates, price, original price, store, order ref, batch, remaining %, and `estimated_fields`.
- `care_product_events` is an audit trail (purchased, opened, finished, discarded, edited, archived, restored).
- Lifecycle rules live in `shared/inventory.ts` and are used by both API and UI. Database CHECK constraints make contradictory states impossible (for example sealed with a finish date), and a partial unique index allows only one in-use bottle per product.
- "Expired" is derived from `expiry_on` and never stored, so it cannot drift.
- Usage duration is computed only from recorded opened and finished dates. Averages state how many bottles they're based on and whether any date is approximate. Unknown dates stay empty.
- Opening a backup while another bottle is in use returns `current_in_use`. The UI offers "finish current & open", done atomically. Finishing the last bottle with no backup creates one deduplicated `inventory_low` notification. The product stays in the routine.
- Expiry reminders are created once per bottle (deduplicated) for bottles expiring within 30 days.

## Notifications & outfit suggestions

- `notifications (recipient_id, sender_id, type, payload, dedupe_key, read_at, expires_at)`, with `UNIQUE(recipient_id, dedupe_key)` and a 90-day retention. Types: `outfit_suggestion`, `partner_joined`, `partner_left`, `inventory_low`, `product_expiring`, `routine_update`.
- `outfit_suggestions` stores sender, recipient, outfit, occasion, the **final message text**, whether it was custom or from a template, the template id, the reaction and the saved copy. Reopening never regenerates the message.
- The recipient is always the sender's workspace partner, decided by the server. Only your own (or shared) outfits can be sent. Only the recipient can read, react to or save a suggestion.
- `notification_templates` holds separate collections for male and female senders, generic and per-occasion (seeded by `server/messageTemplates.ts`). Selection prefers occasion-specific wording and excludes the last 12 templates sent to the same recipient. A custom message overrides the template.
- Duplicate protection: an identical suggestion within 2 minutes returns the existing one.

## Media (Neon Object Storage)

- `media_objects (id, owner_user_id, kind, object_key, content_type, byte_size)` stores metadata only. A check constraint ties each `object_key` to `<kind>/<owner_user_id>/…`.
- References: `user_profiles.avatar_media_id`, `care_products.image_media_id`, `wardrobe_items.image_media_id`, `outfits.cover_media_id`, all `ON DELETE SET NULL`.
- Upload: authenticated, rate limited, type detected from magic bytes, 2.5 MB limit. If the database insert fails, the stored object is deleted again.
- Attach: only your own upload, of the matching kind, and only to a record you can write.
- Read: presigned GET URLs (2-hour lifetime, signed at the top of the hour so browsers can cache them), issued only alongside records the viewer may already read. `GET /api/media/:id/url` serves the owner and the owner's partner only, and reports a missing object as 404.
- Delete: replacing an image, deleting its record, or deleting the account removes the object. Storage errors are logged, never treated as success.

## UI system

- `src/design/motion.ts`: one set of durations, easing, springs and variants (sheet, fade, list, press). Animations use transform and opacity only, and `useReducedMotion` swaps them for opacity-only changes.
- `src/components/ui`: `Button`, `Sheet` (bottom sheet on phones, centred dialog from 640px), `Field` / `TextInput` / `TextArea`, `Badge`, `Skeleton`, `InlineError`, toasts.
- Global CSS tokens and typography rules: balanced headings, `text-wrap: pretty`, no `break-all`, `.break-anywhere` only for emails and codes, and `.hit-44` for 44px touch targets on compact chips.
