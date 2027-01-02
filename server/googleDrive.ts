// Google Drive v3 API driver, encrypted per-workspace refresh tokens, and folder hierarchy management.
// Keeps OAuth tokens strictly server-side; tests inject an offline fake via `setTestDriveDriver`.
import crypto from 'crypto';
import { getAppUrl, getJwtSecret } from './config.js';
import { Sql, sql } from './db.js';
import { HttpError } from './security.js';

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';
export const DRIVE_MIME_FOLDER = DRIVE_FOLDER_MIME;
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

export interface DriveFileMeta {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  md5Checksum?: string;
  parents: string[];
  trashed: boolean;
}

export interface DriveStorageDriver {
  exchangeCode(code: string, redirectUri: string): Promise<{ refreshToken: string; accessToken: string; email: string }>;
  refreshAccessToken(refreshToken: string): Promise<{ accessToken: string; expiresIn: number }>;
  ensureFolder(accessToken: string, name: string, parentId: string | null): Promise<string>;
  renameOrMoveFolder(
    accessToken: string,
    folderId: string,
    opts: { name?: string; addParentId?: string; removeParentId?: string }
  ): Promise<void>;
  trashItem(accessToken: string, fileOrFolderId: string): Promise<void>;
  deleteItemPermanently?(accessToken: string, fileOrFolderId: string): Promise<void>;
  listChildren?(
    accessToken: string,
    parentId: string | null,
    opts?: { mimeType?: string }
  ): Promise<DriveFileMeta[]>;
  initResumableUpload(
    accessToken: string,
    opts: { folderId: string; fileName: string; mimeType: string; origin?: string }
  ): Promise<string>;
  initResumableReplace(
    accessToken: string,
    opts: { fileId: string; mimeType: string; origin?: string }
  ): Promise<string>;
  uploadBuffer?(
    accessToken: string,
    opts: { folderId: string; fileName: string; mimeType: string; body: Buffer }
  ): Promise<{ id: string; size: number; mimeType: string }>;
  getFileMeta(accessToken: string, fileId: string): Promise<DriveFileMeta | null>;
  streamFileMedia(
    accessToken: string,
    fileId: string,
    rangeHeader?: string
  ): Promise<{ status: number; contentType: string; contentLength?: string; contentRange?: string; body: Buffer }>;
}

let testDriveDriver: DriveStorageDriver | null = null;
const accessTokenCache = new Map<string, { token: string; expiresAt: number; tokenHash: string }>();

function refreshTokenFingerprint(encrypted: string): string {
  return crypto.createHash('sha256').update(encrypted).digest('hex').slice(0, 16);
}

export function setTestDriveDriver(driver: DriveStorageDriver | null): void {
  testDriveDriver = driver;
  accessTokenCache.clear();
}

export function driveOAuthConfigured(): boolean {
  if (testDriveDriver) return true;
  return Boolean((process.env.GOOGLE_CLIENT_ID || '').trim() && (process.env.GOOGLE_CLIENT_SECRET || '').trim());
}

function getOAuthCredentials(): { clientId: string; clientSecret: string } {
  const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) {
    throw new HttpError(503, 'Google Drive OAuth is not configured on this server.', 'drive_not_configured');
  }
  return { clientId, clientSecret };
}

export function getDriveRedirectUri(): string {
  return `${getAppUrl()}/api/dates/drive/callback`;
}

function getTokenEncryptionKey(): Buffer {
  const raw = (process.env.DATES_DRIVE_TOKEN_KEY || '').trim();
  if (raw) {
    const buf = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
    if (buf.length === 32) return buf;
    return crypto.createHash('sha256').update(raw, 'utf8').digest();
  }
  return Buffer.from(crypto.hkdfSync('sha256', getJwtSecret(), 'duosync-drive-salt', 'duosync-drive-tokens-v1', 32));
}

export function encryptRefreshToken(plain: string): string {
  const key = getTokenEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

export function decryptRefreshToken(stored: string): string {
  const parts = stored.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new HttpError(409, 'Google Drive authorization needs to be reconnected.', 'drive_reauth_required');
  }
  const key = getTokenEncryptionKey();
  const iv = Buffer.from(parts[1], 'base64url');
  const tag = Buffer.from(parts[2], 'base64url');
  const encrypted = Buffer.from(parts[3], 'base64url');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

export interface DriveOAuthStatePayload {
  userId: string;
  workspaceId: string;
  exp: number;
  nonce?: string;
  intent?: 'connect' | 'migrate';
}

export function createDriveOAuthState(
  userId: string,
  workspaceId: string,
  nonce?: string,
  intent: 'connect' | 'migrate' = 'connect'
): string {
  const payload: DriveOAuthStatePayload = {
    userId,
    workspaceId,
    exp: Date.now() + OAUTH_STATE_TTL_MS,
    ...(nonce ? { nonce } : {}),
    ...(intent === 'migrate' ? { intent } : {}),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getTokenEncryptionKey()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyDriveOAuthState(state: string): DriveOAuthStatePayload {
  const [encoded, sig] = state.split('.');
  if (!encoded || !sig) throw new HttpError(400, 'Invalid Google Drive callback state.', 'invalid_oauth_state');
  const expected = crypto.createHmac('sha256', getTokenEncryptionKey()).update(encoded).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new HttpError(400, 'Invalid Google Drive callback state.', 'invalid_oauth_state');
  }
  const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as DriveOAuthStatePayload;
  if (!parsed?.userId || !parsed?.workspaceId || Date.now() > Number(parsed.exp)) {
    throw new HttpError(400, 'Google Drive authorization expired. Try again.', 'expired_oauth_state');
  }
  return parsed;
}

export function buildDriveConnectUrl(state: string): string {
  const { clientId } = getOAuthCredentials();
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getDriveRedirectUri(),
    response_type: 'code',
    scope: `${DRIVE_SCOPE} https://www.googleapis.com/auth/userinfo.email`,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });
  return `${GOOGLE_AUTH_ENDPOINT}?${params.toString()}`;
}

const DRIVE_FETCH_TIMEOUT_MS = 12_000;

async function fetchJson(url: string, init: RequestInit): Promise<any> {
  const resp = await fetch(url, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(DRIVE_FETCH_TIMEOUT_MS),
  });
  const text = await resp.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!resp.ok) {
    const errCode = json?.error;
    const msg = json?.error?.message || json?.error_description || `Google Drive request failed (${resp.status})`;
    const isAuthErr = resp.status === 401 || errCode === 'invalid_grant' || errCode === 'unauthorized_client';
    throw Object.assign(new Error(msg), { status: resp.status, isAuthErr });
  }
  return json;
}

const realDriveDriver: DriveStorageDriver = {
  async exchangeCode(code, redirectUri) {
    const { clientId, clientSecret } = getOAuthCredentials();
    const tokenResp = await fetchJson(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });
    const accessToken = String(tokenResp.access_token || '');
    const refreshToken = String(tokenResp.refresh_token || '');
    if (!accessToken || !refreshToken) {
      throw new HttpError(400, 'Google did not return offline Drive access. Please try connecting again.', 'missing_refresh_token');
    }
    let email = '';
    try {
      const about = await fetchJson(`${DRIVE_API_BASE}/about?fields=user(emailAddress)`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      email = String(about?.user?.emailAddress || '');
    } catch {
      email = '';
    }
    return { refreshToken, accessToken, email };
  },

  async refreshAccessToken(refreshToken) {
    const { clientId, clientSecret } = getOAuthCredentials();
    const tokenResp = await fetchJson(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        refresh_token: refreshToken,
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'refresh_token',
      }),
    });
    return {
      accessToken: String(tokenResp.access_token || ''),
      expiresIn: Number(tokenResp.expires_in || 3600),
    };
  },

  async ensureFolder(accessToken, name, parentId) {
    const safeName = name.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const safeParent = parentId ? parentId.replace(/\\/g, '\\\\').replace(/'/g, "\\'") : null;
    const qParts = [
      `mimeType='${DRIVE_FOLDER_MIME}'`,
      'trashed=false',
      `name='${safeName}'`,
      safeParent ? `'${safeParent}' in parents` : `'root' in parents`,
    ];
    const searchUrl = `${DRIVE_API_BASE}/files?${new URLSearchParams({
      q: qParts.join(' and '),
      fields: 'files(id,name)',
      pageSize: '1',
    }).toString()}`;
    const found = await fetchJson(searchUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (found?.files?.[0]?.id) return String(found.files[0].id);

    const created = await fetchJson(`${DRIVE_API_BASE}/files?fields=id`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name,
        mimeType: DRIVE_FOLDER_MIME,
        ...(parentId ? { parents: [parentId] } : {}),
      }),
    });
    return String(created.id);
  },

  async renameOrMoveFolder(accessToken, folderId, opts) {
    const params = new URLSearchParams({ fields: 'id' });
    if (opts.addParentId) params.set('addParents', opts.addParentId);
    if (opts.removeParentId) params.set('removeParents', opts.removeParentId);
    await fetchJson(`${DRIVE_API_BASE}/files/${encodeURIComponent(folderId)}?${params.toString()}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(opts.name ? { name: opts.name } : {}),
    });
  },

  async trashItem(accessToken, fileOrFolderId) {
    await fetchJson(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileOrFolderId)}?fields=id,trashed`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ trashed: true }),
    });
  },

  async deleteItemPermanently(accessToken, fileOrFolderId) {
    const resp = await fetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileOrFolderId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(DRIVE_FETCH_TIMEOUT_MS),
    });
    if (resp.status === 404 || resp.status === 204 || resp.ok) return;
    const text = await resp.text().catch(() => '');
    throw Object.assign(new Error(text || `Permanent Drive delete failed (${resp.status})`), {
      status: resp.status,
      isAuthErr: resp.status === 401,
    });
  },

  async listChildren(accessToken, parentId, opts) {
    const safeParent = parentId ? parentId.replace(/\\/g, '\\\\').replace(/'/g, "\\'") : null;
    const qParts = ['trashed=false', safeParent ? `'${safeParent}' in parents` : `'root' in parents`];
    if (opts?.mimeType) {
      const safeMime = opts.mimeType.replace(/'/g, "\\'");
      qParts.push(`mimeType='${safeMime}'`);
    }
    const items: DriveFileMeta[] = [];
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({
        q: qParts.join(' and '),
        fields: 'nextPageToken,files(id,name,mimeType,size,md5Checksum,parents,trashed)',
        pageSize: '1000',
      });
      if (pageToken) params.set('pageToken', pageToken);
      const data = await fetchJson(`${DRIVE_API_BASE}/files?${params.toString()}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (Array.isArray(data?.files)) {
        for (const f of data.files) {
          items.push({
            id: String(f.id),
            name: String(f.name || ''),
            mimeType: String(f.mimeType || 'image/jpeg'),
            size: Number(f.size || 0),
            ...(f.md5Checksum ? { md5Checksum: String(f.md5Checksum) } : {}),
            parents: Array.isArray(f.parents) ? f.parents.map(String) : [],
            trashed: Boolean(f.trashed),
          });
        }
      }
      pageToken = data?.nextPageToken ? String(data.nextPageToken) : undefined;
    } while (pageToken);
    return items;
  },

  async initResumableUpload(accessToken, opts) {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': opts.mimeType,
    };
    if (opts.origin) headers.Origin = opts.origin;
    const resp = await fetch(`${DRIVE_UPLOAD_BASE}/files?uploadType=resumable&fields=id,name,mimeType,size,parents`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: opts.fileName,
        parents: [opts.folderId],
      }),
      signal: AbortSignal.timeout(DRIVE_FETCH_TIMEOUT_MS),
    });
    if (!resp.ok) {
      const text = await resp.text();
      throw Object.assign(new Error(text || `Resumable upload init failed (${resp.status})`), {
        status: resp.status,
        isAuthErr: resp.status === 401,
      });
    }
    const location = resp.headers.get('location');
    if (!location) throw new Error('Google Drive did not return a resumable upload URI.');
    return location;
  },

  async initResumableReplace(accessToken, opts) {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': opts.mimeType,
    };
    if (opts.origin) headers.Origin = opts.origin;
    const resp = await fetch(
      `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(opts.fileId)}?uploadType=resumable&fields=id,name,mimeType,size,parents`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ mimeType: opts.mimeType }),
        signal: AbortSignal.timeout(DRIVE_FETCH_TIMEOUT_MS),
      }
    );
    if (!resp.ok) {
      const text = await resp.text();
      throw Object.assign(new Error(text || `Resumable replace init failed (${resp.status})`), {
        status: resp.status,
        isAuthErr: resp.status === 401,
      });
    }
    const location = resp.headers.get('location');
    if (!location) throw new Error('Google Drive did not return a resumable upload URI.');
    return location;
  },

  async uploadBuffer(accessToken, opts) {
    const boundary = `duosync-${crypto.randomBytes(12).toString('hex')}`;
    const metadata = JSON.stringify({
      name: opts.fileName,
      parents: [opts.folderId],
    });
    const part1 = Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: ${opts.mimeType}\r\n\r\n`,
      'utf8'
    );
    const tail = Buffer.from(`\r\n--${boundary}--`, 'utf8');
    const multipartBody = Buffer.concat([part1, opts.body, tail]);
    const resp = await fetch(
      `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,mimeType,size,parents`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body: multipartBody,
        signal: AbortSignal.timeout(30_000),
      }
    );
    if (!resp.ok) {
      const text = await resp.text();
      throw Object.assign(new Error(text || `Drive multipart upload failed (${resp.status})`), {
        status: resp.status,
        isAuthErr: resp.status === 401,
      });
    }
    const json = (await resp.json()) as { id?: string; size?: string | number; mimeType?: string };
    if (!json.id) throw new Error('Google Drive upload did not return a file ID.');
    return {
      id: String(json.id),
      size: Number(json.size || opts.body.length),
      mimeType: String(json.mimeType || opts.mimeType),
    };
  },

  async getFileMeta(accessToken, fileId) {
    try {
      const f = await fetchJson(
        `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size,md5Checksum,parents,trashed`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );
      return {
        id: String(f.id),
        name: String(f.name || ''),
        mimeType: String(f.mimeType || 'image/jpeg'),
        size: Number(f.size || 0),
        ...(f.md5Checksum ? { md5Checksum: String(f.md5Checksum) } : {}),
        parents: Array.isArray(f.parents) ? f.parents.map(String) : [],
        trashed: Boolean(f.trashed),
      };
    } catch (err: any) {
      if (err?.status === 404) return null;
      throw err;
    }
  },

  async streamFileMedia(accessToken, fileId, rangeHeader) {
    const headers: Record<string, string> = { Authorization: `Bearer ${accessToken}` };
    if (rangeHeader) headers.Range = rangeHeader;
    const resp = await fetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`, {
      headers,
      signal: AbortSignal.timeout(25_000),
    });
    if (!resp.ok && resp.status !== 206) {
      throw Object.assign(new Error(`Google Drive download failed (${resp.status})`), {
        status: resp.status,
        isAuthErr: resp.status === 401,
      });
    }
    const len = Number(resp.headers.get('content-length') || 0);
    if (len > 50 * 1024 * 1024) {
      throw new HttpError(413, 'Media file is too large to stream inline.', 'media_too_large');
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length > 50 * 1024 * 1024) {
      throw new HttpError(413, 'Media file is too large to stream inline.', 'media_too_large');
    }
    return {
      status: resp.status,
      contentType: resp.headers.get('content-type') || 'application/octet-stream',
      contentLength: resp.headers.get('content-length') || undefined,
      contentRange: resp.headers.get('content-range') || undefined,
      body: buf,
    };
  },
};

export function driveDriver(): DriveStorageDriver {
  return testDriveDriver ?? realDriveDriver;
}

export async function getWorkspaceDriveSession(
  workspaceId: string,
  q: Sql = sql
): Promise<{
  accessToken: string;
  googleEmail: string;
  rootFolderId: string;
  ideasFolderId: string | null;
  questionsFolderId: string | null;
  yearFolderIds: Record<string, string>;
  structuredFolderIds: Record<string, string>;
} | null> {
  const [row] = await q`
    SELECT google_email, encrypted_refresh_token, root_folder_id, ideas_folder_id, questions_folder_id, year_folder_ids, structured_folder_ids, status
    FROM workspace_google_drive
    WHERE workspace_id = ${workspaceId}`;
  if (!row || row.status === 'disconnected') return null;
  if (row.status === 'needs_reauth') {
    throw new HttpError(409, 'Google Drive needs to be reconnected in Settings.', 'drive_reauth_required');
  }

  const tokenHash = refreshTokenFingerprint(row.encrypted_refresh_token as string);
  const cached = accessTokenCache.get(workspaceId);
  if (cached && cached.tokenHash === tokenHash && cached.expiresAt > Date.now() + 60_000) {
    return {
      accessToken: cached.token,
      googleEmail: (row.google_email as string) || '',
      rootFolderId: row.root_folder_id as string,
      ideasFolderId: (row.ideas_folder_id as string | null) ?? null,
      questionsFolderId: (row.questions_folder_id as string | null) ?? null,
      yearFolderIds: (row.year_folder_ids as Record<string, string>) || {},
      structuredFolderIds: (row.structured_folder_ids as Record<string, string>) || {},
    };
  }

  let refreshToken: string;
  try {
    refreshToken = decryptRefreshToken(row.encrypted_refresh_token as string);
  } catch (err) {
    await sql`
      UPDATE workspace_google_drive
      SET status = 'needs_reauth', last_error = 'Saved authorization could not be decrypted.', updated_at = now()
      WHERE workspace_id = ${workspaceId}`;
    throw err;
  }

  try {
    const refreshed = await withWorkspaceDriveLock(`refresh:${workspaceId}`, async () => {
      const again = accessTokenCache.get(workspaceId);
      if (again && again.tokenHash === tokenHash && again.expiresAt > Date.now() + 60_000) {
        return { accessToken: again.token, expiresIn: Math.ceil((again.expiresAt - Date.now()) / 1000) };
      }
      const next = await driveDriver().refreshAccessToken(refreshToken);
      accessTokenCache.set(workspaceId, {
        token: next.accessToken,
        expiresAt: Date.now() + next.expiresIn * 1000,
        tokenHash,
      });
      return next;
    });
    return {
      accessToken: refreshed.accessToken,
      googleEmail: (row.google_email as string) || '',
      rootFolderId: row.root_folder_id as string,
      ideasFolderId: (row.ideas_folder_id as string | null) ?? null,
      questionsFolderId: (row.questions_folder_id as string | null) ?? null,
      yearFolderIds: (row.year_folder_ids as Record<string, string>) || {},
      structuredFolderIds: (row.structured_folder_ids as Record<string, string>) || {},
    };
  } catch (err: any) {
    if (err?.isAuthErr) {
      accessTokenCache.delete(workspaceId);
      await sql`
        UPDATE workspace_google_drive
        SET status = 'needs_reauth', last_error = ${String(err.message || 'Authorization revoked')}, updated_at = now()
        WHERE workspace_id = ${workspaceId}`;
      throw new HttpError(409, 'Google Drive access expired or was revoked. Reconnect in Settings.', 'drive_reauth_required');
    }
    throw err;
  }
}

const workspaceDriveLocks = new Map<string, Promise<unknown>>();

/**
 * Serializes per-key async Drive operations in-process so parallel photo uploads or sync jobs
 * never race on creating duplicate Drive folders or re-uploading identical files.
 */
export function withWorkspaceDriveLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = workspaceDriveLocks.get(key) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(() => fn());
  const marker = next.catch(() => undefined).finally(() => {
    if (workspaceDriveLocks.get(key) === marker) workspaceDriveLocks.delete(key);
  });
  workspaceDriveLocks.set(key, marker);
  return next;
}

export async function ensureYearFolder(
  workspaceId: string,
  year: string,
  q: Sql = sql
): Promise<{ accessToken: string; yearFolderId: string; rootFolderId: string }> {
  return withWorkspaceDriveLock(`year:${workspaceId}:${year}`, async () => {
    const session = await getWorkspaceDriveSession(workspaceId, q);
    if (!session) {
      throw new HttpError(409, 'Connect your shared Google Drive in Settings first.', 'drive_not_connected');
    }
    if (session.yearFolderIds[year]) {
      return { accessToken: session.accessToken, yearFolderId: session.yearFolderIds[year], rootFolderId: session.rootFolderId };
    }
    const yearFolderId = await driveDriver().ensureFolder(session.accessToken, year, session.rootFolderId);
    await q`
      UPDATE workspace_google_drive
      SET year_folder_ids = coalesce(year_folder_ids, '{}'::jsonb) || jsonb_build_object(${year}::text, ${yearFolderId}::text),
          updated_at = now()
      WHERE workspace_id = ${workspaceId}`;
    return { accessToken: session.accessToken, yearFolderId, rootFolderId: session.rootFolderId };
  });
}

/** Runs a Drive operation and automatically refreshes/retries once if the cached access token returned 401. */
export async function withDriveSessionRetry<T>(
  workspaceId: string,
  fn: (accessToken: string) => Promise<T>,
  q: Sql = sql
): Promise<T> {
  const session = await getWorkspaceDriveSession(workspaceId, q);
  if (!session) {
    throw new HttpError(409, 'Connect your shared Google Drive in Settings first.', 'drive_not_connected');
  }
  try {
    return await fn(session.accessToken);
  } catch (err: any) {
    if (!err?.isAuthErr) throw err;
    accessTokenCache.delete(workspaceId);
    const refreshed = await getWorkspaceDriveSession(workspaceId, q);
    if (!refreshed) throw err;
    return fn(refreshed.accessToken);
  }
}

export async function revokeDriveRefreshToken(encryptedToken: string): Promise<void> {
  try {
    const refreshToken = decryptRefreshToken(encryptedToken);
    await fetch('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: refreshToken }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    /* best-effort revocation */
  }
}

export async function ensureIdeasFolder(
  workspaceId: string,
  q: Sql = sql
): Promise<{ accessToken: string; ideasFolderId: string }> {
  return withWorkspaceDriveLock(`ideas:${workspaceId}`, async () => {
    const session = await getWorkspaceDriveSession(workspaceId, q);
    if (!session) {
      throw new HttpError(409, 'Connect your shared Google Drive in Settings first.', 'drive_not_connected');
    }
    if (session.ideasFolderId) {
      return { accessToken: session.accessToken, ideasFolderId: session.ideasFolderId };
    }
    const ideasFolderId = await driveDriver().ensureFolder(session.accessToken, '_Ideas', session.rootFolderId);
    await q`
      UPDATE workspace_google_drive
      SET ideas_folder_id = ${ideasFolderId}, updated_at = now()
      WHERE workspace_id = ${workspaceId}`;
    return { accessToken: session.accessToken, ideasFolderId };
  });
}

export async function ensureQuestionsRootFolder(
  workspaceId: string,
  q: Sql = sql
): Promise<{ accessToken: string; questionsFolderId: string; structuredFolderIds: Record<string, string> }> {
  return withWorkspaceDriveLock(`questions-root:${workspaceId}`, async () => {
    const session = await getWorkspaceDriveSession(workspaceId, q);
    if (!session) {
      throw new HttpError(409, 'Connect your shared Google Drive in Settings first.', 'drive_not_connected');
    }
    if (session.questionsFolderId) {
      return {
        accessToken: session.accessToken,
        questionsFolderId: session.questionsFolderId,
        structuredFolderIds: session.structuredFolderIds,
      };
    }
    const questionsFolderId = await driveDriver().ensureFolder(session.accessToken, 'Questions', session.rootFolderId);
    await q`
      UPDATE workspace_google_drive
      SET questions_folder_id = ${questionsFolderId}, updated_at = now()
      WHERE workspace_id = ${workspaceId}`;
    return { accessToken: session.accessToken, questionsFolderId, structuredFolderIds: session.structuredFolderIds };
  });
}

export async function ensureQuestionsBranchFolder(
  workspaceId: string,
  branch: 'Daily' | 'Explore' | 'Question-Sessions',
  q: Sql = sql
): Promise<{ accessToken: string; folderId: string }> {
  return withWorkspaceDriveLock(`questions-branch:${workspaceId}:${branch}`, async () => {
    const cacheKey = `questions:${branch.toLowerCase()}`;
    const { accessToken, questionsFolderId, structuredFolderIds } = await ensureQuestionsRootFolder(workspaceId, q);
    if (structuredFolderIds[cacheKey]) {
      return { accessToken, folderId: structuredFolderIds[cacheKey] };
    }
    const folderId = await driveDriver().ensureFolder(accessToken, branch, questionsFolderId);
    await q`
      UPDATE workspace_google_drive
      SET structured_folder_ids = coalesce(structured_folder_ids, '{}'::jsonb) || jsonb_build_object(${cacheKey}::text, ${folderId}::text),
          updated_at = now()
      WHERE workspace_id = ${workspaceId}`;
    return { accessToken, folderId };
  });
}

export async function ensureStructuredFolderPath(
  workspaceId: string,
  segments: string[],
  cacheKey: string,
  q: Sql = sql
): Promise<{ accessToken: string; folderId: string }> {
  return withWorkspaceDriveLock(`struct:${workspaceId}`, async () => {
    const session = await getWorkspaceDriveSession(workspaceId, q);
    if (!session) {
      throw new HttpError(409, 'Connect your shared Google Drive in Settings first.', 'drive_not_connected');
    }
    const existing = session.structuredFolderIds[cacheKey];
    if (existing) {
      return { accessToken: session.accessToken, folderId: existing };
    }
    let parentId: string | null = null;
    const drv = driveDriver();
    const patch: Record<string, string> = {};
    for (let i = 0; i < segments.length; i++) {
      const partialKey =
        i === segments.length - 1
          ? cacheKey
          : `struct:${segments.slice(0, i + 1).map((s) => s.toLowerCase()).join('/')}`;
      const known = session.structuredFolderIds[partialKey] || patch[partialKey];
      if (known) {
        parentId = known;
      } else {
        const nextId = await drv.ensureFolder(session.accessToken, segments[i], parentId);
        patch[partialKey] = nextId;
        parentId = nextId;
      }
    }
    const folderId = parentId!;
    patch[cacheKey] = folderId;
    await q`
      UPDATE workspace_google_drive
      SET structured_folder_ids = coalesce(structured_folder_ids, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb,
          updated_at = now()
      WHERE workspace_id = ${workspaceId}`;
    return { accessToken: session.accessToken, folderId };
  });
}

export function clearDriveTokenCache(workspaceId: string): void {
  accessTokenCache.delete(workspaceId);
}
