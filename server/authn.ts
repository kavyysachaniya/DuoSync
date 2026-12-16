import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { ACCESS_TOKEN_TTL_SECONDS, getJwtSecret, REFRESH_TOKEN_TTL_SECONDS } from './config.js';
import { Sql, sql, tx } from './db.js';
import { HttpError, randomToken, sha256 } from './security.js';

export interface AuthContext {
  userId: string;
  sessionId: string;
  reauthAt: Date;
}

export interface AuthenticatedRequest extends Request {
  auth?: AuthContext;
}

const ISSUER = 'duosync';

export function signAccessToken(userId: string, sessionId: string): string {
  return jwt.sign({ sid: sessionId }, getJwtSecret(), {
    algorithm: 'HS256',
    subject: userId,
    issuer: ISSUER,
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
  });
}

/**
 * Verifies the bearer token AND the server-side session (so logout / revocation is immediate),
 * and requires a verified email. Everything private sits behind this.
 */
export async function requireAuth(req: AuthenticatedRequest, _res: Response, next: NextFunction): Promise<void> {
  try {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw new HttpError(401, 'Authentication required.', 'unauthenticated');
    let payload: jwt.JwtPayload;
    try {
      payload = jwt.verify(header.slice(7), getJwtSecret(), { algorithms: ['HS256'], issuer: ISSUER }) as jwt.JwtPayload;
    } catch {
      throw new HttpError(401, 'Session expired. Please sign in again.', 'token_expired');
    }
    const userId = payload.sub;
    const sessionId = payload.sid as string | undefined;
    if (!userId || !sessionId) throw new HttpError(401, 'Invalid session.', 'unauthenticated');

    const rows = await sql`
      SELECT s.reauth_at, u.email_verified_at
      FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id = ${sessionId} AND s.user_id = ${userId}
        AND s.revoked_at IS NULL AND s.expires_at > now()
    `;
    if (!rows[0]) throw new HttpError(401, 'Session has ended. Please sign in again.', 'session_revoked');
    if (!rows[0].email_verified_at) throw new HttpError(403, 'Verify your email to continue.', 'email_not_verified');

    req.auth = { userId, sessionId, reauthAt: new Date(rows[0].reauth_at) };
    next();
  } catch (err) {
    next(err);
  }
}

export function auth(req: AuthenticatedRequest): AuthContext {
  if (!req.auth) throw new HttpError(401, 'Authentication required.', 'unauthenticated');
  return req.auth;
}

// ── Sessions & refresh-token rotation ──────────────────────────────────────
export interface IssuedSession {
  sessionId: string;
  refreshToken: string; // "<sessionId>.<secret>" — only the hash of <secret> is stored
}

export async function createSession(
  userId: string,
  userAgent: string,
  opts: { familyId?: string; q?: Sql } = {}
): Promise<IssuedSession> {
  const q = opts.q ?? sql;
  const id = crypto.randomUUID();
  const secret = randomToken(32);
  await q`
    INSERT INTO sessions (id, user_id, family_id, refresh_hash, expires_at, user_agent)
    VALUES (${id}, ${userId}, ${opts.familyId ?? id}, ${sha256(secret)},
            now() + make_interval(secs => ${REFRESH_TOKEN_TTL_SECONDS}), ${userAgent.slice(0, 250)})
  `;
  return { sessionId: id, refreshToken: `${id}.${secret}` };
}

/** Two requests carrying the same token this close together are one app retrying, not a thief. */
const ROTATION_GRACE_SECONDS = 10;
/** How long after a rotation a lost reply can still be recovered, while the replacement stays unused. */
const LOST_REPLY_WINDOW_SECONDS = 24 * 60 * 60;

/** The session is over for good: the client should sign out and its cookie can be cleared. */
export const sessionEnded = () => new HttpError(401, 'Session expired. Please sign in again.', 'refresh_invalid');
/** Another request is renewing this session right now: try again shortly, keeping the cookie. */
export const refreshBusy = () => new HttpError(409, 'Your session is being renewed. Please try again.', 'refresh_retry');

/**
 * Exchanges a refresh token for the next one. The whole exchange is one transaction with the old session locked, so it
 * either happens completely or not at all, and concurrent requests are taken one at a time.
 *  - live token: rotate it.
 *  - just rotated (grace): ask the caller to retry; the new cookie is already on its way.
 *  - rotated earlier, replacement never used (the reply was lost): replace the replacement.
 *  - anything else that was already used: treat as theft and end every session descended from that sign-in.
 */
export async function rotateRefreshToken(
  refreshToken: string,
  userAgent: string
): Promise<{ userId: string; session: IssuedSession }> {
  const dot = refreshToken.indexOf('.');
  if (dot < 1) throw sessionEnded();
  const sessionId = refreshToken.slice(0, dot);
  const secret = refreshToken.slice(dot + 1);
  if (!/^[0-9a-f-]{36}$/i.test(sessionId)) throw sessionEnded();

  // Outcomes are returned, not thrown, so that revoking a stolen family is committed.
  const outcome = await tx(async (q) => {
    const [row] = await q`
      SELECT id, user_id, family_id, refresh_hash, reauth_at, revoked_at, revoked_reason, replaced_by,
             (expires_at <= now()) AS expired,
             (revoked_at > now() - make_interval(secs => ${ROTATION_GRACE_SECONDS})) AS just_rotated,
             (revoked_at > now() - make_interval(secs => ${LOST_REPLY_WINDOW_SECONDS})) AS recoverable
      FROM sessions WHERE id = ${sessionId} FOR UPDATE`;
    if (!row) return 'ended' as const;

    const given = Buffer.from(sha256(secret));
    const stored = Buffer.from(row.refresh_hash);
    if (given.length !== stored.length || !crypto.timingSafeEqual(given, stored)) return 'ended' as const;

    const endFamily = async () => {
      await q`UPDATE sessions SET revoked_at = now(), revoked_reason = 'replay_detected'
              WHERE family_id = ${row.family_id} AND revoked_at IS NULL`;
      return 'ended' as const;
    };
    /** Issues the next session of this family and records it as this one's replacement. */
    const replace = async () => {
      const session = await createSession(row.user_id, userAgent, { familyId: row.family_id, q });
      // Carry the re-authentication timestamp across rotation.
      await q`UPDATE sessions SET reauth_at = ${row.reauth_at} WHERE id = ${session.sessionId}`;
      await q`UPDATE sessions SET replaced_by = ${session.sessionId} WHERE id = ${row.id}`;
      return { userId: row.user_id as string, session };
    };

    if (!row.revoked_at) {
      if (row.expired) return 'ended' as const;
      await q`UPDATE sessions SET revoked_at = now(), revoked_reason = 'rotated', last_used_at = now() WHERE id = ${row.id}`;
      return replace();
    }
    // A token that was set aside by a recovery has no business coming back.
    if (row.revoked_reason === 'superseded') return endFamily();
    if (row.revoked_reason !== 'rotated') return 'ended' as const; // signed out, password changed, already ended

    const [next] = row.replaced_by
      ? await q`SELECT id, revoked_at, (created_at > now() - make_interval(secs => ${ROTATION_GRACE_SECONDS})) AS fresh
                FROM sessions WHERE id = ${row.replaced_by} FOR UPDATE`
      : [];
    if (next ? next.fresh : row.just_rotated) return 'busy' as const;
    if (next && !next.revoked_at && row.recoverable && !row.expired) {
      await q`UPDATE sessions SET revoked_at = now(), revoked_reason = 'superseded' WHERE id = ${next.id}`;
      return replace();
    }
    return endFamily();
  });

  if (outcome === 'ended') throw sessionEnded();
  if (outcome === 'busy') throw refreshBusy();
  return outcome;
}

export async function revokeSession(sessionId: string, reason = 'logout'): Promise<void> {
  await sql`UPDATE sessions SET revoked_at = now(), revoked_reason = ${reason}
            WHERE family_id = (SELECT family_id FROM sessions WHERE id = ${sessionId}) AND revoked_at IS NULL`;
}

/** Verifies both session id and secret hash from a refresh cookie before revoking its session family. */
export async function revokeSessionByToken(refreshToken: string, reason = 'logout'): Promise<void> {
  const dot = refreshToken.indexOf('.');
  if (dot < 1) return;
  const sessionId = refreshToken.slice(0, dot);
  const secret = refreshToken.slice(dot + 1);
  if (!/^[0-9a-f-]{36}$/i.test(sessionId) || !secret) return;
  const [row] = await sql`SELECT family_id, refresh_hash FROM sessions WHERE id = ${sessionId}`;
  if (!row) return;
  const given = Buffer.from(sha256(secret));
  const stored = Buffer.from(row.refresh_hash);
  if (given.length !== stored.length || !crypto.timingSafeEqual(given, stored)) return;
  await sql`UPDATE sessions SET revoked_at = now(), revoked_reason = ${reason}
            WHERE family_id = ${row.family_id} AND revoked_at IS NULL`;
}

export async function revokeAllSessions(userId: string, reason: string, q: Sql = sql): Promise<void> {
  await q`UPDATE sessions SET revoked_at = now(), revoked_reason = ${reason}
          WHERE user_id = ${userId} AND revoked_at IS NULL`;
}
