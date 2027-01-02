import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getJwtSecret } from './config.js';
import { driveDriver, getWorkspaceDriveSession, withDriveSessionRetry } from './googleDrive.js';
import { Sql, sql, tx } from './db.js';
import { AuthenticatedRequest, auth, requireAuth } from './authn.js';
import { bumpUser, canReadOwner, resolveWorkspaceMember } from './membership.js';
import { HttpError, handler, parse, rateLimit, zUuid } from './security.js';
import {
  MAX_MEDIA_BYTES,
  MediaKind,
  buildObjectKey,
  isTestStorage,
  sniffImageType,
  storage,
  storageConfigured,
} from './storage.js';

const MEDIA_URL_TTL_SECONDS = 2 * 60 * 60;

export function createSignedMediaPath(id: string): string {
  // Align expiry to the start of the current hour so URLs stay stable for 1h browser caching
  const hourEpoch = Math.floor(Date.now() / 3_600_000) * 3600;
  const exp = String(hourEpoch + MEDIA_URL_TTL_SECONDS);
  const sig = crypto
    .createHmac('sha256', getJwtSecret())
    .update(`duosync-media-v1:${id}:${exp}`)
    .digest('base64url');
  return `/api/media/${id}/img?exp=${exp}&sig=${sig}`;
}

export function verifySignedMediaPath(id: string, exp: string, sig: string): boolean {
  if (!/^\d+$/.test(exp) || !sig) return false;
  if (Number(exp) <= Math.floor(Date.now() / 1000)) return false;
  const expected = crypto
    .createHmac('sha256', getJwtSecret())
    .update(`duosync-media-v1:${id}:${exp}`)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export const mediaRouter = Router();

// Same-origin signed image delivery: bypasses ISP DNS blocks on *.aws.neon.tech while enforcing 2h HMAC signatures.
async function fallbackFromDrive(ownerUserId: string, driveFileId: string | null | undefined) {
  if (!driveFileId) return null;
  const mem = await resolveWorkspaceMember(ownerUserId).catch(() => null);
  if (!mem) return null;
  const sess = await getWorkspaceDriveSession(mem.workspaceId).catch(() => null);
  if (!sess) return null;
  try {
    const file = await driveDriver().streamFileMedia(sess.accessToken, driveFileId);
    return { body: file.body, contentType: file.contentType };
  } catch {
    return null;
  }
}

mediaRouter.get(
  '/:id/img',
  handler(async (req, res) => {
    const id = parse(zUuid, req.params.id);
    const exp = typeof req.query.exp === 'string' ? req.query.exp : '';
    const sig = typeof req.query.sig === 'string' ? req.query.sig : '';
    if (!verifySignedMediaPath(id, exp, sig)) {
      throw new HttpError(403, 'Image link expired or invalid.', 'invalid_media_sig');
    }
    const [m] = await sql`SELECT owner_user_id, object_key, content_type, drive_file_id FROM media_objects WHERE id = ${id}`;
    if (!m) throw new HttpError(404, 'Not found.', 'not_found');
    if (!storageConfigured()) throw new HttpError(503, 'Photo storage is not configured.', 'storage_unavailable');
    const drv = storage();
    if (!drv.get) throw new HttpError(501, 'Direct media read is unavailable.', 'unsupported');
    let file = await drv.get(m.object_key as string).catch(() => null);
    if (!file) {
      file = await fallbackFromDrive(m.owner_user_id as string, m.drive_file_id as string | null);
    }
    if (!file) throw new HttpError(404, 'This photo is no longer available.', 'missing_object');
    res.setHeader('Content-Type', (m.content_type as string) || file.contentType);
    res.setHeader('Cache-Control', 'private, max-age=3600, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(file.body);
  })
);

mediaRouter.use(requireAuth);

const KINDS = ['profile', 'wardrobe', 'outfit', 'skincare', 'date_thumb', 'question_thumb'] as const;

// ── Helpers used by other routers ──────────────────────────────────────────
/** A media id may only be attached by the account that uploaded it, and only to the matching kind of record. */
export async function assertOwnMedia(q: Sql, userId: string, mediaId: string, kind: MediaKind): Promise<void> {
  const [m] = await q`SELECT owner_user_id, kind FROM media_objects WHERE id = ${mediaId}`;
  if (!m || m.owner_user_id !== userId || m.kind !== kind) {
    throw new HttpError(400, 'That image is not available. Upload it again.', 'invalid_media');
  }
}

/** Presigns read URLs for media the caller is already authorised to see (the caller checked the owning row). */
export async function signMedia(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((x): x is string => Boolean(x)))];
  const out = new Map<string, string>();
  if (!unique.length || !storageConfigured()) return out;
  // Production same-origin HMAC URLs only need the media ID — skipping the extra DB lookup saves a full RTT on every load/mutation.
  if (!isTestStorage()) {
    for (const id of unique) {
      out.set(id, createSignedMediaPath(id));
    }
    return out;
  }
  const rows = await sql`SELECT id, object_key FROM media_objects WHERE id = ANY(${unique}::uuid[])`;
  await Promise.all(
    rows.map(async (r) => {
      try {
        out.set(r.id, await storage().signedGetUrl(r.object_key));
      } catch (err) {
        console.error('[media] could not sign URL', err);
      }
    })
  );
  return out;
}

/** Deletes stored objects, their rows, and any unreferenced mirrored Drive files. */
export async function purgeMedia(ids: (string | null | undefined)[]): Promise<void> {
  const unique = [...new Set(ids.filter((x): x is string => Boolean(x)))];
  if (!unique.length) return;
  const rows = await sql`
    DELETE FROM media_objects
    WHERE id = ANY(${unique}::uuid[])
    RETURNING object_key, owner_user_id, drive_file_id`;
  await removeObjects(rows.map((r) => r.object_key as string));

  const candidateDriveIds = [
    ...new Set(
      rows
        .map((r) => r.drive_file_id as string | null)
        .filter((fid): fid is string => Boolean(fid))
    ),
  ];
  if (!candidateDriveIds.length) return;

  // Never delete a Drive file that is still referenced by another active record
  const stillReferenced = await sql`
    SELECT drive_file_id AS fid FROM media_objects WHERE drive_file_id = ANY(${candidateDriveIds}::text[])
    UNION
    SELECT drive_file_id AS fid FROM date_memory_photos WHERE drive_file_id = ANY(${candidateDriveIds}::text[])
    UNION
    SELECT ref_drive_file_id AS fid FROM date_ideas WHERE ref_drive_file_id = ANY(${candidateDriveIds}::text[])
    UNION
    SELECT drive_file_id AS fid FROM couple_question_answers WHERE drive_file_id = ANY(${candidateDriveIds}::text[])`;
  const activeSet = new Set(stillReferenced.map((r) => r.fid as string));

  const workspaceCache = new Map<string, string | null>();
  for (const row of rows) {
    const fid = row.drive_file_id as string | null;
    if (!fid || activeSet.has(fid)) continue;
    activeSet.add(fid);
    const ownerId = row.owner_user_id as string;
    let wsId = workspaceCache.get(ownerId);
    if (wsId === undefined) {
      const m = await resolveWorkspaceMember(ownerId).catch(() => null);
      wsId = m?.workspaceId ?? null;
      workspaceCache.set(ownerId, wsId);
    }
    if (!wsId) continue;
    await withDriveSessionRetry(wsId, (token) => driveDriver().trashItem(token, fid)).catch((err) => {
      console.error('[media] Drive cleanup for deleted media failed softly:', err);
    });
  }
}

export async function removeObjects(keys: string[]): Promise<void> {
  if (!keys.length || !storageConfigured()) return;
  await Promise.all(
    keys.map((k) =>
      storage()
        .remove(k)
        .catch((err) => console.error('[media] delete failed for an object; it can be retried by key', err))
    )
  );
}

// ── Upload ─────────────────────────────────────────────────────────────────
const uploadSchema = z.object({
  kind: z.enum(KINDS),
  // data URL or raw base64; ~3.4 MB of base64 for the 2.5 MB byte limit
  data: z.string().min(16).max(3_500_000),
});

mediaRouter.post(
  '/',
  handler(async (req, res) => {
    const { userId } = auth(req as AuthenticatedRequest);
    if (!storageConfigured()) {
      throw new HttpError(503, 'Photo storage is not configured on this server yet.', 'storage_unavailable');
    }
    await rateLimit(`media:${userId}`, 60, 3600);
    const b = parse(uploadSchema, req.body);
    const base64 = b.data.replace(/^data:[^;]+;base64,/, '');
    if (!/^[A-Za-z0-9+/=\s]+$/.test(base64)) throw new HttpError(400, 'The image data is not valid.', 'bad_image');
    const body = Buffer.from(base64, 'base64');
    if (body.length === 0) throw new HttpError(400, 'The image is empty.', 'bad_image');
    if (body.length > MAX_MEDIA_BYTES) throw new HttpError(413, 'Image is too large. Please choose one under 2.5 MB.', 'too_large');
    const contentType = sniffImageType(body);
    if (!contentType) throw new HttpError(415, 'Only JPEG, PNG or WebP images are supported.', 'unsupported_type');

    const contentSha256 = crypto.createHash('sha256').update(body).digest('hex');
    const key = buildObjectKey(b.kind, userId, contentType);
    try {
      await storage().put(key, body, contentType);
    } catch (err) {
      console.error('[media] upload failed', err);
      throw new HttpError(502, 'Could not store the photo right now. Please try again.', 'storage_error');
    }
    let id: string;
    try {
      const [row] = await sql`
        INSERT INTO media_objects (owner_user_id, kind, object_key, content_type, byte_size, content_sha256)
        VALUES (${userId}, ${b.kind}, ${key}, ${contentType}, ${body.length}, ${contentSha256}) RETURNING id`;
      id = row.id;
    } catch (err) {
      await removeObjects([key]); // never leave an unreferenced object behind
      throw err;
    }
    const url = isTestStorage() ? await storage().signedGetUrl(key) : createSignedMediaPath(id);
    res.status(201).json({ media: { id, url, contentType, byteSize: body.length } });
  })
);

// Fresh signed URL for one object. Allowed for the owner and the owner's current partner only.
mediaRouter.get(
  '/:id/url',
  handler(async (req, res) => {
    const { userId } = auth(req as AuthenticatedRequest);
    const id = parse(zUuid, req.params.id);
    const [m] = await sql`SELECT owner_user_id, object_key FROM media_objects WHERE id = ${id}`;
    const membership = await resolveWorkspaceMember(userId);
    if (!m || !canReadOwner(userId, m.owner_user_id, membership)) throw new HttpError(404, 'Not found.', 'not_found');
    if (!storageConfigured()) throw new HttpError(503, 'Photo storage is not configured.', 'storage_unavailable');
    if (!(await storage().exists(m.object_key))) throw new HttpError(404, 'This photo is no longer available.', 'missing_object');
    const url = isTestStorage() ? await storage().signedGetUrl(m.object_key) : createSignedMediaPath(id);
    res.json({ url });
  })
);

// Same-origin image proxy for canvas pixel sampling (colour picker) without external S3 CORS restrictions.
mediaRouter.get(
  '/:id/file',
  handler(async (req, res) => {
    const { userId } = auth(req as AuthenticatedRequest);
    const id = parse(zUuid, req.params.id);
    const [m] = await sql`SELECT owner_user_id, object_key, content_type, drive_file_id FROM media_objects WHERE id = ${id}`;
    const membership = await resolveWorkspaceMember(userId);
    if (!m || !canReadOwner(userId, m.owner_user_id, membership)) throw new HttpError(404, 'Not found.', 'not_found');
    if (!storageConfigured()) throw new HttpError(503, 'Photo storage is not configured.', 'storage_unavailable');
    const drv = storage();
    if (!drv.get) throw new HttpError(501, 'Direct media read is unavailable.', 'unsupported');
    let file = await drv.get(m.object_key as string).catch(() => null);
    if (!file) {
      file = await fallbackFromDrive(m.owner_user_id as string, m.drive_file_id as string | null);
    }
    if (!file) throw new HttpError(404, 'This photo is no longer available.', 'missing_object');
    res.setHeader('Content-Type', (m.content_type as string) || file.contentType);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(file.body);
  })
);

mediaRouter.delete(
  '/:id',
  handler(async (req, res) => {
    const { userId } = auth(req as AuthenticatedRequest);
    const id = parse(zUuid, req.params.id);
    const found = await tx(async (q) => {
      const [m] = await q`SELECT owner_user_id FROM media_objects WHERE id = ${id} FOR UPDATE`;
      if (!m || m.owner_user_id !== userId) return false;
      await q`
        UPDATE wardrobe_items
        SET image_media_ids = array_remove(image_media_ids, ${id}::uuid),
            image_media_id = (array_remove(image_media_ids, ${id}::uuid))[1],
            updated_at = now()
        WHERE ${id}::uuid = ANY(image_media_ids) OR image_media_id = ${id}::uuid`;
      await bumpUser(q, userId);
      const mem = await resolveWorkspaceMember(userId, null, q);
      if (mem?.partnerId) await bumpUser(q, mem.partnerId);
      return true;
    });
    if (!found) throw new HttpError(404, 'Not found.', 'not_found');
    await purgeMedia([id]); // remaining single-ref columns are cleared by ON DELETE SET NULL
    res.json({ ok: true });
  })
);

// Profile photo: stored like every other image, visible to you and your partner.
mediaRouter.put(
  '/avatar',
  handler(async (req, res) => {
    const { userId } = auth(req as AuthenticatedRequest);
    const { mediaId } = parse(z.object({ mediaId: zUuid.nullable() }), req.body);
    const previous = await tx(async (q) => {
      if (mediaId) await assertOwnMedia(q, userId, mediaId, 'profile');
      const [p] = await q`SELECT avatar_media_id FROM user_profiles WHERE user_id = ${userId} FOR UPDATE`;
      await q`UPDATE user_profiles SET avatar_media_id = ${mediaId}, updated_at = now() WHERE user_id = ${userId}`;
      await bumpUser(q, userId);
      const m = await resolveWorkspaceMember(userId, null, q);
      if (m?.partnerId) await bumpUser(q, m.partnerId);
      return p?.avatar_media_id as string | null;
    });
    if (previous && previous !== mediaId) await purgeMedia([previous]);
    const urls = await signMedia([mediaId]);
    res.json({ avatarUrl: mediaId ? urls.get(mediaId) ?? null : null });
  })
);
