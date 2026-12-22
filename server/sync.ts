import { Router } from 'express';
import { sql } from './db.js';
import { AuthenticatedRequest, auth, requireAuth } from './authn.js';
import { buildMe } from './me.js';
import { resolveWorkspaceMember } from './membership.js';
import { handler } from './security.js';
import { defaultCareRoutineSchedule, toCareRoutineSchedule, toHealthLog, toOutfit, toProduct, toUnit, toWardrobeItem, ymd } from './serialize.js';
import { signMedia } from './media.js';
import { createDueOutfitReminders, pushOutfitReminders } from './outfitReminders.js';
import { loadCycleBundle } from './cycle.js';

export const syncRouter = Router();
syncRouter.use(requireAuth);

const EXPIRY_SCAN_TTL_MS = 5 * 60 * 1000;
const lastExpiryScan = new Map<string, number>();

export function invalidateExpiryScan(userId: string): void {
  lastExpiryScan.delete(userId);
}

async function ensureExpiryNotifications(userId: string): Promise<void> {
  const now = Date.now();
  const prev = lastExpiryScan.get(userId) ?? 0;
  if (now - prev < EXPIRY_SCAN_TTL_MS) return;
  if (lastExpiryScan.size > 500) {
    for (const [k, ts] of lastExpiryScan) {
      if (now - ts >= EXPIRY_SCAN_TTL_MS) lastExpiryScan.delete(k);
    }
  }
  lastExpiryScan.set(userId, now);
  try {
    await sql`
      INSERT INTO notifications (recipient_id, type, payload, dedupe_key)
      SELECT p.owner_user_id, 'product_expiring',
             jsonb_build_object('productId', p.id, 'productName', p.name, 'brand', p.brand, 'unitId', u.id,
                                'expiryOn', u.expiry_on::text, 'expired', u.expiry_on < current_date),
             (CASE WHEN u.expiry_on < current_date THEN 'expired:' ELSE 'expiring:' END) || u.id::text
      FROM care_product_units u JOIN care_products p ON p.id = u.product_id
      WHERE p.owner_user_id = ${userId} AND p.archived_at IS NULL AND u.status IN ('sealed', 'in_use')
        AND u.expiry_on IS NOT NULL AND u.expiry_on <= current_date + 30
      ON CONFLICT (recipient_id, dedupe_key) DO NOTHING`;
  } catch {
    lastExpiryScan.delete(userId);
  }
}

async function currentVersion(userId: string, partnerId: string | null, workspaceId: string | null): Promise<number> {
  const rows = await sql`
    SELECT greatest(
      (SELECT data_version FROM users WHERE id = ${userId}),
      coalesce((SELECT data_version FROM users WHERE id = ${partnerId}::uuid), 0),
      coalesce((SELECT data_version FROM workspaces WHERE id = ${workspaceId}::uuid), 0)
    ) AS v`;
  return Number(rows[0].v);
}

// Cheap heartbeat. The version is derived from the caller's own membership, never from a client-supplied workspace.
syncRouter.get(
  '/poll',
  handler(async (req, res) => {
    const { userId } = auth(req as AuthenticatedRequest);
    // My own due reminders appear while the app is open, without waiting for the scheduled job.
    const [due] = await sql`SELECT 1 FROM outfit_suggestion_responses
      WHERE responder_id = ${userId} AND remind_at <= now() AND reminded_at IS NULL AND cancelled_at IS NULL LIMIT 1`;
    if (due) await pushOutfitReminders(await createDueOutfitReminders(userId));
    const m = await resolveWorkspaceMember(userId);
    res.json({ version: await currentVersion(userId, m?.partnerId ?? null, m?.workspaceId ?? null) });
  })
);

syncRouter.get(
  '/all',
  handler(async (req, res) => {
    const { userId } = auth(req as AuthenticatedRequest);
    const m = await resolveWorkspaceMember(userId);
    const partnerId = m?.partnerId ?? null;
    const workspaceId = m?.workspaceId ?? null;

    const ids = partnerId ? [userId, partnerId] : [userId];
    // Run version check, expiry reminder scan (throttled), and all primary reads in one parallel wave.
    const [version, , me, healthRows, productRows, completionRows, careScheduleRows, wardrobeRows, outfitRows] = await Promise.all([
      currentVersion(userId, partnerId, workspaceId),
      ensureExpiryNotifications(userId),
      buildMe(userId),
      sql`SELECT * FROM user_health_logs WHERE user_id = ANY(${ids}::uuid[]) AND date >= current_date - 400 ORDER BY date DESC`,
      sql`SELECT * FROM care_products
          WHERE owner_user_id = ANY(${ids}::uuid[]) OR (shared AND workspace_id = ${workspaceId}::uuid)
          ORDER BY sort_order ASC, created_at DESC`,
      sql`SELECT user_id, product_id, date, slot FROM routine_completions
          WHERE user_id = ANY(${ids}::uuid[]) AND date >= current_date - 120`,
      sql`SELECT * FROM care_routine_schedules WHERE user_id = ANY(${ids}::uuid[])`,
      sql`SELECT * FROM wardrobe_items
          WHERE owner_user_id = ANY(${ids}::uuid[]) OR (shared AND workspace_id = ${workspaceId}::uuid)
          ORDER BY sort_order ASC, created_at DESC`,
      sql`SELECT * FROM outfits
          WHERE NOT is_temporary
            AND (owner_user_id = ANY(${ids}::uuid[]) OR (shared AND workspace_id = ${workspaceId}::uuid))
          ORDER BY sort_order ASC, created_at DESC`,
    ]);

    const productIds = productRows.map((p) => p.id);
    const unitRows = productIds.length
      ? await sql`SELECT * FROM care_product_units WHERE product_id = ANY(${productIds}::uuid[])
                  ORDER BY created_at, id`
      : [];
    const unitsByProduct = new Map<string, ReturnType<typeof toUnit>[]>();
    for (const u of unitRows) {
      const list = unitsByProduct.get(u.product_id) ?? [];
      list.push(toUnit(u));
      unitsByProduct.set(u.product_id, list);
    }

    // Rows above are already scoped to what this account may read; sign their images for a short time.
    const [urls, cycleSelf, cyclePartner] = await Promise.all([
      signMedia([
        ...productRows.map((p) => p.image_media_id),
        ...wardrobeRows.flatMap((w) => [
          w.image_media_id,
          ...((w.image_media_ids as string[] | undefined) ?? []),
        ]),
        ...outfitRows.map((o) => o.cover_media_id),
      ]),
      me.profile?.gender === 'female' ? loadCycleBundle(sql, userId) : Promise.resolve(null),
      partnerId && me.partner?.gender === 'female'
        ? loadCycleBundle(sql, partnerId, { isPartnerView: true, viewerUserId: userId })
        : Promise.resolve(null),
    ]);

    const selfCareBySlot = new Map(
      careScheduleRows.filter((r) => r.user_id === userId).map((r) => [r.slot as string, toCareRoutineSchedule(r)])
    );
    const partnerCareBySlot = new Map(
      careScheduleRows
        .filter((r) => partnerId && r.user_id === partnerId)
        .map((r) => [r.slot as string, toCareRoutineSchedule(r)])
    );

    res.json({
      version,
      me,
      healthLogs: healthRows.map((r) => toHealthLog(r, userId)),
      careProducts: productRows.map((p) => toProduct(p, userId, unitsByProduct.get(p.id) ?? [], urls)),
      routineCompletions: completionRows.map((r) => ({
        userId: r.user_id as string,
        profileSlot: r.user_id === userId ? 'self' : 'partner',
        productId: r.product_id as string,
        date: ymd(r.date) as string,
        slot: (r.slot === 'night' ? 'night' : 'day') as 'day' | 'night',
      })),
      careRoutineSchedules: {
        self: [
          selfCareBySlot.get('day') ?? defaultCareRoutineSchedule('day'),
          selfCareBySlot.get('night') ?? defaultCareRoutineSchedule('night'),
        ],
        partner: partnerId
          ? [
              partnerCareBySlot.get('day') ?? defaultCareRoutineSchedule('day'),
              partnerCareBySlot.get('night') ?? defaultCareRoutineSchedule('night'),
            ]
          : [],
      },
      wardrobeItems: wardrobeRows.map((r) => toWardrobeItem(r, userId, urls)),
      outfits: outfitRows.map((r) => toOutfit(r, userId, urls)),
      cycleData: {
        self: cycleSelf,
        partner: cyclePartner,
      },
    });
  })
);
