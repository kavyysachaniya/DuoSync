// Google Drive structured folder organization (Skincare & Fits) + staged zero-downtime account migration.
import crypto from 'crypto';
import type { WorkspaceDriveMigrationInfo } from '../shared/dates.js';
import { ymd } from './serialize.js';
import { sql, tx, type Sql } from './db.js';
import { bumpWorkspace } from './membership.js';
import { HttpError } from './security.js';
import { storage, storageConfigured } from './storage.js';
import {
  DRIVE_MIME_FOLDER,
  clearDriveTokenCache,
  decryptRefreshToken,
  driveDriver,
  ensureStructuredFolderPath,
  getWorkspaceDriveSession,
  revokeDriveRefreshToken,
  withDriveSessionRetry,
  withWorkspaceDriveLock,
} from './googleDrive.js';

export interface PendingMigrationState {
  targetEmail: string;
  targetEncryptedRefreshToken: string;
  targetRootFolderId: string;
  targetIdeasFolderId: string | null;
  targetYearFolderIds: Record<string, string>;
  targetStructuredFolderIds: Record<string, string>;
  folderMap: Record<string, string>;
  fileMap: Record<string, string>;
  verifiedFileIds: string[];
  mediaIdsMigrated: string[];
  status: WorkspaceDriveMigrationInfo['status'];
  totalCount: number;
  migratedCount: number;
  verifiedCount: number;
  failedCount: number;
  lastError?: string;
  startedAt: string;
  completedAt?: string;
}

export function toPublicMigrationInfo(raw: unknown): WorkspaceDriveMigrationInfo | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const m = raw as Partial<PendingMigrationState>;
  if (!m.targetEmail || !m.status) return null;
  return {
    targetEmail: String(m.targetEmail),
    status: m.status,
    totalCount: Number(m.totalCount || 0),
    migratedCount: Number(m.migratedCount || 0),
    verifiedCount: Number(m.verifiedCount || 0),
    failedCount: Number(m.failedCount || 0),
    ...(m.lastError ? { lastError: String(m.lastError) } : {}),
    ...(m.completedAt ? { completedAt: String(m.completedAt) } : {}),
  };
}

function cleanFolderPart(raw: string, fallback: string): string {
  const s = (raw || '').trim().replace(/[\r\n/\\]+/g, ' ').slice(0, 48);
  return s || fallback;
}

async function resolvePartnerFolderNames(
  workspaceId: string,
  q: Sql = sql
): Promise<Map<string, string>> {
  const rows = await q`
    SELECT wm.user_id, coalesce(up.display_name, '') AS display_name
    FROM workspace_members wm
    LEFT JOIN user_profiles up ON up.user_id = wm.user_id
    WHERE wm.workspace_id = ${workspaceId}
    ORDER BY wm.joined_at ASC, wm.user_id ASC`;
  const rawNames = rows.map((r, i) => cleanFolderPart(String(r.display_name || ''), `Partner ${i + 1}`));
  const dupCounts = new Map<string, number>();
  for (const name of rawNames) {
    const k = name.toLowerCase();
    dupCounts.set(k, (dupCounts.get(k) ?? 0) + 1);
  }
  const seen = new Map<string, number>();
  const out = new Map<string, string>();
  rows.forEach((r, i) => {
    const base = rawNames[i];
    const k = base.toLowerCase();
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    out.set(r.user_id as string, (dupCounts.get(k) ?? 1) > 1 ? `${base} (${n})` : base);
  });
  return out;
}

export function structuredPathForRecord(opts: {
  mediaKind: string;
  ownerUserId: string;
  partnerFolder: string;
  careSegment?: string | null;
}): { segments: string[]; cacheKey: string } {
  const partnerSlug = opts.partnerFolder.trim().toLowerCase().replace(/\s+/g, '_') || 'partner';
  if (opts.mediaKind === 'skincare') {
    const seg =
      opts.careSegment === 'haircare'
        ? 'Haircare'
        : opts.careSegment === 'bodycare'
          ? 'Bodycare'
          : 'Skincare';
    return {
      segments: ['Skincare', opts.partnerFolder, seg],
      cacheKey: `skincare:${opts.ownerUserId}:${partnerSlug}:${seg.toLowerCase()}`,
    };
  }
  return {
    segments: ['Fits', opts.partnerFolder, 'Clothing & Accessories'],
    cacheKey: `fits:${opts.ownerUserId}:${partnerSlug}:clothing`,
  };
}

function extForMime(mimeType: string): string {
  if (mimeType === 'image/png') return 'png';
  if (mimeType === 'image/webp') return 'webp';
  return 'jpg';
}

async function uploadMediaViaDriver(
  accessToken: string,
  folderId: string,
  fileName: string,
  mimeType: string,
  body: Buffer
): Promise<string> {
  const drv = driveDriver();
  if (drv.uploadBuffer) {
    const res = await drv.uploadBuffer(accessToken, { folderId, fileName, mimeType, body });
    return res.id;
  }
  const uploadUrl = await drv.initResumableUpload(accessToken, { folderId, fileName, mimeType });
  const resp = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': mimeType },
    body: new Uint8Array(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!resp.ok) {
    throw new Error(`Google Drive upload failed (${resp.status}).`);
  }
  const json = (await resp.json()) as { id?: string };
  if (!json.id) throw new Error('Google Drive upload did not return a file ID.');
  return String(json.id);
}

/**
 * Mirrors a Skincare/Haircare or Fits (wardrobe/outfit) `media_objects` row into the connected
 * workspace Google Drive following:
 *   Skincare/<Partner>/<Skincare|Haircare|Bodycare>/
 *   Fits/<Partner>/Clothing & Accessories/
 * Deduplicates via existing `drive_file_id` or `content_sha256` within the target folder.
 */
export async function syncMediaObjectToWorkspaceDrive(
  workspaceId: string,
  mediaId: string,
  opts: { mediaKind: 'skincare' | 'wardrobe' | 'outfit'; ownerUserId: string; careSegment?: string | null; itemLabel?: string }
): Promise<{ synced: boolean; deduplicated?: boolean; driveFileId?: string | null }> {
  if (!storageConfigured()) return { synced: false };
  return withWorkspaceDriveLock(`sync-media:${workspaceId}:${mediaId}`, async () => {
    const session = await getWorkspaceDriveSession(workspaceId).catch(() => null);
    if (!session) return { synced: false };

    const [media] = await sql`
      SELECT id, owner_user_id, object_key, content_type, content_sha256, drive_file_id, drive_folder_id
      FROM media_objects WHERE id = ${mediaId}`;
    if (!media) return { synced: false };

    const partnerFolders = await resolvePartnerFolderNames(workspaceId);
    const partnerFolder = partnerFolders.get(opts.ownerUserId) || 'Partner 1';
    const { segments, cacheKey } = structuredPathForRecord({
      mediaKind: opts.mediaKind,
      ownerUserId: opts.ownerUserId,
      partnerFolder,
      careSegment: opts.careSegment,
    });

    const { accessToken, folderId } = await ensureStructuredFolderPath(workspaceId, segments, cacheKey);
    const drv = driveDriver();
    const existingChildren = drv.listChildren ? await drv.listChildren(accessToken, folderId).catch(() => null) : null;
    const activeIdsInFolder = existingChildren
      ? new Set(existingChildren.filter((c) => !c.trashed && c.mimeType !== DRIVE_MIME_FOLDER).map((c) => c.id))
      : null;

    // Already uploaded cleanly into this exact target folder (and verified present if listing supported)
    if (
      media.drive_file_id &&
      media.drive_folder_id === folderId &&
      (!activeIdsInFolder || activeIdsInFolder.has(media.drive_file_id as string))
    ) {
      return { synced: true, deduplicated: true, driveFileId: media.drive_file_id as string };
    }

    let body: Buffer | null = null;
    let sha = (media.content_sha256 as string | null) ?? null;
    if (!sha) {
      const file = await storage().get?.(media.object_key as string);
      if (!file) return { synced: false };
      body = file.body;
      sha = crypto.createHash('sha256').update(body).digest('hex');
      await sql`UPDATE media_objects SET content_sha256 = ${sha} WHERE id = ${mediaId} AND content_sha256 IS NULL`;
    }

    const mime = (media.content_type as string) || 'image/jpeg';
    const cleanLabel =
      (opts.itemLabel || opts.mediaKind)
        .trim()
        .replace(/[^a-zA-Z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48) || opts.mediaKind;
    const fileName = `${cleanLabel}-${mediaId.slice(0, 8)}.${extForMime(mime)}`;

    // Reuse existing Drive file matching mediaId suffix or identical filename in this folder
    if (existingChildren) {
      const matchInFolder = existingChildren.find(
        (c) =>
          !c.trashed &&
          c.mimeType !== DRIVE_MIME_FOLDER &&
          (c.name === fileName || c.name.includes(`-${mediaId.slice(0, 8)}.`))
      );
      if (matchInFolder) {
        await sql`
          UPDATE media_objects SET drive_file_id = ${matchInFolder.id}, drive_folder_id = ${folderId}, content_sha256 = ${sha}
          WHERE id = ${mediaId}`;
        return { synced: true, deduplicated: true, driveFileId: matchInFolder.id };
      }
    }

    // Deduplicate identical file bytes already synced into the same structured folder
    const [dup] = await sql`
      SELECT drive_file_id FROM media_objects
      WHERE owner_user_id = ${opts.ownerUserId}
        AND content_sha256 = ${sha}
        AND drive_folder_id = ${folderId}
        AND drive_file_id IS NOT NULL
        AND id <> ${mediaId}
      LIMIT 1`;
    if (dup?.drive_file_id && (!activeIdsInFolder || activeIdsInFolder.has(dup.drive_file_id as string))) {
      await sql`
        UPDATE media_objects SET drive_file_id = ${dup.drive_file_id}, drive_folder_id = ${folderId}
        WHERE id = ${mediaId}`;
      return { synced: true, deduplicated: true, driveFileId: dup.drive_file_id as string };
    }

    if (!body) {
      const file = await storage().get?.(media.object_key as string);
      if (!file) return { synced: false };
      body = file.body;
    }

    const driveFileId = await uploadMediaViaDriver(accessToken, folderId, fileName, mime, body);

    await sql`
      UPDATE media_objects
      SET drive_file_id = ${driveFileId}, drive_folder_id = ${folderId}, content_sha256 = ${sha}
      WHERE id = ${mediaId}`;
    return { synced: true, deduplicated: false, driveFileId };
  });
}

/**
 * Scans the workspace Google Drive across `DuoSync Memories`, `Skincare`, and `Fits`,
 * merges duplicate folders with identical names, removes duplicate copies (by md5Checksum /
 * media hash) and orphaned unreferenced files, and keeps all live references intact.
 */
export async function cleanupWorkspaceDriveDuplicates(
  workspaceId: string,
  opts: { permanent?: boolean } = {}
): Promise<{
  scannedFiles: number;
  mergedFolders: number;
  removedDuplicates: number;
  removedOrphans: number;
  permanent: boolean;
}> {
  const permanent = opts.permanent !== false;
  return withWorkspaceDriveLock(`cleanup:${workspaceId}`, async () => {
    const [driveRow] = await sql`
      SELECT root_folder_id, ideas_folder_id, questions_folder_id, year_folder_ids, structured_folder_ids, pending_migration
      FROM workspace_google_drive
      WHERE workspace_id = ${workspaceId}`;
    if (!driveRow) {
      throw new HttpError(409, 'Connect Google Drive in Settings first.', 'drive_not_connected');
    }
    const pendingMig = driveRow.pending_migration as Partial<PendingMigrationState> | null | undefined;
    if (pendingMig && pendingMig.status && pendingMig.status !== 'completed') {
      throw new HttpError(409, 'Finish or cancel the active Google Drive migration before cleaning up duplicates.', 'migration_active');
    }

    const drv = driveDriver();
    const removeDriveNode = async (token: string, nodeId: string) => {
      if (permanent && drv.deleteItemPermanently) {
        await drv.deleteItemPermanently(token, nodeId).catch(() => drv.trashItem(token, nodeId));
      } else {
        await drv.trashItem(token, nodeId);
      }
    };

    // 1. Collect all currently active/referenced Drive file & folder IDs from Neon DB
    const [memRows, memPhotoRows, ideaRows, qSessionRows, qAnswerRows, liveMediaRows, allMediaRows, partnerFolders] = await Promise.all([
      sql`SELECT id, drive_folder_id, safe_drive_folder_id FROM date_memories WHERE workspace_id = ${workspaceId}`,
      sql`SELECT id, memory_id, drive_file_id, thumb_media_id, sort_order, created_at
          FROM date_memory_photos WHERE workspace_id = ${workspaceId}
          ORDER BY created_at ASC, sort_order ASC`,
      sql`SELECT id, ref_drive_folder_id, ref_drive_file_id FROM date_ideas WHERE workspace_id = ${workspaceId}`,
      sql`SELECT id, drive_folder_id FROM couple_question_sessions WHERE workspace_id = ${workspaceId} AND drive_folder_id IS NOT NULL`,
      sql`SELECT qa.id, qa.drive_file_id FROM couple_question_answers qa
          JOIN couple_question_sessions qs ON qs.id = qa.session_id
          WHERE qs.workspace_id = ${workspaceId} AND qa.drive_file_id IS NOT NULL`,
      sql`
        SELECT DISTINCT m.id, m.drive_file_id, m.drive_folder_id
        FROM media_objects m
        JOIN workspace_members wm ON wm.user_id = m.owner_user_id
        WHERE wm.workspace_id = ${workspaceId}
          AND (
            m.id IN (SELECT image_media_id FROM care_products WHERE image_media_id IS NOT NULL)
            OR m.id IN (SELECT image_media_id FROM wardrobe_items WHERE image_media_id IS NOT NULL)
            OR EXISTS (
              SELECT 1 FROM wardrobe_items wi
              JOIN workspace_members wim ON wim.user_id = wi.owner_user_id
              WHERE wim.workspace_id = ${workspaceId} AND m.id = ANY(wi.image_media_ids)
            )
            OR m.id IN (SELECT cover_media_id FROM outfits WHERE cover_media_id IS NOT NULL)
            OR m.id IN (SELECT avatar_media_id FROM user_profiles WHERE avatar_media_id IS NOT NULL)
            OR m.id IN (SELECT thumb_media_id FROM date_memory_photos WHERE thumb_media_id IS NOT NULL)
            OR m.id IN (SELECT ref_thumb_media_id FROM date_ideas WHERE ref_thumb_media_id IS NOT NULL)
            OR m.id IN (SELECT thumb_media_id FROM couple_question_answers WHERE thumb_media_id IS NOT NULL)
          )`,
      sql`
        SELECT m.id, m.drive_file_id, m.drive_folder_id
        FROM media_objects m
        JOIN workspace_members wm ON wm.user_id = m.owner_user_id
        WHERE wm.workspace_id = ${workspaceId} AND m.drive_file_id IS NOT NULL`,
      resolvePartnerFolderNames(workspaceId),
    ]);

    const liveDateFileIds = new Set<string>();
    const liveMediaFileIds = new Set<string>();
    const canonicalFolderSet = new Set<string>();
    const myPartnerNames = new Set<string>([...partnerFolders.values()].map((n) => n.trim().toLowerCase()));
    if (driveRow.root_folder_id) canonicalFolderSet.add(String(driveRow.root_folder_id));
    if (driveRow.ideas_folder_id) canonicalFolderSet.add(String(driveRow.ideas_folder_id));
    if (driveRow.questions_folder_id) canonicalFolderSet.add(String(driveRow.questions_folder_id));
    for (const fid of Object.values((driveRow.year_folder_ids as Record<string, string>) || {})) {
      if (fid) canonicalFolderSet.add(String(fid));
    }
    for (const fid of Object.values((driveRow.structured_folder_ids as Record<string, string>) || {})) {
      if (fid) canonicalFolderSet.add(String(fid));
    }
    for (const mr of memRows) {
      if (mr.drive_folder_id) canonicalFolderSet.add(String(mr.drive_folder_id));
      if (mr.safe_drive_folder_id) canonicalFolderSet.add(String(mr.safe_drive_folder_id));
    }
    for (const ir of ideaRows) {
      if (ir.ref_drive_folder_id) canonicalFolderSet.add(String(ir.ref_drive_folder_id));
      if (ir.ref_drive_file_id) liveDateFileIds.add(String(ir.ref_drive_file_id));
    }
    for (const qr of qSessionRows) {
      if (qr.drive_folder_id) canonicalFolderSet.add(String(qr.drive_folder_id));
    }
    for (const qans of qAnswerRows) {
      if (qans.drive_file_id) liveDateFileIds.add(String(qans.drive_file_id));
    }
    for (const pr of memPhotoRows) {
      if (pr.drive_file_id) liveDateFileIds.add(String(pr.drive_file_id));
    }
    for (const lm of liveMediaRows) {
      if (lm.drive_file_id) liveMediaFileIds.add(String(lm.drive_file_id));
    }

    let scannedFiles = 0;
    let mergedFolders = 0;
    let removedDuplicates = 0;
    let removedOrphans = 0;
    const fileRemap = new Map<string, string>();
    const folderRemap = new Map<string, string>();
    const presentFileIds = new Set<string>();
    const listedFoldersOk = new Set<string>();
    const isAppCreatedFileName = (name: string) => /-[0-9a-f]{8}\.(?:jpe?g|png|webp)$/i.test(name.trim());

    if (drv.listChildren) {
      await withDriveSessionRetry(workspaceId, async (token) => {
        const rootChildren = await drv.listChildren!(token, null, { mimeType: DRIVE_MIME_FOLDER });
        const rootGroups = new Map<string, typeof rootChildren>();
        const targetRootNames = new Set(['DuoSync Memories', 'Skincare', 'Fits']);

        for (const folder of rootChildren) {
          const nm = folder.name.trim();
          if (targetRootNames.has(nm) || folder.id === driveRow.root_folder_id) {
            const groupKey = nm || folder.id;
            const list = rootGroups.get(groupKey) ?? [];
            list.push(folder);
            rootGroups.set(groupKey, list);
          }
        }

        const mergeFolderList = async (folders: typeof rootChildren) => {
          const sorted = [...folders].sort((a, b) => {
            const ac = canonicalFolderSet.has(a.id) ? 0 : 1;
            const bc = canonicalFolderSet.has(b.id) ? 0 : 1;
            return ac - bc;
          });
          const canonical = sorted[0];
          for (let i = 1; i < sorted.length; i++) {
            const dupFolder = sorted[i];
            let dupChildren: typeof folders;
            try {
              dupChildren = await drv.listChildren!(token, dupFolder.id);
            } catch {
              continue; // Keep duplicate folder intact if listing transiently failed
            }
            for (const ch of dupChildren) {
              await drv.renameOrMoveFolder(token, ch.id, {
                addParentId: canonical.id,
                removeParentId: dupFolder.id,
              });
            }
            folderRemap.set(dupFolder.id, canonical.id);
            mergedFolders++;
            await removeDriveNode(token, dupFolder.id).catch(() => undefined);
          }
          return canonical.id;
        };

        const topCanonicalFolders: Array<{ id: string; scope: 'dates' | 'media' }> = [];
        for (const [name, list] of rootGroups.entries()) {
          const canonicalId = await mergeFolderList(list);
          topCanonicalFolders.push({
            id: canonicalId,
            scope: name === 'Skincare' || name === 'Fits' ? 'media' : 'dates',
          });
        }

        const seenTop = new Set(topCanonicalFolders.map((t) => t.id));
        if (driveRow.root_folder_id && !seenTop.has(String(driveRow.root_folder_id))) {
          topCanonicalFolders.push({ id: String(driveRow.root_folder_id), scope: 'dates' });
        }

        const visitFolder = async (folderId: string, scope: 'dates' | 'media', depth: number) => {
          let children: typeof rootChildren;
          try {
            children = await drv.listChildren!(token, folderId);
          } catch {
            // Do not clear DB drive_file_id pointers if Drive listing transiently failed for this folder
            return;
          }
          listedFoldersOk.add(folderId);
          const subFoldersByName = new Map<string, typeof children>();
          const files: typeof children = [];

          for (const ch of children) {
            if (ch.trashed) continue;
            if (ch.mimeType === DRIVE_MIME_FOLDER) {
              const key = ch.name.trim() || ch.id;
              const arr = subFoldersByName.get(key) ?? [];
              arr.push(ch);
              subFoldersByName.set(key, arr);
            } else {
              files.push(ch);
            }
          }

          // Deduplicate files inside this folder (exact MD5 copies + app-created orphans)
          const groupsBySig = new Map<string, typeof files>();
          for (const file of files) {
            scannedFiles++;
            presentFileIds.add(file.id);
            const sig = file.md5Checksum
              ? `md5:${file.md5Checksum}`
              : `name:${file.name.trim()}::${file.size}`;
            const arr = groupsBySig.get(sig) ?? [];
            arr.push(file);
            groupsBySig.set(sig, arr);
          }

          const liveSet = scope === 'dates' ? liveDateFileIds : liveMediaFileIds;
          const isIdeaFolder = Boolean(driveRow.ideas_folder_id && folderId === driveRow.ideas_folder_id);
          for (const group of groupsBySig.values()) {
            const liveOnes = group.filter((g) => liveSet.has(g.id));
            if (liveOnes.length > 0) {
              const keeper = liveOnes[0];
              for (const item of group) {
                if (item.id === keeper.id) continue;
                fileRemap.set(item.id, keeper.id);
                presentFileIds.delete(item.id);
                removedDuplicates++;
                await removeDriveNode(token, item.id).catch(() => undefined);
              }
            } else {
              // Remove exact duplicate copies even when none is referenced, keeping manually-added Drive files intact;
              // remove unreferenced files only when clearly app-created (-<hex8>.ext) or inside app-owned idea folders.
              let keptManual = false;
              for (const candidate of group) {
                const appOwned = scope === 'media' ? isAppCreatedFileName(candidate.name) : isIdeaFolder;
                if (appOwned || keptManual) {
                  presentFileIds.delete(candidate.id);
                  if (keptManual) removedDuplicates++;
                  else removedOrphans++;
                  await removeDriveNode(token, candidate.id).catch(() => undefined);
                } else {
                  keptManual = true;
                }
              }
            }
          }

          // Only recurse into folders belonging to this workspace (plus their exact-name duplicates)
          for (const [subName, siblingList] of subFoldersByName.entries()) {
            const belongsHere =
              siblingList.some((s) => canonicalFolderSet.has(s.id)) ||
              (scope === 'media' && depth === 0 && myPartnerNames.has(subName.trim().toLowerCase())) ||
              (scope === 'media' && depth >= 1);
            if (!belongsHere) continue;
            const canonicalSubId = await mergeFolderList(siblingList);
            await visitFolder(canonicalSubId, scope, depth + 1);
          }
        };

        for (const top of topCanonicalFolders) {
          await visitFolder(top.id, top.scope, 0);
        }
      });
    }

    // Reconcile DB references cleanly inside a transaction:
    // - Remap merged folder IDs & kept file IDs
    // - Remove duplicate date_memory_photos pointing at identical Drive file in the same memory
    // - Clear stale media_objects.drive_file_id if file no longer exists in Drive
    await tx(async (q) => {
      if (folderRemap.size > 0) {
        for (const [oldFid, newFid] of folderRemap.entries()) {
          await q`UPDATE date_memories SET drive_folder_id = ${newFid}, updated_at = now() WHERE workspace_id = ${workspaceId} AND drive_folder_id = ${oldFid}`;
          await q`UPDATE date_ideas SET ref_drive_folder_id = ${newFid}, updated_at = now() WHERE workspace_id = ${workspaceId} AND ref_drive_folder_id = ${oldFid}`;
          await q`UPDATE couple_question_sessions SET drive_folder_id = ${newFid}, updated_at = now() WHERE workspace_id = ${workspaceId} AND drive_folder_id = ${oldFid}`;
          await q`UPDATE media_objects SET drive_folder_id = ${newFid} WHERE drive_folder_id = ${oldFid}`;
        }
        const updatedStruct: Record<string, string> = {};
        for (const [k, v] of Object.entries((driveRow.structured_folder_ids as Record<string, string>) || {})) {
          updatedStruct[k] = folderRemap.get(v) ?? v;
        }
        const updatedYears: Record<string, string> = {};
        for (const [k, v] of Object.entries((driveRow.year_folder_ids as Record<string, string>) || {})) {
          updatedYears[k] = folderRemap.get(v) ?? v;
        }
        const newRoot = driveRow.root_folder_id ? folderRemap.get(String(driveRow.root_folder_id)) ?? String(driveRow.root_folder_id) : null;
        const newIdeas = driveRow.ideas_folder_id ? folderRemap.get(String(driveRow.ideas_folder_id)) ?? String(driveRow.ideas_folder_id) : null;
        const newQuestions = driveRow.questions_folder_id ? folderRemap.get(String(driveRow.questions_folder_id)) ?? String(driveRow.questions_folder_id) : null;
        await q`
          UPDATE workspace_google_drive
          SET root_folder_id = coalesce(${newRoot}, root_folder_id),
              ideas_folder_id = ${newIdeas},
              questions_folder_id = ${newQuestions},
              year_folder_ids = ${JSON.stringify(updatedYears)}::jsonb,
              structured_folder_ids = ${JSON.stringify(updatedStruct)}::jsonb,
              updated_at = now()
          WHERE workspace_id = ${workspaceId}`;
      }

      for (const [oldFileId, keptFileId] of fileRemap.entries()) {
        await q`UPDATE date_memory_photos SET drive_file_id = ${keptFileId}, updated_at = now() WHERE workspace_id = ${workspaceId} AND drive_file_id = ${oldFileId}`;
        await q`UPDATE date_ideas SET ref_drive_file_id = ${keptFileId}, updated_at = now() WHERE workspace_id = ${workspaceId} AND ref_drive_file_id = ${oldFileId}`;
        await q`UPDATE couple_question_answers SET drive_file_id = ${keptFileId} WHERE drive_file_id = ${oldFileId}`;
        await q`UPDATE media_objects SET drive_file_id = ${keptFileId} WHERE drive_file_id = ${oldFileId}`;
      }

      // Deduplicate any date_memory_photos rows sharing the same (memory_id, drive_file_id)
      const finalPhotos = await q`
        SELECT id, memory_id, drive_file_id, thumb_media_id
        FROM date_memory_photos WHERE workspace_id = ${workspaceId}
        ORDER BY sort_order ASC, created_at ASC`;
      const seenMemFile = new Map<string, string>();
      const dupPhotoIds: string[] = [];
      for (const pr of finalPhotos) {
        const key = `${pr.memory_id}:${pr.drive_file_id}`;
        const keeperId = seenMemFile.get(key);
        if (keeperId) {
          dupPhotoIds.push(pr.id as string);
          await q`UPDATE date_memories SET cover_photo_id = ${keeperId} WHERE id = ${pr.memory_id} AND cover_photo_id = ${pr.id}`;
          await q`UPDATE date_memories SET safe_cover_photo_id = ${keeperId} WHERE id = ${pr.memory_id} AND safe_cover_photo_id = ${pr.id}`;
        } else {
          seenMemFile.set(key, pr.id as string);
        }
      }
      if (dupPhotoIds.length > 0) {
        await q`DELETE FROM date_memory_photos WHERE id = ANY(${dupPhotoIds}::uuid[])`;
      }

      // Clear stale media_objects pointers only if their folder was listed cleanly (never on transient errors)
      if (drv.listChildren) {
        for (const mo of allMediaRows) {
          const fid = mo.drive_file_id as string;
          const folder = (mo.drive_folder_id as string | null) ?? null;
          const canonicalFolder = folder ? (folderRemap.get(folder) ?? folder) : null;
          const mapped = fileRemap.get(fid) ?? fid;
          if ((!canonicalFolder || listedFoldersOk.has(canonicalFolder)) && !presentFileIds.has(mapped)) {
            await q`UPDATE media_objects SET drive_file_id = NULL, drive_folder_id = NULL WHERE id = ${mo.id}`;
          }
        }
      }

      await bumpWorkspace(q, workspaceId);
    });

    clearDriveTokenCache(workspaceId);
    return { scannedFiles, mergedFolders, removedDuplicates, removedOrphans, permanent };
  });
}

/** Synchronizes all existing Skincare, Haircare, and Fits images in a workspace into their Drive folders. */
export async function syncAllWorkspaceMediaToDrive(workspaceId: string): Promise<{ total: number; synced: number; deduplicated: number }> {
  const session = await getWorkspaceDriveSession(workspaceId);
  if (!session) throw new HttpError(409, 'Connect Google Drive in Settings first.', 'drive_not_connected');

  const [products, items, outfits] = await Promise.all([
    sql`SELECT cp.owner_user_id, cp.segment, cp.name, cp.image_media_id
        FROM care_products cp
        JOIN workspace_members wm ON wm.user_id = cp.owner_user_id
        WHERE wm.workspace_id = ${workspaceId} AND cp.image_media_id IS NOT NULL`,
    sql`SELECT wi.owner_user_id, wi.name, wi.image_media_id, wi.image_media_ids
        FROM wardrobe_items wi
        JOIN workspace_members wm ON wm.user_id = wi.owner_user_id
        WHERE wm.workspace_id = ${workspaceId}`,
    sql`SELECT o.owner_user_id, o.name, o.cover_media_id
        FROM outfits o
        JOIN workspace_members wm ON wm.user_id = o.owner_user_id
        WHERE wm.workspace_id = ${workspaceId} AND o.cover_media_id IS NOT NULL`,
  ]);

  const seenMedia = new Set<string>();
  const tasks: Array<{
    mediaId: string;
    mediaKind: 'skincare' | 'wardrobe' | 'outfit';
    ownerUserId: string;
    careSegment?: string | null;
    itemLabel: string;
  }> = [];

  for (const p of products) {
    const mid = p.image_media_id as string;
    if (!seenMedia.has(mid)) {
      seenMedia.add(mid);
      tasks.push({
        mediaId: mid,
        mediaKind: 'skincare',
        ownerUserId: p.owner_user_id as string,
        careSegment: p.segment as string,
        itemLabel: p.name as string,
      });
    }
  }
  for (const w of items) {
    const ids = new Set<string>();
    if (w.image_media_id) ids.add(w.image_media_id as string);
    if (Array.isArray(w.image_media_ids)) {
      for (const id of w.image_media_ids as string[]) if (id) ids.add(id);
    }
    for (const mid of ids) {
      if (!seenMedia.has(mid)) {
        seenMedia.add(mid);
        tasks.push({
          mediaId: mid,
          mediaKind: 'wardrobe',
          ownerUserId: w.owner_user_id as string,
          itemLabel: w.name as string,
        });
      }
    }
  }
  for (const o of outfits) {
    const mid = o.cover_media_id as string;
    if (!seenMedia.has(mid)) {
      seenMedia.add(mid);
      tasks.push({
        mediaId: mid,
        mediaKind: 'outfit',
        ownerUserId: o.owner_user_id as string,
        itemLabel: o.name as string,
      });
    }
  }

  let synced = 0;
  let deduplicated = 0;
  for (const t of tasks) {
    const r = await syncMediaObjectToWorkspaceDrive(workspaceId, t.mediaId, t);
    if (r.synced) {
      synced++;
      if (r.deduplicated) deduplicated++;
    }
  }
  return { total: tasks.length, synced, deduplicated };
}

/**
 * Ensures a folder path inside the MIGRATION TARGET account cleanly and caches it inside `mig`.
 */
async function ensureTargetFolder(
  targetToken: string,
  mig: PendingMigrationState,
  oldFolderId: string | null,
  name: string,
  parentId: string | null
): Promise<string> {
  if (oldFolderId && mig.folderMap[oldFolderId]) {
    return mig.folderMap[oldFolderId];
  }
  const newId = await driveDriver().ensureFolder(targetToken, name, parentId);
  if (oldFolderId) mig.folderMap[oldFolderId] = newId;
  return newId;
}

async function ensureTargetStructuredFolder(
  targetToken: string,
  mig: PendingMigrationState,
  segments: string[],
  cacheKey: string
): Promise<string> {
  if (mig.targetStructuredFolderIds[cacheKey]) {
    return mig.targetStructuredFolderIds[cacheKey];
  }
  let parentId: string | null = null;
  for (let i = 0; i < segments.length; i++) {
    const partialKey = i === segments.length - 1 ? cacheKey : `struct:${segments.slice(0, i + 1).join('/')}`;
    const cached = mig.targetStructuredFolderIds[partialKey];
    if (cached) {
      parentId = cached;
    } else {
      const nextId = await driveDriver().ensureFolder(targetToken, segments[i], parentId);
      mig.targetStructuredFolderIds[partialKey] = nextId;
      parentId = nextId;
    }
  }
  const folderId = parentId!;
  mig.targetStructuredFolderIds[cacheKey] = folderId;
  return folderId;
}

/**
 * Executes a resumable verified migration batch (Account A -> Account B), keeping old data intact.
 * Commits atomically inside a transaction ONLY once 100% of items are transferred & verified via `getFileMeta`.
 */
export async function runDriveMigrationBatch(
  workspaceId: string,
  batchSize = 8
): Promise<{ migration: WorkspaceDriveMigrationInfo; completed: boolean }> {
  return withWorkspaceDriveLock(`migrate:${workspaceId}`, async () => {
  const [driveRow] = await sql`
    SELECT google_email, encrypted_refresh_token, root_folder_id, ideas_folder_id, year_folder_ids,
           structured_folder_ids, pending_migration
    FROM workspace_google_drive WHERE workspace_id = ${workspaceId}`;

  if (!driveRow || !driveRow.pending_migration) {
    throw new HttpError(409, 'No pending Google Drive migration was found.', 'no_pending_migration');
  }

  const mig = { ...(driveRow.pending_migration as PendingMigrationState) };
  if (mig.status === 'completed') {
    return { migration: toPublicMigrationInfo(mig)!, completed: true };
  }

  const sourceSession = await getWorkspaceDriveSession(workspaceId);
  if (!sourceSession) {
    throw new HttpError(409, 'Source Google Drive session is unavailable.', 'drive_not_connected');
  }

  const targetRefresh = decryptRefreshToken(mig.targetEncryptedRefreshToken);
  const targetRefreshed = await driveDriver().refreshAccessToken(targetRefresh);
  const targetToken = targetRefreshed.accessToken;
  const drv = driveDriver();

  mig.status = 'migrating';
  mig.lastError = '';
  mig.folderMap = mig.folderMap || {};
  mig.fileMap = mig.fileMap || {};
  mig.verifiedFileIds = mig.verifiedFileIds || [];
  mig.mediaIdsMigrated = mig.mediaIdsMigrated || [];
  mig.targetYearFolderIds = mig.targetYearFolderIds || {};
  mig.targetStructuredFolderIds = mig.targetStructuredFolderIds || {};
  if (driveRow.root_folder_id && mig.targetRootFolderId) {
    mig.folderMap[driveRow.root_folder_id as string] = mig.targetRootFolderId;
  }

  const [memPhotos, emptyMemories, ideaRefs, structuredMedia, partnerFolders] = await Promise.all([
    sql`
      SELECT p.id, p.memory_id, p.drive_file_id, p.file_name, p.mime_type, p.byte_size,
             m.title AS memory_title, m.memory_date, m.drive_folder_id AS memory_folder_id
      FROM date_memory_photos p
      JOIN date_memories m ON m.id = p.memory_id
      WHERE p.workspace_id = ${workspaceId}
      ORDER BY p.created_at ASC`,
    sql`
      SELECT id, title, memory_date, drive_folder_id
      FROM date_memories
      WHERE workspace_id = ${workspaceId}
        AND NOT EXISTS (SELECT 1 FROM date_memory_photos p WHERE p.memory_id = date_memories.id)`,
    sql`
      SELECT id, title, ref_drive_folder_id, ref_drive_file_id
      FROM date_ideas
      WHERE workspace_id = ${workspaceId} AND ref_drive_file_id IS NOT NULL
      ORDER BY created_at ASC`,
    sql`
      SELECT DISTINCT ON (mo.id)
             mo.id, mo.owner_user_id, mo.kind, mo.object_key, mo.content_type, mo.content_sha256,
             mo.drive_file_id, mo.drive_folder_id,
             cp.segment AS care_segment, cp.name AS product_name, wi.name AS item_name, o.name AS outfit_name
      FROM media_objects mo
      JOIN workspace_members wm ON wm.user_id = mo.owner_user_id
      LEFT JOIN care_products cp ON cp.image_media_id = mo.id
      LEFT JOIN wardrobe_items wi ON wi.image_media_id = mo.id OR mo.id = ANY(wi.image_media_ids)
      LEFT JOIN outfits o ON o.cover_media_id = mo.id
      WHERE wm.workspace_id = ${workspaceId}
        AND mo.kind IN ('skincare', 'wardrobe', 'outfit')
      ORDER BY mo.id, mo.created_at ASC`,
    resolvePartnerFolderNames(workspaceId),
  ]);

  const totalCount = memPhotos.length + ideaRefs.length + structuredMedia.length;
  mig.totalCount = totalCount;

  const verifiedSet = new Set<string>(mig.verifiedFileIds);
  const migratedMediaSet = new Set<string>(mig.mediaIdsMigrated);
  let processedNow = 0;

  try {
    // 0. Ensure empty memory folders also map into target Drive cleanly
    for (const em of emptyMemories) {
      const memId = em.id as string;
      const oldMemFolderId = (em.drive_folder_id as string | null) ?? null;
      if (!oldMemFolderId && mig.folderMap[`memFolder:${memId}`]) continue;
      if (oldMemFolderId && mig.folderMap[oldMemFolderId]) continue;
      const yr = ymd(em.memory_date)?.slice(0, 4) || String(new Date().getUTCFullYear());
      const oldYrFolderId = (driveRow.year_folder_ids as Record<string, string> | null)?.[yr] ?? null;
      const newYrFolderId =
        mig.targetYearFolderIds[yr] ??
        (await ensureTargetFolder(targetToken, mig, oldYrFolderId, yr, mig.targetRootFolderId));
      mig.targetYearFolderIds[yr] = newYrFolderId;
      const cleanTitle =
        ((em.title as string) || 'Untitled Memory').trim().replace(/[\r\n/\\]+/g, ' ').slice(0, 96) ||
        'Untitled Memory';
      const newMemFolderId = await ensureTargetFolder(
        targetToken,
        mig,
        oldMemFolderId,
        `${cleanTitle} [${memId.slice(0, 8)}]`,
        newYrFolderId
      );
      mig.folderMap[`memFolder:${memId}`] = newMemFolderId;
    }

    // 1. Migrate Memory photos (+ recreate Year & Memory folder structure)
    for (const p of memPhotos) {
      if (processedNow >= batchSize) break;
      const oldFileId = p.drive_file_id as string;
      const mapped = mig.fileMap[oldFileId];
      if (mapped && verifiedSet.has(mapped)) continue;

      const yr = ymd(p.memory_date)?.slice(0, 4) || String(new Date().getUTCFullYear());
      const oldYrFolderId = (driveRow.year_folder_ids as Record<string, string> | null)?.[yr] ?? null;
      const newYrFolderId =
        mig.targetYearFolderIds[yr] ??
        (await ensureTargetFolder(targetToken, mig, oldYrFolderId, yr, mig.targetRootFolderId));
      mig.targetYearFolderIds[yr] = newYrFolderId;

      const cleanTitle =
        ((p.memory_title as string) || 'Untitled Memory').trim().replace(/[\r\n/\\]+/g, ' ').slice(0, 96) ||
        'Untitled Memory';
      const memFolderLabel = `${cleanTitle} [${String(p.memory_id).slice(0, 8)}]`;
      const oldMemFolderId = (p.memory_folder_id as string | null) ?? null;
      const memFolderKey = `memFolder:${p.memory_id as string}`;
      const newMemFolderId =
        mig.folderMap[memFolderKey] ??
        (await ensureTargetFolder(targetToken, mig, oldMemFolderId, memFolderLabel, newYrFolderId));
      mig.folderMap[memFolderKey] = newMemFolderId;

      let newFileId = mapped;
      if (!newFileId) {
        const downloaded = await drv.streamFileMedia(sourceSession.accessToken, oldFileId);
        newFileId = await uploadMediaViaDriver(
          targetToken,
          newMemFolderId,
          (p.file_name as string) || 'photo.jpg',
          (p.mime_type as string) || downloaded.contentType || 'image/jpeg',
          downloaded.body
        );
        mig.fileMap[oldFileId] = newFileId;
      }

      const meta = await drv.getFileMeta(targetToken, newFileId);
      if (!meta || meta.trashed || (meta.size <= 0 && Number(p.byte_size || 0) > 0)) {
        throw new Error(`Verification failed for copied photo ${p.file_name}`);
      }
      verifiedSet.add(newFileId);
      processedNow++;
    }

    // 2. Migrate Date Idea reference images (+ _Ideas folder)
    for (const idea of ideaRefs) {
      if (processedNow >= batchSize) break;
      const oldFileId = idea.ref_drive_file_id as string;
      const mapped = mig.fileMap[oldFileId];
      if (mapped && verifiedSet.has(mapped)) continue;

      const newIdeasFolderId =
        mig.targetIdeasFolderId ??
        (await ensureTargetFolder(
          targetToken,
          mig,
          (driveRow.ideas_folder_id as string | null) ?? null,
          '_Ideas',
          mig.targetRootFolderId
        ));
      mig.targetIdeasFolderId = newIdeasFolderId;

      const cleanTitle =
        ((idea.title as string) || 'Date Idea').trim().replace(/[\r\n/\\]+/g, ' ').slice(0, 96) || 'Date Idea';
      const ideaFolderLabel = `${cleanTitle} [${String(idea.id).slice(0, 8)}]`;
      const newIdeaFolderId = await ensureTargetFolder(
        targetToken,
        mig,
        (idea.ref_drive_folder_id as string | null) ?? null,
        ideaFolderLabel,
        newIdeasFolderId
      );

      let newFileId = mapped;
      if (!newFileId) {
        const downloaded = await drv.streamFileMedia(sourceSession.accessToken, oldFileId);
        newFileId = await uploadMediaViaDriver(
          targetToken,
          newIdeaFolderId,
          `${cleanTitle.slice(0, 40)}.${extForMime(downloaded.contentType)}`,
          downloaded.contentType || 'image/jpeg',
          downloaded.body
        );
        mig.fileMap[oldFileId] = newFileId;
      }

      const meta = await drv.getFileMeta(targetToken, newFileId);
      if (!meta || meta.trashed || meta.size <= 0) {
        throw new Error(`Verification failed for idea reference image "${idea.title}"`);
      }
      verifiedSet.add(newFileId);
      processedNow++;
    }

    // 3. Migrate Skincare / Haircare / Fits structured media objects
    for (const mo of structuredMedia) {
      if (processedNow >= batchSize) break;
      const mid = mo.id as string;
      if (migratedMediaSet.has(mid)) continue;

      const ownerId = mo.owner_user_id as string;
      const partnerFolder = partnerFolders.get(ownerId) || 'Partner 1';
      const { segments, cacheKey } = structuredPathForRecord({
        mediaKind: mo.kind as string,
        ownerUserId: ownerId,
        partnerFolder,
        careSegment: (mo.care_segment as string | null) ?? null,
      });
      const newFolderId = await ensureTargetStructuredFolder(targetToken, mig, segments, cacheKey);
      const oldFileId = (mo.drive_file_id as string | null) ?? null;

      let newFileId = oldFileId ? mig.fileMap[oldFileId] : undefined;
      if (!newFileId) {
        let body: Buffer | null = null;
        let mime = (mo.content_type as string) || 'image/jpeg';
        if (oldFileId) {
          const dl = await drv.streamFileMedia(sourceSession.accessToken, oldFileId).catch(() => null);
          if (dl) {
            body = dl.body;
            mime = dl.contentType || mime;
          }
        }
        if (!body && storageConfigured()) {
          const s3 = await storage().get?.(mo.object_key as string);
          if (s3) body = s3.body;
        }
        if (body) {
          const label = cleanFolderPart(
            String(mo.product_name || mo.item_name || mo.outfit_name || mo.kind),
            String(mo.kind)
          );
          newFileId = await uploadMediaViaDriver(
            targetToken,
            newFolderId,
            `${label}-${mid.slice(0, 8)}.${extForMime(mime)}`,
            mime,
            body
          );
          const meta = await drv.getFileMeta(targetToken, newFileId);
          if (!meta || meta.trashed || meta.size <= 0) {
            throw new Error(`Verification failed for ${label}`);
          }
          if (oldFileId) mig.fileMap[oldFileId] = newFileId;
          mig.fileMap[`media:${mid}`] = newFileId;
          mig.folderMap[`mediaFolder:${mid}`] = newFolderId;
          verifiedSet.add(newFileId);
        }
      } else {
        const meta = await drv.getFileMeta(targetToken, newFileId);
        if (meta && !meta.trashed) {
          mig.fileMap[`media:${mid}`] = newFileId;
          mig.folderMap[`mediaFolder:${mid}`] = newFolderId;
          verifiedSet.add(newFileId);
        }
      }
      migratedMediaSet.add(mid);
      processedNow++;
    }
  } catch (err) {
    mig.verifiedFileIds = [...verifiedSet];
    mig.mediaIdsMigrated = [...migratedMediaSet];
    mig.migratedCount = verifiedSet.size + migratedMediaSet.size;
    mig.verifiedCount = verifiedSet.size;
    mig.failedCount += 1;
    mig.status = 'failed';
    mig.lastError = err instanceof Error ? err.message : 'Migration step failed.';
    await sql`
      UPDATE workspace_google_drive
      SET pending_migration = ${JSON.stringify(mig)}::jsonb, updated_at = now()
      WHERE workspace_id = ${workspaceId}`;
    throw err;
  }

  mig.verifiedFileIds = [...verifiedSet];
  mig.mediaIdsMigrated = [...migratedMediaSet];

  const photosVerifiedCount = memPhotos.filter((p) => verifiedSet.has(mig.fileMap[p.drive_file_id as string] || '')).length;
  const ideasVerifiedCount = ideaRefs.filter((i) => verifiedSet.has(mig.fileMap[i.ref_drive_file_id as string] || '')).length;
  const mediaVerifiedCount = structuredMedia.filter((mo) => {
    const newId =
      mig.fileMap[`media:${mo.id as string}`] ||
      (mo.drive_file_id ? mig.fileMap[mo.drive_file_id as string] : '');
    return Boolean(newId && verifiedSet.has(newId));
  }).length;

  const allPhotosDone = photosVerifiedCount === memPhotos.length;
  const allIdeasDone = ideasVerifiedCount === ideaRefs.length;
  const allMediaDone = structuredMedia.every((mo) => migratedMediaSet.has(mo.id as string));

  const doneCount = photosVerifiedCount + ideasVerifiedCount + migratedMediaSet.size;

  mig.migratedCount = doneCount;
  mig.verifiedCount = photosVerifiedCount + ideasVerifiedCount + mediaVerifiedCount;

  if (allPhotosDone && allIdeasDone && allMediaDone) {
    mig.status = 'completed';
    mig.completedAt = new Date().toISOString();

    await tx(async (q) => {
      for (const p of memPhotos) {
        const newFile = mig.fileMap[p.drive_file_id as string];
        if (newFile) {
          await q`UPDATE date_memory_photos SET drive_file_id = ${newFile}, updated_at = now() WHERE id = ${p.id}`;
        }
        const oldMemFolder = p.memory_folder_id as string | null;
        const mappedMemFolder =
          (oldMemFolder && mig.folderMap[oldMemFolder]) || mig.folderMap[`memFolder:${p.memory_id as string}`];
        if (mappedMemFolder) {
          await q`UPDATE date_memories SET drive_folder_id = ${mappedMemFolder}, updated_at = now() WHERE id = ${p.memory_id}`;
        }
      }

      // Also update any empty memories (0 photos) that had an old Drive folder
      const emptyMems = await q`SELECT id, drive_folder_id FROM date_memories WHERE workspace_id = ${workspaceId}`;
      for (const em of emptyMems) {
        const mapped =
          (em.drive_folder_id && mig.folderMap[em.drive_folder_id as string]) ||
          mig.folderMap[`memFolder:${em.id as string}`];
        if (mapped) {
          await q`UPDATE date_memories SET drive_folder_id = ${mapped}, updated_at = now() WHERE id = ${em.id}`;
        }
      }

      for (const idea of ideaRefs) {
        const oldF = idea.ref_drive_file_id as string;
        const oldDir = idea.ref_drive_folder_id as string | null;
        const newFile = mig.fileMap[oldF];
        const newDir = oldDir ? mig.folderMap[oldDir] ?? oldDir : null;
        if (newFile) {
          await q`
            UPDATE date_ideas
            SET ref_drive_file_id = ${newFile}, ref_drive_folder_id = ${newDir}, updated_at = now()
            WHERE id = ${idea.id}`;
        }
      }

      for (const mo of structuredMedia) {
        const mid = mo.id as string;
        const newFile = mig.fileMap[`media:${mid}`] ?? (mo.drive_file_id ? mig.fileMap[mo.drive_file_id as string] : undefined);
        const newFolder = mig.folderMap[`mediaFolder:${mid}`] ?? null;
        if (newFile && newFolder) {
          await q`UPDATE media_objects SET drive_file_id = ${newFile}, drive_folder_id = ${newFolder} WHERE id = ${mid}`;
        }
      }

      await q`
        UPDATE workspace_google_drive
        SET google_email = ${mig.targetEmail},
            encrypted_refresh_token = ${mig.targetEncryptedRefreshToken},
            root_folder_id = ${mig.targetRootFolderId},
            ideas_folder_id = ${mig.targetIdeasFolderId},
            year_folder_ids = ${JSON.stringify(mig.targetYearFolderIds)}::jsonb,
            structured_folder_ids = ${JSON.stringify(mig.targetStructuredFolderIds)}::jsonb,
            pending_migration = ${JSON.stringify({ ...mig, targetEncryptedRefreshToken: '[committed]' })}::jsonb,
            status = 'connected',
            last_error = '',
            updated_at = now()
        WHERE workspace_id = ${workspaceId}`;

      await bumpWorkspace(q, workspaceId);
    });
    clearDriveTokenCache(workspaceId);
    return { migration: toPublicMigrationInfo(mig)!, completed: true };
  }

  await sql`
    UPDATE workspace_google_drive
    SET pending_migration = ${JSON.stringify(mig)}::jsonb, updated_at = now()
    WHERE workspace_id = ${workspaceId}`;
  return { migration: toPublicMigrationInfo(mig)!, completed: false };
  });
}

export async function cancelDriveMigration(workspaceId: string): Promise<void> {
  let tokenToRevoke: string | null = null;
  await withWorkspaceDriveLock(`migrate:${workspaceId}`, async () => {
    const [row] = await sql`
      SELECT pending_migration FROM workspace_google_drive WHERE workspace_id = ${workspaceId}`;
    const mig = row?.pending_migration as Partial<PendingMigrationState> | null | undefined;
    await sql`UPDATE workspace_google_drive SET pending_migration = NULL, updated_at = now() WHERE workspace_id = ${workspaceId}`;
    await bumpWorkspace(sql, workspaceId);
    if (mig?.targetEncryptedRefreshToken && mig.targetEncryptedRefreshToken !== '[committed]') {
      tokenToRevoke = mig.targetEncryptedRefreshToken;
    }
  });
  if (tokenToRevoke) {
    await revokeDriveRefreshToken(tokenToRevoke);
  }
}
