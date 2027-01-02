// Dates Section Express router (/api/dates):
// Memories + Google Drive photos, Upcoming Dates, Date Ideas Wishlist, and Partner Counter-Proposal Requests.
import { Router, type Request } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { getAllowedOrigins, getAppUrl, getJwtSecret, isProduction } from './config.js';
import { sql, tx, Sql } from './db.js';
import { AuthenticatedRequest, auth, requireAuth } from './authn.js';
import { bumpUser, bumpWorkspace, canReadRow, OwnedRow, requireMembership } from './membership.js';
import { purgeMedia, signMedia } from './media.js';
import { buildObjectKey, MAX_MEDIA_BYTES, sniffImageType, storage, storageConfigured } from './storage.js';
import { sendPush } from './pushDelivery.js';
import { dateAlertEmail, emailProviderConfigured, sendEmail } from './email.js';
import { localClock } from './reminders.js';
import { hashPassword, HttpError, handler, parse, rateLimit, readCookie, verifyPassword, zDate, zUuid } from './security.js';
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
  revokeDriveRefreshToken,
  verifyDriveOAuthState,
  withDriveSessionRetry,
  withWorkspaceDriveLock,
} from './googleDrive.js';
import {
  cancelDriveMigration,
  cleanupWorkspaceDriveDuplicates,
  runDriveMigrationBatch,
  syncAllWorkspaceMediaToDrive,
  toPublicMigrationInfo,
} from './mediaDriveSync.js';
import crypto from 'crypto';
import {
  driveFolderWebUrl,
  type DateChecklistItem,
  type DateChecklistReminderDoc,
  type DateCustomField,
  type DateFitRequestDoc,
  type DateIdeaDoc,
  type DateIdeaRequestDoc,
  type DateMemoryDoc,
  type DateMemoryPhotoDoc,
  type DatePlannedOutfitDoc,
  type DatesBundle,
  type DriveConnectionStatus,
  type SafePhotoDoc,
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

function normalizeChecklist(raw: unknown): DateChecklistItem[] {
  if (!Array.isArray(raw)) return [];
  const out: DateChecklistItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const text = String((item as any).text ?? '').trim().slice(0, 120);
    if (!text) continue;
    const id = String((item as any).id ?? '').trim().slice(0, 48) || `chk-${out.length + 1}`;
    out.push({ id, text, done: Boolean((item as any).done) });
    if (out.length >= 25) break;
  }
  return out;
}

function normalizeFitRequest(raw: unknown): DateFitRequestDoc | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const requestedBy = String((raw as any).requestedBy ?? '').trim();
  const requestedAt = String((raw as any).requestedAt ?? '').trim();
  const note = String((raw as any).note ?? '').trim().slice(0, 240);
  if (!requestedBy) return null;
  return { requestedBy, requestedAt: requestedAt || new Date().toISOString(), note };
}

function isSurpriseHiddenForViewer(
  row: { is_surprise?: unknown; status?: unknown; created_by?: unknown; planned_date?: unknown; planned_time?: unknown },
  viewerUserId: string | undefined,
  clock: { date: string; minutes: number }
): boolean {
  if (!row.is_surprise || row.status === 'completed') return false;
  if (!viewerUserId || row.created_by === viewerUserId) return false;
  const pd = ymd(row.planned_date) || '';
  if (!pd) return true;
  if (clock.date < pd) return true;
  if (clock.date > pd) return false;
  const pt = (row.planned_time as string | null) ?? null;
  if (!pt || !/^\d{2}:\d{2}$/.test(pt)) return false;
  const [h, m] = pt.split(':').map(Number);
  return clock.minutes < h * 60 + m;
}

async function sendDateEmailIfOptedIn(
  q: Sql,
  recipientId: string,
  opts: { subject: string; headline: string; bodyLine: string; ctaLabel?: string; path?: string }
): Promise<void> {
  if (!emailProviderConfigured()) return;
  try {
    const [row] = await q`
      SELECT u.email, coalesce(rp.date_email_alerts, false) AS enabled
      FROM users u
      LEFT JOIN reminder_preferences rp ON rp.user_id = u.id
      WHERE u.id = ${recipientId}`;
    if (!row?.enabled || !row?.email) return;
    await sendEmail(dateAlertEmail({ to: row.email as string, ...opts }));
  } catch (err) {
    console.error('[dates] opt-in date email skipped:', err);
  }
}

const zCustomFieldsOpt = z
  .array(z.object({ label: z.string().trim().max(40).default(''), value: z.string().trim().max(300).default('') }))
  .max(12)
  .transform((arr) => arr.filter((x) => x.label.trim() || x.value.trim()).map((x) => ({ label: x.label.trim() || 'Note', value: x.value.trim() })))
  .optional();

const zChecklistOpt = z
  .array(z.object({ id: z.string().trim().max(48).optional(), text: z.string().trim().min(1).max(120), done: z.boolean().optional().default(false) }))
  .max(25)
  .transform((arr) =>
    arr.map((x, idx) => ({
      id: x.id?.trim() || `chk-${Date.now().toString(36)}-${idx}`,
      text: x.text.trim(),
      done: Boolean(x.done),
    }))
  )
  .optional();

const SAFE_RASTER_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
]);

function normalizeSafeRasterMime(mime: string | null | undefined): string {
  const lower = String(mime || 'image/jpeg').trim().toLowerCase().split(';')[0];
  return SAFE_RASTER_MIMES.has(lower) ? (lower === 'image/jpg' ? 'image/jpeg' : lower) : 'image/jpeg';
}

const zSafeImageMime = z
  .string()
  .trim()
  .max(80)
  .transform((v) => v.toLowerCase().split(';')[0])
  .refine((v) => SAFE_RASTER_MIMES.has(v), 'Unsupported image format. Use JPEG, PNG, WebP, GIF, or HEIC.');

const zChecklistItemId = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{1,64}$/, 'Invalid checklist item ID.');

const zTimezone = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine((tz) => {
    try {
      localClock(new Date(), tz);
      return true;
    } catch {
      return false;
    }
  }, 'Unknown timezone.');

function trustedOrigin(rawOrigin: unknown): string {
  const appBase = getAppUrl();
  if (typeof rawOrigin !== 'string' || !rawOrigin.trim()) return appBase;
  const cleaned = rawOrigin.trim().replace(/\/+$/, '');
  const allowed = new Set([appBase, ...getAllowedOrigins().map((o) => o.replace(/\/+$/, ''))]);
  return allowed.has(cleaned) ? cleaned : appBase;
}

function folderLabelWithId(title: string, fallback: string, id: string): string {
  const clean = (title || fallback).trim().replace(/[\r\n/\\]+/g, ' ').slice(0, 96) || fallback;
  return `${clean} [${id.slice(0, 8)}]`;
}

export const datesRouter = Router();
const me = (req: unknown) => auth(req as AuthenticatedRequest).userId;
const zTimeOpt = z.string().regex(/^\d{2}:\d{2}$/).nullable().optional();

const DRIVE_OAUTH_NONCE_COOKIE = 'duosync_drive_nonce';

// ── Public OAuth Callback (authenticated via HMAC-signed state + HttpOnly nonce) ──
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
    const cookieNonce = readCookie(req, DRIVE_OAUTH_NONCE_COOKIE);
    if (state.nonce && cookieNonce !== state.nonce) {
      throw new HttpError(403, 'Google Drive authorization session mismatch. Please try again.', 'oauth_csrf_mismatch');
    }
    res.append(
      'Set-Cookie',
      `${DRIVE_OAUTH_NONCE_COOKIE}=; HttpOnly; SameSite=Lax; Path=/api/dates/drive; Max-Age=0${isProduction ? '; Secure' : ''}`
    );
    await requireMembership(state.userId, state.workspaceId);

    const { refreshToken, accessToken, email } = await driveDriver().exchangeCode(code, getDriveRedirectUri());
    const rootFolderId = await driveDriver().ensureFolder(accessToken, 'DuoSync Memories', null);
    const encrypted = encryptRefreshToken(refreshToken);

    const [existingDrive] = await sql`
      SELECT google_email, status, encrypted_refresh_token, root_folder_id
      FROM workspace_google_drive WHERE workspace_id = ${state.workspaceId}`;

    const isAccountSwitch = Boolean(
      existingDrive &&
        existingDrive.status === 'connected' &&
        existingDrive.encrypted_refresh_token &&
        (state.intent === 'migrate' ||
          (existingDrive.google_email && email && existingDrive.google_email.toLowerCase() !== email.toLowerCase()))
    );

    if (isAccountSwitch) {
      const staged = {
        targetEmail: email || existingDrive?.google_email || 'New Google Account',
        targetEncryptedRefreshToken: encrypted,
        targetRootFolderId: rootFolderId,
        targetIdeasFolderId: null,
        targetYearFolderIds: {},
        targetStructuredFolderIds: {},
        folderMap: {},
        fileMap: {},
        verifiedFileIds: [],
        mediaIdsMigrated: [],
        status: 'authorized',
        totalCount: 0,
        migratedCount: 0,
        verifiedCount: 0,
        failedCount: 0,
        startedAt: new Date().toISOString(),
      };
      await tx(async (q) => {
        await q`
          UPDATE workspace_google_drive
          SET pending_migration = ${JSON.stringify(staged)}::jsonb,
              updated_at = now()
          WHERE workspace_id = ${state.workspaceId}`;
        await bumpWorkspace(q, state.workspaceId);
      });
      res.redirect(`${appBase}/?open=dates&drive=migration_ready`);
      return;
    }

    const resetCaches = Boolean(existingDrive?.root_folder_id && existingDrive.root_folder_id !== rootFolderId);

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
          ideas_folder_id = CASE WHEN ${resetCaches} THEN NULL ELSE workspace_google_drive.ideas_folder_id END,
          year_folder_ids = CASE WHEN ${resetCaches} THEN '{}'::jsonb ELSE workspace_google_drive.year_folder_ids END,
          structured_folder_ids = CASE WHEN ${resetCaches} THEN '{}'::jsonb ELSE workspace_google_drive.structured_folder_ids END,
          pending_migration = NULL,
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

const SAFE_TOKEN_TTL_SECONDS = 15 * 60;
const SAFE_TOKEN_ISSUER = 'duosync';

function signSafeToken(workspaceId: string, userId: string): string {
  return jwt.sign({ wid: workspaceId, purpose: 'dates_safe' }, getJwtSecret(), {
    algorithm: 'HS256',
    subject: userId,
    issuer: SAFE_TOKEN_ISSUER,
    expiresIn: SAFE_TOKEN_TTL_SECONDS,
  });
}

function hasValidSafeToken(req: Request, workspaceId: string, userId: string): boolean {
  const raw = req.headers['x-safe-token'];
  const token = typeof raw === 'string' ? raw.trim() : '';
  if (!token) return false;
  try {
    const payload = jwt.verify(token, getJwtSecret(), {
      algorithms: ['HS256'],
      issuer: SAFE_TOKEN_ISSUER,
    }) as jwt.JwtPayload;
    return payload.purpose === 'dates_safe' && payload.wid === workspaceId && payload.sub === userId;
  } catch {
    return false;
  }
}

function requireSafeToken(req: Request, workspaceId: string, userId: string): void {
  const raw = req.headers['x-safe-token'];
  const token = typeof raw === 'string' ? raw.trim() : '';
  if (!token) {
    throw new HttpError(403, 'Safe is locked. Enter your Safe password to continue.', 'safe_locked');
  }
  try {
    const payload = jwt.verify(token, getJwtSecret(), {
      algorithms: ['HS256'],
      issuer: SAFE_TOKEN_ISSUER,
    }) as jwt.JwtPayload;
    if (payload.purpose !== 'dates_safe' || payload.wid !== workspaceId || payload.sub !== userId) {
      throw new HttpError(403, 'Safe session is invalid. Unlock Safe again.', 'safe_locked');
    }
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(403, 'Safe session expired. Unlock Safe again.', 'safe_locked');
  }
}

async function maybeSafeMemories(req: Request, workspaceId: string, userId: string): Promise<{ safeMemories?: DateMemoryDoc[] }> {
  if (!hasValidSafeToken(req, workspaceId, userId)) return {};
  const { memories } = await loadSafeData(sql, workspaceId);
  return { safeMemories: memories };
}

function parseMemoryOutfitMap(raw: unknown): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [uid, val] of Object.entries(raw as Record<string, unknown>)) {
    const ids = Array.isArray(val)
      ? val.filter((x): x is string => typeof x === 'string' && x.length > 0)
      : typeof val === 'string' && val.length > 0
      ? [val]
      : [];
    if (ids.length > 0) out[uid] = [...new Set(ids)];
  }
  return out;
}

async function resolveOutfitDocs(
  q: Sql,
  outfitIds: string[],
  existingSigned?: Map<string, string>
): Promise<Map<string, Omit<DatePlannedOutfitDoc, 'userId'>>> {
  const uniqueIds = [...new Set(outfitIds)];
  const outfitById = new Map<string, Omit<DatePlannedOutfitDoc, 'userId'>>();
  if (uniqueIds.length === 0) return outfitById;

  const outfitRows = await q`
    SELECT id, name, occasion, is_temporary, item_ids, cover_media_id
    FROM outfits WHERE id = ANY(${uniqueIds}::uuid[])`;
  const allItemIds = [
    ...new Set(
      outfitRows.flatMap((o) =>
        Array.isArray(o.item_ids)
          ? (o.item_ids as unknown[]).filter((x): x is string => typeof x === 'string' && x.length > 0)
          : []
      )
    ),
  ];
  const pieceRows = allItemIds.length
    ? await q`SELECT id, name, category, image_media_id FROM wardrobe_items WHERE id = ANY(${allItemIds}::uuid[])`
    : [];
  const mediaToSign = [
    ...outfitRows.map((o) => o.cover_media_id as string | null),
    ...pieceRows.map((i) => i.image_media_id as string | null),
  ];
  const signedUrls = existingSigned ?? (await signMedia(mediaToSign));
  const pieceMetaById = new Map(
    pieceRows.map((i) => [
      i.id as string,
      {
        id: i.id as string,
        name: (i.name as string) || 'Piece',
        category: (i.category as string) || 'Other',
        mediaId: (i.image_media_id as string | null) ?? null,
      },
    ])
  );

  for (const o of outfitRows) {
    const itemIds = Array.isArray(o.item_ids)
      ? (o.item_ids as unknown[]).filter((x): x is string => typeof x === 'string')
      : [];
    const pieces = itemIds
      .map((pid) => pieceMetaById.get(pid))
      .filter((p): p is NonNullable<typeof p> => Boolean(p))
      .map((p) => ({
        id: p.id,
        name: p.name,
        category: p.category,
        imageUrl: p.mediaId ? signedUrls.get(p.mediaId) ?? null : null,
      }));
    const coverMediaId = (o.cover_media_id as string | null) ?? null;
    outfitById.set(o.id as string, {
      outfitId: o.id as string,
      outfitName: (o.name as string) || 'Outfit',
      occasion: (o.occasion as string) || 'Casual',
      coverUrl: coverMediaId ? signedUrls.get(coverMediaId) ?? null : null,
      pieceCount: itemIds.length,
      isTemporary: Boolean(o.is_temporary),
      pieces,
    });
  }
  return outfitById;
}

async function loadSafeData(
  q: Sql,
  workspaceId: string
): Promise<{ photos: SafePhotoDoc[]; memories: DateMemoryDoc[] }> {
  const [memRows, rows] = await Promise.all([
    q`SELECT m.*
      FROM date_memories m
      WHERE m.workspace_id = ${workspaceId}
        AND (
          COALESCE(m.is_safe, false) = true
          OR EXISTS (
            SELECT 1 FROM date_memory_photos p
            WHERE p.memory_id = m.id AND COALESCE(p.is_safe, false) = true
          )
        )
      ORDER BY m.memory_date DESC, m.created_at DESC`,
    q`SELECT p.*, up.display_name AS uploaded_by_name,
             m.title AS memory_title,
             m.memory_date AS memory_date
      FROM date_memory_photos p
      JOIN date_memories m ON m.id = p.memory_id
      LEFT JOIN user_profiles up ON up.user_id = p.uploaded_by
      WHERE p.workspace_id = ${workspaceId} AND COALESCE(p.is_safe, false) = true
      ORDER BY m.memory_date DESC, p.sort_order ASC, COALESCE(p.safe_moved_at, p.created_at) DESC, p.created_at ASC`,
  ]);

  const linkedOutfitIds: string[] = [];
  for (const r of memRows) {
    const parsed = parseMemoryOutfitMap(r.planned_outfits);
    for (const ids of Object.values(parsed)) linkedOutfitIds.push(...ids);
  }
  const [signed, outfitById] = await Promise.all([
    signMedia(rows.map((r) => r.thumb_media_id as string | null)),
    resolveOutfitDocs(q, linkedOutfitIds),
  ]);

  const photos: SafePhotoDoc[] = [];
  const memoriesById = new Map<string, DateMemoryDoc>();
  const rawCoverByMem = new Map<string, string | null>();

  for (const r of memRows) {
    const memoryId = r.id as string;
    const folderId = (r.safe_drive_folder_id as string | null) ?? (r.drive_folder_id as string | null) ?? null;
    const rawOutfits = parseMemoryOutfitMap(r.planned_outfits);
    const memoryOutfits: Record<string, DatePlannedOutfitDoc[]> = {};
    const plannedOutfits: Record<string, DatePlannedOutfitDoc> = {};
    for (const [uid, oids] of Object.entries(rawOutfits)) {
      const docs = oids
        .map((oid) => outfitById.get(oid))
        .filter((o): o is Omit<DatePlannedOutfitDoc, 'userId'> => Boolean(o))
        .map((o) => ({ userId: uid, ...o }));
      if (docs.length > 0) {
        memoryOutfits[uid] = docs;
        plannedOutfits[uid] = docs[0];
      }
    }
    rawCoverByMem.set(memoryId, (r.safe_cover_photo_id as string | null) ?? null);
    memoriesById.set(memoryId, {
      id: memoryId,
      workspaceId,
      createdBy: (r.created_by as string | null) ?? null,
      title: (r.title as string) || 'Untitled Memory',
      memoryDate: ymd(r.memory_date)!,
      memoryTime: (r.memory_time as string | null) ?? null,
      venue: (r.venue as string) || '',
      whereWent: (r.where_went as string) || '',
      description: (r.description as string) || '',
      moments: (r.moments as string) || '',
      driveFolderId: folderId,
      driveFolderUrl: driveFolderWebUrl(folderId),
      coverPhotoId: null,
      sourceUpcomingId: (r.source_upcoming_id as string | null) ?? null,
      plannedOutfits,
      memoryOutfits,
      isSafe: Boolean(r.is_safe),
      chatThreadId: (r.chat_thread_id as string | null) ?? null,
      customFields: normalizeCustomFields(r.custom_fields),
      photos: [],
      createdAt: iso(r.created_at)!,
      updatedAt: iso(r.updated_at)!,
    });
  }

  for (const r of rows) {
    const thumbId = (r.thumb_media_id as string | null) ?? null;
    const thumbnailUrl = thumbId ? signed.get(thumbId) ?? null : null;
    const memoryId = r.memory_id as string;
    const safePhoto: SafePhotoDoc = {
      id: r.id as string,
      memoryId,
      memoryTitle: (r.memory_title as string) || 'Untitled Memory',
      memoryDate: ymd(r.memory_date)!,
      uploadedBy: (r.uploaded_by as string | null) ?? null,
      uploadedByName: (r.uploaded_by_name as string | null) ?? null,
      caption: (r.caption as string) || '',
      driveFileId: r.drive_file_id as string,
      fileName: (r.file_name as string) || 'photo.jpg',
      mimeType: (r.mime_type as string) || 'image/jpeg',
      byteSize: Number(r.byte_size || 0),
      width: r.width != null ? Number(r.width) : null,
      height: r.height != null ? Number(r.height) : null,
      thumbMediaId: thumbId,
      thumbnailUrl,
      sortOrder: Number(r.sort_order || 0),
      version: Number(r.photo_version || 1),
      safeMovedAt: r.safe_moved_at ? iso(r.safe_moved_at)! : null,
      createdAt: iso(r.created_at)!,
      updatedAt: r.updated_at ? iso(r.updated_at)! : iso(r.created_at)!,
    };
    photos.push(safePhoto);
    const mem = memoriesById.get(memoryId);
    if (mem) mem.photos.push(safePhoto);
  }

  for (const mem of memoriesById.values()) {
    const rawSafeCover = rawCoverByMem.get(mem.id) ?? null;
    mem.coverPhotoId =
      rawSafeCover && mem.photos.some((p) => p.id === rawSafeCover)
        ? rawSafeCover
        : mem.photos[0]?.id ?? null;
  }

  return { photos, memories: Array.from(memoriesById.values()) };
}

// ── Serializers & Bundle Builder ────────────────────────────────────────────
async function loadDatesBundle(q: Sql, workspaceId: string, viewerUserId?: string): Promise<DatesBundle> {
  const [driveRows, memRows, photoRows, upcomingRows, ideaRows, requestRows, tzRows, checklistRemRows] = await Promise.all([
    q`SELECT workspace_id, google_email, root_folder_id, status, last_error, pending_migration
      FROM workspace_google_drive WHERE workspace_id = ${workspaceId}`,
    q`SELECT * FROM date_memories WHERE workspace_id = ${workspaceId} AND COALESCE(is_safe, false) = false
      ORDER BY memory_date DESC, created_at DESC`,
    q`SELECT p.*, up.display_name AS uploaded_by_name
      FROM date_memory_photos p
      LEFT JOIN user_profiles up ON up.user_id = p.uploaded_by
      WHERE p.workspace_id = ${workspaceId} AND COALESCE(p.is_safe, false) = false
      ORDER BY p.sort_order ASC, p.created_at ASC`,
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
    viewerUserId
      ? q`SELECT timezone FROM reminder_preferences WHERE user_id = ${viewerUserId}`
      : q`SELECT timezone FROM reminder_preferences rp
          JOIN workspace_members wm ON wm.user_id = rp.user_id
          WHERE wm.workspace_id = ${workspaceId} ORDER BY wm.joined_at ASC LIMIT 1`,
    q`SELECT * FROM date_checklist_reminders
      WHERE workspace_id = ${workspaceId} AND cancelled_at IS NULL`,
  ]);

  const checklistRemsByUpcoming = new Map<string, Record<string, DateChecklistReminderDoc>>();
  for (const cr of checklistRemRows) {
    const uid = cr.upcoming_date_id as string;
    const map = checklistRemsByUpcoming.get(uid) ?? {};
    map[cr.checklist_item_id as string] = {
      id: cr.id as string,
      upcomingDateId: uid,
      checklistItemId: cr.checklist_item_id as string,
      itemText: cr.item_text as string,
      createdBy: (cr.created_by as string | null) ?? null,
      remindAt: iso(cr.remind_at)!,
      timezone: (cr.timezone as string) || 'Asia/Kolkata',
      notifyScope: cr.notify_scope === 'both' ? 'both' : 'self',
      notifiedAt: cr.notified_at ? iso(cr.notified_at)! : null,
      cancelledAt: cr.cancelled_at ? iso(cr.cancelled_at)! : null,
      createdAt: iso(cr.created_at)!,
      updatedAt: iso(cr.updated_at)!,
    };
    checklistRemsByUpcoming.set(uid, map);
  }

  let viewerClock: { date: string; minutes: number };
  try {
    viewerClock = localClock(new Date(), (tzRows[0]?.timezone as string) || 'UTC');
  } catch {
    viewerClock = localClock(new Date(), 'UTC');
  }

  // Gather any linked outfit IDs across upcoming_dates.planned_outfits and date_memories.planned_outfits
  const parsePlannedOutfitMap = (raw: unknown): Record<string, string[]> => {
    const out: Record<string, string[]> = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const [uid, val] of Object.entries(raw as Record<string, unknown>)) {
      const ids = Array.isArray(val)
        ? val.filter((x): x is string => typeof x === 'string' && x.length > 0)
        : typeof val === 'string' && val.length > 0
        ? [val]
        : [];
      if (ids.length > 0) out[uid] = [...new Set(ids)];
    }
    return out;
  };

  const linkedOutfitIds = new Set<string>();
  for (const r of [...upcomingRows, ...memRows]) {
    const parsed = parsePlannedOutfitMap(r.planned_outfits);
    for (const ids of Object.values(parsed)) {
      for (const oid of ids) linkedOutfitIds.add(oid);
    }
  }

  const outfitRows = linkedOutfitIds.size
    ? await q`
        SELECT id, name, occasion, is_temporary, item_ids, cover_media_id
        FROM outfits WHERE id = ANY(${[...linkedOutfitIds]}::uuid[])`
    : [];
  const allOutfitItemIds = [
    ...new Set(
      outfitRows.flatMap((o) =>
        Array.isArray(o.item_ids) ? (o.item_ids as unknown[]).filter((x): x is string => typeof x === 'string' && x.length > 0) : []
      )
    ),
  ];
  const pieceRows = allOutfitItemIds.length
    ? await q`SELECT id, name, category, image_media_id FROM wardrobe_items WHERE id = ANY(${allOutfitItemIds}::uuid[])`
    : [];
  const pieceMetaById = new Map(
    pieceRows.map((i) => [
      i.id as string,
      {
        id: i.id as string,
        name: (i.name as string) || 'Piece',
        category: (i.category as string) || 'Other',
        mediaId: (i.image_media_id as string | null) ?? null,
      },
    ])
  );

  const mediaIds = [
    ...photoRows.map((p) => p.thumb_media_id as string | null),
    ...ideaRows.map((i) => i.ref_thumb_media_id as string | null),
    ...outfitRows.map((o) => o.cover_media_id as string | null),
    ...pieceRows.map((i) => i.image_media_id as string | null),
  ];
  const signedUrls = await signMedia(mediaIds);
  const outfitById = new Map<string, Omit<DatePlannedOutfitDoc, 'userId'>>();
  for (const o of outfitRows) {
    const itemIds = Array.isArray(o.item_ids)
      ? (o.item_ids as unknown[]).filter((x): x is string => typeof x === 'string')
      : [];
    const pieces = itemIds
      .map((pid) => pieceMetaById.get(pid))
      .filter((p): p is NonNullable<typeof p> => Boolean(p))
      .map((p) => ({
        id: p.id,
        name: p.name,
        category: p.category,
        imageUrl: p.mediaId ? signedUrls.get(p.mediaId) ?? null : null,
      }));
    const coverMediaId = (o.cover_media_id as string | null) ?? null;
    const coverUrl = coverMediaId ? signedUrls.get(coverMediaId) ?? null : null;
    outfitById.set(o.id as string, {
      outfitId: o.id as string,
      outfitName: (o.name as string) || 'Outfit',
      occasion: (o.occasion as string) || 'Casual',
      coverUrl,
      pieceCount: itemIds.length,
      isTemporary: Boolean(o.is_temporary),
      pieces,
    });
  }

  const photosByMemory = new Map<string, DateMemoryPhotoDoc[]>();
  for (const r of photoRows) {
    const mid = r.memory_id as string;
    const list = photosByMemory.get(mid) ?? [];
    const thumbId = (r.thumb_media_id as string | null) ?? null;
    list.push({
      id: r.id as string,
      memoryId: mid,
      uploadedBy: (r.uploaded_by as string | null) ?? null,
      uploadedByName: (r.uploaded_by_name as string | null) ?? null,
      caption: (r.caption as string) || '',
      driveFileId: r.drive_file_id as string,
      fileName: (r.file_name as string) || 'photo.jpg',
      mimeType: (r.mime_type as string) || 'image/jpeg',
      byteSize: Number(r.byte_size || 0),
      width: r.width != null ? Number(r.width) : null,
      height: r.height != null ? Number(r.height) : null,
      thumbMediaId: thumbId,
      thumbnailUrl: thumbId ? signedUrls.get(thumbId) ?? null : null,
      sortOrder: Number(r.sort_order || 0),
      version: Number(r.photo_version || 1),
      createdAt: iso(r.created_at)!,
      updatedAt: r.updated_at ? iso(r.updated_at)! : iso(r.created_at)!,
    });
    photosByMemory.set(mid, list);
  }

  const explicitOutfitUsersByMem = new Map<string, Set<string>>();
  const memories: DateMemoryDoc[] = memRows.map((r) => {
    const folderId = (r.drive_folder_id as string | null) ?? null;
    if (r.planned_outfits && typeof r.planned_outfits === 'object' && !Array.isArray(r.planned_outfits)) {
      explicitOutfitUsersByMem.set(r.id as string, new Set(Object.keys(r.planned_outfits as Record<string, unknown>)));
    }
    const rawOutfits = parsePlannedOutfitMap(r.planned_outfits);
    const memoryOutfits: Record<string, DatePlannedOutfitDoc[]> = {};
    const plannedOutfits: Record<string, DatePlannedOutfitDoc> = {};
    for (const [uid, oids] of Object.entries(rawOutfits)) {
      const docs = oids
        .map((oid) => outfitById.get(oid))
        .filter((o): o is Omit<DatePlannedOutfitDoc, 'userId'> => Boolean(o))
        .map((o) => ({ userId: uid, ...o }));
      if (docs.length > 0) {
        memoryOutfits[uid] = docs;
        plannedOutfits[uid] = docs[0];
      }
    }
    const memPhotos = photosByMemory.get(r.id as string) ?? [];
    const rawCoverId = (r.cover_photo_id as string | null) ?? null;
    const coverPhotoId = rawCoverId && memPhotos.some((p) => p.id === rawCoverId) ? rawCoverId : null;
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
      coverPhotoId,
      sourceUpcomingId: (r.source_upcoming_id as string | null) ?? null,
      plannedOutfits,
      memoryOutfits,
      chatThreadId: (r.chat_thread_id as string | null) ?? null,
      customFields: normalizeCustomFields(r.custom_fields),
      photos: memPhotos,
      createdAt: iso(r.created_at)!,
      updatedAt: iso(r.updated_at)!,
    };
  });

  const upcoming: UpcomingDateDoc[] = upcomingRows.map((r) => {
    const hidden = isSurpriseHiddenForViewer(r, viewerUserId, viewerClock);
    const rawOutfits =
      r.planned_outfits && typeof r.planned_outfits === 'object' && !Array.isArray(r.planned_outfits)
        ? (r.planned_outfits as Record<string, string>)
        : {};
    const plannedOutfits: Record<string, DatePlannedOutfitDoc> = {};
    for (const [uid, oid] of Object.entries(rawOutfits)) {
      const o = outfitById.get(oid);
      if (o) plannedOutfits[uid] = { userId: uid, ...o };
    }
    return {
      id: r.id as string,
      workspaceId: r.workspace_id as string,
      createdBy: (r.created_by as string | null) ?? null,
      title: hidden ? 'Mystery Surprise Date' : (r.title as string),
      plannedDate: ymd(r.planned_date)!,
      plannedTime: (r.planned_time as string | null) ?? null,
      venue: hidden ? '' : (r.venue as string) || '',
      description: hidden ? '' : (r.description as string) || '',
      status: r.status as UpcomingDateDoc['status'],
      remindDayBefore: Boolean(r.remind_day_before),
      remindSameDay: Boolean(r.remind_same_day),
      isSurprise: Boolean(r.is_surprise),
      surpriseHiddenForViewer: hidden,
      checklist: hidden ? [] : normalizeChecklist(r.checklist),
      checklistReminders: hidden ? {} : (checklistRemsByUpcoming.get(r.id as string) ?? {}),
      plannedOutfits,
      fitRequest: normalizeFitRequest(r.fit_request),
      sourceIdeaId: (r.source_idea_id as string | null) ?? null,
      linkedMemoryId: (r.linked_memory_id as string | null) ?? null,
      chatThreadId: (r.chat_thread_id as string | null) ?? null,
      customFields: hidden ? [] : normalizeCustomFields(r.custom_fields),
      completedAt: r.completed_at ? iso(r.completed_at)! : null,
      createdAt: iso(r.created_at)!,
      updatedAt: iso(r.updated_at)!,
    };
  });

  const upcomingById = new Map(upcoming.map((u) => [u.id, u]));
  const memoriesWithOutfits: DateMemoryDoc[] = memories.map((mem) => {
    const mergedMulti: Record<string, DatePlannedOutfitDoc[]> = { ...(mem.memoryOutfits ?? {}) };
    const explicitUsers = explicitOutfitUsersByMem.get(mem.id);
    if (mem.sourceUpcomingId) {
      const src = upcomingById.get(mem.sourceUpcomingId);
      if (src && !src.surpriseHiddenForViewer) {
        for (const [uid, doc] of Object.entries(src.plannedOutfits)) {
          if (explicitUsers?.has(uid)) continue;
          const existing = mergedMulti[uid] ?? [];
          if (!existing.some((x) => x.outfitId === doc.outfitId)) {
            mergedMulti[uid] = [...existing, doc];
          }
        }
      }
    }
    const mergedSingle: Record<string, DatePlannedOutfitDoc> = {};
    for (const [uid, list] of Object.entries(mergedMulti)) {
      if (list.length > 0) mergedSingle[uid] = list[0];
    }
    return { ...mem, plannedOutfits: mergedSingle, memoryOutfits: mergedMulti };
  });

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
      refPhotoVersion: Number(r.ref_photo_version || 1),
      chatThreadId: (r.chat_thread_id as string | null) ?? null,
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
    pendingMigration: toPublicMigrationInfo(dRow?.pending_migration),
  };

  return { drive, memories: memoriesWithOutfits, upcoming, ideas, requests };
}

datesRouter.get(
  '/bundle',
  handler(async (req, res) => {
    const userId = me(req);
    const m = await requireMembership(userId);
    const bundle = await loadDatesBundle(sql, m.workspaceId, userId);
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
    const nonce = crypto.randomBytes(16).toString('base64url');
    res.append(
      'Set-Cookie',
      `${DRIVE_OAUTH_NONCE_COOKIE}=${nonce}; HttpOnly; SameSite=Lax; Path=/api/dates/drive; Max-Age=600${isProduction ? '; Secure' : ''}`
    );
    const intent = req.query.intent === 'migrate' ? 'migrate' : 'connect';
    const state = createDriveOAuthState(userId, m.workspaceId, nonce, intent);
    res.json({ authUrl: buildDriveConnectUrl(state) });
  })
);

datesRouter.post(
  '/drive/organize-sync',
  handler(async (req, res) => {
    const userId = me(req);
    const m = await requireMembership(userId);
    const result = await syncAllWorkspaceMediaToDrive(m.workspaceId);
    const bundle = await loadDatesBundle(sql, m.workspaceId, userId);
    res.json({ ...result, bundle });
  })
);

datesRouter.post(
  '/drive/cleanup',
  handler(async (req, res) => {
    const userId = me(req);
    const m = await requireMembership(userId);
    const b = parse(z.object({ permanent: z.boolean().optional().default(true) }), req.body ?? {});
    const result = await cleanupWorkspaceDriveDuplicates(m.workspaceId, { permanent: b.permanent });
    const bundle = await loadDatesBundle(sql, m.workspaceId, userId);
    res.json({ ...result, bundle });
  })
);

datesRouter.post(
  '/drive/migrate/run',
  handler(async (req, res) => {
    const userId = me(req);
    const m = await requireMembership(userId);
    const b = parse(
      z.object({ batchSize: z.number().int().min(1).max(30).optional().default(12) }),
      req.body ?? {}
    );
    const result = await runDriveMigrationBatch(m.workspaceId, b.batchSize);
    const bundle = await loadDatesBundle(sql, m.workspaceId, userId);
    if (result.completed) {
      await sendPush(userId, {
        title: 'Google Drive migration complete',
        body: `Verified & switched cleanly to ${bundle.drive.googleEmail || 'your new Drive account'}.`,
        url: '/?open=dates',
        tag: `drive-migration:${m.workspaceId}`,
      }).catch(() => undefined);
    }
    res.json({ ...result, bundle });
  })
);

datesRouter.post(
  '/drive/migrate/cancel',
  handler(async (req, res) => {
    const userId = me(req);
    const m = await requireMembership(userId);
    await cancelDriveMigration(m.workspaceId);
    const bundle = await loadDatesBundle(sql, m.workspaceId, userId);
    res.json({ ok: true, bundle });
  })
);

datesRouter.post(
  '/drive/disconnect',
  handler(async (req, res) => {
    const userId = me(req);
    const outcome = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      const [removed] = await q`
        DELETE FROM workspace_google_drive WHERE workspace_id = ${m.workspaceId}
        RETURNING encrypted_refresh_token`;
      await q`
        UPDATE media_objects mo
        SET drive_file_id = NULL, drive_folder_id = NULL
        FROM workspace_members wm
        WHERE wm.user_id = mo.owner_user_id AND wm.workspace_id = ${m.workspaceId}`;
      await q`
        UPDATE date_memories
        SET drive_folder_id = NULL, safe_drive_folder_id = NULL, updated_at = now()
        WHERE workspace_id = ${m.workspaceId} AND (drive_folder_id IS NOT NULL OR safe_drive_folder_id IS NOT NULL)`;
      await q`
        UPDATE date_ideas
        SET ref_drive_folder_id = NULL, updated_at = now()
        WHERE workspace_id = ${m.workspaceId} AND ref_drive_folder_id IS NOT NULL`;
      await bumpWorkspace(q, m.workspaceId);
      return { workspaceId: m.workspaceId, encryptedToken: (removed?.encrypted_refresh_token as string | undefined) ?? null };
    });
    clearDriveTokenCache(outcome.workspaceId);
    if (outcome.encryptedToken) {
      await revokeDriveRefreshToken(outcome.encryptedToken);
    }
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
  isSafe: z.boolean().optional().default(false),
});

const memoryPatchSchema = z.object({
  title: z.string().trim().max(120).optional(),
  memoryDate: zDate.optional(),
  memoryTime: zTimeOpt,
  venue: z.string().trim().max(160).optional(),
  whereWent: z.string().trim().max(500).optional(),
  description: z.string().trim().max(4000).optional(),
  moments: z.string().trim().max(2000).optional(),
  customFields: zCustomFieldsOpt,
});

async function ensureMemoryDriveFolder(
  q: Sql,
  workspaceId: string,
  memoryId: string,
  title: string,
  memoryDate: string,
  existingFolderId: string | null
): Promise<string | null> {
  if (existingFolderId) return existingFolderId;
  return withWorkspaceDriveLock(`memory-folder:${memoryId}`, async () => {
    const [cur] = await q`SELECT drive_folder_id FROM date_memories WHERE id = ${memoryId}`;
    if (cur?.drive_folder_id) return cur.drive_folder_id as string;
    const session = await getWorkspaceDriveSession(workspaceId, q).catch(() => null);
    if (!session) return null;
    const year = memoryDate.slice(0, 4);
    const { accessToken, yearFolderId } = await ensureYearFolder(workspaceId, year, q);
    const folderName = folderLabelWithId(title, 'Untitled Memory', memoryId);
    const folderId = await driveDriver().ensureFolder(accessToken, folderName, yearFolderId);
    await q`UPDATE date_memories SET drive_folder_id = ${folderId}, updated_at = now() WHERE id = ${memoryId}`;
    return folderId;
  });
}

async function ensureMemorySafeDriveFolder(
  q: Sql,
  workspaceId: string,
  memoryId: string,
  title: string,
  memoryDate: string,
  existingMemoryFolderId: string | null,
  existingSafeFolderId: string | null
): Promise<{ memoryFolderId: string; safeFolderId: string }> {
  const memoryFolderId = await ensureMemoryDriveFolder(
    q,
    workspaceId,
    memoryId,
    title,
    memoryDate,
    existingMemoryFolderId
  );
  if (!memoryFolderId) {
    throw new HttpError(409, 'Connect your shared Google Drive in Settings first.', 'drive_not_connected');
  }
  let safeFolderId = existingSafeFolderId;
  if (safeFolderId) {
    const safeMeta = await withDriveSessionRetry(workspaceId, (token) =>
      driveDriver().getFileMeta(token, safeFolderId!)
    ).catch(() => null);
    if (!safeMeta || safeMeta.trashed || !safeMeta.parents.includes(memoryFolderId)) {
      safeFolderId = null;
    }
  }
  if (!safeFolderId) {
    safeFolderId = await withWorkspaceDriveLock(`memory-safe-folder:${memoryId}`, async () => {
      const [cur] = await q`SELECT safe_drive_folder_id FROM date_memories WHERE id = ${memoryId}`;
      if (cur?.safe_drive_folder_id) return cur.safe_drive_folder_id as string;
      const folderId = await withDriveSessionRetry(workspaceId, (token) =>
        driveDriver().ensureFolder(token, 'Safe', memoryFolderId)
      );
      await q`UPDATE date_memories SET safe_drive_folder_id = ${folderId}, updated_at = now() WHERE id = ${memoryId}`;
      return folderId;
    });
  }
  return { memoryFolderId, safeFolderId };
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
      if (b.isSafe) requireSafeToken(req, m.workspaceId, userId);
      const [row] = await q`
        INSERT INTO date_memories (
          workspace_id, created_by, title, memory_date, memory_time, venue, where_went, description, moments, custom_fields, is_safe
        )
        VALUES (
          ${m.workspaceId}, ${userId}, ${title}, ${memoryDate}::date, ${b.memoryTime ?? null},
          ${b.venue}, ${b.whereWent}, ${b.description}, ${b.moments},
          ${JSON.stringify(b.customFields ?? [])}::jsonb, ${Boolean(b.isSafe)}
        )
        RETURNING id`;
      await bumpWorkspace(q, m.workspaceId);
      return row.id as string;
    });

    const m = await requireMembership(userId);
    if (!b.isSafe) {
      await ensureMemoryDriveFolder(sql, m.workspaceId, id, title, memoryDate, null).catch(() => null);
    }
    res.status(201).json({
      id,
      bundle: await loadDatesBundle(sql, m.workspaceId, userId),
      ...(await maybeSafeMemories(req, m.workspaceId, userId)),
    });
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
      const [prev] = await q`SELECT * FROM date_memories WHERE id = ${id} AND workspace_id = ${m.workspaceId} FOR UPDATE`;
      if (!prev) throw new HttpError(404, 'Memory not found.', 'not_found');
      if (prev.is_safe) requireSafeToken(req, m.workspaceId, userId);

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
            name: updated.oldTitle !== updated.nextTitle ? folderLabelWithId(updated.nextTitle, 'Untitled Memory', id) : undefined,
            addParentId,
            removeParentId,
          });
        }
      } catch (err) {
        console.error('[dates] Drive folder rename/move failed softly:', err);
      }
    }

    res.json({
      bundle: await loadDatesBundle(sql, updated.workspaceId, userId),
      ...(await maybeSafeMemories(req, updated.workspaceId, userId)),
    });
  })
);

datesRouter.delete(
  '/memories/:id',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);
    const permanent = req.query.permanent === 'true' || req.query.permanent === '1';
    const inSafe = req.query.inSafe === 'true' || req.query.inSafe === '1';

    const outcome = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      if (inSafe) requireSafeToken(req, m.workspaceId, userId);

      const [prev] = await q`
        SELECT id, drive_folder_id, safe_drive_folder_id, COALESCE(is_safe, false) AS is_safe FROM date_memories
        WHERE id = ${id} AND workspace_id = ${m.workspaceId} FOR UPDATE`;
      if (!prev) throw new HttpError(404, 'Memory not found.', 'not_found');
      if (prev.is_safe) requireSafeToken(req, m.workspaceId, userId);

      const photoRows = await q`
        SELECT id, drive_file_id, thumb_media_id, COALESCE(is_safe, false) AS is_safe
        FROM date_memory_photos WHERE memory_id = ${id}`;
      const safePhotos = photoRows.filter((p) => Boolean(p.is_safe));
      const publicPhotos = photoRows.filter((p) => !p.is_safe);

      // Keep the other side's photos intact if a memory has both public and Safe photos.
      if (inSafe && publicPhotos.length > 0) {
        await q`DELETE FROM date_memory_photos WHERE memory_id = ${id} AND COALESCE(is_safe, false) = true`;
        await q`UPDATE date_memories SET safe_cover_photo_id = NULL, safe_drive_folder_id = NULL, updated_at = now() WHERE id = ${id}`;
        await bumpWorkspace(q, m.workspaceId);
        return {
          workspaceId: m.workspaceId,
          driveFolderId: (prev.safe_drive_folder_id as string | null) ?? null,
          driveFileIds: prev.safe_drive_folder_id ? [] : safePhotos.map((p) => p.drive_file_id as string),
          thumbIds: safePhotos.map((p) => p.thumb_media_id as string | null),
        };
      }
      if (!inSafe && safePhotos.length > 0) {
        await q`DELETE FROM date_memory_photos WHERE memory_id = ${id} AND COALESCE(is_safe, false) = false`;
        await q`UPDATE date_memories SET cover_photo_id = NULL, updated_at = now() WHERE id = ${id}`;
        await bumpWorkspace(q, m.workspaceId);
        return {
          workspaceId: m.workspaceId,
          driveFolderId: null as string | null,
          driveFileIds: publicPhotos.map((p) => p.drive_file_id as string),
          thumbIds: publicPhotos.map((p) => p.thumb_media_id as string | null),
        };
      }

      await q`UPDATE date_memories SET cover_photo_id = NULL, safe_cover_photo_id = NULL WHERE id = ${id}`;
      await q`DELETE FROM date_memories WHERE id = ${id}`;
      await bumpWorkspace(q, m.workspaceId);
      return {
        workspaceId: m.workspaceId,
        driveFolderId: (prev.drive_folder_id as string | null) ?? null,
        driveFileIds: prev.drive_folder_id ? [] : photoRows.map((p) => p.drive_file_id as string),
        thumbIds: photoRows.map((p) => p.thumb_media_id as string | null),
      };
    });

    await purgeMedia(outcome.thumbIds);
    const session = await getWorkspaceDriveSession(outcome.workspaceId).catch(() => null);
    if (session) {
      const drv = driveDriver();
      const removeDriveId = async (fileId: string) => {
        const op =
          permanent && drv.deleteItemPermanently
            ? drv.deleteItemPermanently(session.accessToken, fileId)
            : drv.trashItem(session.accessToken, fileId);
        await op.catch((err) => {
          console.error('[dates] Drive remove memory item failed softly:', err);
        });
      };
      if (outcome.driveFolderId) {
        await removeDriveId(outcome.driveFolderId);
      }
      for (const fid of outcome.driveFileIds) {
        await removeDriveId(fid);
      }
    }

    res.json({
      bundle: await loadDatesBundle(sql, outcome.workspaceId, userId),
      ...(await maybeSafeMemories(req, outcome.workspaceId, userId)),
    });
  })
);

// ── Resumable Drive Photos + S3 Thumbnail Cache ─────────────────────────────
const uploadInitSchema = z.object({
  targetType: z.enum(['memory', 'idea']),
  targetId: zUuid,
  fileName: z.string().trim().min(1).max(200),
  mimeType: zSafeImageMime.default('image/jpeg'),
  inSafe: z.boolean().optional().default(false),
});

datesRouter.post(
  '/photos/upload-init',
  handler(async (req, res) => {
    const userId = me(req);
    await rateLimit(`date_photo_init:${userId}`, 120, 3600);
    const b = parse(uploadInitSchema, req.body);
    const m = await requireMembership(userId);
    if (b.inSafe) {
      if (b.targetType !== 'memory') {
        throw new HttpError(400, 'Safe uploads only support memories.', 'validation_error');
      }
      requireSafeToken(req, m.workspaceId, userId);
    }

    const session = await getWorkspaceDriveSession(m.workspaceId);
    if (!session) {
      throw new HttpError(409, 'Connect your shared Google Drive in Settings first to upload photos.', 'drive_not_connected');
    }

    let folderId: string;
    if (b.targetType === 'memory') {
      const [mem] = await sql`
        SELECT id, title, memory_date, drive_folder_id, safe_drive_folder_id FROM date_memories
        WHERE id = ${b.targetId} AND workspace_id = ${m.workspaceId}`;
      if (!mem) throw new HttpError(404, 'Memory not found.', 'not_found');
      if (b.inSafe) {
        const folders = await ensureMemorySafeDriveFolder(
          sql,
          m.workspaceId,
          mem.id as string,
          mem.title as string,
          ymd(mem.memory_date)!,
          (mem.drive_folder_id as string | null) ?? null,
          (mem.safe_drive_folder_id as string | null) ?? null
        );
        folderId = folders.safeFolderId;
      } else {
        folderId =
          (await ensureMemoryDriveFolder(
            sql,
            m.workspaceId,
            mem.id as string,
            mem.title as string,
            ymd(mem.memory_date)!,
            (mem.drive_folder_id as string | null) ?? null
          )) || '';
      }
    } else {
      folderId = await withWorkspaceDriveLock(`idea-folder:${b.targetId}`, async () => {
        const [idea] = await sql`
          SELECT id, title, status, ref_drive_folder_id FROM date_ideas
          WHERE id = ${b.targetId} AND workspace_id = ${m.workspaceId}`;
        if (!idea) throw new HttpError(404, 'Date idea not found.', 'not_found');
        if (idea.status === 'scheduled') {
          throw new HttpError(409, 'This date idea is already scheduled.', 'already_scheduled');
        }
        const existing = (idea.ref_drive_folder_id as string | null) ?? null;
        if (existing) return existing;
        const { accessToken, ideasFolderId } = await ensureIdeasFolder(m.workspaceId);
        const createdId = await driveDriver().ensureFolder(
          accessToken,
          folderLabelWithId(String(idea.title || ''), 'Date Idea', b.targetId),
          ideasFolderId
        );
        await sql`UPDATE date_ideas SET ref_drive_folder_id = ${createdId}, updated_at = now() WHERE id = ${b.targetId}`;
        return createdId;
      });
    }

    const origin = trustedOrigin(req.headers.origin);
    const uploadUrl = await withDriveSessionRetry(m.workspaceId, (token) =>
      driveDriver().initResumableUpload(token, {
        folderId,
        fileName: b.fileName,
        mimeType: b.mimeType,
        origin,
      })
    );

    res.json({ uploadUrl, folderId });
  })
);

const uploadCompleteSchema = z.object({
  targetType: z.enum(['memory', 'idea']),
  targetId: zUuid,
  driveFileId: z.string().trim().min(4).max(200),
  fileName: z.string().trim().min(1).max(200),
  mimeType: zSafeImageMime.default('image/jpeg'),
  byteSize: z.coerce.number().int().min(0).max(250_000_000).default(0),
  width: z.coerce.number().int().positive().max(20000).nullable().optional(),
  height: z.coerce.number().int().positive().max(20000).nullable().optional(),
  thumbnailData: z.string().max(1_000_000).nullable().optional(),
  caption: z.string().trim().max(240).optional(),
  inSafe: z.boolean().optional().default(false),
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
    if (b.inSafe) {
      if (b.targetType !== 'memory') {
        throw new HttpError(400, 'Safe uploads only support memories.', 'validation_error');
      }
      requireSafeToken(req, m.workspaceId, userId);
    }
    const session = await getWorkspaceDriveSession(m.workspaceId);
    if (!session) throw new HttpError(409, 'Google Drive is not connected.', 'drive_not_connected');

    const meta = await driveDriver().getFileMeta(session.accessToken, b.driveFileId);
    if (!meta || meta.trashed) {
      throw new HttpError(400, 'Uploaded Google Drive file could not be verified.', 'invalid_drive_file');
    }

    const thumbId = await saveOptionalThumb(userId, b.thumbnailData);
    let uploadedPhotoId: string | null = null;
    let oldIdeaThumbId: string | null = null;
    let oldIdeaDriveFileId: string | null = null;
    let duplicateThumbToPurge: string | null = null;

    try {
      await tx(async (q) => {
        if (b.targetType === 'memory') {
          const [mem] = await q`
            SELECT id, drive_folder_id, safe_drive_folder_id, cover_photo_id, safe_cover_photo_id FROM date_memories
            WHERE id = ${b.targetId} AND workspace_id = ${m.workspaceId} FOR UPDATE`;
          if (!mem) throw new HttpError(404, 'Memory not found.', 'not_found');
          const expectedFolderId = b.inSafe
            ? (mem.safe_drive_folder_id as string | null)
            : (mem.drive_folder_id as string | null);
          if (expectedFolderId && !meta.parents.includes(expectedFolderId)) {
            throw new HttpError(403, 'Drive file does not belong to this memory folder.', 'folder_mismatch');
          }
          const [existingPhoto] = await q`
            SELECT id FROM date_memory_photos
            WHERE memory_id = ${b.targetId} AND drive_file_id = ${meta.id} LIMIT 1`;
          if (existingPhoto) {
            uploadedPhotoId = existingPhoto.id as string;
            duplicateThumbToPurge = thumbId;
            return;
          }
          const [ord] = await q`
            SELECT coalesce(max(sort_order), -1) + 1 AS next_ord FROM date_memory_photos WHERE memory_id = ${b.targetId}`;
          const [photo] = await q`
            INSERT INTO date_memory_photos (
              workspace_id, memory_id, uploaded_by, drive_file_id, file_name, mime_type,
              byte_size, width, height, thumb_media_id, sort_order, caption, is_safe, safe_moved_at
            )
            VALUES (
              ${m.workspaceId}, ${b.targetId}, ${userId}, ${meta.id}, ${b.fileName || meta.name},
              ${normalizeSafeRasterMime(b.mimeType || meta.mimeType)}, ${b.byteSize || meta.size}, ${b.width ?? null}, ${b.height ?? null},
              ${thumbId}, ${Number(ord.next_ord || 0)}, ${b.caption ?? ''}, ${b.inSafe}, ${b.inSafe ? new Date() : null}
            )
            RETURNING id`;
          uploadedPhotoId = photo.id as string;
          if (b.inSafe) {
            if (!mem.safe_cover_photo_id) {
              await q`UPDATE date_memories SET safe_cover_photo_id = ${photo.id}, updated_at = now() WHERE id = ${b.targetId}`;
            }
          } else if (!mem.cover_photo_id) {
            await q`UPDATE date_memories SET cover_photo_id = ${photo.id}, updated_at = now() WHERE id = ${b.targetId}`;
          }
        } else {
          const [idea] = await q`
            SELECT id, status, ref_drive_folder_id, ref_drive_file_id, ref_thumb_media_id FROM date_ideas
            WHERE id = ${b.targetId} AND workspace_id = ${m.workspaceId} FOR UPDATE`;
          if (!idea) throw new HttpError(404, 'Date idea not found.', 'not_found');
          if (idea.status === 'scheduled') {
            throw new HttpError(409, 'This date idea is already scheduled.', 'already_scheduled');
          }
          if (idea.ref_drive_folder_id && !meta.parents.includes(idea.ref_drive_folder_id as string)) {
            throw new HttpError(403, 'Drive file does not belong to this idea folder.', 'folder_mismatch');
          }
          oldIdeaThumbId = (idea.ref_thumb_media_id as string | null) ?? null;
          oldIdeaDriveFileId =
            idea.ref_drive_file_id && idea.ref_drive_file_id !== meta.id
              ? (idea.ref_drive_file_id as string)
              : null;
          await q`
            UPDATE date_ideas
            SET ref_drive_file_id = ${meta.id},
                ref_thumb_media_id = ${thumbId},
                ref_photo_version = ref_photo_version + 1,
                updated_at = now()
            WHERE id = ${b.targetId}`;
        }
        await bumpWorkspace(q, m.workspaceId);
      });
    } catch (err) {
      if (thumbId) await purgeMedia([thumbId]).catch(() => undefined);
      throw err;
    }

    if (duplicateThumbToPurge) await purgeMedia([duplicateThumbToPurge]).catch(() => undefined);
    if (oldIdeaThumbId) await purgeMedia([oldIdeaThumbId]).catch(() => undefined);
    if (oldIdeaDriveFileId) {
      await driveDriver().trashItem(session.accessToken, oldIdeaDriveFileId).catch(() => undefined);
    }
    res.status(201).json({
      uploadedPhotoId,
      bundle: await loadDatesBundle(sql, m.workspaceId, userId),
      ...(await maybeSafeMemories(req, m.workspaceId, userId)),
    });
  })
);

// ── In-place Google Drive Photo Replace (Crop / Rotate / Flip edits) ────────
datesRouter.post(
  '/photos/replace-init',
  handler(async (req, res) => {
    const userId = me(req);
    const b = parse(
      z.object({
        targetType: z.enum(['memory', 'idea']),
        targetId: zUuid,
        mimeType: zSafeImageMime.default('image/jpeg'),
      }),
      req.body
    );
    const m = await requireMembership(userId);
    const session = await getWorkspaceDriveSession(m.workspaceId);
    if (!session) throw new HttpError(409, 'Connect your shared Google Drive in Settings first.', 'drive_not_connected');

    let driveFileId: string | null = null;
    if (b.targetType === 'memory') {
      const [photo] = await sql`
        SELECT drive_file_id, COALESCE(is_safe, false) AS is_safe FROM date_memory_photos
        WHERE id = ${b.targetId} AND workspace_id = ${m.workspaceId}`;
      if (!photo) throw new HttpError(404, 'Photo not found.', 'not_found');
      if (photo.is_safe) requireSafeToken(req, m.workspaceId, userId);
      driveFileId = photo.drive_file_id as string;
    } else {
      const [idea] = await sql`
        SELECT status, ref_drive_file_id FROM date_ideas
        WHERE id = ${b.targetId} AND workspace_id = ${m.workspaceId}`;
      if (!idea || !idea.ref_drive_file_id) throw new HttpError(404, 'Idea photo not found.', 'not_found');
      if (idea.status === 'scheduled') {
        throw new HttpError(409, 'This date idea is already scheduled.', 'already_scheduled');
      }
      driveFileId = idea.ref_drive_file_id as string;
    }

    const origin = trustedOrigin(req.headers.origin);
    const uploadUrl = await withDriveSessionRetry(m.workspaceId, (token) =>
      driveDriver().initResumableReplace(token, {
        fileId: driveFileId!,
        mimeType: b.mimeType,
        origin,
      })
    );

    res.json({ uploadUrl, driveFileId });
  })
);

datesRouter.post(
  '/photos/replace-complete',
  handler(async (req, res) => {
    const userId = me(req);
    const b = parse(
      z.object({
        targetType: z.enum(['memory', 'idea']),
        targetId: zUuid,
        driveFileId: z.string().trim().min(4).max(200),
        mimeType: zSafeImageMime.default('image/jpeg'),
        byteSize: z.coerce.number().int().min(0).max(250_000_000).default(0),
        width: z.coerce.number().int().positive().max(20000).nullable().optional(),
        height: z.coerce.number().int().positive().max(20000).nullable().optional(),
        thumbnailData: z.string().max(1_000_000).nullable().optional(),
      }),
      req.body
    );
    const m = await requireMembership(userId);
    const session = await getWorkspaceDriveSession(m.workspaceId);
    if (!session) throw new HttpError(409, 'Google Drive is not connected.', 'drive_not_connected');

    const meta = await driveDriver().getFileMeta(session.accessToken, b.driveFileId);
    if (!meta || meta.trashed) {
      throw new HttpError(400, 'Updated Google Drive file could not be verified.', 'invalid_drive_file');
    }

    const newThumbId = await saveOptionalThumb(userId, b.thumbnailData);
    let oldThumbId: string | null = null;

    try {
      await tx(async (q) => {
        if (b.targetType === 'memory') {
          const [photo] = await q`
            SELECT id, drive_file_id, thumb_media_id, COALESCE(is_safe, false) AS is_safe FROM date_memory_photos
            WHERE id = ${b.targetId} AND workspace_id = ${m.workspaceId} FOR UPDATE`;
          if (!photo) throw new HttpError(404, 'Photo not found.', 'not_found');
          if (photo.is_safe) requireSafeToken(req, m.workspaceId, userId);
          if (photo.drive_file_id !== b.driveFileId) {
            throw new HttpError(403, 'Drive file does not match this photo.', 'drive_file_mismatch');
          }
          oldThumbId = (photo.thumb_media_id as string | null) ?? null;
          await q`
            UPDATE date_memory_photos
            SET mime_type = ${b.mimeType || meta.mimeType},
                byte_size = ${b.byteSize || meta.size},
                width = coalesce(${b.width ?? null}, width),
                height = coalesce(${b.height ?? null}, height),
                thumb_media_id = ${newThumbId},
                photo_version = photo_version + 1,
                updated_at = now()
            WHERE id = ${b.targetId}`;
        } else {
          const [idea] = await q`
            SELECT id, status, ref_drive_file_id, ref_thumb_media_id FROM date_ideas
            WHERE id = ${b.targetId} AND workspace_id = ${m.workspaceId} FOR UPDATE`;
          if (!idea) throw new HttpError(404, 'Date idea not found.', 'not_found');
          if (idea.status === 'scheduled') {
            throw new HttpError(409, 'This date idea is already scheduled.', 'already_scheduled');
          }
          if (idea.ref_drive_file_id !== b.driveFileId) {
            throw new HttpError(403, 'Drive file does not match this date idea.', 'drive_file_mismatch');
          }
          oldThumbId = (idea.ref_thumb_media_id as string | null) ?? null;
          await q`
            UPDATE date_ideas
            SET ref_thumb_media_id = ${newThumbId},
                ref_photo_version = ref_photo_version + 1,
                updated_at = now()
            WHERE id = ${b.targetId}`;
        }
        await bumpWorkspace(q, m.workspaceId);
      });
    } catch (err) {
      if (newThumbId) await purgeMedia([newThumbId]).catch(() => undefined);
      throw err;
    }

    if (oldThumbId) await purgeMedia([oldThumbId]).catch(() => undefined);
    res.json({
      bundle: await loadDatesBundle(sql, m.workspaceId, userId),
      ...(await maybeSafeMemories(req, m.workspaceId, userId)),
    });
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
        SELECT id, COALESCE(is_safe, false) AS is_safe FROM date_memory_photos
        WHERE id = ${photoId} AND memory_id = ${id} AND workspace_id = ${m.workspaceId}`;
      if (!photo) throw new HttpError(404, 'Photo not found.', 'not_found');
      if (photo.is_safe) {
        requireSafeToken(req, m.workspaceId, userId);
        await q`UPDATE date_memories SET safe_cover_photo_id = ${photoId}, updated_at = now() WHERE id = ${id}`;
      } else {
        await q`UPDATE date_memories SET cover_photo_id = ${photoId}, updated_at = now() WHERE id = ${id}`;
      }
      await bumpWorkspace(q, m.workspaceId);
      return m.workspaceId;
    });

    res.json({
      bundle: await loadDatesBundle(sql, workspaceId, userId),
      ...(await maybeSafeMemories(req, workspaceId, userId)),
    });
  })
);

datesRouter.delete(
  '/photos/:photoId',
  handler(async (req, res) => {
    const userId = me(req);
    const photoId = parse(zUuid, req.params.photoId);
    const permanent = req.query.permanent === 'true' || req.query.permanent === '1';

    const outcome = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      const [photo] = await q`
        SELECT id, memory_id, drive_file_id, thumb_media_id, COALESCE(is_safe, false) AS is_safe
        FROM date_memory_photos WHERE id = ${photoId} AND workspace_id = ${m.workspaceId} FOR UPDATE`;
      if (!photo) throw new HttpError(404, 'Photo not found.', 'not_found');
      if (photo.is_safe) requireSafeToken(req, m.workspaceId, userId);

      const memoryId = photo.memory_id as string;
      await q`DELETE FROM date_memory_photos WHERE id = ${photoId}`;
      const [mem] = await q`SELECT cover_photo_id, safe_cover_photo_id FROM date_memories WHERE id = ${memoryId}`;
      if (mem && !photo.is_safe && mem.cover_photo_id === null) {
        const [nextPhoto] = await q`
          SELECT id FROM date_memory_photos
          WHERE memory_id = ${memoryId} AND COALESCE(is_safe, false) = false
          ORDER BY sort_order ASC, created_at ASC LIMIT 1`;
        if (nextPhoto) {
          await q`UPDATE date_memories SET cover_photo_id = ${nextPhoto.id}, updated_at = now() WHERE id = ${memoryId}`;
        }
      }
      if (mem && photo.is_safe && mem.safe_cover_photo_id === null) {
        const [nextSafe] = await q`
          SELECT id FROM date_memory_photos
          WHERE memory_id = ${memoryId} AND COALESCE(is_safe, false) = true
          ORDER BY sort_order ASC, created_at ASC LIMIT 1`;
        if (nextSafe) {
          await q`UPDATE date_memories SET safe_cover_photo_id = ${nextSafe.id}, updated_at = now() WHERE id = ${memoryId}`;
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
      const drv = driveDriver();
      const op =
        permanent && drv.deleteItemPermanently
          ? drv.deleteItemPermanently(session.accessToken, outcome.driveFileId).catch(() =>
              drv.trashItem(session.accessToken, outcome.driveFileId)
            )
          : drv.trashItem(session.accessToken, outcome.driveFileId);
      await op.catch((err) => {
        console.error('[dates] Drive remove photo failed softly:', err);
      });
    }

    res.json({
      bundle: await loadDatesBundle(sql, outcome.workspaceId, userId),
      ...(await maybeSafeMemories(req, outcome.workspaceId, userId)),
    });
  })
);

datesRouter.patch(
  '/photos/:photoId',
  handler(async (req, res) => {
    const userId = me(req);
    const photoId = parse(zUuid, req.params.photoId);
    const b = parse(z.object({ caption: z.string().trim().max(500) }), req.body);

    const workspaceId = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      const [photo] = await q`
        SELECT id, COALESCE(is_safe, false) AS is_safe FROM date_memory_photos
        WHERE id = ${photoId} AND workspace_id = ${m.workspaceId}`;
      if (!photo) throw new HttpError(404, 'Photo not found.', 'not_found');
      if (photo.is_safe) requireSafeToken(req, m.workspaceId, userId);

      await q`
        UPDATE date_memory_photos
        SET caption = ${b.caption}, updated_at = now()
        WHERE id = ${photoId} AND workspace_id = ${m.workspaceId}`;
      await bumpWorkspace(q, m.workspaceId);
      return m.workspaceId;
    });

    res.json({
      bundle: await loadDatesBundle(sql, workspaceId, userId),
      ...(await maybeSafeMemories(req, workspaceId, userId)),
    });
  })
);

datesRouter.patch(
  '/memories/:id/photos/reorder',
  handler(async (req, res) => {
    const userId = me(req);
    const memoryId = parse(zUuid, req.params.id);
    const b = parse(z.object({ orderedIds: z.array(zUuid).min(1).max(200) }), req.body);

    const workspaceId = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      const [mem] = await q`
        SELECT id FROM date_memories WHERE id = ${memoryId} AND workspace_id = ${m.workspaceId}`;
      if (!mem) throw new HttpError(404, 'Memory not found.', 'not_found');

      const deduped = [...new Set(b.orderedIds)];
      for (let i = 0; i < deduped.length; i++) {
        await q`
          UPDATE date_memory_photos
          SET sort_order = ${i}, updated_at = now()
          WHERE id = ${deduped[i]} AND memory_id = ${memoryId} AND workspace_id = ${m.workspaceId}`;
      }
      await bumpWorkspace(q, m.workspaceId);
      return m.workspaceId;
    });

    res.json({
      bundle: await loadDatesBundle(sql, workspaceId, userId),
      ...(await maybeSafeMemories(req, workspaceId, userId)),
    });
  })
);

datesRouter.get(
  '/photos/:photoId/original',
  handler(async (req, res) => {
    const userId = me(req);
    const photoId = parse(zUuid, req.params.photoId);
    const m = await requireMembership(userId);

    const [photo] = await sql`
      SELECT drive_file_id, mime_type, COALESCE(is_safe, false) AS is_safe FROM date_memory_photos
      WHERE id = ${photoId} AND workspace_id = ${m.workspaceId}`;
    if (photo?.is_safe) {
      requireSafeToken(req, m.workspaceId, userId);
    }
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
    const stream = await withDriveSessionRetry(m.workspaceId, (token) =>
      driveDriver().streamFileMedia(token, driveFileId!, range)
    );
    res.status(stream.status);
    res.setHeader('Content-Type', normalizeSafeRasterMime(stream.contentType || (photo?.mime_type as string)));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader(
      'Cache-Control',
      photo?.is_safe ? 'private, no-store' : typeof req.query.v === 'string' ? 'private, max-age=3600' : 'private, no-cache'
    );
    if (stream.contentLength) res.setHeader('Content-Length', stream.contentLength);
    if (stream.contentRange) res.setHeader('Content-Range', stream.contentRange);
    res.send(stream.body);
  })
);

// ── Secret Safe Album (Couple Shared 4-Digit Passcode + Drive `Safe/` Subfolder) ──
const zSafePassword = z
  .string()
  .regex(/^\d{4}$/, 'Safe passcode must be a 4-digit number.');

datesRouter.get(
  '/safe/status',
  handler(async (req, res) => {
    const userId = me(req);
    const m = await requireMembership(userId);
    const [ws] = await sql`SELECT safe_password_hash FROM workspaces WHERE id = ${m.workspaceId}`;
    res.json({ configured: Boolean(ws?.safe_password_hash) });
  })
);

datesRouter.post(
  '/safe/setup',
  handler(async (req, res) => {
    const userId = me(req);
    const b = parse(z.object({ password: zSafePassword }), req.body);
    const hash = await hashPassword(b.password);
    const safeToken = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      const [ws] = await q`
        SELECT id, safe_password_hash FROM workspaces WHERE id = ${m.workspaceId} FOR UPDATE`;
      if (!ws) throw new HttpError(404, 'Workspace not found.', 'not_found');
      if (ws.safe_password_hash) {
        throw new HttpError(409, 'Safe password is already configured. Change it in Settings.', 'safe_already_configured');
      }
      await q`
        UPDATE workspaces SET safe_password_hash = ${hash}, safe_updated_at = now(), updated_at = now()
        WHERE id = ${m.workspaceId}`;
      await bumpWorkspace(q, m.workspaceId);
      return signSafeToken(m.workspaceId, userId);
    });
    res.status(201).json({ ok: true, safeToken });
  })
);

datesRouter.post(
  '/safe/unlock',
  handler(async (req, res) => {
    const userId = me(req);
    await rateLimit(`safe-unlock:${userId}`, 8, 300);
    const b = parse(z.object({ password: zSafePassword }), req.body);
    const m = await requireMembership(userId);
    const [ws] = await sql`SELECT safe_password_hash FROM workspaces WHERE id = ${m.workspaceId}`;
    if (!ws?.safe_password_hash) {
      throw new HttpError(409, 'No Safe password has been set yet.', 'safe_not_configured');
    }
    const ok = await verifyPassword(b.password, ws.safe_password_hash as string);
    if (!ok) {
      throw new HttpError(401, 'Incorrect Safe password.', 'invalid_credentials');
    }
    const safeToken = signSafeToken(m.workspaceId, userId);
    const { photos, memories } = await loadSafeData(sql, m.workspaceId);
    res.json({ safeToken, photos, memories });
  })
);

datesRouter.get(
  '/safe/photos',
  handler(async (req, res) => {
    const userId = me(req);
    const m = await requireMembership(userId);
    requireSafeToken(req, m.workspaceId, userId);
    const { photos, memories } = await loadSafeData(sql, m.workspaceId);
    res.json({ photos, memories });
  })
);

datesRouter.post(
  '/safe/change-password',
  handler(async (req, res) => {
    const userId = me(req);
    await rateLimit(`safe-reset:${userId}`, 5, 600);
    const b = parse(
      z.object({
        loginPassword: z.string().min(1, 'Enter your account password.').max(128),
        newSafePassword: zSafePassword,
      }),
      req.body
    );
    const m = await requireMembership(userId);
    const [user] = await sql`SELECT password_hash FROM users WHERE id = ${userId}`;
    if (!user || !(await verifyPassword(b.loginPassword, user.password_hash as string))) {
      throw new HttpError(401, 'Account password is incorrect.', 'invalid_credentials');
    }
    const newHash = await hashPassword(b.newSafePassword);
    await tx(async (q) => {
      await q`
        UPDATE workspaces SET safe_password_hash = ${newHash}, safe_updated_at = now(), updated_at = now()
        WHERE id = ${m.workspaceId}`;
      await bumpWorkspace(q, m.workspaceId);
    });
    res.json({ ok: true });
  })
);

datesRouter.post(
  '/photos/:photoId/safe',
  handler(async (req, res) => {
    const userId = me(req);
    const photoId = parse(zUuid, req.params.photoId);
    const b = parse(z.object({ inSafe: z.boolean() }), req.body);
    const m = await requireMembership(userId);

    if (!b.inSafe) {
      requireSafeToken(req, m.workspaceId, userId);
    }

    const [photo] = await sql`
      SELECT p.id, p.memory_id, p.drive_file_id, COALESCE(p.is_safe, false) AS is_safe,
             m.title AS memory_title, m.memory_date, m.drive_folder_id, m.safe_drive_folder_id, m.cover_photo_id, m.safe_cover_photo_id
      FROM date_memory_photos p
      JOIN date_memories m ON m.id = p.memory_id
      WHERE p.id = ${photoId} AND p.workspace_id = ${m.workspaceId}`;
    if (!photo) throw new HttpError(404, 'Photo not found.', 'not_found');

    if (Boolean(photo.is_safe) === b.inSafe) {
      const extra = b.inSafe ? {} : await loadSafeData(sql, m.workspaceId);
      res.json({
        bundle: await loadDatesBundle(sql, m.workspaceId, userId),
        ...(b.inSafe ? {} : { safePhotos: (extra as { photos: SafePhotoDoc[] }).photos, safeMemories: (extra as { memories: DateMemoryDoc[] }).memories }),
      });
      return;
    }

    const session = await getWorkspaceDriveSession(m.workspaceId);
    if (!session) {
      throw new HttpError(409, 'Connect your shared Google Drive in Settings first.', 'drive_not_connected');
    }

    const memoryId = photo.memory_id as string;
    const { memoryFolderId, safeFolderId } = await ensureMemorySafeDriveFolder(
      sql,
      m.workspaceId,
      memoryId,
      (photo.memory_title as string) || 'Untitled Memory',
      ymd(photo.memory_date)!,
      (photo.drive_folder_id as string | null) ?? null,
      (photo.safe_drive_folder_id as string | null) ?? null
    );

    const fileMeta = await withDriveSessionRetry(m.workspaceId, (token) =>
      driveDriver().getFileMeta(token, photo.drive_file_id as string)
    );
    if (!fileMeta || fileMeta.trashed) {
      throw new HttpError(404, 'Photo file is no longer in Google Drive.', 'not_found');
    }

    if (b.inSafe) {
      if (!fileMeta.parents.includes(safeFolderId)) {
        const removeParents = fileMeta.parents.filter((p) => p !== safeFolderId).join(',') || undefined;
        await withDriveSessionRetry(m.workspaceId, (token) =>
          driveDriver().renameOrMoveFolder(token, photo.drive_file_id as string, {
            addParentId: safeFolderId,
            removeParentId: removeParents,
          })
        );
      }
    } else if (!fileMeta.parents.includes(memoryFolderId)) {
      const removeParents = fileMeta.parents.filter((p) => p !== memoryFolderId).join(',') || undefined;
      await withDriveSessionRetry(m.workspaceId, (token) =>
        driveDriver().renameOrMoveFolder(token, photo.drive_file_id as string, {
          addParentId: memoryFolderId,
          removeParentId: removeParents,
        })
      );
    }

    await tx(async (q) => {
      await q`
        UPDATE date_memory_photos
        SET is_safe = ${b.inSafe},
            safe_moved_at = ${b.inSafe ? new Date() : null},
            updated_at = now()
        WHERE id = ${photoId} AND workspace_id = ${m.workspaceId}`;
      if (b.inSafe) {
        if (photo.cover_photo_id === photoId) {
          const [nextPublic] = await q`
            SELECT id FROM date_memory_photos
            WHERE memory_id = ${memoryId} AND id <> ${photoId} AND COALESCE(is_safe, false) = false
            ORDER BY sort_order ASC, created_at ASC LIMIT 1`;
          await q`
            UPDATE date_memories SET cover_photo_id = ${nextPublic?.id ?? null}, updated_at = now()
            WHERE id = ${memoryId}`;
        }
        if (!photo.safe_cover_photo_id) {
          await q`
            UPDATE date_memories SET safe_cover_photo_id = ${photoId}, updated_at = now()
            WHERE id = ${memoryId}`;
        }
      } else {
        if (!photo.cover_photo_id) {
          await q`
            UPDATE date_memories SET cover_photo_id = ${photoId}, updated_at = now()
            WHERE id = ${memoryId}`;
        }
        if (photo.safe_cover_photo_id === photoId) {
          const [nextSafe] = await q`
            SELECT id FROM date_memory_photos
            WHERE memory_id = ${memoryId} AND id <> ${photoId} AND COALESCE(is_safe, false) = true
            ORDER BY sort_order ASC, created_at ASC LIMIT 1`;
          await q`
            UPDATE date_memories SET safe_cover_photo_id = ${nextSafe?.id ?? null}, updated_at = now()
            WHERE id = ${memoryId}`;
        }
      }
      await bumpWorkspace(q, m.workspaceId);
    });

    const safeData = b.inSafe ? null : await loadSafeData(sql, m.workspaceId);
    res.json({
      bundle: await loadDatesBundle(sql, m.workspaceId, userId),
      ...(safeData ? { safePhotos: safeData.photos, safeMemories: safeData.memories } : {}),
    });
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
  isSurprise: z.boolean().optional().default(false),
  checklist: zChecklistOpt,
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
          completed_at, remind_day_before, remind_same_day, is_surprise, checklist, custom_fields
        )
        VALUES (
          ${m.workspaceId}, ${userId}, ${b.title}, ${b.plannedDate}::date, ${b.plannedTime ?? null},
          ${b.venue}, ${b.description}, ${b.status},
          ${b.status === 'completed' ? new Date().toISOString() : null}::timestamptz,
          ${b.remindDayBefore}, ${b.remindSameDay},
          ${b.isSurprise}, ${JSON.stringify(b.checklist ?? [])}::jsonb,
          ${JSON.stringify(b.customFields ?? [])}::jsonb
        )`;
      await bumpWorkspace(q, m.workspaceId);
      return m.workspaceId;
    });
    res.status(201).json({ bundle: await loadDatesBundle(sql, workspaceId, userId) });
  })
);

const upcomingPatchSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  plannedDate: zDate.optional(),
  plannedTime: zTimeOpt,
  venue: z.string().trim().max(160).optional(),
  description: z.string().trim().max(2000).optional(),
  status: z.enum(['planned', 'confirmed', 'completed']).optional(),
  remindDayBefore: z.boolean().optional(),
  remindSameDay: z.boolean().optional(),
  isSurprise: z.boolean().optional(),
  checklist: zChecklistOpt,
  customFields: zCustomFieldsOpt,
});

datesRouter.patch(
  '/upcoming/:id',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);
    const b = parse(upcomingPatchSchema, req.body);

    const workspaceId = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      const [prev] = await q`SELECT * FROM upcoming_dates WHERE id = ${id} AND workspace_id = ${m.workspaceId} FOR UPDATE`;
      if (!prev) throw new HttpError(404, 'Upcoming date not found.', 'not_found');
      if (prev.is_surprise && prev.status !== 'completed' && prev.created_by !== userId) {
        throw new HttpError(403, 'This surprise date can only be changed by the partner who planned it.', 'surprise_hidden');
      }

      const nextDate = b.plannedDate ?? ymd(prev.planned_date)!;
      const nextTime = b.plannedTime !== undefined ? b.plannedTime : (prev.planned_time as string | null);
      const nextStatus = b.status ?? (prev.status as string);
      const reopened = prev.status === 'completed' && nextStatus !== 'completed';
      const scheduleChanged = nextDate !== ymd(prev.planned_date) || nextTime !== prev.planned_time || reopened;
      const dayBeforeReset = scheduleChanged || (!prev.remind_day_before && b.remindDayBefore === true);
      const sameDayReset = scheduleChanged || (!prev.remind_same_day && b.remindSameDay === true);

      await q`
        UPDATE upcoming_dates SET
          title = ${b.title !== undefined ? b.title : (prev.title as string)},
          planned_date = ${nextDate}::date,
          planned_time = ${nextTime},
          venue = ${b.venue !== undefined ? b.venue : (prev.venue as string)},
          description = ${b.description !== undefined ? b.description : (prev.description as string)},
          status = ${nextStatus},
          completed_at = CASE
            WHEN ${nextStatus} = 'completed' THEN COALESCE(completed_at, now())
            ELSE NULL
          END,
          remind_day_before = ${b.remindDayBefore ?? Boolean(prev.remind_day_before)},
          remind_same_day = ${b.remindSameDay ?? Boolean(prev.remind_same_day)},
          is_surprise = ${b.isSurprise ?? Boolean(prev.is_surprise)},
          checklist = coalesce(${b.checklist !== undefined ? JSON.stringify(b.checklist) : null}::jsonb, checklist),
          custom_fields = coalesce(${b.customFields !== undefined ? JSON.stringify(b.customFields) : null}::jsonb, custom_fields),
          two_days_before_notified_at = CASE WHEN ${dayBeforeReset} THEN NULL ELSE two_days_before_notified_at END,
          day_before_notified_at = CASE WHEN ${dayBeforeReset} THEN NULL ELSE day_before_notified_at END,
          same_day_notified_at = CASE WHEN ${sameDayReset} THEN NULL ELSE same_day_notified_at END,
          updated_at = now()
        WHERE id = ${id}`;

      // Keep custom checklist item reminders in sync with edits, removals, and completion.
      if (nextStatus === 'completed') {
        await q`
          UPDATE date_checklist_reminders
          SET cancelled_at = now(), updated_at = now()
          WHERE upcoming_date_id = ${id} AND notified_at IS NULL AND cancelled_at IS NULL`;
      } else if (b.checklist !== undefined) {
        const keepIds = b.checklist.map((item) => item.id);
        if (keepIds.length > 0) {
          await q`
            DELETE FROM date_checklist_reminders
            WHERE upcoming_date_id = ${id} AND NOT (checklist_item_id = ANY(${keepIds}::text[]))`;
          await Promise.all(
            b.checklist.map((item) =>
              item.done
                ? q`
                    UPDATE date_checklist_reminders
                    SET cancelled_at = now(), updated_at = now()
                    WHERE upcoming_date_id = ${id} AND checklist_item_id = ${item.id} AND notified_at IS NULL AND cancelled_at IS NULL`
                : q`
                    UPDATE date_checklist_reminders
                    SET item_text = ${item.text}, updated_at = now()
                    WHERE upcoming_date_id = ${id} AND checklist_item_id = ${item.id} AND item_text <> ${item.text}`
            )
          );
        } else {
          await q`DELETE FROM date_checklist_reminders WHERE upcoming_date_id = ${id}`;
        }
      }
      await bumpWorkspace(q, m.workspaceId);
      return m.workspaceId;
    });
    res.json({ bundle: await loadDatesBundle(sql, workspaceId, userId) });
  })
);

// ── Individual Checklist Item Custom Reminders ─────────────────────────────
datesRouter.put(
  '/upcoming/:id/checklist/:itemId/reminder',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);
    const itemId = parse(zChecklistItemId, req.params.itemId);
    const b = parse(
      z.object({
        remindAt: z.string().datetime({ offset: true }),
        timezone: zTimezone.optional().default('Asia/Kolkata'),
        notifyScope: z.enum(['self', 'both']).optional().default('self'),
      }),
      req.body
    );

    const workspaceId = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      const [up] = await q`SELECT id, status, is_surprise, created_by, checklist FROM upcoming_dates WHERE id = ${id} AND workspace_id = ${m.workspaceId} FOR UPDATE`;
      if (!up) throw new HttpError(404, 'Upcoming date not found.', 'not_found');
      if (up.status === 'completed') throw new HttpError(409, 'Completed dates cannot schedule reminders.', 'date_completed');
      if (up.is_surprise && up.created_by !== userId) {
        throw new HttpError(403, 'This surprise date can only be changed by the partner who planned it.', 'surprise_hidden');
      }

      const items = normalizeChecklist(up.checklist);
      const targetItem = items.find((it) => it.id === itemId);
      if (!targetItem) throw new HttpError(404, 'Checklist item not found.', 'not_found');

      const remindDate = new Date(b.remindAt);
      if (Number.isNaN(remindDate.getTime())) throw new HttpError(400, 'Invalid reminder date/time.', 'invalid_time');

      await q`
        INSERT INTO date_checklist_reminders (
          workspace_id, upcoming_date_id, checklist_item_id, item_text, created_by,
          remind_at, timezone, notify_scope, notified_at, cancelled_at, updated_at
        )
        VALUES (
          ${m.workspaceId}, ${id}, ${itemId}, ${targetItem.text}, ${userId},
          ${remindDate.toISOString()}::timestamptz, ${b.timezone}, ${b.notifyScope}, NULL, NULL, now()
        )
        ON CONFLICT (upcoming_date_id, checklist_item_id) DO UPDATE SET
          item_text = EXCLUDED.item_text,
          created_by = EXCLUDED.created_by,
          remind_at = EXCLUDED.remind_at,
          timezone = EXCLUDED.timezone,
          notify_scope = EXCLUDED.notify_scope,
          notified_at = NULL,
          cancelled_at = NULL,
          updated_at = now()`;
      await bumpWorkspace(q, m.workspaceId);
      return m.workspaceId;
    });

    res.json({ bundle: await loadDatesBundle(sql, workspaceId, userId) });
  })
);

datesRouter.delete(
  '/upcoming/:id/checklist/:itemId/reminder',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);
    const itemId = parse(zChecklistItemId, req.params.itemId);

    const workspaceId = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      const [up] = await q`
        SELECT id, is_surprise, status, created_by FROM upcoming_dates
        WHERE id = ${id} AND workspace_id = ${m.workspaceId} FOR UPDATE`;
      if (!up) throw new HttpError(404, 'Upcoming date not found.', 'not_found');
      if (up.is_surprise && up.status !== 'completed' && up.created_by !== userId) {
        throw new HttpError(403, 'This surprise date can only be changed by the partner who planned it.', 'surprise_hidden');
      }
      await q`
        DELETE FROM date_checklist_reminders
        WHERE upcoming_date_id = ${id} AND checklist_item_id = ${itemId} AND workspace_id = ${m.workspaceId}`;
      await bumpWorkspace(q, m.workspaceId);
      return m.workspaceId;
    });

    res.json({ bundle: await loadDatesBundle(sql, workspaceId, userId) });
  })
);

datesRouter.delete(
  '/upcoming/:id',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);
    const workspaceId = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      const [up] = await q`SELECT id, is_surprise, status, created_by FROM upcoming_dates WHERE id = ${id} AND workspace_id = ${m.workspaceId} FOR UPDATE`;
      if (!up) throw new HttpError(404, 'Upcoming date not found.', 'not_found');
      if (up.is_surprise && up.status !== 'completed' && up.created_by !== userId) {
        throw new HttpError(403, 'This surprise date can only be deleted by the partner who planned it.', 'surprise_hidden');
      }
      await q`DELETE FROM upcoming_dates WHERE id = ${id} AND workspace_id = ${m.workspaceId}`;
      await bumpWorkspace(q, m.workspaceId);
      return m.workspaceId;
    });
    res.json({ bundle: await loadDatesBundle(sql, workspaceId, userId) });
  })
);

datesRouter.post(
  '/upcoming/:id/request-fit',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);
    const { note } = parse(z.object({ note: z.string().trim().max(240).optional().default('') }), req.body);

    const outcome = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      if (!m.partnerId) throw new HttpError(409, 'Connect with your partner first to ask for an outfit.', 'no_partner');
      const [up] = await q`SELECT * FROM upcoming_dates WHERE id = ${id} AND workspace_id = ${m.workspaceId} FOR UPDATE`;
      if (!up) throw new HttpError(404, 'Upcoming date not found.', 'not_found');

      const [senderProfile] = await q`SELECT display_name FROM user_profiles WHERE user_id = ${userId}`;
      const senderName = (senderProfile?.display_name as string) || 'Your partner';
      const reqDoc: DateFitRequestDoc = {
        requestedBy: userId,
        requestedAt: new Date().toISOString(),
        note,
      };
      await q`
        UPDATE upcoming_dates SET fit_request = ${JSON.stringify(reqDoc)}::jsonb, updated_at = now()
        WHERE id = ${id}`;

      const hideSurprise = Boolean(up.is_surprise) && m.partnerId !== up.created_by && up.status !== 'completed';
      const dateTitle = hideSurprise ? 'Mystery Surprise Date' : (up.title as string);
      const plannedDate = ymd(up.planned_date)!;

      const [notif] = await q`
        INSERT INTO notifications (recipient_id, sender_id, type, payload, dedupe_key)
        VALUES (
          ${m.partnerId},
          ${userId},
          'date_fit_request',
          ${JSON.stringify({
            upcomingId: id,
            title: dateTitle,
            plannedDate,
            plannedTime: up.planned_time ?? null,
            venue: hideSurprise ? '' : (up.venue || ''),
            note,
            senderName,
            action: 'requested',
            isSurprise: hideSurprise,
          })}::jsonb,
          ${`date_fit_req:${id}:${Date.now()}`}
        )
        RETURNING id`;

      await bumpWorkspace(q, m.workspaceId);
      await bumpUser(q, m.partnerId);
      return {
        workspaceId: m.workspaceId,
        partnerId: m.partnerId,
        senderName,
        dateTitle,
        plannedDate,
        notifId: notif.id as string,
      };
    });

    const bodyLine = note.trim()
      ? `${outcome.senderName} asked you to pick their outfit for ${outcome.dateTitle} (${outcome.plannedDate}): "${note.trim()}"`
      : `${outcome.senderName} asked you to pick their outfit for ${outcome.dateTitle} (${outcome.plannedDate}).`;

    await sendPush(
      outcome.partnerId,
      {
        title: `${outcome.senderName} needs a fit for ${outcome.dateTitle}`,
        body: note.trim() || `Pick or create an outfit for ${outcome.plannedDate}`,
        url: '/?open=dates&sub=upcoming',
        tag: `date-fit-req:${id}`,
      },
      { category: 'dates' }
    ).catch(() => undefined);

    await sendDateEmailIfOptedIn(sql, outcome.partnerId, {
      subject: `Pick a fit for ${outcome.dateTitle} — DuoSync`,
      headline: `${outcome.senderName} asked you to style a fit`,
      bodyLine,
      ctaLabel: 'Open Upcoming Date',
      path: '/?open=dates&sub=upcoming',
    });

    res.json({ bundle: await loadDatesBundle(sql, outcome.workspaceId, userId) });
  })
);

datesRouter.put(
  '/upcoming/:id/outfit',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);
    const b = parse(
      z.object({
        outfitId: zUuid.nullable(),
        forUserId: zUuid.optional(),
      }),
      req.body
    );

    const outcome = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      const targetUserId = b.forUserId || userId;
      if (targetUserId !== userId && targetUserId !== m.partnerId) {
        throw new HttpError(403, 'Target user must be in this workspace.', 'forbidden');
      }

      const [up] = await q`SELECT * FROM upcoming_dates WHERE id = ${id} AND workspace_id = ${m.workspaceId} FOR UPDATE`;
      if (!up) throw new HttpError(404, 'Upcoming date not found.', 'not_found');

      const map =
        up.planned_outfits && typeof up.planned_outfits === 'object' && !Array.isArray(up.planned_outfits)
          ? { ...(up.planned_outfits as Record<string, string>) }
          : {};

      let outfitName = '';
      if (b.outfitId) {
        const [outfit] = await q`SELECT * FROM outfits WHERE id = ${b.outfitId}`;
        if (!outfit || !canReadRow(userId, outfit as OwnedRow, m)) {
          throw new HttpError(404, 'Selected fit not found.', 'not_found');
        }
        outfitName = outfit.name as string;
        map[targetUserId] = b.outfitId;
      } else {
        delete map[targetUserId];
      }

      const reqObj = normalizeFitRequest(up.fit_request);
      const clearReq = Boolean(b.outfitId && reqObj && reqObj.requestedBy === targetUserId);

      await q`
        UPDATE upcoming_dates
        SET planned_outfits = ${JSON.stringify(map)}::jsonb,
            fit_request = CASE WHEN ${clearReq} THEN NULL ELSE fit_request END,
            updated_at = now()
        WHERE id = ${id}`;

      let notifyUser: string | null = null;
      let senderName = 'Your partner';
      if (b.outfitId && targetUserId !== userId && m.partnerId) {
        notifyUser = targetUserId;
        const [sp] = await q`SELECT display_name FROM user_profiles WHERE user_id = ${userId}`;
        senderName = (sp?.display_name as string) || 'Your partner';
        const hideSurprise = Boolean(up.is_surprise) && targetUserId !== up.created_by && up.status !== 'completed';
        const dateTitle = hideSurprise ? 'Mystery Surprise Date' : (up.title as string);
        await q`
          INSERT INTO notifications (recipient_id, sender_id, type, payload, dedupe_key)
          VALUES (
            ${targetUserId},
            ${userId},
            'date_fit_request',
            ${JSON.stringify({
              upcomingId: id,
              title: dateTitle,
              plannedDate: ymd(up.planned_date),
              outfitId: b.outfitId,
              outfitName,
              senderName,
              action: 'linked',
              isSurprise: hideSurprise,
            })}::jsonb,
            ${`date_fit_link:${id}:${b.outfitId}:${Date.now()}`}
          )`;
        await bumpUser(q, targetUserId);
      }

      await bumpWorkspace(q, m.workspaceId);
      return {
        workspaceId: m.workspaceId,
        notifyUser,
        senderName,
        outfitName,
        dateTitle: notifyUser
          ? (Boolean(up.is_surprise) && targetUserId !== up.created_by && up.status !== 'completed'
              ? 'Mystery Surprise Date'
              : (up.title as string))
          : (up.title as string),
      };
    });

    if (outcome.notifyUser) {
      await sendPush(
        outcome.notifyUser,
        {
          title: `${outcome.senderName} picked "${outcome.outfitName}" for you`,
          body: `Linked to ${outcome.dateTitle}`,
          url: '/?open=dates&sub=upcoming',
          tag: `date-fit-link:${id}`,
        },
        { category: 'dates' }
      ).catch(() => undefined);
    }

    res.json({ bundle: await loadDatesBundle(sql, outcome.workspaceId, userId) });
  })
);

datesRouter.patch(
  '/memories/:id/outfit',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);
    const b = parse(
      z.object({
        outfitId: zUuid.nullable(),
        forUserId: zUuid.optional(),
        mode: z.enum(['replace', 'add', 'remove']).optional().default('replace'),
        replaceOutfitId: zUuid.optional(),
      }),
      req.body
    );

    const workspaceId = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      const targetUserId = b.forUserId || userId;
      if (targetUserId !== userId && targetUserId !== m.partnerId) {
        throw new HttpError(403, 'Target user must be in this workspace.', 'forbidden');
      }

      const [mem] = await q`SELECT * FROM date_memories WHERE id = ${id} AND workspace_id = ${m.workspaceId} FOR UPDATE`;
      if (!mem) throw new HttpError(404, 'Memory not found.', 'not_found');

      const map: Record<string, string[]> = {};
      if (mem.planned_outfits && typeof mem.planned_outfits === 'object' && !Array.isArray(mem.planned_outfits)) {
        for (const [uid, val] of Object.entries(mem.planned_outfits as Record<string, unknown>)) {
          const ids = Array.isArray(val)
            ? val.filter((x): x is string => typeof x === 'string' && x.length > 0)
            : typeof val === 'string' && val.length > 0
            ? [val]
            : [];
          map[uid] = [...new Set(ids)];
        }
      }

      // Seed existing outfit from linked upcoming date only if targetUserId is not yet explicitly set on the memory
      if (!(targetUserId in map) && mem.source_upcoming_id) {
        const [src] = await q`SELECT planned_outfits FROM upcoming_dates WHERE id = ${mem.source_upcoming_id}`;
        const srcOid = src?.planned_outfits?.[targetUserId];
        if (typeof srcOid === 'string' && srcOid.length > 0) {
          map[targetUserId] = [srcOid];
        }
      }

      if (b.outfitId && b.mode !== 'remove') {
        const [outfit] = await q`SELECT * FROM outfits WHERE id = ${b.outfitId}`;
        if (!outfit || !canReadRow(userId, outfit as OwnedRow, m)) {
          throw new HttpError(404, 'Selected fit not found.', 'not_found');
        }
        const cur = map[targetUserId] ?? [];
        if (b.mode === 'add') {
          map[targetUserId] = cur.includes(b.outfitId) ? cur : [...cur, b.outfitId];
        } else if (b.replaceOutfitId && cur.includes(b.replaceOutfitId)) {
          map[targetUserId] = [...new Set(cur.map((oid) => (oid === b.replaceOutfitId ? b.outfitId! : oid)))];
        } else {
          map[targetUserId] = [b.outfitId];
        }
      } else {
        const removeTarget = b.replaceOutfitId || b.outfitId;
        if (removeTarget && map[targetUserId]) {
          const next = map[targetUserId].filter((oid) => oid !== removeTarget);
          if (next.length > 0) map[targetUserId] = next;
          else if (mem.source_upcoming_id) map[targetUserId] = [];
          else delete map[targetUserId];
        } else if (mem.source_upcoming_id) {
          map[targetUserId] = [];
        } else {
          delete map[targetUserId];
        }
      }

      await q`
        UPDATE date_memories
        SET planned_outfits = ${JSON.stringify(map)}::jsonb,
            updated_at = now()
        WHERE id = ${id}`;
      await bumpWorkspace(q, m.workspaceId);
      return m.workspaceId;
    });

    res.json({
      bundle: await loadDatesBundle(sql, workspaceId, userId),
      ...(await maybeSafeMemories(req, workspaceId, userId)),
    });
  })
);

datesRouter.post(
  '/chat/:entryType/:id',
  handler(async (req, res) => {
    const userId = me(req);
    const entryType = parse(z.enum(['upcoming', 'memory', 'idea']), req.params.entryType);
    const id = parse(zUuid, req.params.id);

    const threadId = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      if (!m.partnerId) throw new HttpError(409, 'Connect with your partner first to start a chat.', 'no_partner');

      if (entryType === 'upcoming') {
        const [u] = await q`SELECT * FROM upcoming_dates WHERE id = ${id} AND workspace_id = ${m.workspaceId} FOR UPDATE`;
        if (!u) throw new HttpError(404, 'Upcoming date not found.', 'not_found');
        if (u.chat_thread_id) return u.chat_thread_id as string;
        const hidden = Boolean(u.is_surprise) && u.status !== 'completed';
        const title = hidden ? `Surprise Date · ${ymd(u.planned_date)}` : String(u.title).slice(0, 120);
        const [thread] = await q`
          INSERT INTO chat_threads (workspace_id, topic_type, title, context_ref, created_by)
          VALUES (${m.workspaceId}, 'upcoming_date', ${title}, ${id}, ${userId})
          RETURNING id`;
        const seed = hidden
          ? `Mystery Surprise Date scheduled for ${ymd(u.planned_date)}${u.planned_time ? ` at ${u.planned_time}` : ''}`
          : `Planned Date: ${u.title} (${ymd(u.planned_date)}${u.planned_time ? ` · ${u.planned_time}` : ''})${u.venue ? ` at ${u.venue}` : ''}`;
        await q`INSERT INTO chat_messages (thread_id, sender_id, body) VALUES (${thread.id}, ${userId}, ${seed.slice(0, 500)})`;
        await q`UPDATE upcoming_dates SET chat_thread_id = ${thread.id}, updated_at = now() WHERE id = ${id}`;
        await bumpWorkspace(q, m.workspaceId);
        return thread.id as string;
      }

      if (entryType === 'memory') {
        const [mem] = await q`SELECT * FROM date_memories WHERE id = ${id} AND workspace_id = ${m.workspaceId} FOR UPDATE`;
        if (!mem) throw new HttpError(404, 'Memory not found.', 'not_found');
        if (mem.chat_thread_id) return mem.chat_thread_id as string;
        const [thread] = await q`
          INSERT INTO chat_threads (workspace_id, topic_type, title, context_ref, created_by)
          VALUES (${m.workspaceId}, 'date_memory', ${String(mem.title).slice(0, 120)}, ${id}, ${userId})
          RETURNING id`;
        const seed = `Memory: ${mem.title} (${ymd(mem.memory_date)})${mem.venue ? ` · ${mem.venue}` : ''}`;
        await q`INSERT INTO chat_messages (thread_id, sender_id, body) VALUES (${thread.id}, ${userId}, ${seed.slice(0, 500)})`;
        await q`UPDATE date_memories SET chat_thread_id = ${thread.id}, updated_at = now() WHERE id = ${id}`;
        await bumpWorkspace(q, m.workspaceId);
        return thread.id as string;
      }

      const [idea] = await q`SELECT * FROM date_ideas WHERE id = ${id} AND workspace_id = ${m.workspaceId} FOR UPDATE`;
      if (!idea) throw new HttpError(404, 'Date idea not found.', 'not_found');
      if (idea.status === 'scheduled') {
        throw new HttpError(409, 'This date idea is already scheduled.', 'already_scheduled');
      }
      if (idea.chat_thread_id) return idea.chat_thread_id as string;
      const [thread] = await q`
        INSERT INTO chat_threads (workspace_id, topic_type, title, context_ref, created_by)
        VALUES (${m.workspaceId}, 'date_idea', ${String(idea.title).slice(0, 120)}, ${id}, ${userId})
        RETURNING id`;
      const seed = `Date Idea: ${idea.title}${idea.estimated_budget ? ` (${idea.estimated_budget})` : ''}`;
      await q`INSERT INTO chat_messages (thread_id, sender_id, body) VALUES (${thread.id}, ${userId}, ${seed.slice(0, 500)})`;
      await q`UPDATE date_ideas SET chat_thread_id = ${thread.id}, updated_at = now() WHERE id = ${id}`;
      await bumpWorkspace(q, m.workspaceId);
      return thread.id as string;
    });

    res.json({ threadId });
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
      const [up] = await q`SELECT * FROM upcoming_dates WHERE id = ${id} AND workspace_id = ${m.workspaceId} FOR UPDATE`;
      if (!up) throw new HttpError(404, 'Upcoming date not found.', 'not_found');
      if (up.is_surprise && up.status !== 'completed' && up.created_by !== userId) {
        throw new HttpError(403, 'This surprise date can only be saved as a memory by the partner who planned it.', 'surprise_hidden');
      }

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
          workspace_id, created_by, title, memory_date, memory_time, venue, where_went, description, source_upcoming_id, planned_outfits, custom_fields
        )
        VALUES (
          ${m.workspaceId}, ${userId}, ${up.title}, ${memDate}::date, ${up.planned_time ?? null},
          ${up.venue || ''}, ${up.venue || ''}, ${up.description || ''}, ${id},
          ${JSON.stringify(up.planned_outfits && typeof up.planned_outfits === 'object' ? up.planned_outfits : {})}::jsonb,
          ${JSON.stringify(normalizeCustomFields(up.custom_fields))}::jsonb
        )
        RETURNING id`;
      await q`
        UPDATE upcoming_dates
        SET status = 'completed',
            completed_at = COALESCE(completed_at, now()),
            updated_at = now()
        WHERE id = ${id}`;
      await q`
        UPDATE date_checklist_reminders
        SET cancelled_at = now(), updated_at = now()
        WHERE upcoming_date_id = ${id} AND notified_at IS NULL AND cancelled_at IS NULL`;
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
    res.status(201).json({ memoryId: outcome.memoryId, bundle: await loadDatesBundle(sql, outcome.workspaceId, userId) });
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
    res.status(201).json({ id: created.id, bundle: await loadDatesBundle(sql, created.workspaceId, userId) });
  })
);

const ideaPatchSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(2000).optional(),
  estimatedBudget: z.string().trim().max(60).optional(),
  notes: z.string().trim().max(1000).optional(),
  vibeTags: z.array(z.string().trim().max(32)).max(8).optional(),
  customFields: zCustomFieldsOpt,
});

datesRouter.patch(
  '/ideas/:id',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);
    const b = parse(ideaPatchSchema, req.body);
    const workspaceId = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      const [prev] = await q`SELECT * FROM date_ideas WHERE id = ${id} AND workspace_id = ${m.workspaceId} FOR UPDATE`;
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
    res.json({ bundle: await loadDatesBundle(sql, workspaceId, userId) });
  })
);

datesRouter.delete(
  '/ideas/:id',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);
    const permanent = req.query.permanent === 'true' || req.query.permanent === '1';
    const outcome = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      const [prev] = await q`
        SELECT id, ref_drive_folder_id, ref_drive_file_id, ref_thumb_media_id FROM date_ideas WHERE id = ${id} AND workspace_id = ${m.workspaceId}`;
      if (!prev) throw new HttpError(404, 'Date idea not found.', 'not_found');
      await q`DELETE FROM date_ideas WHERE id = ${id}`;
      await bumpWorkspace(q, m.workspaceId);
      return {
        workspaceId: m.workspaceId,
        refFolderId: (prev.ref_drive_folder_id as string | null) ?? null,
        refFileId: (prev.ref_drive_file_id as string | null) ?? null,
        refThumbId: (prev.ref_thumb_media_id as string | null) ?? null,
      };
    });
    await purgeMedia([outcome.refThumbId]);
    if (outcome.refFileId || outcome.refFolderId) {
      const session = await getWorkspaceDriveSession(outcome.workspaceId).catch(() => null);
      if (session) {
        const drv = driveDriver();
        const removeNode = (nodeId: string) =>
          (permanent && drv.deleteItemPermanently
            ? drv.deleteItemPermanently(session.accessToken, nodeId)
            : drv.trashItem(session.accessToken, nodeId)
          ).catch(() => undefined);
        if (outcome.refFileId) await removeNode(outcome.refFileId);
        if (outcome.refFolderId && outcome.refFolderId !== session.ideasFolderId) {
          await removeNode(outcome.refFolderId);
        }
      }
    }
    res.json({ bundle: await loadDatesBundle(sql, outcome.workspaceId, userId) });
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
      if (idea.status === 'scheduled') {
        throw new HttpError(409, 'This date idea is already scheduled.', 'already_scheduled');
      }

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

    await sendPush(
      outcome.partnerId,
      {
        title: `Date Invite from ${outcome.senderName}`,
        body: `${outcome.ideaTitle} · ${outcome.notifId ? b.proposedDate : ''}`.trim(),
        url: `/?open=notifications&notif=${outcome.notifId}`,
        tag: `date-request:${outcome.workspaceId}`,
      },
      { category: 'dates' }
    ).catch(() => undefined);

    await sendDateEmailIfOptedIn(sql, outcome.partnerId, {
      subject: `Date invite: ${outcome.ideaTitle} — DuoSync`,
      headline: `${outcome.senderName} invited you on a date`,
      bodyLine: `${outcome.ideaTitle} on ${b.proposedDate}${b.proposedTime ? ` at ${b.proposedTime}` : ''}. "${b.message}"`,
      ctaLabel: 'Respond on DuoSync',
      path: '/?open=dates&sub=ideas',
    });

    res.status(201).json({ bundle: await loadDatesBundle(sql, outcome.workspaceId, userId) });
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
        SELECT dr.*, i.title AS idea_title, i.description AS idea_description, i.notes AS idea_notes, i.status AS idea_status,
               i.custom_fields AS idea_custom_fields
        FROM date_idea_requests dr
        JOIN date_ideas i ON i.id = dr.idea_id
        WHERE dr.id = ${requestId} AND dr.workspace_id = ${m.workspaceId}
        FOR UPDATE`;
      if (!r) throw new HttpError(404, 'Date request not found.', 'not_found');
      if (r.status !== 'pending' && r.status !== 'countered') {
        throw new HttpError(409, 'This date request has already been settled.', 'request_settled');
      }

      const otherUserId = r.requester_id === userId ? (r.recipient_id as string) : (r.requester_id as string);
      if (b.action === 'cancel' && r.status === 'pending' && r.requester_id !== userId) {
        throw new HttpError(403, 'Only the partner who sent this invite can cancel it.', 'forbidden');
      }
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
            workspace_id, created_by, title, planned_date, planned_time, description, status, source_idea_id, custom_fields
          )
          VALUES (
            ${m.workspaceId}, ${userId}, ${r.idea_title}, ${finalDate}::date, ${finalTime},
            ${notesMerged.slice(0, 2000)}, 'confirmed', ${r.idea_id},
            ${JSON.stringify(normalizeCustomFields(r.idea_custom_fields))}::jsonb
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
          VALUES (${otherUserId}, ${userId}, 'date_request_reply', ${JSON.stringify(payload)}::jsonb, ${`date_rep:${requestId}:acc:${crypto.randomUUID().slice(0, 8)}`})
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
          VALUES (${otherUserId}, ${userId}, 'date_request', ${JSON.stringify(payload)}::jsonb, ${`date_cnt:${requestId}:${crypto.randomUUID().slice(0, 8)}`})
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
          VALUES (${otherUserId}, ${userId}, 'date_request_reply', ${JSON.stringify(payload)}::jsonb, ${`date_dec:${requestId}:${crypto.randomUUID().slice(0, 8)}`})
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
      await sendPush(
        outcome.otherUserId,
        {
          title: outcome.pushTitle,
          body: outcome.pushBody,
          url: outcome.notifId ? `/?open=notifications&notif=${outcome.notifId}` : '/?open=dates',
          tag: `date-reply:${requestId}`,
        },
        { category: 'dates' }
      ).catch(() => undefined);

      await sendDateEmailIfOptedIn(sql, outcome.otherUserId, {
        subject: `${outcome.pushTitle} — DuoSync`,
        headline: outcome.pushTitle,
        bodyLine: outcome.pushBody,
        ctaLabel: 'Open Dates',
        path: '/?open=dates&sub=upcoming',
      });
    }

    res.json({ bundle: await loadDatesBundle(sql, outcome.workspaceId, userId) });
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
      if (!m.partnerId) throw new HttpError(409, 'Connect with your partner to start a date chat.', 'no_partner');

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
