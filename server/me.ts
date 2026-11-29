import { sql } from './db.js';
import { resolveWorkspaceMember } from './membership.js';
import { HttpError } from './security.js';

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
}

function toProfile(row: Record<string, any>): PublicProfile {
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
  const [userRows, profileRows, membership, unread] = await Promise.all([
    sql`SELECT id, email, email_verified_at FROM users WHERE id = ${userId}`,
    profileSelect(userId),
    resolveWorkspaceMember(userId),
    sql`SELECT count(*)::int AS n FROM notifications WHERE recipient_id = ${userId} AND read_at IS NULL AND expires_at > now()`,
  ]);
  const user = userRows[0];
  if (!user) throw new HttpError(401, 'Account no longer exists.', 'unauthenticated');
  const profile = profileRows[0];

  let workspace: Record<string, any> | null = null;
  let partner: (PublicProfile & { present: true }) | null = null;
  if (membership) {
    const [ws] = await sql`
      SELECT id, currency, skincare_categories, haircare_categories, bodycare_categories, wardrobe_categories
      FROM workspaces WHERE id = ${membership.workspaceId}`;
    workspace = {
      id: ws.id,
      role: membership.role,
      currency: ws.currency,
      skincareCategories: ws.skincare_categories,
      haircareCategories: ws.haircare_categories,
      bodycareCategories: ws.bodycare_categories,
      wardrobeCategories: ws.wardrobe_categories,
    };
    if (membership.partnerId) {
      const [pp] = await profileSelect(membership.partnerId);
      if (pp) partner = { ...toProfile(pp), present: true };
    }
  }

  return {
    user: { id: user.id as string, email: user.email as string, emailVerified: Boolean(user.email_verified_at) },
    profile: profile ? toProfile(profile) : null,
    onboardingStep: (profile?.onboarding_step ?? 'profile') as 'profile' | 'workspace' | 'done',
    // Missing gender means the profile must be completed — it is never guessed.
    needsGender: !profile?.gender,
    workspace,
    partner,
    unreadNotifications: Number(unread[0]?.n ?? 0),
  };
}

export type Me = Awaited<ReturnType<typeof buildMe>>;
