import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { ACCESS_TOKEN_TTL_SECONDS, getJwtSecret, REFRESH_TOKEN_TTL_SECONDS } from './config.js';
import { Sql, sql } from './db.js';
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

const ROTATION_GRACE_SECONDS = 10;

export async function rotateRefreshToken(
  refreshToken: string,
  userAgent: string
): Promise<{ userId: string; session: IssuedSession }> {
  const fail = () => new HttpError(401, 'Session expired. Please sign in again.', 'refresh_invalid');
  const dot = refreshToken.indexOf('.');
  if (dot < 1) throw fail();
  const sessionId = refreshToken.slice(0, dot);
  const secret = refreshToken.slice(dot + 1);
  if (!/^[0-9a-f-]{36}$/i.test(sessionId)) throw fail();

  const rows = await sql`
    SELECT id, user_id, family_id, refresh_hash, revoked_at, revoked_reason, expires_at,
           (revoked_at IS NOT NULL AND revoked_at > now() - make_interval(secs => ${ROTATION_GRACE_SECONDS})) AS in_grace,
           (expires_at <= now()) AS expired
    FROM sessions WHERE id = ${sessionId}
  `;
  const row = rows[0];
  if (!row) throw fail();

  const given = Buffer.from(sha256(secret));
  const stored = Buffer.from(row.refresh_hash);
  if (given.length !== stored.length || !crypto.timingSafeEqual(given, stored)) throw fail();

  if (row.revoked_at) {
    // A rotated token was presented again. Outside the short double-tab grace window this is replay: kill the family.
    if (row.revoked_reason === 'rotated' && !row.in_grace) {
      await sql`UPDATE sessions SET revoked_at = now(), revoked_reason = 'replay_detected'
                WHERE family_id = ${row.family_id} AND revoked_at IS NULL`;
    }
    throw fail();
  }
  if (row.expired) throw fail();

  // Atomically claim this token; only one concurrent refresh can win.
  const claimed = await sql`
    UPDATE sessions SET revoked_at = now(), revoked_reason = 'rotated'
    WHERE id = ${sessionId} AND revoked_at IS NULL RETURNING user_id, family_id, reauth_at
  `;
  if (!claimed[0]) throw fail();

  const session = await createSession(row.user_id, userAgent, { familyId: row.family_id });
  // Carry the re-authentication timestamp across rotation.
  await sql`UPDATE sessions SET reauth_at = ${claimed[0].reauth_at} WHERE id = ${session.sessionId}`;
  return { userId: row.user_id, session };
}

export async function revokeSession(sessionId: string, reason = 'logout'): Promise<void> {
  await sql`UPDATE sessions SET revoked_at = now(), revoked_reason = ${reason}
            WHERE family_id = (SELECT family_id FROM sessions WHERE id = ${sessionId}) AND revoked_at IS NULL`;
}

export async function revokeAllSessions(userId: string, reason: string, q: Sql = sql): Promise<void> {
  await q`UPDATE sessions SET revoked_at = now(), revoked_reason = ${reason}
          WHERE user_id = ${userId} AND revoked_at IS NULL`;
}
