import { sql } from './db.js';
import { resolveWorkspaceMember } from './membership.js';
import { HttpError } from './security.js';
import { ensureNotificationArchiveColumn } from './notifications.js';
import { signMedia } from './media.js';
import { ymd } from './serialize.js';
import { splitHoodies } from '../shared/categories.js';

export interface PublicProfile {
  userId: string;
  displayName: string;
  gender: 'male' | 'female' | null;
  weightUnit: 'kg' | 'lbs';
  startWeight: number;
  targetWeight: number;
  stepsGoal: number;
  sleepGoalMinutes: number;
  waterGoalMl: number;
  avatarUrl: string | null;
}

function toProfile(row: Record<string, any>, urls?: Map<string, string>): PublicProfile {
  return {
    userId: row.user_id,
    displayName: row.display_name || '',
    gender: row.gender ?? null,
    weightUnit: row.weight_unit,
    startWeight: Number(row.start_weight),
    targetWeight: Number(row.target_weight),
    stepsGoal: Number(row.steps_goal),
    sleepGoalMinutes: Number(row.sleep_goal_minutes),
    waterGoalMl: Number(row.water_goal_ml),
    avatarUrl: (row.avatar_media_id && urls?.get(row.avatar_media_id)) || null,
  };
}

export function profileSelect(userId: string) {
  return sql`SELECT * FROM user_profiles WHERE user_id = ${userId}`;
}

/**
 * The authenticated user's identity bundle. Everything here is resolved from the session's user id:
 * "me" is the caller, "partner" is the other workspace member, regardless of who registered first.
 */
export async function buildMe(userId: string) {
  await ensureNotificationArchiveColumn();
  const [userRows, profileRows, membership, unread] = await Promise.all([
    sql`SELECT id, email, email_verified_at FROM users WHERE id = ${userId}`,
    profileSelect(userId),
    resolveWorkspaceMember(userId),
    sql`SELECT count(*)::int AS n FROM notifications WHERE recipient_id = ${userId} AND read_at IS NULL AND expires_at > now() AND deleted_at IS NULL AND archived_at IS NULL`,
  ]);
  const user = userRows[0];
  if (!user) throw new HttpError(401, 'Account no longer exists.', 'unauthenticated');
  const profile = profileRows[0];

  // Avatars are visible to the account and its current partner only (both rows are loaded through membership).
  let partnerRow: Record<string, any> | undefined;
  let workspace: Record<string, any> | null = null;
  let partner: (PublicProfile & { present: true }) | null = null;
  if (membership) {
    const [wsRows, partnerRows] = await Promise.all([
      sql`
        SELECT id, couple_name, anniversary_date, skincare_categories, haircare_categories, bodycare_categories, wardrobe_categories, wardrobe_colors
        FROM workspaces WHERE id = ${membership.workspaceId}`,
      membership.partnerId ? profileSelect(membership.partnerId) : Promise.resolve([]),
    ]);
    const ws = wsRows[0];
    if (ws) {
      workspace = {
        id: ws.id,
        role: membership.role,
        coupleName: (ws.couple_name as string) || '',
        anniversaryDate: ymd(ws.anniversary_date) ?? null,
        skincareCategories: ws.skincare_categories,
        haircareCategories: ws.haircare_categories,
        bodycareCategories: ws.bodycare_categories,
        wardrobeCategories: splitHoodies(ws.wardrobe_categories),
        wardrobeColors: Array.isArray(ws.wardrobe_colors) ? ws.wardrobe_colors : [],
      };
    }
    partnerRow = partnerRows[0];
  }

  const urls = await signMedia([profile?.avatar_media_id, partnerRow?.avatar_media_id]);
  if (partnerRow) partner = { ...toProfile(partnerRow, urls), present: true };

  return {
    user: { id: user.id as string, email: user.email as string, emailVerified: Boolean(user.email_verified_at) },
    profile: profile ? toProfile(profile, urls) : null,
    onboardingStep: (profile?.onboarding_step ?? 'profile') as 'profile' | 'workspace' | 'done',
    // Missing gender means the profile must be completed — it is never guessed.
    needsGender: !profile?.gender,
    workspace,
    partner,
    unreadNotifications: Number(unread[0]?.n ?? 0),
  };
}

export type Me = Awaited<ReturnType<typeof buildMe>>;
