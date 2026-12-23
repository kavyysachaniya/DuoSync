import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { Sql, sql, tx } from './db.js';
import { AuthenticatedRequest, auth, requireAuth } from './authn.js';
import { OwnedRow, bumpUser, bumpWorkspace, canReadOwner, canReadRow, canWriteRow, requireMembership, resolveWorkspaceMember } from './membership.js';
import { HttpError, handler, parse, rateLimit, zUuid } from './security.js';
import { iso } from './serialize.js';
import { signMedia } from './media.js';
import { sendPush } from './pushDelivery.js';

export const notificationsRouter = Router();
notificationsRouter.use(requireAuth);

const me = (req: unknown) => auth(req as AuthenticatedRequest).userId;

let archiveColumnReady: Promise<void> | null = null;
export async function ensureNotificationArchiveColumn(): Promise<void> {
  if (!archiveColumnReady) {
    archiveColumnReady = sql`ALTER TABLE notifications ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ`
      .then(() => undefined)
      .catch((err) => {
        archiveColumnReady = null;
        throw err;
      });
  }
  return archiveColumnReady;
}

// ── Message selection ──────────────────────────────────────────────────────
interface Template {
  id: string;
  body: string;
}

/**
 * Picks a stored template for the sender's collection and the occasion.
 * Prefers occasion-specific wording and avoids anything this sender recently sent to this recipient.
 */
async function pickTemplate(q: Sql, senderId: string, recipientId: string, gender: string, occasion: string): Promise<Template> {
  const rows = await q`
    SELECT id, body, occasion FROM notification_templates
    WHERE kind = 'outfit_suggestion' AND sender_gender = ${gender} AND active
      AND (occasion IS NULL OR lower(occasion) = lower(${occasion}))`;
  if (rows.length === 0) throw new HttpError(503, 'No suggested messages are available. Write your own message instead.', 'no_templates');
  const recent = await q`
    SELECT template_id FROM outfit_suggestions
    WHERE sender_id = ${senderId} AND recipient_id = ${recipientId} AND template_id IS NOT NULL
    ORDER BY created_at DESC LIMIT 12`;
  const used = new Set(recent.map((r) => r.template_id));
  let pool = rows.filter((r) => !used.has(r.id));
  if (pool.length === 0) pool = rows;
  const specific = pool.filter((r) => r.occasion);
  const useSpecific = specific.length > 0 && crypto.randomInt(100) < 70;
  const from = useSpecific ? specific : pool;
  const pick = from[crypto.randomInt(from.length)];
  return { id: pick.id, body: pick.body };
}

async function senderGender(q: Sql, userId: string): Promise<string> {
  const [p] = await q`SELECT gender FROM user_profiles WHERE user_id = ${userId}`;
  if (!p?.gender) throw new HttpError(409, 'Complete your profile (including gender) first.', 'profile_incomplete');
  return p.gender;
}

/** Optional: empty when the sender did not pick one. */
const occasionSchema = z.string().trim().max(60).default('');
/** How "no occasion" is stored, as the column does not accept an empty value. */
const NO_OCCASION = '-';

notificationsRouter.post(
  '/outfit-suggestions/preview-message',
  handler(async (req, res) => {
    const userId = me(req);
    const { occasion } = parse(z.object({ occasion: occasionSchema }), req.body);
    const m = await requireMembership(userId);
    if (!m.partnerId) throw new HttpError(409, 'Connect with your partner first.', 'no_partner');
    const gender = await senderGender(sql, userId);
    const t = await pickTemplate(sql, userId, m.partnerId, gender, occasion);
    res.json({ templateId: t.id, message: t.body });
  })
);

// ── Sending a suggestion ───────────────────────────────────────────────────
const WEARING_NOTE = 'I’m wearing this today 🤍';

const sendSchema = z.object({
  /** suggest: "wear this". wearing: "this is what I have on". */
  intent: z.enum(['suggest', 'wearing']).default('suggest'),
  outfitId: zUuid,
  occasion: occasionSchema,
  message: z.string().trim().max(240).optional(),
  templateId: zUuid.optional(),
});

const partnerFitSchema = z.object({
  name: z.string().trim().min(1).max(120),
  occasion: occasionSchema,
  itemIds: z.array(zUuid).min(1).max(30),
  notes: z.string().trim().max(1000).default(''),
  message: z.string().trim().max(240).optional(),
  templateId: zUuid.optional(),
  dateUpcomingId: zUuid.optional(),
});

async function resolveSuggestionMessage(
  q: Sql,
  userId: string,
  recipientId: string,
  gender: string,
  intent: 'suggest' | 'wearing',
  occasion: string,
  customMessage?: string,
  templateId?: string
): Promise<{ message: string; source: 'custom' | 'template'; templateId: string | null }> {
  if (customMessage) return { message: customMessage, source: 'custom', templateId: null };
  if (intent === 'wearing') return { message: WEARING_NOTE, source: 'custom', templateId: null };
  if (templateId) {
    const [t] = await q`SELECT id, body FROM notification_templates
                        WHERE id = ${templateId} AND kind = 'outfit_suggestion' AND sender_gender = ${gender} AND active`;
    if (!t) throw new HttpError(400, 'That suggested message is not available.', 'invalid_template');
    return { message: t.body as string, source: 'template', templateId: t.id as string };
  }
  const t = await pickTemplate(q, userId, recipientId, gender, occasion);
  return { message: t.body, source: 'template', templateId: t.id };
}

async function createSuggestionNotification(
  q: Sql,
  opts: {
    workspaceId: string;
    senderId: string;
    recipientId: string;
    outfitId: string;
    outfitName: string;
    intent: 'suggest' | 'wearing';
    isTemporary: boolean;
    storedOccasion: string;
    displayOccasion: string;
    message: string;
    source: 'custom' | 'template';
    templateId: string | null;
  }
) {
  const [s] = await q`
    INSERT INTO outfit_suggestions (workspace_id, sender_id, recipient_id, outfit_id, occasion, message, message_source, template_id)
    VALUES (${opts.workspaceId}, ${opts.senderId}, ${opts.recipientId}, ${opts.outfitId}, ${opts.storedOccasion}, ${opts.message}, ${opts.source}, ${opts.templateId})
    RETURNING id`;
  const [sender] = await q`SELECT display_name FROM user_profiles WHERE user_id = ${opts.senderId}`;
  const senderName = (sender?.display_name as string) ?? '';
  await q`
    INSERT INTO notifications (recipient_id, sender_id, type, payload, dedupe_key)
    VALUES (${opts.recipientId}, ${opts.senderId}, 'outfit_suggestion',
      ${JSON.stringify({
        suggestionId: s.id,
        intent: opts.intent,
        isTemporary: opts.isTemporary,
        outfitId: opts.outfitId,
        outfitName: opts.outfitName,
        occasion: opts.displayOccasion,
        message: opts.message,
        senderName,
      })}::jsonb,
      ${`outfit_suggestion:${s.id}`})
    ON CONFLICT (recipient_id, dedupe_key) DO NOTHING`;
  await bumpUser(q, opts.recipientId);
  await bumpUser(q, opts.senderId);
  const name = senderName || 'Your partner';
  const title =
    opts.intent === 'wearing'
      ? `${name} is wearing this`
      : opts.isTemporary
        ? `${name} created a fit for you`
        : `${name} wants you to wear this`;
  return {
    id: s.id as string,
    push: {
      to: opts.recipientId,
      title,
      body: opts.message,
      url: '/?open=notifications',
      tag: `suggestion:${s.id}`,
    },
  };
}

notificationsRouter.post(
  '/outfit-suggestions',
  handler(async (req, res) => {
    const userId = me(req);
    const b = parse(sendSchema, req.body);
    await rateLimit(`suggest:${userId}`, 30, 3600);

    const result = await tx(async (q) => {
      // The recipient is never taken from the request: it is the sender's workspace partner.
      const m = await requireMembership(userId, null, q);
      if (!m.partnerId) throw new HttpError(409, 'Connect with your partner before sending suggestions.', 'no_partner');
      const recipientId = m.partnerId;
      const gender = await senderGender(q, userId);

      const occasion = b.occasion || NO_OCCASION;
      const [outfit] = await q`SELECT * FROM outfits WHERE id = ${b.outfitId} AND NOT is_temporary`;
      // You can wear your own or a shared fit. You can suggest any fit you can see, including your partner's.
      const allowed = b.intent === 'wearing' ? canWriteRow : canReadRow;
      if (!outfit || !allowed(userId, outfit as OwnedRow, m)) {
        throw new HttpError(404, b.intent === 'wearing' ? 'Choose one of your own or shared fits.' : 'Choose a fit you can see.', 'not_found');
      }

      const resolved = await resolveSuggestionMessage(q, userId, recipientId, gender, b.intent, b.occasion, b.message, b.templateId);

      // Double-tap / retry protection: an identical suggestion in the last two minutes is returned, not re-sent.
      const [dup] = await q`
        SELECT id FROM outfit_suggestions
        WHERE sender_id = ${userId} AND recipient_id = ${recipientId} AND outfit_id = ${b.outfitId}
          AND occasion = ${occasion} AND message = ${resolved.message} AND created_at > now() - interval '2 minutes'
        ORDER BY created_at DESC LIMIT 1`;
      if (dup) return { id: dup.id as string, duplicate: true, message: resolved.message, push: null };

      const created = await createSuggestionNotification(q, {
        workspaceId: m.workspaceId,
        senderId: userId,
        recipientId,
        outfitId: outfit.id,
        outfitName: outfit.name,
        intent: b.intent,
        isTemporary: false,
        storedOccasion: occasion,
        displayOccasion: b.occasion,
        message: resolved.message,
        source: resolved.source,
        templateId: resolved.templateId,
      });
      return { id: created.id, duplicate: false, message: resolved.message, push: created.push };
    });
    const { push, ...reply } = result;
    if (push) await sendPush(push.to, push);
    res.status(reply.duplicate ? 200 : 201).json(reply);
  })
);

// Create a temporary fit for the partner using their clothes (or shared ones) and deliver it via notification only.
notificationsRouter.post(
  '/partner-fit-suggestions',
  handler(async (req, res) => {
    const userId = me(req);
    const b = parse(partnerFitSchema, req.body);
    await rateLimit(`suggest:${userId}`, 30, 3600);

    const result = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      if (!m.partnerId) throw new HttpError(409, 'Connect with your partner before creating a fit for them.', 'no_partner');
      const recipientId = m.partnerId;
      const gender = await senderGender(q, userId);

      const found = await q`
        SELECT id FROM wardrobe_items
        WHERE id = ANY(${b.itemIds}::uuid[])
          AND (owner_user_id = ${recipientId} OR (shared AND workspace_id = ${m.workspaceId}::uuid))`;
      if (found.length !== new Set(b.itemIds).size) {
        throw new HttpError(400, "Pieces must belong to your partner's wardrobe or be shared.", 'invalid_items');
      }

      const storedOccasion = b.occasion || NO_OCCASION;
      const outfitOccasion = b.occasion || 'Casual';
      const resolved = await resolveSuggestionMessage(q, userId, recipientId, gender, 'suggest', b.occasion, b.message, b.templateId);

      const [outfit] = await q`
        INSERT INTO outfits (owner_user_id, workspace_id, shared, is_temporary, name, occasion, item_ids, notes)
        VALUES (${userId}, NULL, false, true, ${b.name}, ${outfitOccasion}, ${b.itemIds}::uuid[], ${b.notes})
        RETURNING id, name`;

      const created = await createSuggestionNotification(q, {
        workspaceId: m.workspaceId,
        senderId: userId,
        recipientId,
        outfitId: outfit.id,
        outfitName: outfit.name,
        intent: 'suggest',
        isTemporary: true,
        storedOccasion,
        displayOccasion: b.occasion,
        message: resolved.message,
        source: resolved.source,
        templateId: resolved.templateId,
      });
      if (b.dateUpcomingId) {
        const [up] = await q`
          SELECT id, planned_outfits, fit_request FROM upcoming_dates
          WHERE id = ${b.dateUpcomingId} AND workspace_id = ${m.workspaceId} FOR UPDATE`;
        if (up) {
          const outfitsMap =
            up.planned_outfits && typeof up.planned_outfits === 'object' && !Array.isArray(up.planned_outfits)
              ? { ...(up.planned_outfits as Record<string, string>) }
              : {};
          outfitsMap[recipientId] = outfit.id as string;
          const clearReq =
            up.fit_request && typeof up.fit_request === 'object' && (up.fit_request as any).requestedBy === recipientId;
          await q`
            UPDATE upcoming_dates
            SET planned_outfits = ${JSON.stringify(outfitsMap)}::jsonb,
                fit_request = CASE WHEN ${Boolean(clearReq)} THEN NULL ELSE fit_request END,
                updated_at = now()
            WHERE id = ${b.dateUpcomingId}`;
          await bumpWorkspace(q, m.workspaceId);
        }
      }
      return { id: created.id, outfitId: outfit.id as string, duplicate: false, message: resolved.message, push: created.push };
    });
    const { push, ...reply } = result;
    if (push) await sendPush(push.to, push);
    res.status(201).json(reply);
  })
);

// ── Inbox ──────────────────────────────────────────────────────────────────
notificationsRouter.get(
  '/',
  handler(async (req, res) => {
    const userId = me(req);
    await ensureNotificationArchiveColumn();
    const limit = Math.max(1, Math.min(Math.trunc(Number(req.query.limit)) || 50, 100));
    const showArchived = req.query.archived === '1' || req.query.archived === 'true';
    const m = await resolveWorkspaceMember(userId);
    const rows = showArchived
      ? await sql`
          SELECT n.id, n.type, n.payload, n.thread_id, n.read_at, n.archived_at, n.created_at, n.sender_id,
                 sp.display_name AS sender_name, sp.gender AS sender_gender,
                 s.id AS suggestion_id, s.outfit_id, s.occasion, s.message, s.reaction, s.saved_outfit_id,
                 s.recipient_id AS suggestion_recipient, s.created_at AS suggestion_created_at,
                 (SELECT o.payload->>'intent' FROM notifications o
                   WHERE o.recipient_id = s.recipient_id AND o.dedupe_key = 'outfit_suggestion:' || s.id::text) AS original_intent
          FROM notifications n
          LEFT JOIN user_profiles sp ON sp.user_id = n.sender_id
          LEFT JOIN outfit_suggestions s
            ON s.id::text = n.payload->>'suggestionId' AND (
              (n.type IN ('outfit_suggestion', 'outfit_reminder') AND s.recipient_id = n.recipient_id)
              OR (n.type = 'outfit_response' AND s.sender_id = n.recipient_id))
          WHERE n.recipient_id = ${userId} AND n.expires_at > now() AND n.deleted_at IS NULL
            AND n.archived_at IS NOT NULL
          ORDER BY n.archived_at DESC, n.created_at DESC LIMIT ${limit}`
      : await sql`
          SELECT n.id, n.type, n.payload, n.thread_id, n.read_at, n.archived_at, n.created_at, n.sender_id,
                 sp.display_name AS sender_name, sp.gender AS sender_gender,
                 s.id AS suggestion_id, s.outfit_id, s.occasion, s.message, s.reaction, s.saved_outfit_id,
                 s.recipient_id AS suggestion_recipient, s.created_at AS suggestion_created_at,
                 (SELECT o.payload->>'intent' FROM notifications o
                   WHERE o.recipient_id = s.recipient_id AND o.dedupe_key = 'outfit_suggestion:' || s.id::text) AS original_intent
          FROM notifications n
          LEFT JOIN user_profiles sp ON sp.user_id = n.sender_id
          -- A suggestion is joined only for one of its two people: its recipient, or its sender for a response.
          LEFT JOIN outfit_suggestions s
            ON s.id::text = n.payload->>'suggestionId' AND (
              (n.type IN ('outfit_suggestion', 'outfit_reminder') AND s.recipient_id = n.recipient_id)
              OR (n.type = 'outfit_response' AND s.sender_id = n.recipient_id))
          WHERE n.recipient_id = ${userId} AND n.expires_at > now() AND n.deleted_at IS NULL
            AND n.archived_at IS NULL
            AND NOT (n.type = 'thread_message' AND n.read_at IS NOT NULL)
          ORDER BY n.created_at DESC LIMIT ${limit}`;

    // Outfit previews are only exposed while the sender is still this user's partner.
    const outfitIds = rows.filter((r) => r.outfit_id && canReadOwner(userId, r.sender_id, m)).map((r) => r.outfit_id);
    const outfits = outfitIds.length ? await sql`SELECT id, owner_user_id, name, is_temporary, item_ids, cover_media_id FROM outfits WHERE id = ANY(${outfitIds}::uuid[])` : [];
    const itemIds = [...new Set(outfits.flatMap((o) => o.item_ids as string[]))];
    const items = itemIds.length
      ? await sql`SELECT id, name, image_media_id, category
                  FROM wardrobe_items WHERE id = ANY(${itemIds}::uuid[])`
      : [];
    // Only media of an outfit the viewer may see (sender is still the partner) is signed.
    const mediaUrls = await signMedia([...items.map((i) => i.image_media_id), ...outfits.map((o) => o.cover_media_id)]);
    const itemById = new Map<string, { id: string; name: string; category: string; thumb: string }>(
      items.map((i) => [i.id, { id: i.id, name: i.name, category: i.category, thumb: (i.image_media_id && mediaUrls.get(i.image_media_id)) || '' }])
    );
    const outfitById = new Map(outfits.map((o) => [o.id, o]));

    const suggestionIds = [...new Set(rows.map((r) => r.suggestion_id).filter(Boolean))];
    const history = suggestionIds.length
      ? await sql`SELECT suggestion_id, response, remind_at, reminded_at, cancelled_at, created_at
                  FROM outfit_suggestion_responses WHERE suggestion_id = ANY(${suggestionIds}::uuid[]) ORDER BY created_at, id`
      : [];

    const [unread, archived] = await Promise.all([
      sql`SELECT count(*)::int AS n FROM notifications WHERE recipient_id = ${userId} AND read_at IS NULL AND expires_at > now() AND deleted_at IS NULL AND archived_at IS NULL AND NOT (type = 'thread_message' AND read_at IS NOT NULL)`,
      sql`SELECT count(*)::int AS n FROM notifications WHERE recipient_id = ${userId} AND expires_at > now() AND deleted_at IS NULL AND archived_at IS NOT NULL`,
    ]);
    res.json({
      unreadCount: unread[0].n,
      archivedCount: archived[0].n,
      notifications: rows.map((r) => {
        const o = r.outfit_id ? outfitById.get(r.outfit_id) : undefined;
        return {
          id: r.id,
          type: r.type,
          read: Boolean(r.read_at),
          archivedAt: r.archived_at ? iso(r.archived_at) : null,
          createdAt: iso(r.created_at),
          threadId: (r.thread_id as string | null) ?? (r.payload?.threadId as string | null) ?? null,
          sender: r.sender_id ? { userId: r.sender_id, displayName: r.sender_name || '', gender: r.sender_gender ?? null } : null,
          payload: r.payload,
          suggestion: r.suggestion_id
            ? {
                id: r.suggestion_id,
                direction: r.suggestion_recipient === userId ? 'received' : 'sent',
                sentAt: iso(r.suggestion_created_at),
                responses: history
                  .filter((h) => h.suggestion_id === r.suggestion_id)
                  .map((h) => ({
                    response: h.response,
                    createdAt: iso(h.created_at),
                    // Only a reminder that is still waiting is reported as scheduled.
                    remindAt: h.remind_at && !h.reminded_at && !h.cancelled_at ? iso(h.remind_at) : null,
                  })),
                intent: (r.payload?.intent ?? r.original_intent) === 'wearing' ? 'wearing' : 'suggest',
                isTemporary: Boolean(o?.is_temporary ?? r.payload?.isTemporary),
                ownOutfit: o?.owner_user_id === userId,
                occasion: r.occasion === NO_OCCASION ? '' : r.occasion,
                message: r.message, // stored text, never regenerated
                reaction: r.reaction,
                savedOutfitId: r.saved_outfit_id,
                outfit: o
                  ? {
                      id: o.id,
                      name: o.name,
                      coverUrl: (o.cover_media_id && mediaUrls.get(o.cover_media_id)) || '',
                      items: (o.item_ids as string[]).map((id) => itemById.get(id)).filter(Boolean).map((i) => ({ id: i!.id, name: i!.name, thumbnailUrl: i!.thumb, category: i!.category })),
                    }
                  : null,
              }
            : null,
        };
      }),
    });
  })
);

notificationsRouter.post(
  '/read-all',
  handler(async (req, res) => {
    const userId = me(req);
    await tx(async (q) => {
      await q`UPDATE notifications SET read_at = now() WHERE recipient_id = ${userId} AND read_at IS NULL`;
      await bumpUser(q, userId);
    });
    res.json({ ok: true });
  })
);

notificationsRouter.post(
  '/:id/read',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);
    // Scoped by recipient: nobody can change another account's inbox.
    const rows = await tx(async (q) => {
      const r = await q`UPDATE notifications SET read_at = coalesce(read_at, now()) WHERE id = ${id} AND recipient_id = ${userId} RETURNING id`;
      if (r[0]) await bumpUser(q, userId);
      return r;
    });
    if (!rows[0]) throw new HttpError(404, 'Not found.', 'not_found');
    res.json({ ok: true });
  })
);

notificationsRouter.post(
  '/:id/archive',
  handler(async (req, res) => {
    const userId = me(req);
    await ensureNotificationArchiveColumn();
    const id = parse(zUuid, req.params.id);
    const rows = await tx(async (q) => {
      const r = await q`UPDATE notifications SET archived_at = coalesce(archived_at, now()), read_at = coalesce(read_at, now())
                        WHERE id = ${id} AND recipient_id = ${userId} AND deleted_at IS NULL RETURNING id`;
      if (r[0]) await bumpUser(q, userId);
      return r;
    });
    if (!rows[0]) throw new HttpError(404, 'Not found.', 'not_found');
    res.json({ ok: true });
  })
);

notificationsRouter.post(
  '/:id/unarchive',
  handler(async (req, res) => {
    const userId = me(req);
    await ensureNotificationArchiveColumn();
    const id = parse(zUuid, req.params.id);
    const rows = await tx(async (q) => {
      const r = await q`UPDATE notifications
                        SET archived_at = NULL,
                            read_at = CASE WHEN type = 'thread_message' THEN NULL ELSE read_at END
                        WHERE id = ${id} AND recipient_id = ${userId} AND deleted_at IS NULL RETURNING id`;
      if (r[0]) await bumpUser(q, userId);
      return r;
    });
    if (!rows[0]) throw new HttpError(404, 'Not found.', 'not_found');
    res.json({ ok: true });
  })
);

notificationsRouter.delete(
  '/:id',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);
    // Hidden rather than removed (see migration 0003), and only ever within the caller's own inbox.
    const rows = await tx(async (q) => {
      const r = await q`UPDATE notifications SET deleted_at = coalesce(deleted_at, now()), read_at = coalesce(read_at, now())
                        WHERE id = ${id} AND recipient_id = ${userId} RETURNING id`;
      if (r[0]) await bumpUser(q, userId);
      return r;
    });
    if (!rows[0]) throw new HttpError(404, 'Not found.', 'not_found');
    res.json({ ok: true });
  })
);

// ── Recipient actions on a suggestion ──────────────────────────────────────
async function ownSuggestion(q: Sql, userId: string, id: string) {
  const [s] = await q`SELECT * FROM outfit_suggestions WHERE id = ${id} AND recipient_id = ${userId} FOR UPDATE`;
  if (!s) throw new HttpError(404, 'Not found.', 'not_found');
  return s;
}

const REMINDER_LIMIT_DAYS = 14;

type Response = 'love' | 'maybe_later' | 'not_this_one' | 'remind_me';

/** The recipient has seen the suggestion and any reminder about it. */
async function markSuggestionSeen(q: Sql, userId: string, id: string) {
  await q`UPDATE notifications SET read_at = coalesce(read_at, now())
          WHERE recipient_id = ${userId} AND type IN ('outfit_suggestion', 'outfit_reminder') AND payload->>'suggestionId' = ${id}`;
}

/**
 * Records the recipient's answer and tells the sender. The suggestion's own wording is never touched.
 * Giving the same answer again changes nothing, so double taps and retries create no second history entry or notice.
 */
async function respond(userId: string, id: string, response: Response, remindAt: Date | null) {
  return tx(async (q) => {
    const s = await ownSuggestion(q, userId, id); // locks the suggestion, so answers are taken one at a time
    const m = await resolveWorkspaceMember(userId, null, q);
    if (!canReadOwner(userId, s.sender_id, m)) throw new HttpError(403, 'You are no longer connected with the sender.', 'not_a_member');

    const [latest] = await q`SELECT response, remind_at, reminded_at, cancelled_at FROM outfit_suggestion_responses
                             WHERE suggestion_id = ${id} ORDER BY created_at DESC, id DESC LIMIT 1`;
    const waiting = latest?.remind_at && !latest.reminded_at && !latest.cancelled_at;
    const sameReminder = waiting && remindAt && Math.abs(new Date(latest.remind_at).getTime() - remindAt.getTime()) < 5 * 60_000;
    if (latest?.response === response && (response !== 'remind_me' || sameReminder)) return { duplicate: true, senderId: s.sender_id as string, responder: '' };

    // A newer answer replaces any reminder still waiting.
    await q`UPDATE outfit_suggestion_responses SET cancelled_at = now()
            WHERE suggestion_id = ${id} AND remind_at IS NOT NULL AND reminded_at IS NULL AND cancelled_at IS NULL`;
    await q`INSERT INTO outfit_suggestion_responses (suggestion_id, responder_id, response, remind_at)
            VALUES (${id}, ${userId}, ${response}, ${remindAt ? remindAt.toISOString() : null})`;
    await q`UPDATE outfit_suggestions SET reaction = ${response} WHERE id = ${id}`;
    await markSuggestionSeen(q, userId, id);

    // One notice per suggestion for the sender: a changed answer updates it and makes it new again.
    const [responder] = await q`SELECT display_name FROM user_profiles WHERE user_id = ${userId}`;
    const payload = JSON.stringify({ suggestionId: id, outfitId: s.outfit_id, response, message: s.message, senderName: responder?.display_name ?? '' });
    await q`
      INSERT INTO notifications (recipient_id, sender_id, type, payload, dedupe_key)
      VALUES (${s.sender_id}, ${userId}, 'outfit_response', ${payload}::jsonb, ${`outfit_response:${id}`})
      ON CONFLICT (recipient_id, dedupe_key) DO UPDATE SET
        payload = excluded.payload, sender_id = excluded.sender_id, read_at = NULL, deleted_at = NULL,
        created_at = now(), expires_at = now() + interval '90 days'`;
    await bumpUser(q, userId);
    await bumpUser(q, s.sender_id);
    return { duplicate: false, senderId: s.sender_id as string, responder: (responder?.display_name as string) || 'Your partner' };
  });
}

const RESPONSE_PUSH: Record<Response, string> = {
  love: 'loved it ❤️',
  maybe_later: 'said maybe later',
  not_this_one: 'said not this one',
  remind_me: 'will decide later',
};

/** Records the answer, then tells the sender's phone. A push that fails changes nothing about the answer. */
async function respondAndNotify(userId: string, id: string, response: Response, remindAt: Date | null) {
  const result = await respond(userId, id, response, remindAt);
  if (!result.duplicate) {
    await sendPush(result.senderId, { title: 'DuoSync', body: `${result.responder} ${RESPONSE_PUSH[response]}`, url: '/?open=notifications', tag: `response:${id}` });
  }
  return result;
}

const respondSchema = z
  .object({
    response: z.enum(['love', 'maybe_later', 'not_this_one', 'remind_me']),
    remindAt: z.string().datetime({ offset: true }).optional(),
  })
  .refine((b) => (b.response === 'remind_me') === Boolean(b.remindAt), { message: 'a reminder needs a time, and only a reminder takes one', path: ['remindAt'] });

notificationsRouter.post(
  '/outfit-suggestions/:id/respond',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);
    const b = parse(respondSchema, req.body);
    await rateLimit(`respond:${userId}`, 60, 3600);
    const remindAt = b.remindAt ? new Date(b.remindAt) : null;
    if (remindAt) {
      const ahead = remindAt.getTime() - Date.now();
      if (ahead <= 0 || ahead > REMINDER_LIMIT_DAYS * 86_400_000) {
        throw new HttpError(400, `Choose a reminder time within the next ${REMINDER_LIMIT_DAYS} days.`, 'invalid_date');
      }
    }
    const result = await respondAndNotify(userId, id, b.response, remindAt);
    res.json({ ok: true, response: b.response, duplicate: result.duplicate });
  })
);

// Older copies of the app still call this. "like" and clearing an answer are stored without a notice.
notificationsRouter.post(
  '/outfit-suggestions/:id/react',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);
    const { reaction } = parse(z.object({ reaction: z.enum(['love', 'like', 'maybe_later']).nullable() }), req.body);
    if (reaction === 'love' || reaction === 'maybe_later') await respondAndNotify(userId, id, reaction, null);
    else {
      await tx(async (q) => {
        const s = await ownSuggestion(q, userId, id);
        const m = await resolveWorkspaceMember(userId, null, q);
        if (!canReadOwner(userId, s.sender_id, m)) {
          throw new HttpError(403, 'You are no longer connected with the sender.', 'not_a_member');
        }
        await q`UPDATE outfit_suggestions SET reaction = ${reaction} WHERE id = ${id}`;
        await markSuggestionSeen(q, userId, id);
        await bumpUser(q, userId);
        await bumpUser(q, s.sender_id);
      });
    }
    res.json({ ok: true, reaction });
  })
);

notificationsRouter.post(
  '/outfit-suggestions/:id/save',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);
    const saved = await tx(async (q) => {
      const s = await ownSuggestion(q, userId, id);
      if (s.saved_outfit_id) return { id: s.saved_outfit_id as string, already: true };
      const m = await resolveWorkspaceMember(userId, null, q);
      if (!canReadOwner(userId, s.sender_id, m)) throw new HttpError(403, 'You are no longer connected with the sender.', 'not_a_member');
      const [o] = await q`SELECT * FROM outfits WHERE id = ${s.outfit_id}`;
      if (!o) throw new HttpError(404, 'This outfit no longer exists.', 'not_found');
      // Their pick was one of my own fits: there is nothing to copy.
      if (o.owner_user_id === userId) return { id: o.id as string, already: true };
      const savedNotes = o.is_temporary
        ? (o.notes ? `${o.notes}` : `Created by your partner: "${s.message}"`).slice(0, 1000)
        : `Suggested by your partner: "${s.message}"`.slice(0, 1000);
      const [copy] = await q`
        INSERT INTO outfits (owner_user_id, name, occasion, item_ids, notes)
        VALUES (${userId}, ${o.name}, ${s.occasion === NO_OCCASION ? o.occasion : s.occasion}, ${o.item_ids}::uuid[], ${savedNotes})
        RETURNING id`;
      await q`UPDATE outfit_suggestions SET saved_outfit_id = ${copy.id} WHERE id = ${id}`;
      await q`UPDATE notifications SET read_at = coalesce(read_at, now()) WHERE recipient_id = ${userId} AND dedupe_key = ${`outfit_suggestion:${id}`}`;
      await bumpUser(q, userId);
      return { id: copy.id as string, already: false };
    });
    res.json({ ok: true, savedOutfitId: saved.id, already: saved.already });
  })
);

// ── Partner Chat Threads (Care Check-ins & multi-chat foundation) ──────────
notificationsRouter.get(
  '/chat-preferences',
  handler(async (req, res) => {
    const userId = me(req);
    const [row] = await sql`
      SELECT chat_theme, chat_notifications_enabled
      FROM reminder_preferences
      WHERE user_id = ${userId}`;
    res.json({
      chatTheme: (row?.chat_theme as 'default' | 'him_blue' | 'her_pink') ?? 'default',
      chatNotificationsEnabled: row ? Boolean(row.chat_notifications_enabled) : true,
    });
  })
);

notificationsRouter.put(
  '/chat-preferences',
  handler(async (req, res) => {
    const userId = me(req);
    const b = parse(
      z.object({
        chatTheme: z.enum(['default', 'him_blue', 'her_pink']).optional(),
        chatNotificationsEnabled: z.boolean().optional(),
      }),
      req.body
    );
    const [row] = await sql`
      INSERT INTO reminder_preferences (user_id, chat_theme, chat_notifications_enabled)
      VALUES (
        ${userId},
        ${b.chatTheme ?? 'default'},
        ${b.chatNotificationsEnabled ?? true}
      )
      ON CONFLICT (user_id) DO UPDATE SET
        chat_theme = coalesce(${b.chatTheme ?? null}, reminder_preferences.chat_theme),
        chat_notifications_enabled = coalesce(${b.chatNotificationsEnabled ?? null}, reminder_preferences.chat_notifications_enabled),
        updated_at = now()
      RETURNING chat_theme, chat_notifications_enabled`;
    res.json({
      chatTheme: (row.chat_theme as 'default' | 'him_blue' | 'her_pink') ?? 'default',
      chatNotificationsEnabled: Boolean(row.chat_notifications_enabled),
    });
  })
);

notificationsRouter.put(
  '/chat-presence',
  handler(async (req, res) => {
    const userId = me(req);
    const { threadId } = parse(z.object({ threadId: zUuid.nullable() }), req.body);
    await sql`
      INSERT INTO reminder_preferences (user_id, active_thread_id, active_thread_seen_at)
      VALUES (${userId}, ${threadId}, CASE WHEN ${threadId}::uuid IS NULL THEN NULL ELSE now() END)
      ON CONFLICT (user_id) DO UPDATE SET
        active_thread_id = ${threadId},
        active_thread_seen_at = CASE WHEN ${threadId}::uuid IS NULL THEN NULL ELSE now() END,
        updated_at = now()`;
    res.json({ ok: true });
  })
);

notificationsRouter.get(
  '/threads',
  handler(async (req, res) => {
    const userId = me(req);
    const m = await resolveWorkspaceMember(userId);
    if (!m) {
      res.json({ threads: [] });
      return;
    }

    const [partnerProfile] = m.partnerId
      ? await sql`SELECT display_name, gender, avatar_media_id FROM user_profiles WHERE user_id = ${m.partnerId}`
      : [];
    const partnerName = (partnerProfile?.display_name as string) || 'Your partner';
    const partnerGender = (partnerProfile?.gender as 'male' | 'female' | null) ?? null;
    const avatarMap = partnerProfile?.avatar_media_id
      ? await signMedia([partnerProfile.avatar_media_id as string])
      : new Map<string, string>();
    const partnerPhotoUrl =
      (partnerProfile?.avatar_media_id && avatarMap.get(partnerProfile.avatar_media_id as string)) || null;

    const rows = await sql`
      SELECT t.id, t.topic_type, t.title, t.context_ref, t.last_message_at,
             lm.body AS last_message, lm.sender_id AS last_sender_id,
             (SELECT count(*)::int FROM notifications n
              WHERE n.recipient_id = ${userId} AND n.thread_id = t.id
                AND n.read_at IS NULL AND n.deleted_at IS NULL) AS unread_count
      FROM chat_threads t
      LEFT JOIN LATERAL (
        SELECT body, sender_id FROM chat_messages
        WHERE thread_id = t.id
        ORDER BY created_at DESC LIMIT 1
      ) lm ON true
      WHERE t.workspace_id = ${m.workspaceId}
      ORDER BY t.last_message_at DESC
      LIMIT 40`;

    res.json({
      threads: rows.map((r) => ({
        id: r.id,
        topicType: r.topic_type,
        title: r.title || 'Chat',
        contextRef: r.context_ref || '',
        lastMessageAt: iso(r.last_message_at),
        lastMessage: (r.last_message as string | null) ?? null,
        lastSenderId: (r.last_sender_id as string | null) ?? null,
        partnerName,
        partnerGender,
        partnerPhotoUrl,
        unreadCount: Number(r.unread_count ?? 0),
      })),
    });
  })
);

const careReplySchema = z.object({
  sourceNotificationId: zUuid,
  message: z.string().trim().min(1).max(500),
});

/** Turn 2: Partner replies normally to a care note — stays a normal notification without opening a chat yet. */
notificationsRouter.post(
  '/care-reply',
  handler(async (req, res) => {
    const userId = me(req);
    await rateLimit(`care_reply:${userId}`, 30, 3600);
    const b = parse(careReplySchema, req.body);

    const outcome = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      if (!m.partnerId) throw new HttpError(409, 'Connect with your partner first.', 'no_partner');
      const [src] = await q`
        SELECT id, sender_id, payload
        FROM notifications
        WHERE id = ${b.sourceNotificationId} AND recipient_id = ${userId} AND type = 'cycle_care_checkin' AND deleted_at IS NULL`;
      if (!src) throw new HttpError(404, 'Notification not found.', 'not_found');

      const [senderProfile] = await q`SELECT display_name FROM user_profiles WHERE user_id = ${userId}`;
      const senderName = (senderProfile?.display_name as string) || 'Your partner';
      const srcPayload = (src.payload as Record<string, unknown>) || {};
      const originalMessage = typeof srcPayload.message === 'string' ? srcPayload.message : '';
      const originalSenderId =
        typeof srcPayload.senderId === 'string'
          ? srcPayload.senderId
          : (src.sender_id as string | null) || m.partnerId;

      await q`
        UPDATE notifications
        SET read_at = coalesce(read_at, now()),
            payload = payload || ${JSON.stringify({ replied: true })}::jsonb
        WHERE id = ${src.id} AND recipient_id = ${userId}`;

      const dedupeKey = `care_reply:${src.id}:${Date.now()}`;
      const nextPayload = {
        stage: 'replied',
        senderId: userId,
        senderName,
        message: b.message,
        originalMessage,
        originalSenderId,
        date: typeof srcPayload.date === 'string' ? srcPayload.date : new Date().toISOString().slice(0, 10),
      };

      await q`
        INSERT INTO notifications (recipient_id, sender_id, type, payload, dedupe_key)
        VALUES (
          ${m.partnerId},
          ${userId},
          'cycle_care_checkin',
          ${JSON.stringify(nextPayload)}::jsonb,
          ${dedupeKey}
        )`;
      await bumpUser(q, m.partnerId);
      await bumpUser(q, userId);

      return { partnerId: m.partnerId, senderName };
    });

    await sendPush(outcome.partnerId, {
      title: b.message,
      body: '',
      url: '/?open=notifications',
      tag: `care-reply:${userId}`,
    }).catch(() => undefined);

    res.status(201).json({ ok: true });
  })
);

const createThreadSchema = z.object({
  topicType: z.enum(['care_checkin', 'general', 'date_request']).default('general'),
  title: z.string().trim().max(120).optional(),
  contextRef: z.string().trim().max(80).optional(),
  seedMessage: z.string().trim().max(500).optional(),
  seedSenderId: zUuid.optional(),
  seedMessages: z
    .array(
      z.object({
        senderId: zUuid.optional(),
        body: z.string().trim().min(1).max(500),
      })
    )
    .max(10)
    .optional(),
  initialMessage: z.string().trim().min(1).max(500),
  sourceNotificationId: zUuid.optional(),
});

notificationsRouter.post(
  '/threads',
  handler(async (req, res) => {
    const userId = me(req);
    await rateLimit(`chat_thread:${userId}`, 30, 3600);
    const b = parse(createThreadSchema, req.body);

    const outcome = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      if (!m.partnerId) throw new HttpError(409, 'Connect with your partner first.', 'no_partner');
      const [senderProfile] = await q`SELECT display_name FROM user_profiles WHERE user_id = ${userId}`;
      const senderName = (senderProfile?.display_name as string) || 'Your partner';
      const title = b.title?.trim() || (b.topicType === 'care_checkin' ? 'Period Care Note' : 'Chat');

      const [thread] = await q`
        INSERT INTO chat_threads (workspace_id, topic_type, title, context_ref, created_by)
        VALUES (${m.workspaceId}, ${b.topicType}, ${title}, ${b.contextRef ?? ''}, ${userId})
        RETURNING id, topic_type, title, context_ref, last_message_at`;

      const seeds =
        b.seedMessages && b.seedMessages.length > 0
          ? b.seedMessages
          : b.seedMessage && b.seedMessage.trim()
            ? [{ senderId: b.seedSenderId, body: b.seedMessage.trim() }]
            : [];

      let srcNotifSenderId: string | null = null;
      if (b.sourceNotificationId) {
        const [srcN] = await q`
          SELECT sender_id FROM notifications
          WHERE id = ${b.sourceNotificationId} AND recipient_id = ${userId} AND deleted_at IS NULL`;
        if (srcN?.sender_id) srcNotifSenderId = srcN.sender_id as string;
        await q`
          UPDATE notifications SET thread_id = ${thread.id}, read_at = coalesce(read_at, now())
          WHERE id = ${b.sourceNotificationId} AND recipient_id = ${userId}`;
      }

      const baseMs = Date.now() - seeds.length * 10;
      for (let idx = 0; idx < seeds.length; idx++) {
        const s = seeds[idx];
        // Only attribute a seed message to the partner when backed by a verified incoming notification from them.
        const seedAuthor =
          s.senderId === m.partnerId && srcNotifSenderId === m.partnerId ? m.partnerId : userId;
        const ts = new Date(baseMs + idx * 10).toISOString();
        await q`
          INSERT INTO chat_messages (thread_id, sender_id, body, created_at)
          VALUES (${thread.id}, ${seedAuthor}, ${s.body}, ${ts}::timestamptz)`;
      }

      const msgTs = new Date(baseMs + seeds.length * 10 + 5).toISOString();
      const [msg] = await q`
        INSERT INTO chat_messages (thread_id, sender_id, body, created_at)
        VALUES (${thread.id}, ${userId}, ${b.initialMessage}, ${msgTs}::timestamptz)
        RETURNING id, thread_id, sender_id, body, created_at`;

      const [partnerPref] = await q`
        SELECT coalesce(chat_notifications_enabled, true) AS chat_notifications_enabled
        FROM reminder_preferences WHERE user_id = ${m.partnerId}`;
      const notifyPartner = partnerPref ? Boolean(partnerPref.chat_notifications_enabled) : true;

      if (notifyPartner) {
        const dedupeKey = `thread_msg:${msg.id}`;
        await q`
          INSERT INTO notifications (recipient_id, sender_id, type, thread_id, payload, dedupe_key)
          VALUES (
            ${m.partnerId},
            ${userId},
            'thread_message',
            ${thread.id},
            ${JSON.stringify({
              senderName,
              message: b.initialMessage,
              threadTitle: title,
              threadId: thread.id,
            })}::jsonb,
            ${dedupeKey}
          )`;
      }
      await bumpUser(q, m.partnerId);
      await bumpUser(q, userId);

      return {
        threadId: thread.id as string,
        partnerId: m.partnerId,
        notifyPartner,
        senderName,
        title,
        message: {
          id: msg.id as string,
          threadId: thread.id as string,
          senderId: userId,
          senderName,
          body: msg.body as string,
          createdAt: iso(msg.created_at) as string,
        },
      };
    });

    if (outcome.notifyPartner) {
      await sendPush(outcome.partnerId, {
        title: b.initialMessage,
        body: '',
        url: `/?open=notifications&thread=${outcome.threadId}`,
        tag: `thread-msg:${outcome.message.id}`,
      }).catch(() => undefined);
    }

    res.status(201).json({ threadId: outcome.threadId, message: outcome.message });
  })
);

notificationsRouter.get(
  '/threads/:id',
  handler(async (req, res) => {
    const userId = me(req);
    const id = parse(zUuid, req.params.id);
    const m = await requireMembership(userId);

    const [thread] = await sql`
      SELECT id, workspace_id, topic_type, title, context_ref, last_message_at
      FROM chat_threads WHERE id = ${id}`;
    if (!thread || thread.workspace_id !== m.workspaceId) {
      throw new HttpError(404, 'Conversation not found.', 'not_found');
    }

    const msgRows = await sql`
      SELECT * FROM (
        SELECT m.id, m.thread_id, m.sender_id, m.body, m.created_at, m.reply_to_id,
               coalesce(up.display_name, 'DuoSync') AS sender_name,
               rm.sender_id AS reply_sender_id, rm.body AS reply_body,
               coalesce(rup.display_name, 'DuoSync') AS reply_sender_name
        FROM chat_messages m
        LEFT JOIN user_profiles up ON up.user_id = m.sender_id
        LEFT JOIN chat_messages rm ON rm.id = m.reply_to_id
        LEFT JOIN user_profiles rup ON rup.user_id = rm.sender_id
        WHERE m.thread_id = ${id}
        ORDER BY m.created_at DESC
        LIMIT 150
      ) latest
      ORDER BY latest.created_at ASC`;

    // Clear unread badge and mark caller present inside this thread
    const cleared = await sql`
      UPDATE notifications SET read_at = now()
      WHERE recipient_id = ${userId} AND thread_id = ${id} AND read_at IS NULL
      RETURNING id`;
    await sql`
      INSERT INTO reminder_preferences (user_id, active_thread_id, active_thread_seen_at)
      VALUES (${userId}, ${id}, now())
      ON CONFLICT (user_id) DO UPDATE SET
        active_thread_id = ${id},
        active_thread_seen_at = now(),
        updated_at = now()`;
    if (cleared.length > 0) await bumpUser(sql, userId);

    res.json({
      thread: {
        id: thread.id,
        topicType: thread.topic_type,
        title: thread.title || 'Chat',
        contextRef: thread.context_ref || '',
        lastMessageAt: iso(thread.last_message_at),
      },
      messages: msgRows.map((r) => ({
        id: r.id,
        threadId: r.thread_id,
        senderId: r.sender_id,
        senderName: r.sender_name,
        body: r.body,
        replyTo: r.reply_to_id && r.reply_body
          ? {
              id: r.reply_to_id as string,
              senderId: r.reply_sender_id as string,
              senderName: r.reply_sender_name as string,
              body: r.reply_body as string,
            }
          : null,
        createdAt: iso(r.created_at),
      })),
    });
  })
);

notificationsRouter.post(
  '/threads/:id/messages',
  handler(async (req, res) => {
    const userId = me(req);
    const threadId = parse(zUuid, req.params.id);
    await rateLimit(`chat_msg:${userId}`, 60, 3600);
    const { body, replyToId } = parse(
      z.object({
        body: z.string().trim().min(1).max(500),
        replyToId: zUuid.nullable().optional(),
      }),
      req.body
    );

    const outcome = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      const [thread] = await q`
        SELECT id, workspace_id, title FROM chat_threads WHERE id = ${threadId} FOR UPDATE`;
      if (!thread || thread.workspace_id !== m.workspaceId) {
        throw new HttpError(404, 'Conversation not found.', 'not_found');
      }

      let replyTo: { id: string; senderId: string; senderName: string; body: string } | null = null;
      if (replyToId) {
        const [ref] = await q`
          SELECT cm.id, cm.sender_id, cm.body, coalesce(up.display_name, 'DuoSync') AS sender_name
          FROM chat_messages cm
          LEFT JOIN user_profiles up ON up.user_id = cm.sender_id
          WHERE cm.id = ${replyToId} AND cm.thread_id = ${threadId}`;
        if (ref) {
          replyTo = {
            id: ref.id as string,
            senderId: ref.sender_id as string,
            senderName: ref.sender_name as string,
            body: ref.body as string,
          };
        }
      }

      const [senderProfile] = await q`SELECT display_name FROM user_profiles WHERE user_id = ${userId}`;
      const senderName = (senderProfile?.display_name as string) || 'Your partner';
      const [msg] = await q`
        INSERT INTO chat_messages (thread_id, sender_id, body, reply_to_id)
        VALUES (${threadId}, ${userId}, ${body}, ${replyTo?.id ?? null})
        RETURNING id, thread_id, sender_id, body, created_at`;
      await q`UPDATE chat_threads SET last_message_at = now() WHERE id = ${threadId}`;

      // Keep sender present inside active thread
      await q`
        INSERT INTO reminder_preferences (user_id, active_thread_id, active_thread_seen_at)
        VALUES (${userId}, ${threadId}, now())
        ON CONFLICT (user_id) DO UPDATE SET
          active_thread_id = ${threadId},
          active_thread_seen_at = now(),
          updated_at = now()`;

      let notifyPartner = false;
      if (m.partnerId) {
        const [partnerPref] = await q`
          SELECT active_thread_id, active_thread_seen_at,
                 coalesce(chat_notifications_enabled, true) AS chat_notifications_enabled
          FROM reminder_preferences
          WHERE user_id = ${m.partnerId}`;
        const partnerInThisChat =
          partnerPref?.active_thread_id === threadId &&
          partnerPref?.active_thread_seen_at &&
          Date.now() - new Date(partnerPref.active_thread_seen_at as string | Date).getTime() < 90_000;
        const notificationsAllowed = partnerPref ? Boolean(partnerPref.chat_notifications_enabled) : true;
        notifyPartner = !partnerInThisChat && notificationsAllowed;

        if (notifyPartner) {
          const title = (thread.title as string) || 'Chat';
          await q`
            INSERT INTO notifications (recipient_id, sender_id, type, thread_id, payload, dedupe_key)
            VALUES (
              ${m.partnerId},
              ${userId},
              'thread_message',
              ${threadId},
              ${JSON.stringify({
                senderName,
                message: body,
                threadTitle: title,
                threadId,
              })}::jsonb,
              ${`thread_msg:${msg.id}`}
            )`;
        }
        await bumpUser(q, m.partnerId);
      }
      await bumpUser(q, userId);

      return {
        partnerId: notifyPartner ? m.partnerId : null,
        senderName,
        message: {
          id: msg.id as string,
          threadId: msg.thread_id as string,
          senderId: userId,
          senderName,
          body: msg.body as string,
          replyTo,
          createdAt: iso(msg.created_at) as string,
        },
      };
    });

    if (outcome.partnerId) {
      await sendPush(outcome.partnerId, {
        title: body,
        body: '',
        url: `/?open=notifications&thread=${threadId}`,
        tag: `thread-msg:${outcome.message.id}`,
      }).catch(() => undefined);
    }

    res.status(201).json({ ok: true, message: outcome.message });
  })
);

notificationsRouter.post(
  '/:id/archive',
  handler(async (req, res) => {
    const userId = me(req);
    await ensureNotificationArchiveColumn();
    const id = parse(zUuid, req.params.id);
    const rows = await tx(async (q) => {
      const r = await q`UPDATE notifications SET archived_at = coalesce(archived_at, now()), read_at = coalesce(read_at, now())
                        WHERE id = ${id} AND recipient_id = ${userId} AND deleted_at IS NULL RETURNING id`;
      if (r[0]) await bumpUser(q, userId);
      return r;
    });
    if (!rows[0]) throw new HttpError(404, 'Not found.', 'not_found');
    res.json({ ok: true });
  })
);

notificationsRouter.post(
  '/:id/unarchive',
  handler(async (req, res) => {
    const userId = me(req);
    await ensureNotificationArchiveColumn();
    const id = parse(zUuid, req.params.id);
    const rows = await tx(async (q) => {
      const r = await q`UPDATE notifications
                        SET archived_at = NULL,
                            read_at = CASE WHEN type = 'thread_message' THEN NULL ELSE read_at END
                        WHERE id = ${id} AND recipient_id = ${userId} AND deleted_at IS NULL RETURNING id`;
      if (r[0]) await bumpUser(q, userId);
      return r;
    });
    if (!rows[0]) throw new HttpError(404, 'Not found.', 'not_found');
    res.json({ ok: true });
  })
);

notificationsRouter.delete(
  '/threads/:id/messages/:msgId',
  handler(async (req, res) => {
    const userId = me(req);
    const threadId = parse(zUuid, req.params.id);
    const msgId = parse(zUuid, req.params.msgId);
    await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      const [thread] = await q`SELECT id, workspace_id, created_at FROM chat_threads WHERE id = ${threadId} FOR UPDATE`;
      if (!thread || thread.workspace_id !== m.workspaceId) {
        throw new HttpError(404, 'Conversation not found.', 'not_found');
      }
      const [msg] = await q`
        SELECT id, sender_id FROM chat_messages WHERE id = ${msgId} AND thread_id = ${threadId} FOR UPDATE`;
      if (!msg) throw new HttpError(404, 'Message not found.', 'not_found');
      if (msg.sender_id !== userId) {
        throw new HttpError(403, 'You can only delete your own messages.', 'forbidden');
      }
      await q`UPDATE chat_messages SET reply_to_id = NULL WHERE reply_to_id = ${msgId}`;
      await q`DELETE FROM notifications WHERE thread_id = ${threadId} AND dedupe_key = ${`thread_msg:${msgId}`}`;
      await q`DELETE FROM chat_messages WHERE id = ${msgId}`;
      const [latest] = await q`
        SELECT created_at FROM chat_messages WHERE thread_id = ${threadId} ORDER BY created_at DESC LIMIT 1`;
      await q`
        UPDATE chat_threads
        SET last_message_at = ${latest ? latest.created_at : thread.created_at}
        WHERE id = ${threadId}`;
      await bumpUser(q, userId);
      if (m.partnerId) await bumpUser(q, m.partnerId);
    });
    res.json({ ok: true });
  })
);

notificationsRouter.post(
  '/:id/archive',
  handler(async (req, res) => {
    const userId = me(req);
    await ensureNotificationArchiveColumn();
    const id = parse(zUuid, req.params.id);
    const rows = await tx(async (q) => {
      const r = await q`UPDATE notifications SET archived_at = coalesce(archived_at, now()), read_at = coalesce(read_at, now())
                        WHERE id = ${id} AND recipient_id = ${userId} AND deleted_at IS NULL RETURNING id`;
      if (r[0]) await bumpUser(q, userId);
      return r;
    });
    if (!rows[0]) throw new HttpError(404, 'Not found.', 'not_found');
    res.json({ ok: true });
  })
);

notificationsRouter.post(
  '/:id/unarchive',
  handler(async (req, res) => {
    const userId = me(req);
    await ensureNotificationArchiveColumn();
    const id = parse(zUuid, req.params.id);
    const rows = await tx(async (q) => {
      const r = await q`UPDATE notifications
                        SET archived_at = NULL,
                            read_at = CASE WHEN type = 'thread_message' THEN NULL ELSE read_at END
                        WHERE id = ${id} AND recipient_id = ${userId} AND deleted_at IS NULL RETURNING id`;
      if (r[0]) await bumpUser(q, userId);
      return r;
    });
    if (!rows[0]) throw new HttpError(404, 'Not found.', 'not_found');
    res.json({ ok: true });
  })
);

notificationsRouter.delete(
  '/threads/:id',
  handler(async (req, res) => {
    const userId = me(req);
    const threadId = parse(zUuid, req.params.id);
    await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      const [thread] = await q`SELECT id, workspace_id FROM chat_threads WHERE id = ${threadId} FOR UPDATE`;
      if (!thread || thread.workspace_id !== m.workspaceId) {
        throw new HttpError(404, 'Conversation not found.', 'not_found');
      }
      await q`UPDATE reminder_preferences SET active_thread_id = NULL WHERE active_thread_id = ${threadId}`;
      await q`DELETE FROM notifications WHERE thread_id = ${threadId}`;
      await q`DELETE FROM chat_threads WHERE id = ${threadId}`;
      await bumpWorkspace(q, m.workspaceId);
      await bumpUser(q, userId);
      if (m.partnerId) await bumpUser(q, m.partnerId);
    });
    res.json({ ok: true });
  })
);
