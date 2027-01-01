import { Row, Sql, sql } from './db.js';
import { HttpError } from './security.js';

export interface Membership {
  workspaceId: string;
  role: 'owner' | 'member';
  partnerId: string | null;
}

/**
 * The single authority for "who is this user within a workspace".
 * Identity comes from workspace_members rows keyed by the authenticated user's id —
 * never from registration order, array position, names, or client-supplied ids.
 * When `workspaceId` is supplied (e.g. from a client request) it must match the membership.
 */
export async function resolveWorkspaceMember(
  authenticatedUserId: string,
  workspaceId?: string | null,
  q: Sql = sql
): Promise<Membership | null> {
  const rows = await q`
    SELECT m.workspace_id, m.role,
      (SELECT o.user_id FROM workspace_members o
        WHERE o.workspace_id = m.workspace_id AND o.user_id <> m.user_id LIMIT 1) AS partner_id
    FROM workspace_members m
    WHERE m.user_id = ${authenticatedUserId}
    LIMIT 1
  `;
  const row = rows[0];
  if (!row) return null;
  if (workspaceId && workspaceId !== row.workspace_id) return null;
  return { workspaceId: row.workspace_id, role: row.role, partnerId: row.partner_id ?? null };
}

export async function requireMembership(userId: string, workspaceId?: string | null, q: Sql = sql): Promise<Membership> {
  const m = await resolveWorkspaceMember(userId, workspaceId, q);
  if (!m) throw new HttpError(403, 'You are not a member of this workspace.', 'not_a_member');
  return m;
}

/** A user may read another user's personal dashboard only through a shared workspace membership. */
export function canReadOwner(viewerId: string, ownerId: string, membership: Membership | null): boolean {
  return viewerId === ownerId || (membership?.partnerId != null && membership.partnerId === ownerId);
}

export interface OwnedRow extends Row {
  owner_user_id: string;
  shared: boolean;
  workspace_id: string | null;
}

/** Write access: the owner, or either member of the workspace for rows explicitly marked shared. */
export function canWriteRow(viewerId: string, row: OwnedRow, membership: Membership | null): boolean {
  if (row.owner_user_id === viewerId) return true;
  return Boolean(row.shared && membership && row.workspace_id === membership.workspaceId);
}

export function canReadRow(viewerId: string, row: OwnedRow, membership: Membership | null): boolean {
  if (canWriteRow(viewerId, row, membership)) return true;
  return canReadOwner(viewerId, row.owner_user_id, membership);
}

export async function bumpUser(q: Sql, userId: string): Promise<void> {
  await q`UPDATE users SET data_version = nextval('sync_version_seq'), updated_at = now() WHERE id = ${userId}`;
}

export async function bumpWorkspace(q: Sql, workspaceId: string): Promise<void> {
  await q`UPDATE workspaces SET data_version = nextval('sync_version_seq'), updated_at = now() WHERE id = ${workspaceId}`;
}

/**
 * Removes a user from their workspace (unlink or account deletion). Never deletes either person's account
 * or the partner's personal data. Items that were explicitly shared revert to personal ownership.
 */
export async function detachMember(
  q: Sql,
  userId: string,
  reason: 'left' | 'account_deleted'
): Promise<{ workspaceId: string; partnerId: string | null; driveTokensToRevoke?: string[] } | null> {
  const [m] = await q`SELECT workspace_id FROM workspace_members WHERE user_id = ${userId}`;
  if (!m) return null;
  const workspaceId: string = m.workspace_id;
  const [other] = await q`SELECT user_id FROM workspace_members WHERE workspace_id = ${workspaceId} AND user_id <> ${userId}`;
  const partnerId: string | null = other?.user_id ?? null;

  // Unlinking dissolves all sharing; account deletion only returns the leaver's items (they go with the account).
  const scopeAll = reason === 'left' || !partnerId;
  const only = scopeAll ? null : userId; // null = every owner
  await q`UPDATE care_products SET shared = false, workspace_id = NULL
          WHERE workspace_id = ${workspaceId} AND (${only}::uuid IS NULL OR owner_user_id = ${only}::uuid)`;
  await q`UPDATE wardrobe_items SET shared = false, workspace_id = NULL
          WHERE workspace_id = ${workspaceId} AND (${only}::uuid IS NULL OR owner_user_id = ${only}::uuid)`;
  await q`UPDATE outfits SET shared = false, workspace_id = NULL
          WHERE workspace_id = ${workspaceId} AND (${only}::uuid IS NULL OR owner_user_id = ${only}::uuid)`;
  await q`UPDATE workspace_invitations SET revoked_at = now() WHERE workspace_id = ${workspaceId} AND used_at IS NULL AND revoked_at IS NULL`;
  await q`DELETE FROM workspace_members WHERE user_id = ${userId}`;

  const driveTokensToRevoke: string[] = [];
  if (partnerId) {
    await q`UPDATE workspaces SET created_by = ${partnerId}, data_version = nextval('sync_version_seq'), updated_at = now() WHERE id = ${workspaceId}`;
    await q`UPDATE workspace_members SET role = 'owner' WHERE workspace_id = ${workspaceId} AND user_id = ${partnerId}`;
    await q`INSERT INTO notifications (recipient_id, type, payload, dedupe_key)
            VALUES (${partnerId}, 'partner_left', ${JSON.stringify({ reason })}::jsonb, ${`partner_left:${userId}:${Date.now()}`})
            ON CONFLICT DO NOTHING`;
    await bumpUser(q, partnerId);
  } else {
    const [driveRow] = await q`
      SELECT encrypted_refresh_token, pending_migration
      FROM workspace_google_drive
      WHERE workspace_id = ${workspaceId}`;
    if (driveRow?.encrypted_refresh_token) {
      driveTokensToRevoke.push(driveRow.encrypted_refresh_token as string);
    }
    const pendingMig = driveRow?.pending_migration as { targetEncryptedRefreshToken?: string } | null | undefined;
    if (pendingMig?.targetEncryptedRefreshToken && pendingMig.targetEncryptedRefreshToken !== '[committed]') {
      driveTokensToRevoke.push(pendingMig.targetEncryptedRefreshToken);
    }
    await q`DELETE FROM workspaces WHERE id = ${workspaceId}`;
  }
  return { workspaceId, partnerId, ...(driveTokensToRevoke.length ? { driveTokensToRevoke } : {}) };
}
