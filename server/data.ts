import { Router } from 'express';
import { z } from 'zod';
import { Sql, sql, tx } from './db.js';
import { AuthenticatedRequest, auth, requireAuth } from './authn.js';
import {
  Membership,
  OwnedRow,
  bumpUser,
  canReadRow,
  canWriteRow,
  resolveWorkspaceMember,
} from './membership.js';
import { HttpError, handler, parse, zDate, zUuid } from './security.js';
import { defaultCareRoutineSchedule, toCareRoutineSchedule, toHealthLog, toOutfit, toProduct, toUnit, toWardrobeItem, ymd } from './serialize.js';
import { InventoryRuleError, applyAction, purchaseDateError, summarizeUnits, UnitAction, undoFinishError } from '../shared/inventory.js';
import { isAcceptableSize } from '../shared/careProduct.js';
import { assertOwnMedia, purgeMedia, signMedia } from './media.js';
import { syncMediaObjectToWorkspaceDrive } from './mediaDriveSync.js';
import { cycleRouter } from './cycle.js';
import { localClock } from './reminders.js';
import { sendPush, vapidConfig } from './pushDelivery.js';
import { invalidateExpiryScan } from './sync.js';
import { resolveCareDayPlan } from '../shared/careRoutines.js';

export const dataRouter = Router();
dataRouter.use(requireAuth);
dataRouter.use('/cycle', cycleRouter);

const todayUtc = () => new Date().toISOString().slice(0, 10);
const mediaRef = zUuid.nullable();
const text = (max: number) => z.string().trim().max(max);
const money = z.coerce.number().finite().min(0).max(10_000_000);
const FIELDS = ['orderedOn', 'deliveredOn', 'openedOn', 'expiryOn', 'finishedOn', 'discardedOn'] as const;

function me(req: unknown) {
  return auth(req as AuthenticatedRequest).userId;
}

/** Best-effort non-blocking mirror of Skincare/Fits photos into the workspace Google Drive folders. */
function triggerDriveMediaSync(
  ownerUserId: string,
  mediaIds: (string | null | undefined)[],
  mediaKind: 'skincare' | 'wardrobe' | 'outfit',
  careSegment?: string | null,
  itemLabel?: string
): void {
  const cleanIds = [...new Set(mediaIds.filter((id): id is string => typeof id === 'string' && id.length > 0))];
  if (cleanIds.length === 0) return;
  void (async () => {
    try {
      const m = await resolveWorkspaceMember(ownerUserId);
      if (!m?.workspaceId) return;
      for (const mid of cleanIds) {
        await syncMediaObjectToWorkspaceDrive(m.workspaceId, mid, {
          mediaKind,
          ownerUserId,
          careSegment,
          itemLabel,
        });
      }
    } catch {
      // Non-blocking background sync; Neon S3 remains primary cache/storage.
    }
  })();
}

/** Shared-flag rules: only workspace members can share, and only their own rows. */
function sharedWorkspace(shared: boolean | undefined, membership: Membership | null): string | null | undefined {
  if (shared === undefined) return undefined;
  if (!shared) return null;
  if (!membership) throw new HttpError(409, 'Join or create a workspace before sharing items.', 'no_workspace');
  return membership.workspaceId;
}

function forbidOrHide(canRead: boolean): never {
  if (canRead) throw new HttpError(403, "This belongs to your partner. You can view it, but only they can change it.", 'read_only');
  throw new HttpError(404, 'Not found.', 'not_found');
}

// ── Health ─────────────────────────────────────────────────────────────────
// No user id is accepted anywhere: the log is always written to the authenticated account.
const healthSchema = z.object({
  date: zDate,
  weight: z.coerce.number().min(0).max(1000).optional(),
  steps: z.coerce.number().int().min(0).max(500000).optional(),
  sleepMinutes: z.coerce.number().int().min(0).max(1440).optional(),
  waterMl: z.coerce.number().int().min(0).max(30000).optional(),
  note: text(500).optional(),
});

dataRouter.put(
  '/health-log',
  handler(async (req, res) => {
    const userId = me(req);
    const b = parse(healthSchema, req.body);
    const rows = await tx(async (q) => {
      const r = await q`
        INSERT INTO user_health_logs (user_id, date, weight, steps, sleep_minutes, water_ml, note)
        VALUES (${userId}, ${b.date}, ${b.weight ?? 0}, ${b.steps ?? 0}, ${b.sleepMinutes ?? 0}, ${b.waterMl ?? 0}, ${b.note ?? ''})
        ON CONFLICT (user_id, date) DO UPDATE SET
          weight = coalesce(${b.weight ?? null}, user_health_logs.weight),
          steps = coalesce(${b.steps ?? null}, user_health_logs.steps),
          sleep_minutes = coalesce(${b.sleepMinutes ?? null}, user_health_logs.sleep_minutes),
          water_ml = coalesce(${b.waterMl ?? null}, user_health_logs.water_ml),
          note = coalesce(${b.note ?? null}, user_health_logs.note),
          updated_at = now()
        RETURNING *`;
      await bumpUser(q, userId);
      return r;
    });
    res.json({ log: toHealthLog(rows[0], userId) });
  })
);

// ── Care products ──────────────────────────────────────────────────────────
const unitInput = z.object({
  status: z.enum(['sealed', 'in_use']).default('sealed'),
  quantity: z.coerce.number().int().min(1).max(24).default(1),
  orderedOn: zDate.nullish(),
  deliveredOn: zDate.nullish(),
  openedOn: zDate.nullish(),
  expiryOn: zDate.nullish(),
  price: money.nullish(),
  originalPrice: money.nullish(),
  store: text(80).default(''),
  orderRef: text(80).default(''),
  batchNo: text(60).default(''),
  notes: text(500).default(''),
  estimatedFields: z.array(z.enum(FIELDS)).default([]),
  /** Client-generated id so a retried purchase never records the bottles twice. */
  requestId: zUuid.optional(),
}).superRefine((u, ctx) => {
  const problem = purchaseDateError({ ...u, openedOn: u.status === 'in_use' ? u.openedOn : null });
  if (problem) ctx.addIssue({ code: 'custom', message: problem, path: ['dates'] });
});
type UnitInput = z.infer<typeof unitInput>;

const productFields = {
  segment: z.enum(['skincare', 'haircare', 'bodycare']),
  subCategory: text(60).min(1),
  name: text(120).min(1),
  brand: text(80),
  productType: text(60),
  size: text(40).refine(isAcceptableSize, 'Size must be between 0 and 5000 g or ml.'),
  imageMediaId: mediaRef,
  notes: text(1000),
  routineTime: z.enum(['am', 'pm', 'both', 'weekly']),
  scheduleType: z.enum(['daily', 'weekly']),
  scheduledDays: z.array(text(10)).max(7),
  shared: z.boolean(),
};
const productCreate = z.object({
  ...productFields,
  subCategory: productFields.subCategory.default('General'),
  brand: productFields.brand.default(''),
  productType: productFields.productType.default(''),
  size: productFields.size.default(''),
  imageMediaId: productFields.imageMediaId.default(null),
  notes: productFields.notes.default(''),
  routineTime: productFields.routineTime.default('am'),
  scheduleType: productFields.scheduleType.default('daily'),
  scheduledDays: productFields.scheduledDays.default([]),
  shared: productFields.shared.default(false),
  units: z.array(unitInput).max(10).default([]),
  requestId: zUuid.optional(),
});
const productUpdate = z.object(productFields).partial();

// An in-use bottle with no known opening date is allowed: the date stays empty rather than invented.
async function insertUnits(q: Sql, productId: string, actorId: string, input: UnitInput) {
  const ids: string[] = [];
  for (let i = 0; i < input.quantity; i++) {
    const inUse = input.status === 'in_use' && i === 0;
    // A sealed bottle has no opening or finishing date, so it must not carry an "approximate" flag for one.
    const estimated = input.estimatedFields.filter((f) => f !== 'finishedOn' && f !== 'discardedOn' && (inUse || f !== 'openedOn'));
    // clock_timestamp() (not now()) keeps bottles added together in a stable order, so "Bottle 2" stays Bottle 2.
    const rows = await q`
      INSERT INTO care_product_units
        (product_id, status, ordered_on, delivered_on, opened_on, expiry_on, price, original_price,
         store, order_ref, batch_no, notes, estimated_fields, created_at)
      VALUES (${productId}, ${inUse ? 'in_use' : 'sealed'}, ${input.orderedOn ?? null}, ${input.deliveredOn ?? null},
              ${inUse ? input.openedOn ?? null : null}, ${input.expiryOn ?? null}, ${input.price ?? null},
              ${input.originalPrice ?? null}, ${input.store}, ${input.orderRef}, ${input.batchNo}, ${input.notes},
              ${estimated}, clock_timestamp())
      RETURNING id`;
    ids.push(rows[0].id);
    await q`INSERT INTO care_product_events (product_id, unit_id, actor_user_id, type, occurred_on, detail)
            VALUES (${productId}, ${rows[0].id}, ${actorId}, 'purchased', ${input.orderedOn ?? todayUtc()},
                    ${JSON.stringify({ store: input.store, price: input.price ?? null, dateKnown: Boolean(input.orderedOn), requestId: input.requestId ?? null })}::jsonb)`;
  }
  if (ids.length) invalidateExpiryScan(actorId);
  return ids;
}

/** Adds a short-lived signed image URL to a product returned by a mutation. */
async function withProductMedia<T extends { imageMediaId?: string | null } | null>(p: T): Promise<T> {
  if (!p || !p.imageMediaId) return p;
  const urls = await signMedia([p.imageMediaId]);
  const url = urls.get(p.imageMediaId) ?? '';
  return { ...p, imageUrl: url, thumbnailUrl: url };
}

async function loadProduct(q: Sql, viewerId: string, productId: string) {
  const [p] = await q`SELECT * FROM care_products WHERE id = ${productId}`;
  if (!p) return null;
  const units = await q`SELECT * FROM care_product_units WHERE product_id = ${productId} ORDER BY created_at, id`;
  return toProduct(p, viewerId, units.map(toUnit));
}

async function writableProduct(q: Sql, userId: string, productId: string, lock = false) {
  const rows = lock
    ? await q`SELECT * FROM care_products WHERE id = ${productId} FOR UPDATE`
    : await q`SELECT * FROM care_products WHERE id = ${productId}`;
  const row = rows[0] as OwnedRow | undefined;
  if (!row) throw new HttpError(404, 'Not found.', 'not_found');
  const m = await resolveWorkspaceMember(userId, null, q);
  if (!canWriteRow(userId, row, m)) forbidOrHide(canReadRow(userId, row, m));
  return { row, membership: m };
}

dataRouter.post(
  '/care-products',
  handler(async (req, res) => {
    const userId = me(req);
    const b = parse(productCreate, req.body);
    const product = await tx(async (q) => {
      if (b.requestId) {
        // Serialise retries of the same submission and hand back the product the first attempt created.
        await q`SELECT pg_advisory_xact_lock(hashtext(${userId + b.requestId}))`;
        const [done] = await q`SELECT product_id FROM care_product_events
                               WHERE actor_user_id = ${userId} AND detail->>'createRequestId' = ${b.requestId} LIMIT 1`;
        if (done) return loadProduct(q, userId, done.product_id);
      }
      const m = await resolveWorkspaceMember(userId, null, q);
      const ws = sharedWorkspace(b.shared, m) ?? null;
      if (b.imageMediaId) await assertOwnMedia(q, userId, b.imageMediaId, 'skincare');
      const [row] = await q`
        INSERT INTO care_products (owner_user_id, workspace_id, shared, segment, sub_category, name, brand, product_type,
          size, image_media_id, notes, routine_time, schedule_type, scheduled_days)
        VALUES (${userId}, ${ws}, ${b.shared}, ${b.segment}, ${b.subCategory}, ${b.name}, ${b.brand}, ${b.productType},
          ${b.size}, ${b.imageMediaId}, ${b.notes}, ${b.routineTime}, ${b.scheduleType}, ${b.scheduledDays})
        RETURNING id`;
      let inUseSeen = false;
      for (const u of b.units) {
        if (u.status === 'in_use') {
          if (inUseSeen) throw new HttpError(400, 'Only one bottle can be in use at a time.', 'multiple_in_use');
          inUseSeen = true;
        }
        await insertUnits(q, row.id, userId, u);
      }
      if (b.requestId) {
        await q`INSERT INTO care_product_events (product_id, actor_user_id, type, detail)
                VALUES (${row.id}, ${userId}, 'edited', ${JSON.stringify({ createRequestId: b.requestId })}::jsonb)`;
      }
      await bumpUser(q, userId);
      return loadProduct(q, userId, row.id);
    });
    if (b.imageMediaId) {
      triggerDriveMediaSync(product.ownerUserId, [b.imageMediaId], 'skincare', product.segment, product.name);
    }
    res.status(201).json({ product: await withProductMedia(product) });
  })
);

dataRouter.put(
  '/care-products/:id',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);
    const b = parse(productUpdate, req.body);
    let replaced: string | null = null;
    const product = await tx(async (q) => {
      const { row, membership } = await writableProduct(q, userId, id, true);
      if (b.imageMediaId) await assertOwnMedia(q, userId, b.imageMediaId, 'skincare');
      if (b.imageMediaId !== undefined && row.image_media_id && row.image_media_id !== b.imageMediaId) replaced = row.image_media_id;
      if (b.shared !== undefined && b.shared !== row.shared && row.owner_user_id !== userId) {
        throw new HttpError(403, 'Only the owner can change sharing.', 'read_only');
      }
      const ws = sharedWorkspace(b.shared, membership);
      await q`
        UPDATE care_products SET
          segment = coalesce(${b.segment ?? null}, segment), sub_category = coalesce(${b.subCategory ?? null}, sub_category),
          name = coalesce(${b.name ?? null}, name), brand = coalesce(${b.brand ?? null}, brand),
          product_type = coalesce(${b.productType ?? null}, product_type), size = coalesce(${b.size ?? null}, size),
          image_media_id = CASE WHEN ${b.imageMediaId === undefined} THEN image_media_id ELSE ${b.imageMediaId ?? null}::uuid END,
          notes = coalesce(${b.notes ?? null}, notes), routine_time = coalesce(${b.routineTime ?? null}, routine_time),
          schedule_type = coalesce(${b.scheduleType ?? null}, schedule_type),
          scheduled_days = coalesce(${b.scheduledDays ?? null}, scheduled_days),
          shared = coalesce(${b.shared ?? null}, shared),
          workspace_id = CASE WHEN ${ws === undefined} THEN workspace_id ELSE ${ws ?? null}::uuid END,
          updated_at = now()
        WHERE id = ${id}`;
      await q`INSERT INTO care_product_events (product_id, actor_user_id, type) VALUES (${id}, ${userId}, 'edited')`;
      await bumpUser(q, row.owner_user_id);
      return loadProduct(q, userId, id);
    });
    if (replaced) await purgeMedia([replaced]);
    if (b.imageMediaId) {
      triggerDriveMediaSync(product.ownerUserId, [b.imageMediaId], 'skincare', product.segment, product.name);
    }
    res.json({ product: await withProductMedia(product) });
  })
);

for (const [path, archive] of [['archive', true], ['restore', false]] as const) {
  dataRouter.post(
    `/care-products/:id/${path}`,
    handler(async (req, res) => {
      const userId = me(req);
      const id = parse(zUuid, req.params.id);
      const product = await tx(async (q) => {
        const { row } = await writableProduct(q, userId, id, true);
        // Repeating an archive or restore changes nothing and records nothing.
        if (Boolean(row.archived_at) === archive) return loadProduct(q, userId, id);
        await q`UPDATE care_products SET archived_at = ${archive ? new Date().toISOString() : null}, updated_at = now() WHERE id = ${id}`;
        await q`INSERT INTO care_product_events (product_id, actor_user_id, type) VALUES (${id}, ${userId}, ${archive ? 'archived' : 'restored'})`;
        await bumpUser(q, row.owner_user_id);
        return loadProduct(q, userId, id);
      });
      res.json({ product: await withProductMedia(product) });
    })
  );
}

dataRouter.delete(
  '/care-products/:id',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);
    const media = await tx(async (q) => {
      const { row } = await writableProduct(q, userId, id, true);
      await q`DELETE FROM care_products WHERE id = ${id}`;
      await bumpUser(q, row.owner_user_id);
      return row.image_media_id as string | null;
    });
    await purgeMedia([media]);
    res.json({ ok: true });
  })
);

// Record a purchase: one action can add several physical units.
dataRouter.post(
  '/care-products/:id/units',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);
    const b = parse(unitInput, req.body);
    const product = await tx(async (q) => {
      const { row } = await writableProduct(q, userId, id, true);
      if (b.requestId) {
        // The product row is locked, so a concurrent retry waits here and then sees the first attempt.
        const [done] = await q`SELECT 1 FROM care_product_events
                               WHERE product_id = ${id} AND type = 'purchased' AND detail->>'requestId' = ${b.requestId} LIMIT 1`;
        if (done) return loadProduct(q, userId, id);
      }
      if (b.status === 'in_use') {
        const cur = await q`SELECT 1 FROM care_product_units WHERE product_id = ${id} AND status = 'in_use'`;
        if (cur[0]) throw new HttpError(409, 'A bottle is already in use. Finish it first or add this one as a sealed backup.', 'current_in_use');
      }
      await insertUnits(q, id, userId, b);
      await bumpUser(q, row.owner_user_id);
      return loadProduct(q, userId, id);
    });
    res.status(201).json({ product: await withProductMedia(product) });
  })
);

// ── Unit lifecycle ─────────────────────────────────────────────────────────
async function lockUnit(q: Sql, userId: string, unitId: string) {
  const rows = await q`SELECT * FROM care_product_units WHERE id = ${unitId} FOR UPDATE`;
  const unit = rows[0];
  if (!unit) throw new HttpError(404, 'Not found.', 'not_found');
  const { row } = await writableProduct(q, userId, unit.product_id, true);
  return { unit, product: row };
}

function asRule(unitRow: ReturnType<typeof toUnit>, action: UnitAction, date: string) {
  try {
    return applyAction(unitRow, action, date);
  } catch (err) {
    if (err instanceof InventoryRuleError) throw new HttpError(err.code === 'invalid_date' ? 400 : 409, err.message, err.code);
    throw err;
  }
}

const actionBody = z.object({ date: zDate.optional(), replaceCurrent: z.boolean().optional() });

for (const action of ['open', 'finish', 'discard'] as const) {
  dataRouter.post(
    `/care-units/:unitId/${action}`,
    handler(async (req, res) => {
      const userId = me(req);
      const unitId = parse(zUuid, req.params.unitId);
      const b = parse(actionBody, req.body ?? {});
      const date = b.date ?? todayUtc();
      const result = await tx(async (q) => {
        const { unit, product } = await lockUnit(q, userId, unitId);
        const patch = asRule(toUnit(unit), action, date);

        if (action === 'open') {
          const [current] = await q`SELECT * FROM care_product_units
                                    WHERE product_id = ${unit.product_id} AND status = 'in_use' AND id <> ${unitId} FOR UPDATE`;
          if (current) {
            if (!b.replaceCurrent) {
              throw new HttpError(409, 'Another bottle of this product is in use. Finish it first.', 'current_in_use');
            }
            // Atomically retire the current bottle as part of opening the backup.
            const done = asRule(toUnit(current), 'finish', date);
            await q`UPDATE care_product_units SET status = 'finished', finished_on = ${done.finishedOn}, remaining_pct = 0,
                    estimated_fields = array_remove(estimated_fields, 'finishedOn'), updated_at = now() WHERE id = ${current.id}`;
            await q`INSERT INTO care_product_events (product_id, unit_id, actor_user_id, type, occurred_on, detail)
                    VALUES (${unit.product_id}, ${current.id}, ${userId}, 'finished', ${date},
                            ${JSON.stringify({ previousRemainingPct: current.remaining_pct ?? null })}::jsonb)`;
          }
        }

        const updated = await q`
          UPDATE care_product_units SET status = ${patch.status},
            opened_on = coalesce(${patch.openedOn ?? null}, opened_on),
            finished_on = coalesce(${patch.finishedOn ?? null}, finished_on),
            discarded_on = coalesce(${patch.discardedOn ?? null}, discarded_on),
            remaining_pct = coalesce(${patch.remainingPct ?? null}, remaining_pct),
            estimated_fields = array_remove(estimated_fields, ${action === 'open' ? 'openedOn' : action === 'finish' ? 'finishedOn' : 'discardedOn'}),
            updated_at = now()
          WHERE id = ${unitId} AND status = ${unit.status} RETURNING id`;
        if (!updated[0]) throw new HttpError(409, 'This bottle just changed. Refresh and try again.', 'stale');
        // What finishing overwrites is recorded, so that an undo can put it back.
        const detail = action === 'finish' ? { previousRemainingPct: unit.remaining_pct ?? null } : {};
        await q`INSERT INTO care_product_events (product_id, unit_id, actor_user_id, type, occurred_on, detail)
                VALUES (${unit.product_id}, ${unitId}, ${userId},
                        ${action === 'open' ? 'opened' : action === 'finish' ? 'finished' : 'discarded'}, ${date}, ${JSON.stringify(detail)}::jsonb)`;

        const after = await loadProduct(q, userId, unit.product_id);
        const summary = summarizeUnits(after!.units, date);
        // Finishing/discarding the active bottle with nothing in reserve: one low-stock notice, deduped per bottle.
        if ((action === 'finish' || action === 'discard') && unit.status === 'in_use' && summary.sealed === 0) {
          await q`INSERT INTO notifications (recipient_id, type, payload, dedupe_key)
                  VALUES (${product.owner_user_id}, 'inventory_low',
                          ${JSON.stringify({ productId: product.id, productName: product.name, brand: product.brand })}::jsonb,
                          ${`inventory_low:${unitId}`})
                  ON CONFLICT (recipient_id, dedupe_key) DO NOTHING`;
        }
        await bumpUser(q, product.owner_user_id);
        return { product: after, backupsAvailable: summary.sealed, needsBackup: (action === 'finish' || action === 'discard') && summary.inUse === 0 };
      });
      // Signed outside the transaction: signing reads the database and must not run while rows are locked.
      res.json({ ...result, product: await withProductMedia(result.product) });
    })
  );
}

/**
 * Undo "finished". The bottle itself returns to "in use" (no new record), and a correction is added to the history;
 * the original "finished" event stays. If another bottle has been opened since, the caller must choose to put that one
 * back to sealed (`swap`), because only one bottle of a product can be in use.
 */
dataRouter.post(
  '/care-units/:unitId/reopen',
  handler(async (req, res) => {
    const userId = me(req);
    const unitId = parse(zUuid, req.params.unitId);
    const { swap } = parse(z.object({ swap: z.boolean().optional() }), req.body ?? {});
    const product = await tx(async (q) => {
      const { unit, product } = await lockUnit(q, userId, unitId);
      if (unit.status === 'in_use') return loadProduct(q, userId, unit.product_id); // already undone: a retry changes nothing
      const problem = undoFinishError(toUnit(unit));
      if (problem) throw new HttpError(409, problem, 'invalid_transition');

      const [other] = await q`SELECT * FROM care_product_units
                              WHERE product_id = ${unit.product_id} AND status = 'in_use' AND id <> ${unitId} FOR UPDATE`;
      if (other) {
        if (!swap) throw new HttpError(409, 'Another bottle of this product is in use now.', 'current_in_use');
        const opened = toUnit(other).openedOn;
        await q`UPDATE care_product_units SET status = 'sealed', opened_on = NULL, remaining_pct = NULL,
                estimated_fields = array_remove(estimated_fields, 'openedOn'), updated_at = now() WHERE id = ${other.id}`;
        await q`INSERT INTO care_product_events (product_id, unit_id, actor_user_id, type, detail)
                VALUES (${unit.product_id}, ${other.id}, ${userId}, 'edited',
                        ${JSON.stringify({ correction: 'open_undone', openedOn: opened, remainingPct: other.remaining_pct ?? null })}::jsonb)`;
      }

      const [finished] = await q`SELECT detail FROM care_product_events
                                 WHERE unit_id = ${unitId} AND type = 'finished' ORDER BY created_at DESC LIMIT 1`;
      const remaining = (finished?.detail as { previousRemainingPct?: number | null } | undefined)?.previousRemainingPct ?? null;
      const finishedOn = toUnit(unit).finishedOn;
      await q`UPDATE care_product_units SET status = 'in_use', finished_on = NULL, remaining_pct = ${remaining},
              estimated_fields = array_remove(estimated_fields, 'finishedOn'), updated_at = now() WHERE id = ${unitId}`;
      await q`INSERT INTO care_product_events (product_id, unit_id, actor_user_id, type, detail)
              VALUES (${unit.product_id}, ${unitId}, ${userId}, 'edited',
                      ${JSON.stringify({ correction: 'finish_undone', finishedOn, replacedUnitId: other?.id ?? null })}::jsonb)`;
      // The "no backup left" notice for this bottle described something that did not happen.
      await q`DELETE FROM notifications WHERE recipient_id = ${product.owner_user_id} AND dedupe_key = ${`inventory_low:${unitId}`}`;
      await bumpUser(q, product.owner_user_id);
      return loadProduct(q, userId, unit.product_id);
    });
    res.json({ product: await withProductMedia(product) });
  })
);

const unitEdit = z
  .object({
    orderedOn: zDate.nullable(),
    deliveredOn: zDate.nullable(),
    openedOn: zDate.nullable(),
    expiryOn: zDate.nullable(),
    finishedOn: zDate.nullable(),
    price: money.nullable(),
    originalPrice: money.nullable(),
    store: text(80),
    orderRef: text(80),
    batchNo: text(60),
    notes: text(500),
    remainingPct: z.coerce.number().int().min(0).max(100).nullable(),
    estimatedFields: z.array(z.enum(FIELDS)),
  })
  .partial();

// Correct purchase info and lifecycle dates. Status itself only changes through open / finish / discard.
dataRouter.patch(
  '/care-units/:unitId',
  handler(async (req, res) => {
    const userId = me(req);
    const unitId = parse(zUuid, req.params.unitId);
    const b = parse(unitEdit, req.body);
    const has = (k: keyof typeof b) => b[k] !== undefined;
    const product = await tx(async (q) => {
      const { unit, product } = await lockUnit(q, userId, unitId);
      const u = toUnit(unit);
      if (has('openedOn') && b.openedOn && u.status === 'sealed') {
        throw new HttpError(409, 'A sealed bottle has no opening date. Open it first.', 'invalid_transition');
      }
      if (has('finishedOn') && b.finishedOn && u.status !== 'finished') {
        throw new HttpError(409, 'Only a finished bottle has a finish date.', 'invalid_transition');
      }
      // Clearing the finish date of a finished bottle would break the lifecycle.
      if (has('finishedOn') && !b.finishedOn && u.status === 'finished') {
        throw new HttpError(400, 'A finished bottle needs a finish date.', 'invalid_date');
      }
      const pick = <K extends keyof typeof b>(k: K, current: unknown) => (has(k) ? (b[k] as unknown) ?? null : current ?? null);
      const stored = u as unknown as Record<string, unknown>;
      const changed = (Object.keys(b) as string[]).filter((k) => JSON.stringify((b as Record<string, unknown>)[k] ?? null) !== JSON.stringify(stored[k] ?? null));
      if (changed.length === 0) return loadProduct(q, userId, unit.product_id); // retried or empty edit: nothing to record
      // Only edits that move a date are policed, so an older record can still have its price or notes corrected.
      if (changed.some((k) => k === 'orderedOn' || k === 'deliveredOn' || k === 'openedOn')) {
        const problem = purchaseDateError({
          orderedOn: pick('orderedOn', u.orderedOn) as string | null,
          deliveredOn: pick('deliveredOn', u.deliveredOn) as string | null,
          openedOn: pick('openedOn', u.openedOn) as string | null,
        });
        if (problem) throw new HttpError(400, problem, 'invalid_date');
      }
      await q`
        UPDATE care_product_units SET
          ordered_on = ${pick('orderedOn', u.orderedOn)}, delivered_on = ${pick('deliveredOn', u.deliveredOn)},
          opened_on = ${pick('openedOn', u.openedOn)}, expiry_on = ${pick('expiryOn', u.expiryOn)},
          finished_on = ${pick('finishedOn', u.finishedOn)},
          price = ${pick('price', u.price)}, original_price = ${pick('originalPrice', u.originalPrice)},
          remaining_pct = ${pick('remainingPct', u.remainingPct)},
          store = coalesce(${b.store ?? null}, store), order_ref = coalesce(${b.orderRef ?? null}, order_ref),
          batch_no = coalesce(${b.batchNo ?? null}, batch_no), notes = coalesce(${b.notes ?? null}, notes),
          estimated_fields = coalesce(${b.estimatedFields ?? null}, estimated_fields), updated_at = now()
        WHERE id = ${unitId}`;
      await q`INSERT INTO care_product_events (product_id, unit_id, actor_user_id, type) VALUES (${unit.product_id}, ${unitId}, ${userId}, 'edited')`;
      await bumpUser(q, product.owner_user_id);
      return loadProduct(q, userId, unit.product_id);
    });
    res.json({ product: await withProductMedia(product) });
  })
);

dataRouter.delete(
  '/care-units/:unitId',
  handler(async (req, res) => {
    const userId = me(req);
    const unitId = parse(zUuid, req.params.unitId);
    const product = await tx(async (q) => {
      const { unit, product } = await lockUnit(q, userId, unitId);
      await q`DELETE FROM care_product_units WHERE id = ${unitId}`;
      await bumpUser(q, product.owner_user_id);
      return loadProduct(q, userId, unit.product_id);
    });
    res.json({ product: await withProductMedia(product) });
  })
);

dataRouter.get(
  '/care-products/:id/events',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);
    const [p] = await sql`SELECT * FROM care_products WHERE id = ${id}`;
    const m = await resolveWorkspaceMember(userId);
    if (!p || !canReadRow(userId, p as OwnedRow, m)) throw new HttpError(404, 'Not found.', 'not_found');
    const events = await sql`SELECT id, unit_id, type, occurred_on, detail, created_at FROM care_product_events
                             WHERE product_id = ${id} ORDER BY created_at DESC LIMIT 200`;
    res.json({ events: events.map((e) => ({ id: e.id, unitId: e.unit_id, type: e.type, occurredOn: ymd(e.occurred_on), detail: e.detail, createdAt: e.created_at })) });
  })
);

// ── Routine completions (always the caller's own) ──────────────────────────
dataRouter.put(
  '/routine-completion',
  handler(async (req, res) => {
    const userId = me(req);
    const b = parse(
      z.object({
        productId: zUuid,
        date: zDate,
        completed: z.boolean(),
        slot: z.enum(['day', 'night']).default('day'),
      }),
      req.body
    );
    await tx(async (q) => {
      await writableProduct(q, userId, b.productId);
      if (b.completed) {
        await q`INSERT INTO routine_completions (user_id, product_id, date, slot)
                VALUES (${userId}, ${b.productId}, ${b.date}, ${b.slot})
                ON CONFLICT (user_id, product_id, date, slot) DO NOTHING`;
      } else {
        await q`DELETE FROM routine_completions
                WHERE user_id = ${userId} AND product_id = ${b.productId} AND date = ${b.date} AND slot = ${b.slot}`;
      }
      await bumpUser(q, userId);
    });
    res.json({ ok: true });
  })
);

// ── Routine "Remind Tomorrow" snoozes (always the caller's own) ────────────
dataRouter.get(
  '/care-snoozes',
  handler(async (req, res) => {
    const userId = me(req);
    const rows = await sql`
      SELECT id, product_id, slot, from_date::text AS from_date, target_date::text AS target_date
      FROM care_routine_snoozes
      WHERE user_id = ${userId}
        AND target_date >= (CURRENT_DATE - 1)
      ORDER BY created_at DESC`;
    res.json({
      snoozes: rows.map((r) => ({
        id: r.id as string,
        productId: r.product_id as string,
        slot: (r.slot as 'day' | 'night') || 'day',
        fromDate: r.from_date as string,
        targetDate: r.target_date as string,
      })),
    });
  })
);

dataRouter.put(
  '/care-snooze',
  handler(async (req, res) => {
    const userId = me(req);
    const b = parse(
      z.object({
        productId: zUuid,
        slot: z.enum(['day', 'night']),
        fromDate: zDate,
        targetDate: zDate,
      }),
      req.body
    );
    if (b.targetDate <= b.fromDate) {
      throw new HttpError(400, 'Target date must be after today.', 'invalid_target_date');
    }
    const row = await tx(async (q) => {
      await writableProduct(q, userId, b.productId);
      const [inserted] = await q`
        INSERT INTO care_routine_snoozes (user_id, product_id, slot, from_date, target_date)
        VALUES (${userId}, ${b.productId}, ${b.slot}, ${b.fromDate}::date, ${b.targetDate}::date)
        ON CONFLICT (user_id, product_id, slot, from_date) DO UPDATE SET
          target_date = EXCLUDED.target_date
        RETURNING id, product_id, slot, from_date::text AS from_date, target_date::text AS target_date`;
      await bumpUser(q, userId);
      return inserted;
    });
    res.json({
      snooze: {
        id: row.id as string,
        productId: row.product_id as string,
        slot: row.slot as 'day' | 'night',
        fromDate: row.from_date as string,
        targetDate: row.target_date as string,
      },
    });
  })
);

dataRouter.delete(
  '/care-snooze',
  handler(async (req, res) => {
    const userId = me(req);
    const b = parse(
      z.object({
        productId: zUuid,
        slot: z.enum(['day', 'night']),
        fromDate: zDate,
      }),
      req.body && typeof req.body === 'object' && 'productId' in req.body ? req.body : req.query
    );
    await tx(async (q) => {
      await q`
        DELETE FROM care_routine_snoozes
        WHERE user_id = ${userId} AND product_id = ${b.productId} AND slot = ${b.slot} AND from_date = ${b.fromDate}::date`;
      await bumpUser(q, userId);
    });
    res.json({ ok: true });
  })
);

// ── Day / Night Care Routine Schedules ─────────────────────────────────────
const careDayPlanSchema = z.object({
  selectedProductIds: z.array(zUuid).max(100),
  highlightedProductId: zUuid.nullable(),
});

const careRoutineSchema = z.object({
  slot: z.enum(['day', 'night']),
  enabled: z.boolean().optional(),
  remindEnabled: z.boolean().optional(),
  timeHhmm: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'expected HH:MM').optional(),
  daysOfWeek: z.array(z.coerce.number().int().min(0).max(6)).max(7).optional(),
  selectedProductIds: z.array(zUuid).max(100).optional(),
  highlightedProductId: zUuid.nullable().optional(),
  dayPlans: z
    .record(z.string(), careDayPlanSchema)
    .refine((obj) => Object.keys(obj).every((k) => /^[0-6]$/.test(k)), 'dayPlans keys must be 0..6')
    .optional(),
});

dataRouter.get(
  '/care-routines',
  handler(async (req, res) => {
    const userId = me(req);
    const rows = await sql`SELECT * FROM care_routine_schedules WHERE user_id = ${userId}`;
    const bySlot = new Map(rows.map((r) => [r.slot as string, toCareRoutineSchedule(r)]));
    res.json({
      schedules: [
        bySlot.get('day') ?? defaultCareRoutineSchedule('day'),
        bySlot.get('night') ?? defaultCareRoutineSchedule('night'),
      ],
    });
  })
);

dataRouter.put(
  '/care-routines',
  handler(async (req, res) => {
    const userId = me(req);
    const b = parse(careRoutineSchema, req.body);

    const schedule = await tx(async (q) => {
      const m = await resolveWorkspaceMember(userId, null, q);
      const wsId = m?.workspaceId ?? null;

      const dayPlanIds: string[] = [];
      if (b.dayPlans) {
        for (const plan of Object.values(b.dayPlans)) {
          dayPlanIds.push(...plan.selectedProductIds);
          if (plan.highlightedProductId) dayPlanIds.push(plan.highlightedProductId);
        }
      }

      // Ensure referenced product IDs belong to caller or shared workspace shelf
      const checkIds = [
        ...(b.selectedProductIds ?? []),
        ...(b.highlightedProductId ? [b.highlightedProductId] : []),
        ...dayPlanIds,
      ];
      if (checkIds.length > 0) {
        const unique = [...new Set(checkIds)];
        const valid = await q`
          SELECT id FROM care_products
          WHERE id = ANY(${unique}::uuid[])
            AND (owner_user_id = ${userId} OR (shared AND workspace_id = ${wsId}::uuid))`;
        if (valid.length !== unique.length) {
          throw new HttpError(400, 'Selected product does not belong to your shelf.', 'invalid_product');
        }
      }

      const [existingRow] = await q`
        SELECT * FROM care_routine_schedules WHERE user_id = ${userId} AND slot = ${b.slot}`;
      const cur = existingRow ? toCareRoutineSchedule(existingRow) : defaultCareRoutineSchedule(b.slot);

      const normalizedDayPlans = b.dayPlans !== undefined
        ? Object.fromEntries(
            Object.entries(b.dayPlans).map(([dayKey, plan]) => [
              dayKey,
              {
                selectedProductIds: [...new Set(plan.selectedProductIds)],
                highlightedProductId: plan.highlightedProductId ?? null,
              },
            ])
          )
        : cur.dayPlans;

      const next = {
        enabled: b.enabled ?? cur.enabled,
        remindEnabled: b.remindEnabled ?? cur.remindEnabled,
        timeHhmm: b.timeHhmm ?? cur.timeHhmm,
        daysOfWeek: b.daysOfWeek ? [...new Set(b.daysOfWeek)].sort((a, z2) => a - z2) : cur.daysOfWeek,
        selectedProductIds: b.selectedProductIds ? [...new Set(b.selectedProductIds)] : cur.selectedProductIds,
        highlightedProductId:
          b.highlightedProductId !== undefined ? b.highlightedProductId : cur.highlightedProductId,
        dayPlans: normalizedDayPlans,
      };

      // Re-arm today's reminder if scheduled time is moved later today
      const [pref] = await q`SELECT timezone FROM reminder_preferences WHERE user_id = ${userId}`;
      let rearm = false;
      try {
        const tz = (pref?.timezone as string) || 'UTC';
        const clock = localClock(new Date(), tz);
        const [hh, mm] = next.timeHhmm.split(':').map(Number);
        rearm = clock.minutes < hh * 60 + mm && next.timeHhmm !== cur.timeHhmm;
      } catch {
        rearm = false;
      }

      const [saved] = await q`
        INSERT INTO care_routine_schedules (
          user_id, slot, enabled, remind_enabled, time_hhmm,
          days_of_week, selected_product_ids, highlighted_product_id, day_plans, last_sent_on
        )
        VALUES (
          ${userId}, ${b.slot}, ${next.enabled}, ${next.remindEnabled}, ${next.timeHhmm},
          ${next.daysOfWeek}::smallint[], ${next.selectedProductIds}::uuid[], ${next.highlightedProductId}, ${JSON.stringify(next.dayPlans)}::jsonb, null
        )
        ON CONFLICT (user_id, slot) DO UPDATE SET
          enabled = excluded.enabled,
          remind_enabled = excluded.remind_enabled,
          time_hhmm = excluded.time_hhmm,
          days_of_week = excluded.days_of_week,
          selected_product_ids = excluded.selected_product_ids,
          highlighted_product_id = excluded.highlighted_product_id,
          day_plans = excluded.day_plans,
          last_sent_on = CASE WHEN ${rearm} THEN NULL ELSE care_routine_schedules.last_sent_on END,
          updated_at = now()
        RETURNING *`;

      await bumpUser(q, userId);
      return toCareRoutineSchedule(saved);
    });

    res.json({ schedule });
  })
);

dataRouter.post(
  '/care-routines/test-push',
  handler(async (req, res) => {
    const userId = me(req);
    const b = parse(
      z.object({
        slot: z.enum(['day', 'night']),
        dayOfWeek: z.coerce.number().int().min(0).max(6).optional(),
      }),
      req.body
    );

    const [schedRow] = await sql`
      SELECT * FROM care_routine_schedules WHERE user_id = ${userId} AND slot = ${b.slot}`;
    const schedule = schedRow ? toCareRoutineSchedule(schedRow) : defaultCareRoutineSchedule(b.slot);

    const shelfRows = await sql`
      SELECT cp.id, cp.name, cp.routine_time, cp.schedule_type, cp.scheduled_days, cp.archived_at
      FROM care_products cp
      LEFT JOIN workspace_members wm ON wm.user_id = ${userId}
      WHERE cp.archived_at IS NULL
        AND (cp.owner_user_id = ${userId} OR (cp.shared = true AND cp.workspace_id = wm.workspace_id))`;
    const userProducts = shelfRows.map((p) => ({
      id: p.id as string,
      name: p.name as string,
      routineTime: (p.routine_time as 'am' | 'pm' | 'both' | 'weekly') || 'am',
      scheduleType: (p.schedule_type as 'daily' | 'weekly') || 'daily',
      scheduledDays: Array.isArray(p.scheduled_days) ? (p.scheduled_days as string[]) : [],
      archivedAt: p.archived_at ? String(p.archived_at) : null,
    }));

    let weekday = b.dayOfWeek;
    if (weekday === undefined) {
      const [pref] = await sql`SELECT timezone FROM reminder_preferences WHERE user_id = ${userId}`;
      const tz = (pref?.timezone as string | undefined) || 'UTC';
      try {
        const { date } = localClock(new Date(), tz);
        const [yr, mo, dy] = date.split('-').map(Number);
        weekday = new Date(Date.UTC(yr, mo - 1, dy)).getUTCDay();
      } catch {
        weekday = new Date().getDay();
      }
    }
    const dayPlan = resolveCareDayPlan(schedule, userProducts, weekday, b.slot);
    const routineName = b.slot === 'night' ? 'Night Routine' : 'Day Routine';
    const weekdayShort = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][weekday] ?? '';
    const highlightName =
      userProducts.find((p) => p.id === dayPlan.highlightedProductId)?.name ?? null;
    const selectedCount = dayPlan.selectedProductIds.length;
    const previewTitle = `DuoSync · ${routineName}`;
    const previewBody = highlightName
      ? selectedCount > 1
        ? `${weekdayShort} ${routineName} — Highlight: ${highlightName} (+${selectedCount - 1} more). Tap to open checklist!`
        : `${weekdayShort} ${routineName} — Highlight: ${highlightName}. Tap to open checklist!`
      : selectedCount > 0
        ? `${weekdayShort} ${routineName} — ${selectedCount} ${selectedCount === 1 ? 'product' : 'products'} ready. Tap to check off!`
        : `Time for your ${weekdayShort} ${routineName} on DuoSync.`;

    let sent = 0;
    if (vapidConfig()) {
      const outcome = await sendPush(userId, {
        title: previewTitle,
        body: previewBody,
        url: `/?open=skin&routine=${b.slot}`,
        tag: `care-routine-test:${b.slot}:${weekday}`,
      });
      sent = outcome.sent;
    }

    res.json({ ok: true, sent, previewTitle, previewBody });
  })
);

// ── Wardrobe ───────────────────────────────────────────────────────────────
// Defaults belong to creation only. Zod applies a default even inside .partial(), so a field with one would be
// overwritten by every update that leaves it out (that is how editing a piece used to delete its photo).
const wardrobeFields = {
  name: text(120).min(1),
  category: text(60).min(1),
  brand: text(80),
  color: text(40),
  size: text(20),
  season: text(30),
  occasion: text(40),
  imageMediaId: mediaRef,
  imageMediaIds: z.array(zUuid).max(8),
  notes: text(1000),
  shared: z.boolean(),
};
const wardrobeCreate = z.object({
  ...wardrobeFields,
  brand: wardrobeFields.brand.default(''),
  color: wardrobeFields.color.default(''),
  size: wardrobeFields.size.default(''),
  season: wardrobeFields.season.default('All Season'),
  occasion: wardrobeFields.occasion.default('Casual'),
  imageMediaId: wardrobeFields.imageMediaId.default(null),
  imageMediaIds: wardrobeFields.imageMediaIds.optional(),
  notes: wardrobeFields.notes.default(''),
  shared: wardrobeFields.shared.default(false),
});
const wardrobeUpdate = z.object(wardrobeFields).partial();

function normalizeMediaIdList(ids?: string[], single?: string | null): string[] {
  const raw = ids !== undefined ? ids : single ? [single] : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of raw) {
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

async function writableOwned(q: Sql, table: 'wardrobe_items' | 'outfits', userId: string, id: string) {
  const rows =
    table === 'wardrobe_items'
      ? await q`SELECT * FROM wardrobe_items WHERE id = ${id} FOR UPDATE`
      : await q`SELECT * FROM outfits WHERE id = ${id} FOR UPDATE`;
  const row = rows[0] as OwnedRow | undefined;
  if (!row) throw new HttpError(404, 'Not found.', 'not_found');
  const m = await resolveWorkspaceMember(userId, null, q);
  if (!canWriteRow(userId, row, m)) forbidOrHide(canReadRow(userId, row, m));
  return { row, membership: m };
}

async function withItemMedia<T extends { imageMediaId?: string | null; imageMediaIds?: string[] }>(item: T): Promise<T> {
  const ids = item.imageMediaIds?.length ? item.imageMediaIds : item.imageMediaId ? [item.imageMediaId] : [];
  if (ids.length === 0) return { ...item, imageUrl: '', thumbnailUrl: '', imageUrls: [] };
  const urlMap = await signMedia(ids);
  const imageUrls = ids.map((id) => urlMap.get(id) ?? '').filter(Boolean);
  const primary = imageUrls[0] ?? '';
  return { ...item, imageUrl: primary, thumbnailUrl: primary, imageUrls };
}

dataRouter.post(
  '/wardrobe-items',
  handler(async (req, res) => {
    const userId = me(req);
    const b = parse(wardrobeCreate, req.body);
    const item = await tx(async (q) => {
      const m = await resolveWorkspaceMember(userId, null, q);
      const ws = sharedWorkspace(b.shared, m) ?? null;
      const mediaIds = normalizeMediaIdList(b.imageMediaIds, b.imageMediaId);
      for (const mid of mediaIds) await assertOwnMedia(q, userId, mid, 'wardrobe');
      const primaryMediaId = mediaIds[0] ?? null;
      const [row] = await q`
        INSERT INTO wardrobe_items (owner_user_id, workspace_id, shared, name, category, brand, color, size, season, occasion,
          image_media_id, image_media_ids, notes)
        VALUES (${userId}, ${ws}, ${b.shared}, ${b.name}, ${b.category}, ${b.brand}, ${b.color}, ${b.size}, ${b.season},
          ${b.occasion}, ${primaryMediaId}, ${mediaIds}::uuid[], ${b.notes})
        RETURNING *`;
      await bumpUser(q, userId);
      return toWardrobeItem(row, userId);
    });
    if (item.imageMediaIds.length > 0) {
      triggerDriveMediaSync(item.ownerUserId, item.imageMediaIds, 'wardrobe', null, item.name);
    }
    res.status(201).json({ item: await withItemMedia(item) });
  })
);

dataRouter.put(
  '/wardrobe-items/:id',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);
    const b = parse(wardrobeUpdate, req.body);
    let replaced: string[] = [];
    const item = await tx(async (q) => {
      const { row, membership } = await writableOwned(q, 'wardrobe_items', userId, id);
      const existingIds = normalizeMediaIdList(
        (row.image_media_ids as string[] | undefined) ?? undefined,
        row.image_media_id as string | null
      );
      const hasMediaPatch = b.imageMediaIds !== undefined || b.imageMediaId !== undefined;
      const nextIds = !hasMediaPatch
        ? existingIds
        : b.imageMediaIds !== undefined
        ? normalizeMediaIdList(b.imageMediaIds, b.imageMediaId)
        : existingIds.length > 1
        ? b.imageMediaId
          ? [b.imageMediaId, ...existingIds.filter((x) => x !== b.imageMediaId)].slice(0, 8)
          : existingIds.slice(1)
        : normalizeMediaIdList(undefined, b.imageMediaId);
      // Photos already on a shared item stay allowed when edited by a partner; newly added ones must belong to caller.
      for (const mid of nextIds.filter((x) => !existingIds.includes(x))) {
        await assertOwnMedia(q, userId, mid, 'wardrobe');
      }
      if (hasMediaPatch) {
        replaced = existingIds.filter((x) => !nextIds.includes(x));
      }
      if (b.shared !== undefined && b.shared !== row.shared && row.owner_user_id !== userId) throw new HttpError(403, 'Only the owner can change sharing.', 'read_only');
      const ws = sharedWorkspace(b.shared, membership);
      const primaryMediaId = nextIds[0] ?? null;
      const [r] = await q`
        UPDATE wardrobe_items SET
          name = coalesce(${b.name ?? null}, name), category = coalesce(${b.category ?? null}, category),
          brand = coalesce(${b.brand ?? null}, brand), color = coalesce(${b.color ?? null}, color),
          size = coalesce(${b.size ?? null}, size), season = coalesce(${b.season ?? null}, season),
          occasion = coalesce(${b.occasion ?? null}, occasion),
          image_media_id = CASE WHEN ${!hasMediaPatch} THEN image_media_id ELSE ${primaryMediaId}::uuid END,
          image_media_ids = CASE WHEN ${!hasMediaPatch} THEN image_media_ids ELSE ${nextIds}::uuid[] END,
          notes = coalesce(${b.notes ?? null}, notes),
          shared = coalesce(${b.shared ?? null}, shared),
          workspace_id = CASE WHEN ${ws === undefined} THEN workspace_id ELSE ${ws ?? null}::uuid END,
          updated_at = now()
        WHERE id = ${id} RETURNING *`;
      await bumpUser(q, row.owner_user_id);
      if (row.shared && membership?.partnerId && membership.partnerId !== row.owner_user_id) {
        await bumpUser(q, membership.partnerId);
      }
      return toWardrobeItem(r, userId);
    });
    if (replaced.length > 0) await purgeMedia(replaced);
    if ((b.imageMediaIds !== undefined || b.imageMediaId !== undefined) && item.imageMediaIds.length > 0) {
      triggerDriveMediaSync(item.ownerUserId, item.imageMediaIds, 'wardrobe', null, item.name);
    }
    res.json({ item: await withItemMedia(item) });
  })
);

dataRouter.delete(
  '/wardrobe-items/:id',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);
    const media = await tx(async (q) => {
      const { row, membership } = await writableOwned(q, 'wardrobe_items', userId, id);
      await q`UPDATE outfits SET item_ids = array_remove(item_ids, ${id}::uuid), updated_at = now() WHERE ${id}::uuid = ANY(item_ids)`;
      await q`DELETE FROM wardrobe_items WHERE id = ${id}`;
      await bumpUser(q, row.owner_user_id);
      if (row.shared && membership?.partnerId && membership.partnerId !== row.owner_user_id) {
        await bumpUser(q, membership.partnerId);
      }
      return normalizeMediaIdList(
        (row.image_media_ids as string[] | undefined) ?? undefined,
        row.image_media_id as string | null
      );
    });
    await purgeMedia(media);
    res.json({ ok: true });
  })
);

// ── Outfits ────────────────────────────────────────────────────────────────
const outfitFields = {
  name: text(120).min(1),
  occasion: text(40),
  itemIds: z.array(zUuid).max(30),
  notes: text(1000),
  coverMediaId: mediaRef,
  shared: z.boolean(),
};
const outfitCreate = z.object({
  ...outfitFields,
  occasion: outfitFields.occasion.default('Casual'),
  itemIds: outfitFields.itemIds.default([]),
  notes: outfitFields.notes.default(''),
  coverMediaId: outfitFields.coverMediaId.default(null),
  shared: outfitFields.shared.default(false),
});
const outfitUpdate = z.object(outfitFields).partial();

async function assertUsableItems(q: Sql, userId: string, m: Membership | null, ids: string[]) {
  if (ids.length === 0) return;
  const found = await q`
    SELECT id FROM wardrobe_items
    WHERE id = ANY(${ids}::uuid[]) AND (owner_user_id = ${userId} OR (shared AND workspace_id = ${m?.workspaceId ?? null}::uuid))`;
  if (found.length !== new Set(ids).size) {
    throw new HttpError(400, 'An outfit can only include pieces from your own wardrobe.', 'invalid_items');
  }
}

async function withOutfitMedia<T extends { coverMediaId?: string | null }>(outfit: T): Promise<T & { coverUrl: string }> {
  if (!outfit.coverMediaId) return { ...outfit, coverUrl: '' };
  const urlMap = await signMedia([outfit.coverMediaId]);
  return { ...outfit, coverUrl: urlMap.get(outfit.coverMediaId) ?? '' };
}

dataRouter.post(
  '/outfits',
  handler(async (req, res) => {
    const userId = me(req);
    const b = parse(outfitCreate, req.body);
    const outfit = await tx(async (q) => {
      const m = await resolveWorkspaceMember(userId, null, q);
      const ws = sharedWorkspace(b.shared, m) ?? null;
      await assertUsableItems(q, userId, m, b.itemIds);
      if (b.coverMediaId) await assertOwnMedia(q, userId, b.coverMediaId, 'outfit');
      const [row] = await q`
        INSERT INTO outfits (owner_user_id, workspace_id, shared, name, occasion, item_ids, notes, cover_media_id)
        VALUES (${userId}, ${ws}, ${b.shared}, ${b.name}, ${b.occasion}, ${b.itemIds}::uuid[], ${b.notes}, ${b.coverMediaId}) RETURNING *`;
      await bumpUser(q, userId);
      return toOutfit(row, userId);
    });
    if (b.coverMediaId) {
      triggerDriveMediaSync(outfit.ownerUserId, [b.coverMediaId], 'outfit', null, outfit.name);
    }
    res.status(201).json({ outfit: await withOutfitMedia(outfit) });
  })
);

dataRouter.put(
  '/outfits/:id',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);
    const b = parse(outfitUpdate, req.body);
    let replacedCover: string | null = null;
    const outfit = await tx(async (q) => {
      const { row, membership } = await writableOwned(q, 'outfits', userId, id);
      if (b.shared !== undefined && b.shared !== row.shared && row.owner_user_id !== userId) throw new HttpError(403, 'Only the owner can change sharing.', 'read_only');
      const ws = sharedWorkspace(b.shared, membership);
      // Pieces already in the fit may stay (a partner editing a shared fit); only newly added ones are checked.
      if (b.itemIds) await assertUsableItems(q, userId, membership, b.itemIds.filter((i) => !(row as unknown as { item_ids: string[] }).item_ids.includes(i)));
      if (b.coverMediaId) await assertOwnMedia(q, userId, b.coverMediaId, 'outfit');
      if (b.coverMediaId !== undefined && row.cover_media_id && row.cover_media_id !== b.coverMediaId) replacedCover = row.cover_media_id;
      const [r] = await q`
        UPDATE outfits SET name = coalesce(${b.name ?? null}, name), occasion = coalesce(${b.occasion ?? null}, occasion),
          item_ids = coalesce(${b.itemIds ?? null}::uuid[], item_ids), notes = coalesce(${b.notes ?? null}, notes),
          cover_media_id = CASE WHEN ${b.coverMediaId === undefined} THEN cover_media_id ELSE ${b.coverMediaId ?? null}::uuid END,
          shared = coalesce(${b.shared ?? null}, shared),
          workspace_id = CASE WHEN ${ws === undefined} THEN workspace_id ELSE ${ws ?? null}::uuid END,
          updated_at = now()
        WHERE id = ${id} RETURNING *`;
      await bumpUser(q, row.owner_user_id);
      if (row.shared && membership?.partnerId && membership.partnerId !== row.owner_user_id) {
        await bumpUser(q, membership.partnerId);
      }
      return toOutfit(r, userId);
    });
    if (replacedCover) await purgeMedia([replacedCover]);
    if (b.coverMediaId) {
      triggerDriveMediaSync(outfit.ownerUserId, [b.coverMediaId], 'outfit', null, outfit.name);
    }
    res.json({ outfit: await withOutfitMedia(outfit) });
  })
);

dataRouter.delete(
  '/outfits/:id',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);
    const cover = await tx(async (q) => {
      const { row, membership } = await writableOwned(q, 'outfits', userId, id);
      // Suggestions cascade with the outfit; drop their inbox rows too so nothing points at a missing outfit.
      await q`DELETE FROM notifications WHERE type IN ('outfit_suggestion', 'outfit_response', 'outfit_reminder') AND payload->>'outfitId' = ${id}`;
      await q`DELETE FROM outfits WHERE id = ${id}`;
      await bumpUser(q, row.owner_user_id);
      if (row.shared && membership?.partnerId && membership.partnerId !== row.owner_user_id) {
        await bumpUser(q, membership.partnerId);
      }
      return row.cover_media_id as string | null;
    });
    await purgeMedia([cover]);
    res.json({ ok: true });
  })
);

// ── Reorder (Skincare products, Wardrobe pieces, Saved Fits) ───────────────
const reorderSchema = z.object({
  kind: z.enum(['care_products', 'wardrobe_items', 'outfits']),
  orderedIds: z.array(zUuid).min(1).max(500),
});

dataRouter.put(
  '/reorder',
  handler(async (req, res) => {
    const userId = me(req);
    const { kind, orderedIds } = parse(reorderSchema, req.body);
    const ids = [...new Set(orderedIds)];
    const positions = ids.map((_, idx) => idx + 1);

    await tx(async (q) => {
      const m = await resolveWorkspaceMember(userId, null, q);
      const rows =
        kind === 'care_products'
          ? await q`SELECT id, owner_user_id, workspace_id, shared FROM care_products WHERE id = ANY(${ids}::uuid[])`
          : kind === 'wardrobe_items'
          ? await q`SELECT id, owner_user_id, workspace_id, shared FROM wardrobe_items WHERE id = ANY(${ids}::uuid[])`
          : await q`SELECT id, owner_user_id, workspace_id, shared FROM outfits WHERE id = ANY(${ids}::uuid[])`;

      if (rows.length !== ids.length) throw new HttpError(404, 'Not found.', 'not_found');
      const owners = new Set<string>();
      for (const r of rows) {
        const owned = r as OwnedRow;
        if (!canWriteRow(userId, owned, m)) forbidOrHide(canReadRow(userId, owned, m));
        owners.add(owned.owner_user_id);
      }

      if (kind === 'care_products') {
        await q`
          UPDATE care_products AS t SET sort_order = v.pos
          FROM (SELECT * FROM unnest(${ids}::uuid[], ${positions}::int[]) AS v(id, pos)) AS v
          WHERE t.id = v.id`;
      } else if (kind === 'wardrobe_items') {
        await q`
          UPDATE wardrobe_items AS t SET sort_order = v.pos
          FROM (SELECT * FROM unnest(${ids}::uuid[], ${positions}::int[]) AS v(id, pos)) AS v
          WHERE t.id = v.id`;
      } else {
        await q`
          UPDATE outfits AS t SET sort_order = v.pos
          FROM (SELECT * FROM unnest(${ids}::uuid[], ${positions}::int[]) AS v(id, pos)) AS v
          WHERE t.id = v.id`;
      }

      for (const ownerId of owners) await bumpUser(q, ownerId);
    });

    res.json({ ok: true });
  })
);
