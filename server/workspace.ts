import { Router } from 'express';
import { z } from 'zod';
import { INVITE_TTL_SECONDS } from './config.js';
import { sql, tx } from './db.js';
import { AuthenticatedRequest, auth, requireAuth } from './authn.js';
import { buildMe } from './me.js';
import { dedupeCategories } from '../shared/careProduct.js';
import { clearDriveTokenCache, revokeDriveRefreshToken } from './googleDrive.js';
import { bumpUser, bumpWorkspace, detachMember, requireMembership, resolveWorkspaceMember } from './membership.js';
import {
  HttpError,
  clientIp,
  generateInviteCode,
  handler,
  hashInviteCode,
  parse,
  rateLimit,
  zDate,
} from './security.js';

export const workspaceRouter = Router();
workspaceRouter.use(requireAuth);

const num = (max: number) => z.coerce.number().finite().min(0).max(max);

// PROFILE (gender, display name, goals) — always the caller's own row ───────────
const profileSchema = z.object({
  displayName: z.string().trim().min(1).max(50),
  gender: z.enum(['male', 'female']),
  weightUnit: z.enum(['kg', 'lbs']).default('kg'),
  startWeight: num(1000).default(0),
  targetWeight: num(1000).default(0),
  stepsGoal: z.coerce.number().int().min(0).max(200000).default(8500),
  sleepGoalMinutes: z.coerce.number().int().min(0).max(1440).default(480),
  waterGoalMl: z.coerce.number().int().min(0).max(20000).default(2500),
});

workspaceRouter.put(
  '/profile',
  handler(async (req, res) => {
    const { userId } = auth(req as AuthenticatedRequest);
    const p = parse(profileSchema, req.body);
    await tx(async (q) => {
      await q`
        INSERT INTO user_profiles (user_id, display_name, gender, weight_unit, start_weight, target_weight,
          steps_goal, sleep_goal_minutes, water_goal_ml, onboarding_step)
        VALUES (${userId}, ${p.displayName}, ${p.gender}, ${p.weightUnit}, ${p.startWeight}, ${p.targetWeight},
          ${p.stepsGoal}, ${p.sleepGoalMinutes}, ${p.waterGoalMl}, 'workspace')
        ON CONFLICT (user_id) DO UPDATE SET
          display_name = EXCLUDED.display_name, gender = EXCLUDED.gender, weight_unit = EXCLUDED.weight_unit,
          start_weight = EXCLUDED.start_weight, target_weight = EXCLUDED.target_weight,
          steps_goal = EXCLUDED.steps_goal, sleep_goal_minutes = EXCLUDED.sleep_goal_minutes,
          water_goal_ml = EXCLUDED.water_goal_ml, updated_at = now(),
          onboarding_step = CASE WHEN user_profiles.onboarding_step = 'done' THEN 'done' ELSE 'workspace' END`;
      await bumpUser(q, userId);
      const m = await resolveWorkspaceMember(userId, null, q);
      if (m?.partnerId) await bumpUser(q, m.partnerId);
    });
    res.json({ me: await buildMe(userId) });
  })
);

// Goals only (does not touch gender) — used from the dashboard goal editor.
workspaceRouter.patch(
  '/profile/goals',
  handler(async (req, res) => {
    const { userId } = auth(req as AuthenticatedRequest);
    const g = parse(
      z.object({
        displayName: z.string().trim().min(1).max(50).optional(),
        weightUnit: z.enum(['kg', 'lbs']).optional(),
        startWeight: num(1000).optional(),
        targetWeight: num(1000).optional(),
        stepsGoal: z.coerce.number().int().min(0).max(200000).optional(),
        sleepGoalMinutes: z.coerce.number().int().min(0).max(1440).optional(),
        waterGoalMl: z.coerce.number().int().min(0).max(20000).optional(),
      }),
      req.body
    );
    await tx(async (q) => {
      await q`
        UPDATE user_profiles SET
          display_name = coalesce(${g.displayName ?? null}, display_name),
          weight_unit = coalesce(${g.weightUnit ?? null}, weight_unit),
          start_weight = coalesce(${g.startWeight ?? null}, start_weight),
          target_weight = coalesce(${g.targetWeight ?? null}, target_weight),
          steps_goal = coalesce(${g.stepsGoal ?? null}, steps_goal),
          sleep_goal_minutes = coalesce(${g.sleepGoalMinutes ?? null}, sleep_goal_minutes),
          water_goal_ml = coalesce(${g.waterGoalMl ?? null}, water_goal_ml),
          updated_at = now()
        WHERE user_id = ${userId}`;
      await bumpUser(q, userId);
      const m = await resolveWorkspaceMember(userId, null, q);
      if (m?.partnerId) await bumpUser(q, m.partnerId);
    });
    res.json({ me: await buildMe(userId) });
  })
);

// WORKSPACE CREATE / SETTINGS ────────────────────────────────────────────────
workspaceRouter.post(
  '/create',
  handler(async (req, res) => {
    const { userId } = auth(req as AuthenticatedRequest);
    const [profile] = await sql`SELECT gender FROM user_profiles WHERE user_id = ${userId}`;
    if (!profile?.gender) throw new HttpError(409, 'Complete your profile (including gender) first.', 'profile_incomplete');
    await tx(async (q) => {
      if (await resolveWorkspaceMember(userId, null, q)) {
        throw new HttpError(409, 'You already belong to a workspace.', 'already_member');
      }
      const [ws] = await q`INSERT INTO workspaces (created_by) VALUES (${userId}) RETURNING id`;
      await q`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (${ws.id}, ${userId}, 'owner')`;
      await bumpUser(q, userId);
    });
    res.status(201).json({ me: await buildMe(userId) });
  })
);

const wardrobeColorSchema = z.object({
  name: z.string().trim().min(1).max(40),
  hex: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/).transform((h) => h.toUpperCase()),
});

function dedupeWardrobeColors(list: Array<{ name: string; hex: string }>) {
  const byKey = new Map<string, { name: string; hex: string }>();
  for (const item of list) {
    const key = item.name.trim().toLowerCase();
    if (!key) continue;
    byKey.set(key, { name: item.name.trim(), hex: item.hex.toUpperCase() });
  }
  return [...byKey.values()];
}

const categoryList = (max: number) => z.array(z.string().trim().min(1).max(40)).max(max).transform(dedupeCategories);
const categoriesSchema = z.object({
  coupleName: z.string().trim().max(50).optional(),
  anniversaryDate: zDate.nullable().optional(),
  skincareCategories: categoryList(50).optional(),
  haircareCategories: categoryList(50).optional(),
  bodycareCategories: categoryList(50).optional(),
  wardrobeCategories: categoryList(60).optional(),
  wardrobeColors: z.array(wardrobeColorSchema).max(60).transform(dedupeWardrobeColors).optional(),
});

workspaceRouter.patch(
  '/settings',
  handler(async (req, res) => {
    const { userId } = auth(req as AuthenticatedRequest);
    const m = await requireMembership(userId);
    const c = parse(categoriesSchema, req.body);
    const setAnniversary = c.anniversaryDate !== undefined;
    await tx(async (q) => {
      await q`
        UPDATE workspaces SET
          couple_name = coalesce(${c.coupleName ?? null}, couple_name),
          anniversary_date = CASE WHEN ${setAnniversary} THEN ${c.anniversaryDate ?? null}::date ELSE anniversary_date END,
          skincare_categories = coalesce(${c.skincareCategories ?? null}, skincare_categories),
          haircare_categories = coalesce(${c.haircareCategories ?? null}, haircare_categories),
          bodycare_categories = coalesce(${c.bodycareCategories ?? null}, bodycare_categories),
          wardrobe_categories = coalesce(${c.wardrobeCategories ?? null}, wardrobe_categories),
          wardrobe_colors = coalesce(${c.wardrobeColors ? JSON.stringify(c.wardrobeColors) : null}::jsonb, wardrobe_colors)
        WHERE id = ${m.workspaceId}`;
      await bumpWorkspace(q, m.workspaceId);
    });
    res.json({ me: await buildMe(userId) });
  })
);

workspaceRouter.post(
  '/onboarding/complete',
  handler(async (req, res) => {
    const { userId } = auth(req as AuthenticatedRequest);
    const [profile] = await sql`SELECT gender FROM user_profiles WHERE user_id = ${userId}`;
    if (!profile?.gender) throw new HttpError(409, 'Complete your profile (including gender) first.', 'profile_incomplete');
    await requireMembership(userId);
    await sql`UPDATE user_profiles SET onboarding_step = 'done', updated_at = now() WHERE user_id = ${userId}`;
    await sql`UPDATE users SET data_version = nextval('sync_version_seq') WHERE id = ${userId}`;
    res.json({ me: await buildMe(userId) });
  })
);

// INVITATIONS ────────────────────────────────────────────────────────────────
workspaceRouter.post(
  '/invitations',
  handler(async (req, res) => {
    const { userId } = auth(req as AuthenticatedRequest);
    await rateLimit(`invite:create:${userId}`, 10, 3600);
    const m = await requireMembership(userId);
    if (m.partnerId) throw new HttpError(409, 'Your workspace already has two members.', 'workspace_full');

    const code = generateInviteCode();
    const expires = await tx(async (q) => {
      await q`UPDATE workspace_invitations SET revoked_at = now()
              WHERE workspace_id = ${m.workspaceId} AND used_at IS NULL AND revoked_at IS NULL`;
      const [row] = await q`
        INSERT INTO workspace_invitations (workspace_id, inviter_id, code_hash, expires_at)
        VALUES (${m.workspaceId}, ${userId}, ${hashInviteCode(code)}, now() + make_interval(secs => ${INVITE_TTL_SECONDS}))
        RETURNING expires_at`;
      return row.expires_at;
    });
    // The plaintext code is returned exactly once; only its hash is stored.
    res.status(201).json({ code, expiresAt: expires });
  })
);

async function lookupInvitation(q: typeof sql, code: string) {
  const rows = await q`
    SELECT i.id, i.workspace_id, i.inviter_id, p.display_name, u.email,
           (SELECT count(*) FROM workspace_members wm WHERE wm.workspace_id = i.workspace_id)::int AS member_count,
           EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = i.workspace_id AND wm.user_id = i.inviter_id) AS inviter_still_member
    FROM workspace_invitations i
    JOIN users u ON u.id = i.inviter_id
    LEFT JOIN user_profiles p ON p.user_id = i.inviter_id
    WHERE i.code_hash = ${hashInviteCode(code)}
      AND i.used_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()`;
  return rows[0] ?? null;
}

function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  return `${local.slice(0, 1)}${'•'.repeat(Math.max(2, Math.min(5, local.length - 1)))}@${domain}`;
}

const codeSchema = z.object({ code: z.string().trim().min(6).max(20) });
const INVALID_INVITE = () => new HttpError(404, 'This invitation is invalid or has expired.', 'invite_invalid');

workspaceRouter.post(
  '/invitations/preview',
  handler(async (req, res) => {
    const { userId } = auth(req as AuthenticatedRequest);
    const { code } = parse(codeSchema, req.body);
    await rateLimit(`invite:try:user:${userId}`, 10, 900);
    await rateLimit(`invite:try:ip:${clientIp(req)}`, 30, 900);
    const inv = await lookupInvitation(sql, code);
    if (!inv || !inv.inviter_still_member) throw INVALID_INVITE();
    if (inv.inviter_id === userId) throw new HttpError(400, 'You cannot accept your own invitation.', 'self_pairing');
    res.json({ inviter: { displayName: inv.display_name || 'Your partner', email: maskEmail(inv.email) } });
  })
);

workspaceRouter.post(
  '/join',
  handler(async (req, res) => {
    const { userId } = auth(req as AuthenticatedRequest);
    const { code } = parse(codeSchema, req.body);
    await rateLimit(`invite:try:user:${userId}`, 10, 900);
    await rateLimit(`invite:try:ip:${clientIp(req)}`, 30, 900);

    const [profile] = await sql`SELECT gender, display_name FROM user_profiles WHERE user_id = ${userId}`;
    if (!profile?.gender) throw new HttpError(409, 'Complete your profile (including gender) first.', 'profile_incomplete');

    const detached = await tx(async (q) => {
      // Someone alone in their own space may join a partner's. The solo space is left inside this same transaction,
      // so if anything below fails they keep it.
      const solo = await resolveWorkspaceMember(userId, null, q);
      if (solo) {
        // The capacity trigger takes this lock too, so nobody can join the solo space while it is being left.
        await q`SELECT 1 FROM workspaces WHERE id = ${solo.workspaceId} FOR UPDATE`;
        if ((await resolveWorkspaceMember(userId, null, q))?.partnerId) {
          throw new HttpError(409, 'You already belong to a workspace.', 'already_member');
        }
      }
      // Claim the invitation atomically: exactly one concurrent joiner can flip used_at.
      const claimed = await q`
        UPDATE workspace_invitations SET used_at = now(), used_by = ${userId}
        WHERE code_hash = ${hashInviteCode(code)} AND used_at IS NULL AND revoked_at IS NULL AND expires_at > now()
        RETURNING workspace_id, inviter_id`;
      const inv = claimed[0];
      if (!inv) throw INVALID_INVITE();
      if (inv.inviter_id === userId) throw new HttpError(400, 'You cannot accept your own invitation.', 'self_pairing');
      const inviter = await q`SELECT 1 FROM workspace_members WHERE workspace_id = ${inv.workspace_id} AND user_id = ${inv.inviter_id}`;
      if (!inviter[0]) throw INVALID_INVITE();
      const det = solo ? await detachMember(q, userId, 'left') : null;
      try {
        await q`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (${inv.workspace_id}, ${userId}, 'member')`;
      } catch (err) {
        if (String((err as Error).message).includes('workspace_full')) {
          throw new HttpError(409, 'That workspace already has two members.', 'workspace_full');
        }
        throw err;
      }
      await q`UPDATE user_profiles SET onboarding_step = 'done', updated_at = now() WHERE user_id = ${userId}`;
      await q`INSERT INTO notifications (recipient_id, sender_id, type, payload, dedupe_key)
              VALUES (${inv.inviter_id}, ${userId}, 'partner_joined', ${JSON.stringify({ displayName: profile.display_name })}::jsonb,
                      ${`partner_joined:${userId}:${Date.now()}`})
              ON CONFLICT (recipient_id, dedupe_key) DO NOTHING`;
      await bumpUser(q, userId);
      await bumpUser(q, inv.inviter_id);
      await bumpWorkspace(q, inv.workspace_id);
      return det;
    });
    if (detached?.driveTokensToRevoke?.length) {
      clearDriveTokenCache(detached.workspaceId);
      await Promise.all(detached.driveTokensToRevoke.map((tok) => revokeDriveRefreshToken(tok)));
    }
    res.json({ me: await buildMe(userId) });
  })
);

// UNLINK — leaves the workspace; neither account is deleted ──────────────────
workspaceRouter.post(
  '/leave',
  handler(async (req, res) => {
    const { userId } = auth(req as AuthenticatedRequest);
    const { confirm } = parse(z.object({ confirm: z.literal(true) }), req.body);
    void confirm;
    const result = await tx(async (q) => {
      const detached = await detachMember(q, userId, 'left');
      if (!detached) throw new HttpError(409, 'You are not in a workspace.', 'not_a_member');
      await q`UPDATE user_profiles SET onboarding_step = 'workspace', updated_at = now() WHERE user_id = ${userId}`;
      await bumpUser(q, userId);
      return detached;
    });
    if (result.driveTokensToRevoke?.length) {
      clearDriveTokenCache(result.workspaceId);
      await Promise.all(result.driveTokensToRevoke.map((tok) => revokeDriveRefreshToken(tok)));
    }
    res.json({ me: await buildMe(userId) });
  })
);
