import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { Sql, sql, tx } from './db.js';
import { AuthenticatedRequest, auth, requireAuth } from './authn.js';
import { OwnedRow, bumpUser, canReadOwner, canReadRow, canWriteRow, requireMembership, resolveWorkspaceMember } from './membership.js';
import { HttpError, handler, parse, rateLimit, zUuid } from './security.js';
import { iso } from './serialize.js';
import { signMedia } from './media.js';
import { sendPush } from './pushDelivery.js';

export const notificationsRouter = Router();
notificationsRouter.use(requireAuth);

const me = (req: unknown) => auth(req as AuthenticatedRequest).userId;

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
      const [outfit] = await q`SELECT * FROM outfits WHERE id = ${b.outfitId}`;
      // You can wear your own or a shared fit. You can suggest any fit you can see, including your partner's.
      const allowed = b.intent === 'wearing' ? canWriteRow : canReadRow;
      if (!outfit || !allowed(userId, outfit as OwnedRow, m)) {
        throw new HttpError(404, b.intent === 'wearing' ? 'Choose one of your own or shared fits.' : 'Choose a fit you can see.', 'not_found');
      }

      let message: string;
      let source: 'custom' | 'template';
      let templateId: string | null = null;
      if (b.message) {
        message = b.message;
        source = 'custom';
      } else if (b.intent === 'wearing') {
        message = WEARING_NOTE;
        source = 'custom';
      } else if (b.templateId) {
        const [t] = await q`SELECT id, body FROM notification_templates
                            WHERE id = ${b.templateId} AND kind = 'outfit_suggestion' AND sender_gender = ${gender} AND active`;
        if (!t) throw new HttpError(400, 'That suggested message is not available.', 'invalid_template');
        message = t.body;
        source = 'template';
        templateId = t.id;
      } else {
        const t = await pickTemplate(q, userId, recipientId, gender, b.occasion);
        message = t.body;
        source = 'template';
        templateId = t.id;
      }

      // Double-tap / retry protection: an identical suggestion in the last two minutes is returned, not re-sent.
      const [dup] = await q`
        SELECT id FROM outfit_suggestions
        WHERE sender_id = ${userId} AND recipient_id = ${recipientId} AND outfit_id = ${b.outfitId}
          AND occasion = ${occasion} AND message = ${message} AND created_at > now() - interval '2 minutes'
        ORDER BY created_at DESC LIMIT 1`;
      if (dup) return { id: dup.id as string, duplicate: true, message, push: null };

      const [s] = await q`
        INSERT INTO outfit_suggestions (workspace_id, sender_id, recipient_id, outfit_id, occasion, message, message_source, template_id)
        VALUES (${m.workspaceId}, ${userId}, ${recipientId}, ${b.outfitId}, ${occasion}, ${message}, ${source}, ${templateId})
        RETURNING id`;
      const [sender] = await q`SELECT display_name FROM user_profiles WHERE user_id = ${userId}`;
      await q`
        INSERT INTO notifications (recipient_id, sender_id, type, payload, dedupe_key)
        VALUES (${recipientId}, ${userId}, 'outfit_suggestion',
          ${JSON.stringify({ suggestionId: s.id, intent: b.intent, outfitId: outfit.id, outfitName: outfit.name, occasion: b.occasion, message, senderName: sender?.display_name ?? '' })}::jsonb,
          ${`outfit_suggestion:${s.id}`})
        ON CONFLICT (recipient_id, dedupe_key) DO NOTHING`;
      await bumpUser(q, recipientId);
      await bumpUser(q, userId);
      const name = (sender?.display_name as string) || 'Your partner';
      const push = {
        to: recipientId,
        title: b.intent === 'wearing' ? `${name} is wearing this` : `${name} wants you to wear this`,
        body: message,
        url: '/?open=notifications',
        tag: `suggestion:${s.id}`,
      };
      return { id: s.id as string, duplicate: false, message, push };
    });
    const { push, ...reply } = result;
    if (push) await sendPush(push.to, push);
    res.status(reply.duplicate ? 200 : 201).json(reply);
  })
);

// ── Inbox ──────────────────────────────────────────────────────────────────
notificationsRouter.get(
  '/',
  handler(async (req, res) => {
    const userId = me(req);
    const limit = Math.min(Number(req.query.limit) || 50, 100);
    const m = await resolveWorkspaceMember(userId);
    const rows = await sql`
      SELECT n.id, n.type, n.payload, n.read_at, n.created_at, n.sender_id,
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
      ORDER BY n.created_at DESC LIMIT ${limit}`;

    // Outfit previews are only exposed while the sender is still this user's partner.
    const outfitIds = rows.filter((r) => r.outfit_id && canReadOwner(userId, r.sender_id, m)).map((r) => r.outfit_id);
    const outfits = outfitIds.length ? await sql`SELECT id, owner_user_id, name, item_ids FROM outfits WHERE id = ANY(${outfitIds}::uuid[])` : [];
    const itemIds = [...new Set(outfits.flatMap((o) => o.item_ids as string[]))];
    const items = itemIds.length
      ? await sql`SELECT id, name, image_media_id, category
                  FROM wardrobe_items WHERE id = ANY(${itemIds}::uuid[])`
      : [];
    // Only items of an outfit the viewer may see (sender is still the partner) are signed.
    const thumbUrls = await signMedia(items.map((i) => i.image_media_id));
    const itemById = new Map<string, { id: string; name: string; category: string; thumb: string }>(
      items.map((i) => [i.id, { id: i.id, name: i.name, category: i.category, thumb: (i.image_media_id && thumbUrls.get(i.image_media_id)) || '' }])
    );
    const outfitById = new Map(outfits.map((o) => [o.id, o]));

    const suggestionIds = [...new Set(rows.map((r) => r.suggestion_id).filter(Boolean))];
    const history = suggestionIds.length
      ? await sql`SELECT suggestion_id, response, remind_at, reminded_at, cancelled_at, created_at
                  FROM outfit_suggestion_responses WHERE suggestion_id = ANY(${suggestionIds}::uuid[]) ORDER BY created_at, id`
      : [];

    const unread = await sql`SELECT count(*)::int AS n FROM notifications WHERE recipient_id = ${userId} AND read_at IS NULL AND expires_at > now() AND deleted_at IS NULL`;
    res.json({
      unreadCount: unread[0].n,
      notifications: rows.map((r) => {
        const o = r.outfit_id ? outfitById.get(r.outfit_id) : undefined;
        return {
          id: r.id,
          type: r.type,
          read: Boolean(r.read_at),
          createdAt: iso(r.created_at),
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
                ownOutfit: o?.owner_user_id === userId,
                occasion: r.occasion === NO_OCCASION ? '' : r.occasion,
                message: r.message, // stored text, never regenerated
                reaction: r.reaction,
                savedOutfitId: r.saved_outfit_id,
                outfit: o
                  ? {
                      id: o.id,
                      name: o.name,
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
      const [copy] = await q`
        INSERT INTO outfits (owner_user_id, name, occasion, item_ids, notes)
        VALUES (${userId}, ${o.name}, ${s.occasion === NO_OCCASION ? o.occasion : s.occasion}, ${o.item_ids}::uuid[], ${`Suggested by your partner: "${s.message}"`.slice(0, 1000)})
        RETURNING id`;
      await q`UPDATE outfit_suggestions SET saved_outfit_id = ${copy.id} WHERE id = ${id}`;
      await q`UPDATE notifications SET read_at = coalesce(read_at, now()) WHERE recipient_id = ${userId} AND dedupe_key = ${`outfit_suggestion:${id}`}`;
      await bumpUser(q, userId);
      return { id: copy.id as string, already: false };
    });
    res.json({ ok: true, savedOutfitId: saved.id, already: saved.already });
  })
);
