// Dates Section Express router (/api/dates):
// Memories + Google Drive photos, Upcoming Dates, Date Ideas Wishlist, and Partner Counter-Proposal Requests.
import { Router } from 'express';
import { z } from 'zod';
import { getAppUrl } from './config.js';
import { sql, tx, Sql } from './db.js';
import { AuthenticatedRequest, auth, requireAuth } from './authn.js';
import { bumpUser, bumpWorkspace, requireMembership } from './membership.js';
import { purgeMedia, signMedia } from './media.js';
import { buildObjectKey, MAX_MEDIA_BYTES, sniffImageType, storage, storageConfigured } from './storage.js';
import { sendPush } from './pushDelivery.js';
import { HttpError, handler, parse, rateLimit, zDate, zUuid } from './security.js';
import { iso, ymd } from './serialize.js';
import {
  buildDriveConnectUrl,
  clearDriveTokenCache,
  createDriveOAuthState,
  driveDriver,
  driveOAuthConfigured,
  encryptRefreshToken,
  ensureIdeasFolder,
  ensureYearFolder,
  getDriveRedirectUri,
  getWorkspaceDriveSession,
  verifyDriveOAuthState,
} from './googleDrive.js';
import {
  driveFolderWebUrl,
  type DateCustomField,
  type DateIdeaDoc,
  type DateIdeaRequestDoc,
  type DateMemoryDoc,
  type DateMemoryPhotoDoc,
  type DatesBundle,
  type DriveConnectionStatus,
  type UpcomingDateDoc,
} from '../shared/dates.js';

function normalizeCustomFields(raw: unknown): DateCustomField[] {
  if (!Array.isArray(raw)) return [];
  const out: DateCustomField[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const label = String((item as any).label ?? '').trim().slice(0, 40);
    const value = String((item as any).value ?? '').trim().slice(0, 300);
    if (label || value) out.push({ label: label || 'Note', value });
    if (out.length >= 12) break;
  }
  return out;
}

const zCustomFieldsOpt = z
  .array(z.object({ label: z.string().trim().max(40).default(''), value: z.string().trim().max(300).default('') }))
  .max(12)
  .transform((arr) => arr.filter((x) => x.label.trim() || x.value.trim()).map((x) => ({ label: x.label.trim() || 'Note', value: x.value.trim() })))
  .optional();

export const datesRouter = Router();
const me = (req: unknown) => auth(req as AuthenticatedRequest).userId;
const zTimeOpt = z.string().regex(/^\d{2}:\d{2}$/).nullable().optional();

// ── Public OAuth Callback (authenticated via HMAC-signed state) ─────────────
datesRouter.get(
  '/drive/callback',
  handler(async (req, res) => {
    const appBase = getAppUrl();
    const errorParam = typeof req.query.error === 'string' ? req.query.error : '';
    if (errorParam) {
      res.redirect(`${appBase}/?open=dates&drive=cancelled`);
      return;
    }
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const stateStr = typeof req.query.state === 'string' ? req.query.state : '';
    if (!code || !stateStr) {
      res.redirect(`${appBase}/?open=dates&drive=error`);
      return;
    }
    const state = verifyDriveOAuthState(stateStr);
    await requireMembership(state.userId, state.workspaceId);

    const { refreshToken, accessToken, email } = await driveDriver().exchangeCode(code, getDriveRedirectUri());
    const rootFolderId = await driveDriver().ensureFolder(accessToken, 'DuoSync Memories', null);
    const encrypted = encryptRefreshToken(refreshToken);

    await tx(async (q) => {
      await q`
        INSERT INTO workspace_google_drive (
          workspace_id, connected_by, google_email, encrypted_refresh_token,
          root_folder_id, status, last_error, updated_at
        )
        VALUES (
          ${state.workspaceId}, ${state.userId}, ${email}, ${encrypted},
          ${rootFolderId}, 'connected', '', now()
        )
        ON CONFLICT (workspace_id) DO UPDATE SET
          connected_by = EXCLUDED.connected_by,
          google_email = CASE WHEN EXCLUDED.google_email <> '' THEN EXCLUDED.google_email ELSE workspace_google_drive.google_email END,
          encrypted_refresh_token = EXCLUDED.encrypted_refresh_token,
          root_folder_id = EXCLUDED.root_folder_id,
          status = 'connected',
          last_error = '',
          updated_at = now()`;
      await bumpWorkspace(q, state.workspaceId);
    });
    clearDriveTokenCache(state.workspaceId);
    res.redirect(`${appBase}/?open=dates&drive=connected`);
  })
);

// Everything else requires a logged-in user + workspace membership
datesRouter.use(requireAuth);

// ── Serializers & Bundle Builder ────────────────────────────────────────────
async function loadDatesBundle(q: Sql, workspaceId: string): Promise<DatesBundle> {
  const [driveRows, memRows, photoRows, upcomingRows, ideaRows, requestRows] = await Promise.all([
    q`SELECT workspace_id, google_email, root_folder_id, status, last_error
      FROM workspace_google_drive WHERE workspace_id = ${workspaceId}`,
    q`SELECT * FROM date_memories WHERE workspace_id = ${workspaceId}
      ORDER BY memory_date DESC, created_at DESC`,
    q`SELECT * FROM date_memory_photos WHERE workspace_id = ${workspaceId}
      ORDER BY sort_order ASC, created_at ASC`,
    q`SELECT u.*,
        (SELECT m.id FROM date_memories m WHERE m.source_upcoming_id = u.id LIMIT 1) AS linked_memory_id
      FROM upcoming_dates u
      WHERE u.workspace_id = ${workspaceId}
      ORDER BY CASE WHEN u.status = 'completed' THEN 1 ELSE 0 END ASC, u.planned_date ASC, u.created_at DESC`,
    q`SELECT * FROM date_ideas WHERE workspace_id = ${workspaceId}
      ORDER BY created_at DESC`,
    q`SELECT r.*, i.title AS idea_title
      FROM date_idea_requests r
      JOIN date_ideas i ON i.id = r.idea_id
      WHERE r.workspace_id = ${workspaceId}
      ORDER BY r.updated_at DESC`,
  ]);

  const mediaIds = [
    ...photoRows.map((p) => p.thumb_media_id as string | null),
    ...ideaRows.map((i) => i.ref_thumb_media_id as string | null),
  ];
  const signedUrls = await signMedia(mediaIds);

  const photosByMemory = new Map<string, DateMemoryPhotoDoc[]>();
  for (const r of photoRows) {
    const mid = r.memory_id as string;
    const list = photosByMemory.get(mid) ?? [];
    const thumbId = (r.thumb_media_id as string | null) ?? null;
    list.push({
      id: r.id as string,
      memoryId: mid,
      uploadedBy: (r.uploaded_by as string | null) ?? null,
      driveFileId: r.drive_file_id as string,
      fileName: (r.file_name as string) || 'photo.jpg',
      mimeType: (r.mime_type as string) || 'image/jpeg',
      byteSize: Number(r.byte_size || 0),
      width: r.width != null ? Number(r.width) : null,
      height: r.height != null ? Number(r.height) : null,
      thumbMediaId: thumbId,
      thumbnailUrl: thumbId ? signedUrls.get(thumbId) ?? null : null,
      sortOrder: Number(r.sort_order || 0),
      createdAt: iso(r.created_at)!,
    });
    photosByMemory.set(mid, list);
  }

  const memories: DateMemoryDoc[] = memRows.map((r) => {
    const folderId = (r.drive_folder_id as string | null) ?? null;
    return {
      id: r.id as string,
      workspaceId: r.workspace_id as string,
      createdBy: (r.created_by as string | null) ?? null,
      title: r.title as string,
      memoryDate: ymd(r.memory_date)!,
      memoryTime: (r.memory_time as string | null) ?? null,
      venue: (r.venue as string) || '',
      whereWent: (r.where_went as string) || '',
      description: (r.description as string) || '',
      moments: (r.moments as string) || '',
      driveFolderId: folderId,
      driveFolderUrl: driveFolderWebUrl(folderId),
      coverPhotoId: (r.cover_photo_id as string | null) ?? null,
      sourceUpcomingId: (r.source_upcoming_id as string | null) ?? null,
      customFields: normalizeCustomFields(r.custom_fields),
      photos: photosByMemory.get(r.id as string) ?? [],
      createdAt: iso(r.created_at)!,
      updatedAt: iso(r.updated_at)!,
    };
  });

  const upcoming: UpcomingDateDoc[] = upcomingRows.map((r) => ({
    id: r.id as string,
    workspaceId: r.workspace_id as string,
    createdBy: (r.created_by as string | null) ?? null,
    title: r.title as string,
    plannedDate: ymd(r.planned_date)!,
    plannedTime: (r.planned_time as string | null) ?? null,
    venue: (r.venue as string) || '',
    description: (r.description as string) || '',
    status: r.status as UpcomingDateDoc['status'],
    remindDayBefore: Boolean(r.remind_day_before),
    remindSameDay: Boolean(r.remind_same_day),
    sourceIdeaId: (r.source_idea_id as string | null) ?? null,
    linkedMemoryId: (r.linked_memory_id as string | null) ?? null,
    customFields: normalizeCustomFields(r.custom_fields),
    createdAt: iso(r.created_at)!,
    updatedAt: iso(r.updated_at)!,
  }));

  const ideas: DateIdeaDoc[] = ideaRows.map((r) => {
    const refThumbId = (r.ref_thumb_media_id as string | null) ?? null;
    const refFolderId = (r.ref_drive_folder_id as string | null) ?? null;
    return {
      id: r.id as string,
      workspaceId: r.workspace_id as string,
      createdBy: (r.created_by as string | null) ?? null,
      title: r.title as string,
      description: (r.description as string) || '',
      estimatedBudget: (r.estimated_budget as string) || '',
      notes: (r.notes as string) || '',
      vibeTags: Array.isArray(r.vibe_tags) ? r.vibe_tags.map(String) : [],
      status: r.status as DateIdeaDoc['status'],
      refDriveFolderId: refFolderId,
      refDriveFileId: (r.ref_drive_file_id as string | null) ?? null,
      refDriveFolderUrl: driveFolderWebUrl(refFolderId),
      refThumbMediaId: refThumbId,
      refThumbnailUrl: refThumbId ? signedUrls.get(refThumbId) ?? null : null,
      customFields: normalizeCustomFields(r.custom_fields),
      createdAt: iso(r.created_at)!,
      updatedAt: iso(r.updated_at)!,
    };
  });

  const requests: DateIdeaRequestDoc[] = requestRows.map((r) => ({
    id: r.id as string,
    workspaceId: r.workspace_id as string,
    ideaId: r.idea_id as string,
    ideaTitle: r.idea_title as string,
    requesterId: r.requester_id as string,
    recipientId: r.recipient_id as string,
    awaitingUserId: r.awaiting_user_id as string,
    proposedDate: ymd(r.proposed_date)!,
    proposedTime: (r.proposed_time as string | null) ?? null,
    message: (r.message as string) || '',
    responseNote: (r.response_note as string) || '',
    status: r.status as DateIdeaRequestDoc['status'],
    convertedUpcomingId: (r.converted_upcoming_id as string | null) ?? null,
    chatThreadId: (r.chat_thread_id as string | null) ?? null,
    createdAt: iso(r.created_at)!,
    updatedAt: iso(r.updated_at)!,
  }));

  const dRow = driveRows[0];
  const drive = {
    oauthConfigured: driveOAuthConfigured(),
    status: (dRow?.status as DriveConnectionStatus) || 'disconnected',
    googleEmail: (dRow?.google_email as string) || '',
    rootFolderId: (dRow?.root_folder_id as string | null) ?? null,
    rootFolderUrl: driveFolderWebUrl(dRow?.root_folder_id as string | null),
    lastError: (dRow?.last_error as string) || '',
  };

  return { drive, memories, upcoming, ideas, requests };
}

datesRouter.get(
  '/bundle',
  handler(async (req, res) => {
    const userId = me(req);
    const m = await requireMembership(userId);
    const bundle = await loadDatesBundle(sql, m.workspaceId);
    res.json(bundle);
  })
);

// ── Google Drive Connect / Disconnect ───────────────────────────────────────
datesRouter.get(
  '/drive/connect',
  handler(async (req, res) => {
    const userId = me(req);
    const m = await requireMembership(userId);
    if (!driveOAuthConfigured()) {
      throw new HttpError(503, 'Google Drive OAuth credentials are not configured on this server yet.', 'drive_not_configured');
    }
    const state = createDriveOAuthState(userId, m.workspaceId);
    res.json({ authUrl: buildDriveConnectUrl(state) });
  })
);

datesRouter.post(
  '/drive/disconnect',
  handler(async (req, res) => {
    const userId = me(req);
    await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      await q`DELETE FROM workspace_google_drive WHERE workspace_id = ${m.workspaceId}`;
      await bumpWorkspace(q, m.workspaceId);
      clearDriveTokenCache(m.workspaceId);
    });
    res.json({ ok: true });
  })
);

// ── Memories CRUD ───────────────────────────────────────────────────────────
const memoryCreateSchema = z.object({
  title: z.string().trim().max(120).optional().default(''),
  memoryDate: zDate.optional(),
  memoryTime: zTimeOpt,
  venue: z.string().trim().max(160).optional().default(''),
  whereWent: z.string().trim().max(500).optional().default(''),
  description: z.string().trim().max(4000).optional().default(''),
  moments: z.string().trim().max(2000).optional().default(''),
  customFields: zCustomFieldsOpt,
});

const memoryPatchSchema = memoryCreateSchema.partial();

async function ensureMemoryDriveFolder(
  q: Sql,
  workspaceId: string,
  memoryId: string,
  title: string,
  memoryDate: string,
  existingFolderId: string | null
): Promise<string | null> {
  const session = await getWorkspaceDriveSession(workspaceId, q).catch(() => null);
  if (!session) return existingFolderId;
  if (existingFolderId) return existingFolderId;
  const year = memoryDate.slice(0, 4);
  const { accessToken, yearFolderId } = await ensureYearFolder(workspaceId, year, q);
  const folderId = await driveDriver().ensureFolder(accessToken, title || 'Untitled Memory', yearFolderId);
  await q`UPDATE date_memories SET drive_folder_id = ${folderId}, updated_at = now() WHERE id = ${memoryId}`;
  return folderId;
}

datesRouter.post(
  '/memories',
  handler(async (req, res) => {
    const userId = me(req);
    const b = parse(memoryCreateSchema, req.body);
    const today = new Date().toISOString().slice(0, 10);
    const title = b.title.trim() || 'Untitled Memory';
    const memoryDate = b.memoryDate || today;

    const id = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      const [row] = await q`
        INSERT INTO date_memories (
          workspace_id, created_by, title, memory_date, memory_time, venue, where_went, description, moments, custom_fields
        )
        VALUES (
          ${m.workspaceId}, ${userId}, ${title}, ${memoryDate}::date, ${b.memoryTime ?? null},
          ${b.venue}, ${b.whereWent}, ${b.description}, ${b.moments},
          ${JSON.stringify(b.customFields ?? [])}::jsonb
        )
        RETURNING id`;
      await bumpWorkspace(q, m.workspaceId);
      return row.id as string;
    });

    const m = await requireMembership(userId);
    await ensureMemoryDriveFolder(sql, m.workspaceId, id, title, memoryDate, null).catch(() => null);
    res.status(201).json({ id, bundle: await loadDatesBundle(sql, m.workspaceId) });
  })
);

datesRouter.patch(
  '/memories/:id',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);
    const b = parse(memoryPatchSchema, req.body);

    const updated = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      const [prev] = await q`SELECT * FROM date_memories WHERE id = ${id} AND workspace_id = ${m.workspaceId}`;
      if (!prev) throw new HttpError(404, 'Memory not found.', 'not_found');

      const nextTitle = b.title !== undefined ? b.title.trim() || 'Untitled Memory' : (prev.title as string);
      const nextDate = b.memoryDate ?? ymd(prev.memory_date)!;
      await q`
        UPDATE date_memories SET
          title = ${nextTitle},
          memory_date = ${nextDate}::date,
          memory_time = ${b.memoryTime !== undefined ? b.memoryTime : (prev.memory_time as string | null)},
          venue = ${b.venue !== undefined ? b.venue : (prev.venue as string)},
          where_went = ${b.whereWent !== undefined ? b.whereWent : (prev.where_went as string)},
          description = ${b.description !== undefined ? b.description : (prev.description as string)},
          moments = ${b.moments !== undefined ? b.moments : (prev.moments as string)},
          custom_fields = coalesce(${b.customFields !== undefined ? JSON.stringify(b.customFields) : null}::jsonb, custom_fields),
          updated_at = now()
        WHERE id = ${id}`;
      await bumpWorkspace(q, m.workspaceId);
      return {
        workspaceId: m.workspaceId,
        folderId: (prev.drive_folder_id as string | null) ?? null,
        oldTitle: prev.title as string,
        oldYear: ymd(prev.memory_date)!.slice(0, 4),
        nextTitle,
        nextYear: nextDate.slice(0, 4),
      };
    });

    if (updated.folderId && (updated.oldTitle !== updated.nextTitle || updated.oldYear !== updated.nextYear)) {
      try {
        const session = await getWorkspaceDriveSession(updated.workspaceId);
        if (session) {
          let addParentId: string | undefined;
          let removeParentId: string | undefined;
          if (updated.oldYear !== updated.nextYear) {
            const oldYearInfo = await ensureYearFolder(updated.workspaceId, updated.oldYear);
            const newYearInfo = await ensureYearFolder(updated.workspaceId, updated.nextYear);
            addParentId = newYearInfo.yearFolderId;
            removeParentId = oldYearInfo.yearFolderId;
          }
          await driveDriver().renameOrMoveFolder(session.accessToken, updated.folderId, {
            name: updated.oldTitle !== updated.nextTitle ? updated.nextTitle : undefined,
            addParentId,
            removeParentId,
          });
        }
      } catch (err) {
        console.error('[dates] Drive folder rename/move failed softly:', err);
      }
    }

    res.json({ bundle: await loadDatesBundle(sql, updated.workspaceId) });
  })
);

datesRouter.delete(
  '/memories/:id',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);

    const outcome = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      const [prev] = await q`SELECT id, drive_folder_id FROM date_memories WHERE id = ${id} AND workspace_id = ${m.workspaceId}`;
      if (!prev) throw new HttpError(404, 'Memory not found.', 'not_found');
      const photoRows = await q`
        SELECT thumb_media_id FROM date_memory_photos WHERE memory_id = ${id}`;
      await q`UPDATE date_memories SET cover_photo_id = NULL WHERE id = ${id}`;
      await q`DELETE FROM date_memories WHERE id = ${id}`;
      await bumpWorkspace(q, m.workspaceId);
      return {
        workspaceId: m.workspaceId,
        driveFolderId: (prev.drive_folder_id as string | null) ?? null,
        thumbIds: photoRows.map((p) => p.thumb_media_id as string | null),
      };
    });

    await purgeMedia(outcome.thumbIds);
    if (outcome.driveFolderId) {
      const session = await getWorkspaceDriveSession(outcome.workspaceId).catch(() => null);
      if (session) {
        await driveDriver().trashItem(session.accessToken, outcome.driveFolderId).catch((err) => {
          console.error('[dates] Drive trash folder failed softly:', err);
        });
      }
    }

    res.json({ bundle: await loadDatesBundle(sql, outcome.workspaceId) });
  })
);

// ── Resumable Drive Photos + S3 Thumbnail Cache ─────────────────────────────
const uploadInitSchema = z.object({
  targetType: z.enum(['memory', 'idea']),
  targetId: zUuid,
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().min(3).max(80).default('image/jpeg'),
});

datesRouter.post(
  '/photos/upload-init',
  handler(async (req, res) => {
    const userId = me(req);
    await rateLimit(`date_photo_init:${userId}`, 120, 3600);
    const b = parse(uploadInitSchema, req.body);
    const m = await requireMembership(userId);

    const session = await getWorkspaceDriveSession(m.workspaceId);
    if (!session) {
      throw new HttpError(409, 'Connect your shared Google Drive in Settings first to upload photos.', 'drive_not_connected');
    }

    let folderId: string;
    if (b.targetType === 'memory') {
      const [mem] = await sql`
        SELECT id, title, memory_date, drive_folder_id FROM date_memories
        WHERE id = ${b.targetId} AND workspace_id = ${m.workspaceId}`;
      if (!mem) throw new HttpError(404, 'Memory not found.', 'not_found');
      folderId =
        (await ensureMemoryDriveFolder(
          sql,
          m.workspaceId,
          mem.id as string,
          mem.title as string,
          ymd(mem.memory_date)!,
          (mem.drive_folder_id as string | null) ?? null
        )) || '';
    } else {
      const [idea] = await sql`
        SELECT id, title, ref_drive_folder_id FROM date_ideas
        WHERE id = ${b.targetId} AND workspace_id = ${m.workspaceId}`;
      if (!idea) throw new HttpError(404, 'Date idea not found.', 'not_found');
      const existing = (idea.ref_drive_folder_id as string | null) ?? null;
      if (existing) {
        folderId = existing;
      } else {
        const { accessToken, ideasFolderId } = await ensureIdeasFolder(m.workspaceId);
        folderId = await driveDriver().ensureFolder(accessToken, (idea.title as string) || 'Date Idea', ideasFolderId);
        await sql`UPDATE date_ideas SET ref_drive_folder_id = ${folderId}, updated_at = now() WHERE id = ${b.targetId}`;
      }
    }

    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : getAppUrl();
    const uploadUrl = await driveDriver().initResumableUpload(session.accessToken, {
      folderId,
      fileName: b.fileName,
      mimeType: b.mimeType,
      origin,
    });

    res.json({ uploadUrl, folderId });
  })
);

const uploadCompleteSchema = z.object({
  targetType: z.enum(['memory', 'idea']),
  targetId: zUuid,
  driveFileId: z.string().trim().min(4).max(200),
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().max(80).default('image/jpeg'),
  byteSize: z.coerce.number().int().min(0).max(250_000_000).default(0),
  width: z.coerce.number().int().positive().max(20000).nullable().optional(),
  height: z.coerce.number().int().positive().max(20000).nullable().optional(),
  thumbnailData: z.string().max(1_000_000).nullable().optional(),
});

async function saveOptionalThumb(userId: string, thumbnailData: string | null | undefined): Promise<string | null> {
  if (!thumbnailData || !storageConfigured()) return null;
  const base64 = thumbnailData.replace(/^data:[^;]+;base64,/, '');
  if (!/^[A-Za-z0-9+/=\s]+$/.test(base64)) return null;
  const buf = Buffer.from(base64, 'base64');
  if (buf.length === 0 || buf.length > MAX_MEDIA_BYTES) return null;
  const kind = sniffImageType(buf);
  if (!kind) return null;
  const key = buildObjectKey('date_thumb', userId, kind);
  await storage().put(key, buf, kind);
  try {
    const [row] = await sql`
      INSERT INTO media_objects (owner_user_id, kind, object_key, content_type, byte_size)
      VALUES (${userId}, 'date_thumb', ${key}, ${kind}, ${buf.length})
      RETURNING id`;
    return row.id as string;
  } catch (err) {
    await storage().remove(key).catch(() => undefined);
    throw err;
  }
}

datesRouter.post(
  '/photos/upload-complete',
  handler(async (req, res) => {
    const userId = me(req);
    const b = parse(uploadCompleteSchema, req.body);
    const m = await requireMembership(userId);
    const session = await getWorkspaceDriveSession(m.workspaceId);
    if (!session) throw new HttpError(409, 'Google Drive is not connected.', 'drive_not_connected');

    const meta = await driveDriver().getFileMeta(session.accessToken, b.driveFileId);
    if (!meta || meta.trashed) {
      throw new HttpError(400, 'Uploaded Google Drive file could not be verified.', 'invalid_drive_file');
    }

    const thumbId = await saveOptionalThumb(userId, b.thumbnailData);

    try {
      await tx(async (q) => {
        if (b.targetType === 'memory') {
          const [mem] = await q`
            SELECT id, drive_folder_id, cover_photo_id FROM date_memories
            WHERE id = ${b.targetId} AND workspace_id = ${m.workspaceId} FOR UPDATE`;
          if (!mem) throw new HttpError(404, 'Memory not found.', 'not_found');
          if (mem.drive_folder_id && meta.parents.length > 0 && !meta.parents.includes(mem.drive_folder_id as string)) {
            throw new HttpError(403, 'Drive file does not belong to this memory folder.', 'folder_mismatch');
          }
          const [ord] = await q`
            SELECT coalesce(max(sort_order), -1) + 1 AS next_ord FROM date_memory_photos WHERE memory_id = ${b.targetId}`;
          const [photo] = await q`
            INSERT INTO date_memory_photos (
              workspace_id, memory_id, uploaded_by, drive_file_id, file_name, mime_type,
              byte_size, width, height, thumb_media_id, sort_order
            )
            VALUES (
              ${m.workspaceId}, ${b.targetId}, ${userId}, ${meta.id}, ${b.fileName || meta.name},
              ${b.mimeType || meta.mimeType}, ${b.byteSize || meta.size}, ${b.width ?? null}, ${b.height ?? null},
              ${thumbId}, ${Number(ord.next_ord || 0)}
            )
            RETURNING id`;
          if (!mem.cover_photo_id) {
            await q`UPDATE date_memories SET cover_photo_id = ${photo.id}, updated_at = now() WHERE id = ${b.targetId}`;
          }
        } else {
          const [idea] = await q`
            SELECT id, ref_drive_folder_id, ref_thumb_media_id FROM date_ideas
            WHERE id = ${b.targetId} AND workspace_id = ${m.workspaceId} FOR UPDATE`;
          if (!idea) throw new HttpError(404, 'Date idea not found.', 'not_found');
          if (idea.ref_drive_folder_id && meta.parents.length > 0 && !meta.parents.includes(idea.ref_drive_folder_id as string)) {
            throw new HttpError(403, 'Drive file does not belong to this idea folder.', 'folder_mismatch');
          }
          await q`
            UPDATE date_ideas
            SET ref_drive_file_id = ${meta.id},
                ref_thumb_media_id = coalesce(${thumbId}, ref_thumb_media_id),
                updated_at = now()
            WHERE id = ${b.targetId}`;
        }
        await bumpWorkspace(q, m.workspaceId);
      });
    } catch (err) {
      if (thumbId) await purgeMedia([thumbId]).catch(() => undefined);
      throw err;
    }

    res.status(201).json({ bundle: await loadDatesBundle(sql, m.workspaceId) });
  })
);

datesRouter.patch(
  '/memories/:id/cover',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);
    const { photoId } = parse(z.object({ photoId: zUuid }), req.body);

    const workspaceId = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      const [photo] = await q`
        SELECT id FROM date_memory_photos
        WHERE id = ${photoId} AND memory_id = ${id} AND workspace_id = ${m.workspaceId}`;
      if (!photo) throw new HttpError(404, 'Photo not found.', 'not_found');
      await q`UPDATE date_memories SET cover_photo_id = ${photoId}, updated_at = now() WHERE id = ${id}`;
      await bumpWorkspace(q, m.workspaceId);
      return m.workspaceId;
    });

    res.json({ bundle: await loadDatesBundle(sql, workspaceId) });
  })
);

datesRouter.delete(
  '/photos/:photoId',
  handler(async (req, res) => {
    const userId = me(req);
    const photoId = parse(zUuid, req.params.photoId);

    const outcome = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      const [photo] = await q`
        SELECT id, memory_id, drive_file_id, thumb_media_id
        FROM date_memory_photos WHERE id = ${photoId} AND workspace_id = ${m.workspaceId}`;
      if (!photo) throw new HttpError(404, 'Photo not found.', 'not_found');

      const memoryId = photo.memory_id as string;
      await q`DELETE FROM date_memory_photos WHERE id = ${photoId}`;
      const [mem] = await q`SELECT cover_photo_id FROM date_memories WHERE id = ${memoryId}`;
      if (mem && mem.cover_photo_id === null) {
        const [nextPhoto] = await q`
          SELECT id FROM date_memory_photos WHERE memory_id = ${memoryId} ORDER BY sort_order ASC, created_at ASC LIMIT 1`;
        if (nextPhoto) {
          await q`UPDATE date_memories SET cover_photo_id = ${nextPhoto.id}, updated_at = now() WHERE id = ${memoryId}`;
        }
      }
      await bumpWorkspace(q, m.workspaceId);
      return {
        workspaceId: m.workspaceId,
        driveFileId: photo.drive_file_id as string,
        thumbId: (photo.thumb_media_id as string | null) ?? null,
      };
    });

    await purgeMedia([outcome.thumbId]);
    const session = await getWorkspaceDriveSession(outcome.workspaceId).catch(() => null);
    if (session) {
      await driveDriver().trashItem(session.accessToken, outcome.driveFileId).catch((err) => {
        console.error('[dates] Drive trash photo failed softly:', err);
      });
    }

    res.json({ bundle: await loadDatesBundle(sql, outcome.workspaceId) });
  })
);

datesRouter.get(
  '/photos/:photoId/original',
  handler(async (req, res) => {
    const userId = me(req);
    const photoId = parse(zUuid, req.params.photoId);
    const m = await requireMembership(userId);

    const [photo] = await sql`
      SELECT drive_file_id, mime_type FROM date_memory_photos
      WHERE id = ${photoId} AND workspace_id = ${m.workspaceId}`;
    let driveFileId = (photo?.drive_file_id as string | undefined) || null;
    if (!driveFileId) {
      const [idea] = await sql`
        SELECT ref_drive_file_id FROM date_ideas
        WHERE id = ${photoId} AND workspace_id = ${m.workspaceId}`;
      driveFileId = (idea?.ref_drive_file_id as string | undefined) || null;
    }
    if (!driveFileId) throw new HttpError(404, 'Photo not found.', 'not_found');

    const session = await getWorkspaceDriveSession(m.workspaceId);
    if (!session) throw new HttpError(409, 'Google Drive is not connected.', 'drive_not_connected');

    const range = typeof req.headers.range === 'string' ? req.headers.range : undefined;
    const stream = await driveDriver().streamFileMedia(session.accessToken, driveFileId, range);
    res.status(stream.status);
    res.setHeader('Content-Type', stream.contentType || (photo?.mime_type as string) || 'image/jpeg');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    if (stream.contentLength) res.setHeader('Content-Length', stream.contentLength);
    if (stream.contentRange) res.setHeader('Content-Range', stream.contentRange);
    res.send(stream.body);
  })
);

// ── Upcoming / Planned Dates ────────────────────────────────────────────────
const upcomingSchema = z.object({
  title: z.string().trim().min(1).max(120),
  plannedDate: zDate,
  plannedTime: zTimeOpt,
  venue: z.string().trim().max(160).optional().default(''),
  description: z.string().trim().max(2000).optional().default(''),
  status: z.enum(['planned', 'confirmed', 'completed']).optional().default('planned'),
  remindDayBefore: z.boolean().optional().default(true),
  remindSameDay: z.boolean().optional().default(true),
  customFields: zCustomFieldsOpt,
});

datesRouter.post(
  '/upcoming',
  handler(async (req, res) => {
    const userId = me(req);
    const b = parse(upcomingSchema, req.body);
    const workspaceId = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      await q`
        INSERT INTO upcoming_dates (
          workspace_id, created_by, title, planned_date, planned_time, venue, description, status,
          remind_day_before, remind_same_day, custom_fields
        )
        VALUES (
          ${m.workspaceId}, ${userId}, ${b.title}, ${b.plannedDate}::date, ${b.plannedTime ?? null},
          ${b.venue}, ${b.description}, ${b.status}, ${b.remindDayBefore}, ${b.remindSameDay},
          ${JSON.stringify(b.customFields ?? [])}::jsonb
        )`;
      await bumpWorkspace(q, m.workspaceId);
      return m.workspaceId;
    });
    res.status(201).json({ bundle: await loadDatesBundle(sql, workspaceId) });
  })
);

datesRouter.patch(
  '/upcoming/:id',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);
    const b = parse(upcomingSchema.partial(), req.body);

    const workspaceId = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      const [prev] = await q`SELECT * FROM upcoming_dates WHERE id = ${id} AND workspace_id = ${m.workspaceId}`;
      if (!prev) throw new HttpError(404, 'Upcoming date not found.', 'not_found');

      const nextDate = b.plannedDate ?? ymd(prev.planned_date)!;
      const nextTime = b.plannedTime !== undefined ? b.plannedTime : (prev.planned_time as string | null);
      const dateChanged = nextDate !== ymd(prev.planned_date) || nextTime !== prev.planned_time;

      await q`
        UPDATE upcoming_dates SET
          title = ${b.title !== undefined ? b.title : (prev.title as string)},
          planned_date = ${nextDate}::date,
          planned_time = ${nextTime},
          venue = ${b.venue !== undefined ? b.venue : (prev.venue as string)},
          description = ${b.description !== undefined ? b.description : (prev.description as string)},
          status = ${b.status ?? (prev.status as string)},
          remind_day_before = ${b.remindDayBefore ?? Boolean(prev.remind_day_before)},
          remind_same_day = ${b.remindSameDay ?? Boolean(prev.remind_same_day)},
          custom_fields = coalesce(${b.customFields !== undefined ? JSON.stringify(b.customFields) : null}::jsonb, custom_fields),
          day_before_notified_at = CASE WHEN ${dateChanged} THEN NULL ELSE day_before_notified_at END,
          same_day_notified_at = CASE WHEN ${dateChanged} THEN NULL ELSE same_day_notified_at END,
          updated_at = now()
        WHERE id = ${id}`;
      await bumpWorkspace(q, m.workspaceId);
      return m.workspaceId;
    });
    res.json({ bundle: await loadDatesBundle(sql, workspaceId) });
  })
);

datesRouter.delete(
  '/upcoming/:id',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);
    const workspaceId = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      await q`DELETE FROM upcoming_dates WHERE id = ${id} AND workspace_id = ${m.workspaceId}`;
      await bumpWorkspace(q, m.workspaceId);
      return m.workspaceId;
    });
    res.json({ bundle: await loadDatesBundle(sql, workspaceId) });
  })
);

// 1-tap Upcoming -> Journal Memory conversion
datesRouter.post(
  '/upcoming/:id/to-memory',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);

    const outcome = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      const [up] = await q`SELECT * FROM upcoming_dates WHERE id = ${id} AND workspace_id = ${m.workspaceId}`;
      if (!up) throw new HttpError(404, 'Upcoming date not found.', 'not_found');

      const [existing] = await q`
        SELECT id, title, memory_date, drive_folder_id FROM date_memories
        WHERE source_upcoming_id = ${id} AND workspace_id = ${m.workspaceId} LIMIT 1`;
      if (existing) {
        return {
          workspaceId: m.workspaceId,
          memoryId: existing.id as string,
          title: existing.title as string,
          memoryDate: ymd(existing.memory_date)!,
          folderId: (existing.drive_folder_id as string | null) ?? null,
        };
      }

      const memDate = ymd(up.planned_date)!;
      const [created] = await q`
        INSERT INTO date_memories (
          workspace_id, created_by, title, memory_date, memory_time, venue, where_went, description, source_upcoming_id, custom_fields
        )
        VALUES (
          ${m.workspaceId}, ${userId}, ${up.title}, ${memDate}::date, ${up.planned_time ?? null},
          ${up.venue || ''}, ${up.venue || ''}, ${up.description || ''}, ${id},
          ${JSON.stringify(normalizeCustomFields(up.custom_fields))}::jsonb
        )
        RETURNING id`;
      await q`UPDATE upcoming_dates SET status = 'completed', updated_at = now() WHERE id = ${id}`;
      await bumpWorkspace(q, m.workspaceId);
      return {
        workspaceId: m.workspaceId,
        memoryId: created.id as string,
        title: up.title as string,
        memoryDate: memDate,
        folderId: null,
      };
    });

    await ensureMemoryDriveFolder(sql, outcome.workspaceId, outcome.memoryId, outcome.title, outcome.memoryDate, outcome.folderId).catch(() => null);
    res.status(201).json({ memoryId: outcome.memoryId, bundle: await loadDatesBundle(sql, outcome.workspaceId) });
  })
);

// ── Future Date Ideas & Partner Requests ────────────────────────────────────
const ideaSchema = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).optional().default(''),
  estimatedBudget: z.string().trim().max(60).optional().default(''),
  notes: z.string().trim().max(1000).optional().default(''),
  vibeTags: z.array(z.string().trim().max(32)).max(8).optional().default([]),
  customFields: zCustomFieldsOpt,
});

datesRouter.post(
  '/ideas',
  handler(async (req, res) => {
    const userId = me(req);
    const b = parse(ideaSchema, req.body);
    const created = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      const [row] = await q`
        INSERT INTO date_ideas (workspace_id, created_by, title, description, estimated_budget, notes, vibe_tags, custom_fields)
        VALUES (${m.workspaceId}, ${userId}, ${b.title}, ${b.description}, ${b.estimatedBudget}, ${b.notes}, ${b.vibeTags}, ${JSON.stringify(b.customFields ?? [])}::jsonb)
        RETURNING id`;
      await bumpWorkspace(q, m.workspaceId);
      return { id: row.id as string, workspaceId: m.workspaceId };
    });
    res.status(201).json({ id: created.id, bundle: await loadDatesBundle(sql, created.workspaceId) });
  })
);

datesRouter.patch(
  '/ideas/:id',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);
    const b = parse(ideaSchema.partial(), req.body);
    const workspaceId = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      const [prev] = await q`SELECT * FROM date_ideas WHERE id = ${id} AND workspace_id = ${m.workspaceId}`;
      if (!prev) throw new HttpError(404, 'Date idea not found.', 'not_found');
      await q`
        UPDATE date_ideas SET
          title = ${b.title ?? (prev.title as string)},
          description = ${b.description !== undefined ? b.description : (prev.description as string)},
          estimated_budget = ${b.estimatedBudget !== undefined ? b.estimatedBudget : (prev.estimated_budget as string)},
          notes = ${b.notes !== undefined ? b.notes : (prev.notes as string)},
          vibe_tags = ${b.vibeTags ?? (prev.vibe_tags as string[])},
          custom_fields = coalesce(${b.customFields !== undefined ? JSON.stringify(b.customFields) : null}::jsonb, custom_fields),
          updated_at = now()
        WHERE id = ${id}`;
      await bumpWorkspace(q, m.workspaceId);
      return m.workspaceId;
    });
    res.json({ bundle: await loadDatesBundle(sql, workspaceId) });
  })
);

datesRouter.delete(
  '/ideas/:id',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);
    const outcome = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      const [prev] = await q`
        SELECT id, ref_drive_folder_id, ref_thumb_media_id FROM date_ideas WHERE id = ${id} AND workspace_id = ${m.workspaceId}`;
      if (!prev) throw new HttpError(404, 'Date idea not found.', 'not_found');
      await q`DELETE FROM date_ideas WHERE id = ${id}`;
      await bumpWorkspace(q, m.workspaceId);
      return {
        workspaceId: m.workspaceId,
        refFolderId: (prev.ref_drive_folder_id as string | null) ?? null,
        refThumbId: (prev.ref_thumb_media_id as string | null) ?? null,
      };
    });
    await purgeMedia([outcome.refThumbId]);
    if (outcome.refFolderId) {
      const session = await getWorkspaceDriveSession(outcome.workspaceId).catch(() => null);
      if (session) {
        await driveDriver().trashItem(session.accessToken, outcome.refFolderId).catch(() => undefined);
      }
    }
    res.json({ bundle: await loadDatesBundle(sql, outcome.workspaceId) });
  })
);

const sendRequestSchema = z.object({
  proposedDate: zDate,
  proposedTime: zTimeOpt,
  message: z.string().trim().max(500).optional().default("I've been wanting to visit this place with you. Can we make this our next date? ❤️"),
});

datesRouter.post(
  '/ideas/:id/request',
  handler(async (req, res) => {
    const userId = me(req);
    const ideaId = parse(zUuid, req.params.id);
    const b = parse(sendRequestSchema, req.body);

    const outcome = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      if (!m.partnerId) throw new HttpError(409, 'Connect with your partner first to send date invites.', 'no_partner');
      const [idea] = await q`SELECT * FROM date_ideas WHERE id = ${ideaId} AND workspace_id = ${m.workspaceId} FOR UPDATE`;
      if (!idea) throw new HttpError(404, 'Date idea not found.', 'not_found');

      const [existingActive] = await q`
        SELECT id FROM date_idea_requests
        WHERE idea_id = ${ideaId} AND status IN ('pending', 'countered') LIMIT 1`;
      if (existingActive) {
        throw new HttpError(409, 'There is already an active invite for this date idea.', 'request_exists');
      }

      const [senderProfile] = await q`SELECT display_name FROM user_profiles WHERE user_id = ${userId}`;
      const senderName = (senderProfile?.display_name as string) || 'Your partner';
      const [reqRow] = await q`
        INSERT INTO date_idea_requests (
          workspace_id, idea_id, requester_id, recipient_id, awaiting_user_id,
          proposed_date, proposed_time, message, status
        )
        VALUES (
          ${m.workspaceId}, ${ideaId}, ${userId}, ${m.partnerId}, ${m.partnerId},
          ${b.proposedDate}::date, ${b.proposedTime ?? null}, ${b.message}, 'pending'
        )
        RETURNING id`;

      await q`UPDATE date_ideas SET status = 'requested', updated_at = now() WHERE id = ${ideaId}`;

      const payload = {
        requestId: reqRow.id,
        ideaId,
        ideaTitle: idea.title,
        proposedDate: b.proposedDate,
        proposedTime: b.proposedTime ?? null,
        message: b.message,
        senderName,
        status: 'pending',
      };
      const [notif] = await q`
        INSERT INTO notifications (recipient_id, sender_id, type, payload, dedupe_key)
        VALUES (${m.partnerId}, ${userId}, 'date_request', ${JSON.stringify(payload)}::jsonb, ${`date_req:${reqRow.id}:${Date.now()}`})
        RETURNING id`;

      await bumpWorkspace(q, m.workspaceId);
      await bumpUser(q, m.partnerId);
      return {
        workspaceId: m.workspaceId,
        partnerId: m.partnerId,
        senderName,
        ideaTitle: idea.title as string,
        notifId: notif.id as string,
      };
    });

    await sendPush(outcome.partnerId, {
      title: `Date Invite from ${outcome.senderName} ❤️`,
      body: `${outcome.ideaTitle} · ${outcome.notifId ? b.proposedDate : ''}`.trim(),
      url: `/?open=notifications&notif=${outcome.notifId}`,
      tag: `date-request:${outcome.workspaceId}`,
    }).catch(() => undefined);

    res.status(201).json({ bundle: await loadDatesBundle(sql, outcome.workspaceId) });
  })
);

const respondRequestSchema = z.object({
  action: z.enum(['accept', 'counter', 'decline', 'cancel']),
  proposedDate: zDate.optional(),
  proposedTime: zTimeOpt,
  note: z.string().trim().max(500).optional().default(''),
});

datesRouter.post(
  '/requests/:id/respond',
  handler(async (req, res) => {
    const userId = me(req);
    const requestId = parse(zUuid, req.params.id);
    const b = parse(respondRequestSchema, req.body);

    const outcome = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      const [r] = await q`
        SELECT dr.*, i.title AS idea_title, i.description AS idea_description, i.notes AS idea_notes, i.status AS idea_status
        FROM date_idea_requests dr
        JOIN date_ideas i ON i.id = dr.idea_id
        WHERE dr.id = ${requestId} AND dr.workspace_id = ${m.workspaceId}
        FOR UPDATE`;
      if (!r) throw new HttpError(404, 'Date request not found.', 'not_found');
      if (r.status !== 'pending' && r.status !== 'countered') {
        throw new HttpError(409, 'This date request has already been settled.', 'request_settled');
      }

      const otherUserId = r.requester_id === userId ? (r.recipient_id as string) : (r.requester_id as string);
      if (b.action !== 'cancel' && r.awaiting_user_id !== userId) {
        throw new HttpError(409, 'Waiting on your partner’s reply right now.', 'not_your_turn');
      }

      const [myProfile] = await q`SELECT display_name FROM user_profiles WHERE user_id = ${userId}`;
      const myName = (myProfile?.display_name as string) || 'Your partner';

      let notifId: string | null = null;
      let pushTitle = '';
      let pushBody = '';

      if (b.action === 'cancel') {
        await q`
          UPDATE date_idea_requests SET status = 'cancelled', updated_at = now() WHERE id = ${requestId}`;
        if (r.idea_status === 'requested') {
          await q`UPDATE date_ideas SET status = 'wishlist', updated_at = now() WHERE id = ${r.idea_id}`;
        }
      } else if (b.action === 'accept') {
        const finalDate = b.proposedDate || ymd(r.proposed_date)!;
        const finalTime = b.proposedTime !== undefined ? b.proposedTime : ((r.proposed_time as string | null) ?? null);
        const notesMerged = [r.idea_description, r.idea_notes, r.message, b.note].filter((s) => String(s || '').trim()).join('\n\n');

        const [up] = await q`
          INSERT INTO upcoming_dates (
            workspace_id, created_by, title, planned_date, planned_time, description, status, source_idea_id
          )
          VALUES (
            ${m.workspaceId}, ${userId}, ${r.idea_title}, ${finalDate}::date, ${finalTime},
            ${notesMerged.slice(0, 2000)}, 'confirmed', ${r.idea_id}
          )
          RETURNING id`;

        await q`
          UPDATE date_idea_requests
          SET status = 'accepted', proposed_date = ${finalDate}::date, proposed_time = ${finalTime},
              response_note = ${b.note}, converted_upcoming_id = ${up.id}, updated_at = now()
          WHERE id = ${requestId}`;
        await q`UPDATE date_ideas SET status = 'scheduled', updated_at = now() WHERE id = ${r.idea_id}`;

        const payload = {
          requestId,
          ideaId: r.idea_id,
          ideaTitle: r.idea_title,
          upcomingId: up.id,
          proposedDate: finalDate,
          proposedTime: finalTime,
          action: 'accepted',
          note: b.note,
          senderName: myName,
        };
        const [notif] = await q`
          INSERT INTO notifications (recipient_id, sender_id, type, payload, dedupe_key)
          VALUES (${otherUserId}, ${userId}, 'date_request_reply', ${JSON.stringify(payload)}::jsonb, ${`date_rep:${requestId}:acc:${Date.now()}`})
          RETURNING id`;
        notifId = notif.id as string;
        pushTitle = `${myName} said YES to "${r.idea_title}"! ❤️`;
        pushBody = `Scheduled for ${finalDate}.`;
      } else if (b.action === 'counter') {
        if (!b.proposedDate) throw new HttpError(400, 'Choose an alternate date to suggest.', 'missing_date');
        const nextTime = b.proposedTime ?? null;
        await q`
          UPDATE date_idea_requests
          SET status = 'countered', awaiting_user_id = ${otherUserId},
              proposed_date = ${b.proposedDate}::date, proposed_time = ${nextTime},
              response_note = ${b.note}, updated_at = now()
          WHERE id = ${requestId}`;

        const payload = {
          requestId,
          ideaId: r.idea_id,
          ideaTitle: r.idea_title,
          proposedDate: b.proposedDate,
          proposedTime: nextTime,
          action: 'countered',
          message: b.note || `How about ${b.proposedDate} instead?`,
          senderName: myName,
        };
        const [notif] = await q`
          INSERT INTO notifications (recipient_id, sender_id, type, payload, dedupe_key)
          VALUES (${otherUserId}, ${userId}, 'date_request', ${JSON.stringify(payload)}::jsonb, ${`date_cnt:${requestId}:${Date.now()}`})
          RETURNING id`;
        notifId = notif.id as string;
        pushTitle = `${myName} suggested another date`;
        pushBody = `${r.idea_title} -> ${b.proposedDate}`;
      } else {
        await q`
          UPDATE date_idea_requests SET status = 'declined', response_note = ${b.note}, updated_at = now() WHERE id = ${requestId}`;
        if (r.idea_status === 'requested') {
          await q`UPDATE date_ideas SET status = 'wishlist', updated_at = now() WHERE id = ${r.idea_id}`;
        }
        const payload = {
          requestId,
          ideaId: r.idea_id,
          ideaTitle: r.idea_title,
          action: 'declined',
          note: b.note,
          senderName: myName,
        };
        const [notif] = await q`
          INSERT INTO notifications (recipient_id, sender_id, type, payload, dedupe_key)
          VALUES (${otherUserId}, ${userId}, 'date_request_reply', ${JSON.stringify(payload)}::jsonb, ${`date_dec:${requestId}:${Date.now()}`})
          RETURNING id`;
        notifId = notif.id as string;
        pushTitle = `${myName} replied to your date idea`;
        pushBody = b.note || `Let's save "${r.idea_title}" for another time.`;
      }

      // Clear any previous unread date_request alert for the responder on this request
      await q`
        UPDATE notifications SET read_at = now()
        WHERE recipient_id = ${userId}
          AND type IN ('date_request', 'date_request_reply')
          AND payload->>'requestId' = ${requestId}
          AND read_at IS NULL`;

      await bumpWorkspace(q, m.workspaceId);
      await bumpUser(q, otherUserId);
      await bumpUser(q, userId);

      return { workspaceId: m.workspaceId, otherUserId, notifId, pushTitle, pushBody };
    });

    if (outcome.notifId && outcome.pushTitle) {
      await sendPush(outcome.otherUserId, {
        title: outcome.pushTitle,
        body: outcome.pushBody,
        url: outcome.notifId ? `/?open=notifications&notif=${outcome.notifId}` : '/?open=dates',
        tag: `date-reply:${requestId}`,
      }).catch(() => undefined);
    }

    res.json({ bundle: await loadDatesBundle(sql, outcome.workspaceId) });
  })
);

datesRouter.post(
  '/requests/:id/chat',
  handler(async (req, res) => {
    const userId = me(req);
    const requestId = parse(zUuid, req.params.id);

    const threadId = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      const [r] = await q`
        SELECT dr.*, i.title AS idea_title
        FROM date_idea_requests dr
        JOIN date_ideas i ON i.id = dr.idea_id
        WHERE dr.id = ${requestId} AND dr.workspace_id = ${m.workspaceId} FOR UPDATE`;
      if (!r) throw new HttpError(404, 'Date request not found.', 'not_found');
      if (r.chat_thread_id) return r.chat_thread_id as string;

      const [thread] = await q`
        INSERT INTO chat_threads (workspace_id, topic_type, title, context_ref, created_by)
        VALUES (${m.workspaceId}, 'date_request', ${String(r.idea_title).slice(0, 120)}, ${requestId}, ${userId})
        RETURNING id`;
      const seedText =
        (r.message as string)?.trim() ||
        `Date idea: ${r.idea_title} (${ymd(r.proposed_date)})`;
      await q`
        INSERT INTO chat_messages (thread_id, sender_id, body)
        VALUES (${thread.id}, ${r.requester_id}, ${seedText.slice(0, 500)})`;
      await q`UPDATE date_idea_requests SET chat_thread_id = ${thread.id}, updated_at = now() WHERE id = ${requestId}`;
      await bumpWorkspace(q, m.workspaceId);
      return thread.id as string;
    });

    res.json({ threadId });
  })
);
