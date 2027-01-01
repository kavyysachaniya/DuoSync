import { Router, Request, Response } from 'express';
import { z } from 'zod';
import {
  RESEND_COOLDOWN_SECONDS,
  RESET_TOKEN_TTL_SECONDS,
  REAUTH_WINDOW_SECONDS,
  VERIFY_TOKEN_TTL_SECONDS,
  ACCESS_TOKEN_TTL_SECONDS,
  isProduction,
  emailVerificationRequired,
} from './config.js';
import { sql, tx } from './db.js';
import {
  AuthenticatedRequest,
  auth,
  createSession,
  requireAuth,
  revokeAllSessions,
  revokeSessionByToken,
  rotateRefreshToken,
  signAccessToken,
} from './authn.js';
import { emailProviderConfigured, passwordResetEmail, sendEmail, verificationEmail } from './email.js';
import { buildMe } from './me.js';
import { detachMember } from './membership.js';
import { removeObjects } from './media.js';
import {
  clearDriveTokenCache,
  driveDriver,
  getWorkspaceDriveSession,
  revokeDriveRefreshToken,
} from './googleDrive.js';
import {
  HttpError,
  REFRESH_COOKIE,
  clearRefreshCookie,
  clientIp,
  fakeVerify,
  handler,
  hashPassword,
  parse,
  randomToken,
  rateLimit,
  readCookie,
  setRefreshCookie,
  sha256,
  validatePasswordStrength,
  verifyPassword,
  zEmail,
  zUuid,
} from './security.js';

export const authRouter = Router();

/** Browser-only guard for cookie-authenticated endpoints (SameSite=Strict is the primary CSRF defence). */
function requireClientHeader(req: Request): void {
  if (req.headers['x-duosync-client'] !== 'web') {
    throw new HttpError(400, 'Missing client header.', 'bad_client');
  }
}

async function issueSessionResponse(req: Request, res: Response, userId: string) {
  const session = await createSession(userId, String(req.headers['user-agent'] || ''));
  setRefreshCookie(res, session.refreshToken);
  return {
    accessToken: signAccessToken(userId, session.sessionId),
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    me: await buildMe(userId),
  };
}

async function createEmailToken(userId: string, kind: 'verify_email' | 'reset_password', ttlSeconds: number): Promise<string> {
  const token = randomToken(32);
  await sql`UPDATE email_tokens SET used_at = now() WHERE user_id = ${userId} AND kind = ${kind} AND used_at IS NULL`;
  await sql`
    INSERT INTO email_tokens (user_id, kind, token_hash, expires_at)
    VALUES (${userId}, ${kind}, ${sha256(token)}, now() + make_interval(secs => ${ttlSeconds}))
  `;
  return token;
}

/** Enforces the resend cooldown per user and kind. Returns false if still cooling down. */
async function cooldownElapsed(userId: string, kind: string): Promise<boolean> {
  const rows = await sql`
    SELECT 1 FROM email_tokens
    WHERE user_id = ${userId} AND kind = ${kind}
      AND created_at > now() - make_interval(secs => ${RESEND_COOLDOWN_SECONDS})
    LIMIT 1`;
  return rows.length === 0;
}

async function sendVerification(userId: string, email: string): Promise<boolean> {
  if (!(await cooldownElapsed(userId, 'verify_email'))) return false;
  const token = await createEmailToken(userId, 'verify_email', VERIFY_TOKEN_TTL_SECONDS);
  const result = await sendEmail(verificationEmail(email, token));
  return result.delivered;
}

// 1. REGISTER ────────────────────────────────────────────────────────────────
const registerSchema = z.object({
  email: zEmail,
  password: z.string().max(200),
  displayName: z.string().trim().max(50).optional(),
});

authRouter.post(
  '/register',
  handler(async (req, res) => {
    const body = parse(registerSchema, req.body);
    await rateLimit(`register:ip:${clientIp(req)}`, 10, 3600);

    const weak = validatePasswordStrength(body.password, body.email);
    if (weak) throw new HttpError(400, weak, 'weak_password');
    const verify = emailVerificationRequired();
    if (verify && isProduction && !emailProviderConfigured()) {
      throw new HttpError(503, 'Email delivery is not configured on this server, so accounts cannot be verified yet.', 'email_unavailable');
    }

    const existing = await sql`SELECT id, email_verified_at FROM users WHERE email = ${body.email}`;
    let emailSent = false;
    if (existing[0]) {
      // Same response either way so registration cannot be used to discover registered emails.
      if (verify && !existing[0].email_verified_at) emailSent = await sendVerification(existing[0].id, body.email);
    } else {
      const passwordHash = await hashPassword(body.password);
      const created = await tx(async (q) => {
        // With verification switched off (EMAIL_VERIFICATION=off) the account is usable immediately.
        const [u] = await q`INSERT INTO users (email, password_hash, email_verified_at)
                            VALUES (${body.email}, ${passwordHash}, ${verify ? null : new Date().toISOString()}) RETURNING id`;
        await q`INSERT INTO user_profiles (user_id, display_name) VALUES (${u.id}, ${body.displayName ?? ''})`;
        return u.id as string;
      }).catch((err: { code?: string; message?: string }) => {
        if (err?.code === '23505' || String(err?.message || '').includes('users_email_key')) return null; // lost a registration race
        throw err;
      });
      if (created && verify) emailSent = await sendVerification(created, body.email);
    }
    res.status(202).json({
      ok: true,
      needsVerification: verify,
      emailSent,
      message: verify ? 'Check your inbox for a verification link.' : 'Account ready. You can sign in now.',
    });
  })
);

// 2. VERIFY EMAIL ────────────────────────────────────────────────────────────
authRouter.post(
  '/verify-email',
  handler(async (req, res) => {
    const { token } = parse(z.object({ token: z.string().min(20).max(200) }), req.body);
    await rateLimit(`verify:ip:${clientIp(req)}`, 30, 900);
    const hash = sha256(token);
    // Single atomic transaction: only a live, unused token matches, and verifying the user commits together.
    await tx(async (q) => {
      const consumed = await q`
        UPDATE email_tokens SET used_at = now()
        WHERE token_hash = ${hash} AND kind = 'verify_email' AND used_at IS NULL AND expires_at > now()
        RETURNING user_id`;
      if (!consumed[0]) {
        throw new HttpError(400, 'This verification link is invalid, expired, or has already been used.', 'token_invalid');
      }
      await q`UPDATE users SET email_verified_at = coalesce(email_verified_at, now()), updated_at = now() WHERE id = ${consumed[0].user_id}`;
    });
    res.json({ ok: true });
  })
);

authRouter.post(
  '/resend-verification',
  handler(async (req, res) => {
    const { email } = parse(z.object({ email: zEmail }), req.body);
    await rateLimit(`resend:ip:${clientIp(req)}`, 10, 3600);
    await rateLimit(`resend:email:${email}`, 5, 3600);
    const rows = await sql`SELECT id, email_verified_at FROM users WHERE email = ${email}`;
    let emailSent = false;
    if (rows[0] && !rows[0].email_verified_at) emailSent = await sendVerification(rows[0].id, email);
    res.json({ ok: true, emailSent, cooldownSeconds: RESEND_COOLDOWN_SECONDS });
  })
);

// 3. LOGIN ───────────────────────────────────────────────────────────────────
authRouter.post(
  '/login',
  handler(async (req, res) => {
    const { email, password } = parse(z.object({ email: zEmail, password: z.string().min(1).max(200) }), req.body);
    await rateLimit(`login:ip:${clientIp(req)}`, 30, 900);
    await rateLimit(`login:email:${email}`, 8, 900);

    const [user] = await sql`SELECT id, password_hash, email_verified_at FROM users WHERE email = ${email}`;
    if (!user) {
      await fakeVerify(password);
      throw new HttpError(401, 'Incorrect email or password.', 'invalid_credentials');
    }
    if (!(await verifyPassword(password, user.password_hash))) {
      throw new HttpError(401, 'Incorrect email or password.', 'invalid_credentials');
    }
    if (!user.email_verified_at) {
      throw new HttpError(403, 'Please verify your email before signing in.', 'email_not_verified');
    }
    await sql`DELETE FROM sessions WHERE user_id = ${user.id} AND expires_at < now() - interval '7 days'`;
    res.json(await issueSessionResponse(req, res, user.id));
  })
);

// 4. REFRESH (rotating, HttpOnly cookie) ─────────────────────────────────────
authRouter.post(
  '/refresh',
  handler(async (req, res) => {
    requireClientHeader(req);
    const cookie = readCookie(req, REFRESH_COOKIE);
    if (!cookie) throw new HttpError(401, 'Not signed in.', 'no_session');
    let rotated: Awaited<ReturnType<typeof rotateRefreshToken>>;
    try {
      rotated = await rotateRefreshToken(cookie, String(req.headers['user-agent'] || ''));
    } catch (err) {
      // The cookie is dropped only when the session is truly over. A busy or failing server must leave it alone.
      if (err instanceof HttpError && err.status === 401) clearRefreshCookie(res);
      throw err;
    }
    const { userId, session } = rotated;
    // Sent first: if anything below fails, the browser still has the token that replaced its old one.
    setRefreshCookie(res, session.refreshToken);
    const me = await buildMe(userId);
    if (!me.user.emailVerified) throw new HttpError(403, 'Verify your email to continue.', 'email_not_verified');
    res.json({ accessToken: signAccessToken(userId, session.sessionId), expiresIn: ACCESS_TOKEN_TTL_SECONDS, me });
  })
);

// 5. LOGOUT / LOGOUT ALL ─────────────────────────────────────────────────────
authRouter.post(
  '/logout',
  handler(async (req, res) => {
    requireClientHeader(req);
    const cookie = readCookie(req, REFRESH_COOKIE);
    if (cookie) await revokeSessionByToken(cookie, 'logout');
    clearRefreshCookie(res);
    res.json({ ok: true });
  })
);

authRouter.post(
  '/logout-all',
  requireAuth,
  handler(async (req, res) => {
    await revokeAllSessions(auth(req).userId, 'logout_all');
    clearRefreshCookie(res);
    res.json({ ok: true });
  })
);

authRouter.get(
  '/sessions',
  requireAuth,
  handler(async (req, res) => {
    const { userId, sessionId } = auth(req);
    const rows = await sql`
      SELECT id, user_agent, created_at, last_used_at, expires_at
      FROM sessions
      WHERE user_id = ${userId} AND revoked_at IS NULL AND expires_at > now()
      ORDER BY coalesce(last_used_at, created_at) DESC
      LIMIT 20`;
    res.json({
      sessions: rows.map((r) => ({
        id: r.id as string,
        userAgent: (r.user_agent as string) || '',
        createdAt: new Date(r.created_at as string | Date).toISOString(),
        lastUsedAt: r.last_used_at ? new Date(r.last_used_at as string | Date).toISOString() : null,
        expiresAt: new Date(r.expires_at as string | Date).toISOString(),
        isCurrent: r.id === sessionId,
      })),
    });
  })
);

authRouter.delete(
  '/sessions/:id',
  requireAuth,
  handler(async (req, res) => {
    const { userId, sessionId } = auth(req);
    const targetId = parse(zUuid, req.params.id);
    if (targetId === sessionId) {
      throw new HttpError(400, 'Use Log Out to sign out of this device.', 'cannot_revoke_current');
    }
    const [row] = await sql`
      SELECT family_id FROM sessions
      WHERE id = ${targetId} AND user_id = ${userId} AND revoked_at IS NULL`;
    if (!row) throw new HttpError(404, 'Session not found.', 'not_found');
    await sql`
      UPDATE sessions SET revoked_at = now(), revoked_reason = 'revoked_by_user'
      WHERE family_id = ${row.family_id} AND user_id = ${userId} AND revoked_at IS NULL`;
    res.json({ ok: true });
  })
);

// 6. ME ──────────────────────────────────────────────────────────────────────
authRouter.get(
  '/me',
  requireAuth,
  handler(async (req, res) => {
    res.json({ me: await buildMe(auth(req as AuthenticatedRequest).userId) });
  })
);

// 7. FORGOT / RESET PASSWORD ─────────────────────────────────────────────────
authRouter.post(
  '/forgot-password',
  handler(async (req, res) => {
    const { email } = parse(z.object({ email: zEmail }), req.body);
    await rateLimit(`forgot:ip:${clientIp(req)}`, 10, 3600);
    await rateLimit(`forgot:email:${email}`, 5, 3600);
    const [user] = await sql`SELECT id FROM users WHERE email = ${email}`;
    if (user && (await cooldownElapsed(user.id, 'reset_password'))) {
      const token = await createEmailToken(user.id, 'reset_password', RESET_TOKEN_TTL_SECONDS);
      await sendEmail(passwordResetEmail(email, token));
    }
    // Identical response whether or not the account exists.
    res.json({ ok: true, message: 'If an account exists for that email, a reset link is on its way.' });
  })
);

authRouter.post(
  '/reset-password',
  handler(async (req, res) => {
    const { token, password } = parse(
      z.object({ token: z.string().min(20).max(200), password: z.string().max(200) }),
      req.body
    );
    await rateLimit(`reset:ip:${clientIp(req)}`, 20, 900);
    const hash = sha256(token);
    const [probe] = await sql`
      SELECT t.user_id, u.email FROM email_tokens t JOIN users u ON u.id = t.user_id
      WHERE t.token_hash = ${hash} AND t.kind = 'reset_password' AND t.used_at IS NULL AND t.expires_at > now()`;
    if (!probe) throw new HttpError(400, 'This reset link is invalid, expired, or has already been used.', 'token_invalid');
    const weak = validatePasswordStrength(password, probe.email);
    if (weak) throw new HttpError(400, weak, 'weak_password');

    const newHash = await hashPassword(password);
    await tx(async (q) => {
      const consumed = await q`
        UPDATE email_tokens SET used_at = now()
        WHERE token_hash = ${hash} AND used_at IS NULL AND expires_at > now() RETURNING user_id`;
      if (!consumed[0]) throw new HttpError(400, 'This reset link is invalid, expired, or has already been used.', 'token_invalid');
      await q`UPDATE users SET password_hash = ${newHash}, password_changed_at = now(),
              email_verified_at = coalesce(email_verified_at, now()), updated_at = now() WHERE id = ${consumed[0].user_id}`;
      await revokeAllSessions(consumed[0].user_id, 'password_reset', q);
    });
    clearRefreshCookie(res);
    res.json({ ok: true });
  })
);

// 8. CHANGE PASSWORD / RE-AUTH / ACCOUNT DELETION ────────────────────────────
authRouter.post(
  '/change-password',
  requireAuth,
  handler(async (req, res) => {
    const { userId } = auth(req);
    const { currentPassword, newPassword } = parse(
      z.object({ currentPassword: z.string().max(200), newPassword: z.string().max(200) }),
      req.body
    );
    await rateLimit(`chgpw:user:${userId}`, 10, 900);
    const [user] = await sql`SELECT email, password_hash FROM users WHERE id = ${userId}`;
    if (!(await verifyPassword(currentPassword, user.password_hash))) {
      throw new HttpError(401, 'Current password is incorrect.', 'invalid_credentials');
    }
    const weak = validatePasswordStrength(newPassword, user.email);
    if (weak) throw new HttpError(400, weak, 'weak_password');
    const newHash = await hashPassword(newPassword);
    await tx(async (q) => {
      await q`UPDATE users SET password_hash = ${newHash}, password_changed_at = now(), updated_at = now() WHERE id = ${userId}`;
      await revokeAllSessions(userId, 'password_changed', q);
    });
    // Sign out everywhere else, but keep this device signed in with a fresh session.
    res.json(await issueSessionResponse(req, res, userId));
  })
);

authRouter.post(
  '/reauth',
  requireAuth,
  handler(async (req, res) => {
    const { userId, sessionId } = auth(req);
    const { password } = parse(z.object({ password: z.string().max(200) }), req.body);
    await rateLimit(`reauth:user:${userId}`, 10, 900);
    const [user] = await sql`SELECT password_hash FROM users WHERE id = ${userId}`;
    if (!(await verifyPassword(password, user.password_hash))) {
      throw new HttpError(401, 'Password is incorrect.', 'invalid_credentials');
    }
    await sql`UPDATE sessions SET reauth_at = now() WHERE id = ${sessionId}`;
    res.json({ ok: true, validForSeconds: REAUTH_WINDOW_SECONDS });
  })
);

const DELETE_REAUTH_WINDOW_SECONDS = REAUTH_WINDOW_SECONDS;

authRouter.delete(
  '/account',
  requireAuth,
  handler(async (req, res) => {
    const { userId, reauthAt } = auth(req);
    await rateLimit(`delacct:user:${userId}`, 5, 900);
    const { confirm, confirmName } = parse(
      z.object({
        confirm: z.literal('DELETE MY ACCOUNT'),
        confirmName: z.string().trim().min(1).max(120),
      }),
      req.body
    );
    void confirm;
    if (Date.now() - reauthAt.getTime() > DELETE_REAUTH_WINDOW_SECONDS * 1000) {
      throw new HttpError(403, 'Please confirm your password again before deleting your account.', 'reauth_required');
    }
    const cleanup = await tx(async (q) => {
      const [acct] = await q`
        SELECT coalesce(up.display_name, '') AS display_name, u.email
        FROM users u
        LEFT JOIN user_profiles up ON up.user_id = u.id
        WHERE u.id = ${userId}`;
      const expectedName = ((acct?.display_name as string) || '').trim() || ((acct?.email as string) || '').trim();
      if (!expectedName || confirmName !== expectedName) {
        throw new HttpError(400, 'Type your exact account name to confirm deletion.', 'name_mismatch');
      }

      // Capture Drive credentials & orphaned Drive file IDs before detachMember/CASCADE removes the rows.
      const [membership] = await q`SELECT workspace_id FROM workspace_members WHERE user_id = ${userId} LIMIT 1`;
      const preWorkspaceId = (membership?.workspace_id as string | undefined) ?? null;
      let driveRefreshToRevoke: string | null = null;
      if (preWorkspaceId) {
        const [drvRow] = await q`
          SELECT encrypted_refresh_token
          FROM workspace_google_drive
          WHERE workspace_id = ${preWorkspaceId}`;
        driveRefreshToRevoke = (drvRow?.encrypted_refresh_token as string | undefined) ?? null;
      }

      const media = await q`SELECT object_key, drive_file_id FROM media_objects WHERE owner_user_id = ${userId}`;
      const orphanDriveRows = preWorkspaceId
        ? await q`
            SELECT DISTINCT m.drive_file_id
            FROM media_objects m
            WHERE m.owner_user_id = ${userId}
              AND m.drive_file_id IS NOT NULL
              AND NOT EXISTS (
                SELECT 1 FROM date_memory_photos p
                WHERE p.drive_file_id = m.drive_file_id
              )
              AND NOT EXISTS (
                SELECT 1 FROM date_ideas i WHERE i.ref_drive_file_id = m.drive_file_id
              )
              AND NOT EXISTS (
                SELECT 1 FROM media_objects m2
                WHERE m2.owner_user_id <> ${userId} AND m2.drive_file_id = m.drive_file_id
              )`
        : [];

      const detached = await detachMember(q, userId, 'account_deleted');
      if (detached?.workspaceId && detached.partnerId) {
        // Reveal any upcoming surprises created by the deleted user so the surviving partner isn't locked out.
        await q`
          UPDATE upcoming_dates
          SET is_surprise = false, updated_at = now()
          WHERE workspace_id = ${detached.workspaceId}
            AND created_by = ${userId}
            AND is_surprise = true
            AND status <> 'completed'`;
      }

      await q`DELETE FROM users WHERE id = ${userId}`; // media rows cascade
      return {
        keys: media.map((m) => m.object_key as string),
        workspaceId: detached?.workspaceId ?? preWorkspaceId,
        hadPartner: Boolean(detached?.partnerId),
        driveRefreshToRevoke: !detached?.partnerId ? driveRefreshToRevoke : null,
        orphanDriveFileIds: detached?.partnerId ? orphanDriveRows.map((r) => String(r.drive_file_id)) : [],
      };
    });

    await removeObjects(cleanup.keys); // stored files go with the account
    if (cleanup.workspaceId && !cleanup.hadPartner) {
      clearDriveTokenCache(cleanup.workspaceId);
      if (cleanup.driveRefreshToRevoke) {
        await revokeDriveRefreshToken(cleanup.driveRefreshToRevoke);
      }
    } else if (cleanup.workspaceId && cleanup.orphanDriveFileIds.length > 0) {
      const sess = await getWorkspaceDriveSession(cleanup.workspaceId).catch(() => null);
      if (sess) {
        const drv = driveDriver();
        await Promise.allSettled(
          cleanup.orphanDriveFileIds.map((fileId) => drv.trashItem(sess.accessToken, fileId))
        );
      }
    }
    clearRefreshCookie(res);
    res.json({ ok: true });
  })
);
