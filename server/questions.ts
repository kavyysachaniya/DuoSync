// Questions & Connection Express router (/api/questions):
// Rule-based Daily 3 allocation (12:00 AM IST), 7 Explore collections + 4 immediate Intimacy levels,
// async reveal-on-open answering (text / Who's More Likely / photo with Drive), atomic Chat handoff, and IST Streaks.
import { Router, type Request } from 'express';
import { z } from 'zod';
import { getAllowedOrigins, getAppUrl } from './config.js';
import { sql, tx, Sql } from './db.js';
import { AuthenticatedRequest, auth, requireAuth } from './authn.js';
import { bumpUser, requireMembership } from './membership.js';
import { purgeMedia, signMedia } from './media.js';
import { buildObjectKey, MAX_MEDIA_BYTES, sniffImageType, storage, storageConfigured } from './storage.js';
import { sendPush, vapidConfig } from './pushDelivery.js';
import { HttpError, handler, parse, rateLimit, zUuid } from './security.js';
import { iso, ymd } from './serialize.js';
import {
  driveDriver,
  ensureQuestionsBranchFolder,
  getWorkspaceDriveSession,
  withDriveSessionRetry,
  withWorkspaceDriveLock,
} from './googleDrive.js';
import {
  INTIMACY_LEVELS,
  INTIMACY_LEVEL_META,
  QUESTION_COLLECTIONS,
  QUESTION_SUBCATEGORIES,
  addIstDays,
  istDaysBetween,
  istMonthYm,
  istYmd,
  type IntimacyLevel,
  type QuestionAnswerDoc,
  type QuestionCatalogItem,
  type QuestionSessionDoc,
  type QuestionSessionSource,
  type QuestionSessionStatus,
  type QuestionStreakDoc,
  type QuestionType,
  type QuestionsOverviewDoc,
} from '../shared/questions.js';

const DAILY_LIMIT = 3;
const PARTIAL_EXPIRY_DAYS = 7;
const EXPIRED_RECYCLE_DAYS = 14;
const COMPLETED_COOLDOWN_MONTHS = 6;

const SAFE_RASTER_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
]);

function normalizeSafeRasterMime(mime: string | null | undefined): string {
  const lower = String(mime || 'image/jpeg').trim().toLowerCase().split(';')[0];
  return SAFE_RASTER_MIMES.has(lower) ? (lower === 'image/jpg' ? 'image/jpeg' : lower) : 'image/jpeg';
}

const zSafeImageMime = z
  .string()
  .trim()
  .max(80)
  .transform((v) => v.toLowerCase().split(';')[0])
  .refine((v) => SAFE_RASTER_MIMES.has(v), 'Unsupported image format. Use JPEG, PNG, WebP, GIF, or HEIC.');

function trustedOrigin(rawOrigin: unknown): string {
  const appBase = getAppUrl();
  if (typeof rawOrigin !== 'string' || !rawOrigin.trim()) return appBase;
  const cleaned = rawOrigin.trim().replace(/\/+$/, '');
  const allowed = new Set([appBase, ...getAllowedOrigins().map((o) => o.replace(/\/+$/, ''))]);
  return allowed.has(cleaned) ? cleaned : appBase;
}

function folderLabelWithId(title: string, fallback: string, id: string): string {
  const clean = (title || fallback).trim().replace(/[\r\n/\\]+/g, ' ').slice(0, 56) || fallback;
  return `${clean} [${id.slice(0, 8)}]`;
}

const collectionMap = new Map(QUESTION_COLLECTIONS.map((c) => [c.slug, c]));
const subcategoryMap = new Map(QUESTION_SUBCATEGORIES.map((s) => [s.slug, s]));

interface CollectionCatalogCache {
  expiresAt: number;
  bankVersion: number;
  countsBySubcategory: Record<string, number>;
}
let collectionsCache: CollectionCatalogCache | null = null;

async function getBankVersionAndCounts(q: Sql = sql): Promise<{ bankVersion: number; countsBySubcategory: Record<string, number> }> {
  const nowMs = Date.now();
  if (collectionsCache && collectionsCache.expiresAt > nowMs) {
    return {
      bankVersion: collectionsCache.bankVersion,
      countsBySubcategory: collectionsCache.countsBySubcategory,
    };
  }
  const [verRows, countRows] = await Promise.all([
    q`SELECT coalesce(max(version), 1)::int AS ver FROM question_bank_versions`,
    q`SELECT subcategory_slug, count(*)::int AS cnt FROM questions WHERE active = true GROUP BY subcategory_slug`,
  ]);
  const counts: Record<string, number> = {};
  for (const r of countRows) counts[r.subcategory_slug as string] = Number(r.cnt ?? 0);
  const bankVersion = Number(verRows[0]?.ver ?? 1);
  collectionsCache = { bankVersion, countsBySubcategory: counts, expiresAt: nowMs + 5 * 60_000 };
  return { bankVersion, countsBySubcategory: counts };
}

/** Expires 7-day stale partial sessions and applies the 14-day recycling cooldown. */
async function expireStaleSessionsForWorkspace(q: Sql, workspaceId: string): Promise<void> {
  const expired = await q`
    UPDATE couple_question_sessions
    SET status = 'expired', updated_at = now()
    WHERE workspace_id = ${workspaceId}
      AND status = 'partial'
      AND expires_at IS NOT NULL
      AND expires_at < now()
    RETURNING question_id`;
  if (expired.length === 0) return;

  for (const row of expired) {
    await q`
      INSERT INTO couple_question_exposure (workspace_id, question_id, last_served_at, cooldown_until, times_served)
      VALUES (${workspaceId}, ${row.question_id}, now(), now() + (${EXPIRED_RECYCLE_DAYS} * interval '1 day'), 1)
      ON CONFLICT (workspace_id, question_id) DO UPDATE SET
        cooldown_until = now() + (${EXPIRED_RECYCLE_DAYS} * interval '1 day')`;
  }
}

/**
 * Builds an 18-card balanced Daily Challenge stack for today without forcing DB writes
 * until a partner actually answers a question (saving Neon compute & letting partners skip freely).
 */
async function loadDailyChallengePool(
  q: Sql,
  workspaceId: string,
  todayIst: string,
  limit = 18
): Promise<QuestionCatalogItem[]> {
  const [candidates, colCompletions] = await Promise.all([
    q`
      SELECT qn.id, qn.collection_slug, qn.subcategory_slug, qn.question_type, qn.intimacy_level,
             qn.prompt, qn.is_surprise_eligible, exp.cooldown_until, exp.last_served_at
      FROM questions qn
      LEFT JOIN couple_question_exposure exp
        ON exp.workspace_id = ${workspaceId} AND exp.question_id = qn.id
      WHERE qn.active = true
        AND NOT EXISTS (
          SELECT 1 FROM couple_question_sessions act
          WHERE act.workspace_id = ${workspaceId}
            AND act.question_id = qn.id
            AND act.status IN ('available', 'partial')
        )`,
    q`
      SELECT qn.collection_slug, count(*)::int AS completed_cnt
      FROM couple_question_sessions cs
      JOIN questions qn ON qn.id = cs.question_id
      WHERE cs.workspace_id = ${workspaceId} AND cs.status = 'completed'
      GROUP BY qn.collection_slug`,
  ]);

  if (candidates.length === 0) return [];
  const completedByCol = new Map<string, number>();
  for (const r of colCompletions) completedByCol.set(r.collection_slug as string, Number(r.completed_cnt ?? 0));
  const nowMs = Date.now();

  const ranked = candidates
    .map((c) => {
      const col = c.collection_slug as string;
      const intimacy = c.intimacy_level as IntimacyLevel | null;
      const hasExposure = Boolean(c.cooldown_until || c.last_served_at);
      const cooldownOk = !c.cooldown_until || new Date(c.cooldown_until as string).getTime() <= nowMs;
      const tier = !hasExposure ? 0 : cooldownOk ? 1 : 2;
      const spicyOffset = intimacy === 'spicy' || intimacy === 'deep_intimacy' ? 18 : 0;
      const compCount = completedByCol.get(col) ?? 0;
      const hash = [...`${todayIst}:${workspaceId}:${c.id}`].reduce((a, ch) => (a * 33 + ch.charCodeAt(0)) >>> 0, 5381);
      const score = tier * 1000 + spicyOffset + Math.min(compCount, 20) * 3 + (hash % 199) * 0.01;
      return { row: c, score };
    })
    .sort((a, b) => a.score - b.score);

  // Interleave evenly across collections so the 18-card challenge stack feels varied & balanced
  const byCol = new Map<string, any[]>();
  for (const item of ranked) {
    const col = item.row.collection_slug as string;
    const arr = byCol.get(col) ?? [];
    arr.push(item.row);
    byCol.set(col, arr);
  }
  const picked: QuestionCatalogItem[] = [];
  const colKeys = Array.from(byCol.keys());
  let round = 0;
  while (picked.length < limit) {
    let added = false;
    for (const col of colKeys) {
      const list = byCol.get(col);
      if (!list || round >= list.length) continue;
      const r = list[round];
      picked.push({
        id: r.id as string,
        collectionSlug: r.collection_slug as string,
        subcategorySlug: r.subcategory_slug as string,
        questionType: r.question_type as QuestionType,
        intimacyLevel: (r.intimacy_level as IntimacyLevel | null) ?? null,
        prompt: r.prompt as string,
        answeredCount: 0,
        activeSessionId: null,
      });
      added = true;
      if (picked.length >= limit) break;
    }
    if (!added) break;
    round++;
  }
  return picked;
}

async function resolveMemberProfiles(q: Sql, workspaceId: string): Promise<Map<string, string>> {
  const rows = await q`
    SELECT wm.user_id, coalesce(nullif(trim(up.display_name), ''), u.email) AS name
    FROM workspace_members wm
    JOIN users u ON u.id = wm.user_id
    LEFT JOIN user_profiles up ON up.user_id = wm.user_id
    WHERE wm.workspace_id = ${workspaceId}`;
  const map = new Map<string, string>();
  for (const r of rows) {
    const raw = String(r.name || 'Partner').trim();
    const label = raw.includes('@') ? raw.split('@')[0] : raw;
    map.set(r.user_id as string, label || 'Partner');
  }
  return map;
}

async function saveQuestionThumb(userId: string, thumbnailData: string | null | undefined): Promise<string | null> {
  if (!thumbnailData || !storageConfigured()) return null;
  const base64 = thumbnailData.replace(/^data:[^;]+;base64,/, '');
  if (!/^[A-Za-z0-9+/=\s]+$/.test(base64)) return null;
  const buf = Buffer.from(base64, 'base64');
  if (buf.length === 0 || buf.length > MAX_MEDIA_BYTES) return null;
  const kind = sniffImageType(buf);
  if (!kind) return null;
  const key = buildObjectKey('question_thumb', userId, kind);
  await storage().put(key, buf, kind);
  try {
    const [row] = await sql`
      INSERT INTO media_objects (owner_user_id, kind, object_key, content_type, byte_size)
      VALUES (${userId}, 'question_thumb', ${key}, ${kind}, ${buf.length})
      RETURNING id`;
    return row.id as string;
  } catch (err) {
    await storage().remove(key).catch(() => undefined);
    throw err;
  }
}

async function loadStreakDoc(q: Sql, workspaceId: string, todayIst: string): Promise<QuestionStreakDoc> {
  const monthYm = istMonthYm(todayIst);
  const yesterday = addIstDays(todayIst, -1);
  const twoDaysAgo = addIstDays(todayIst, -2);
  const monthStart = `${monthYm}-01`;
  const rangeStart = addIstDays(todayIst, -34);

  const [streakRows, recRows, compRows] = await Promise.all([
    q`SELECT current_streak, longest_streak, last_completed_date_ist
      FROM couple_question_streaks WHERE workspace_id = ${workspaceId}`,
    q`SELECT recovered_date_ist FROM couple_streak_recoveries
      WHERE workspace_id = ${workspaceId} AND month_ym = ${monthYm}`,
    q`SELECT to_char(date_ist, 'YYYY-MM-DD') AS d, recovered
      FROM couple_streak_completions
      WHERE workspace_id = ${workspaceId} AND date_ist >= ${rangeStart}::date
      ORDER BY date_ist ASC`,
  ]);

  const st = streakRows[0];
  const lastDate = st?.last_completed_date_ist ? ymd(st.last_completed_date_ist) : null;
  const rawCurrent = Number(st?.current_streak ?? 0);
  const longestStreak = Number(st?.longest_streak ?? 0);
  const recoveryRow = recRows[0];
  const recoveredUsedThisMonth = Boolean(recoveryRow);
  const activeRecoveryDateIst = recoveryRow?.recovered_date_ist ? ymd(recoveryRow.recovered_date_ist) : null;

  let effectiveStreak = 0;
  if (lastDate && rawCurrent > 0) {
    const gap = istDaysBetween(lastDate, todayIst);
    if (gap <= 1) {
      effectiveStreak = rawCurrent;
    } else if (gap === 2 && !recoveredUsedThisMonth && yesterday >= monthStart) {
      // Within 24h recovery window (missed exactly yesterday, monthly token available)
      effectiveStreak = rawCurrent;
    }
  }

  // Fallback recovery check on yesterday's month if today is day 1 of a new month and lastDate === twoDaysAgo
  if (lastDate === twoDaysAgo && istDaysBetween(lastDate, todayIst) === 2 && yesterday < monthStart) {
    const prevMonth = istMonthYm(yesterday);
    const [prevRec] = await q`
      SELECT recovered_date_ist FROM couple_streak_recoveries
      WHERE workspace_id = ${workspaceId} AND month_ym = ${prevMonth}`;
    if (!prevRec && rawCurrent > 0) {
      effectiveStreak = rawCurrent;
    }
  }

  const byDate = new Map<string, boolean>();
  for (const r of compRows) byDate.set(r.d as string, Boolean(r.recovered));

  const recentDays: QuestionStreakDoc['recentDays'] = [];
  for (let i = 34; i >= 0; i--) {
    const d = addIstDays(todayIst, -i);
    recentDays.push({
      dateIst: d,
      completed: byDate.has(d),
      recovered: byDate.get(d) === true,
    });
  }

  return {
    currentStreak: effectiveStreak,
    longestStreak,
    lastCompletedDateIst: lastDate,
    recoveredUsedThisMonth,
    monthYm,
    activeRecoveryDateIst,
    recentDays,
  };
}

/** Updates couple_question_streaks & monthly recovery atomically when a question reaches 'completed'. */
async function recordStreakCompletion(
  q: Sql,
  workspaceId: string,
  sessionId: string,
  todayIst: string
): Promise<QuestionStreakDoc> {
  const [st] = await q`
    SELECT current_streak, longest_streak, last_completed_date_ist
    FROM couple_question_streaks
    WHERE workspace_id = ${workspaceId}
    FOR UPDATE`;

  const lastDate = st?.last_completed_date_ist ? ymd(st.last_completed_date_ist) : null;
  const prevStreak = Number(st?.current_streak ?? 0);
  const prevLongest = Number(st?.longest_streak ?? 0);

  let nextStreak = prevStreak;
  let nextLongest = prevLongest;

  if (!lastDate) {
    nextStreak = 1;
    nextLongest = Math.max(prevLongest, 1);
  } else {
    const gap = istDaysBetween(lastDate, todayIst);
    if (gap <= 0) {
      // Already completed a question today — streak already counted
      nextStreak = Math.max(prevStreak, 1);
    } else if (gap === 1) {
      nextStreak = prevStreak + 1;
      nextLongest = Math.max(prevLongest, nextStreak);
    } else if (gap === 2) {
      const missedDay = addIstDays(todayIst, -1);
      const recoveryMonth = istMonthYm(missedDay);
      const [alreadyUsed] = await q`
        SELECT month_ym FROM couple_streak_recoveries
        WHERE workspace_id = ${workspaceId} AND month_ym = ${recoveryMonth}`;
      if (!alreadyUsed && prevStreak > 0) {
        await q`
          INSERT INTO couple_streak_recoveries (workspace_id, month_ym, recovered_date_ist)
          VALUES (${workspaceId}, ${recoveryMonth}, ${missedDay}::date)
          ON CONFLICT DO NOTHING`;
        await q`
          INSERT INTO couple_streak_completions (workspace_id, date_ist, session_id, recovered)
          VALUES (${workspaceId}, ${missedDay}::date, ${sessionId}, true)
          ON CONFLICT (workspace_id, date_ist) DO NOTHING`;
        nextStreak = prevStreak + 1;
        nextLongest = Math.max(prevLongest, nextStreak);
      } else {
        nextStreak = 1;
        nextLongest = Math.max(prevLongest, 1);
      }
    } else {
      nextStreak = 1;
      nextLongest = Math.max(prevLongest, 1);
    }
  }

  await q`
    INSERT INTO couple_streak_completions (workspace_id, date_ist, session_id, recovered)
    VALUES (${workspaceId}, ${todayIst}::date, ${sessionId}, false)
    ON CONFLICT (workspace_id, date_ist) DO NOTHING`;

  await q`
    INSERT INTO couple_question_streaks (workspace_id, current_streak, longest_streak, last_completed_date_ist, updated_at)
    VALUES (${workspaceId}, ${nextStreak}, ${nextLongest}, ${todayIst}::date, now())
    ON CONFLICT (workspace_id) DO UPDATE SET
      current_streak = excluded.current_streak,
      longest_streak = GREATEST(couple_question_streaks.longest_streak, excluded.longest_streak),
      last_completed_date_ist = GREATEST(couple_question_streaks.last_completed_date_ist, excluded.last_completed_date_ist),
      updated_at = now()`;

  return loadStreakDoc(q, workspaceId, todayIst);
}

/**
 * Hydrates question session rows into typed DTOs.
 * Privacy guard (`revealPartnerOnPartial`):
 * - `overview` / lists ALWAYS pass `false`, hiding partner 1's answer until `status === 'completed'`.
 * - `GET /sessions/:id` passes `true` so Partner 2 sees Partner 1's answer as soon as they open the card.
 */
async function hydrateQuestionSessions(
  q: Sql,
  sessionRows: any[],
  viewerUserId: string,
  memberNames: Map<string, string>,
  revealPartnerOnPartial: boolean
): Promise<QuestionSessionDoc[]> {
  if (sessionRows.length === 0) return [];
  const sessionIds = sessionRows.map((r) => r.id as string);
  const ansRows = await q`
    SELECT id, session_id, user_id, answer_text, selected_partner_id,
           drive_file_id, file_name, mime_type, byte_size, width, height, thumb_media_id,
           answered_at, edited_at
    FROM couple_question_answers
    WHERE session_id = ANY(${sessionIds}::uuid[])
    ORDER BY answered_at ASC`;

  const thumbIds = ansRows.map((a) => a.thumb_media_id as string | null).filter((id): id is string => Boolean(id));
  const thumbUrls = thumbIds.length > 0 ? await signMedia(thumbIds) : new Map<string, string>();

  const ansBySession = new Map<string, any[]>();
  for (const a of ansRows) {
    const arr = ansBySession.get(a.session_id as string) ?? [];
    arr.push(a);
    ansBySession.set(a.session_id as string, arr);
  }

  const toAnswerDoc = (r: any): QuestionAnswerDoc => {
    const uid = r.user_id as string;
    const selId = (r.selected_partner_id as string | null) ?? null;
    const thumbId = (r.thumb_media_id as string | null) ?? null;
    return {
      id: r.id as string,
      sessionId: r.session_id as string,
      userId: uid,
      userName: memberNames.get(uid) || 'Partner',
      answerText: (r.answer_text as string) || '',
      selectedPartnerId: selId,
      selectedPartnerName: selId ? memberNames.get(selId) || 'Partner' : null,
      hasPhoto: Boolean(r.drive_file_id),
      driveFileId: (r.drive_file_id as string | null) ?? null,
      fileName: (r.file_name as string) || '',
      mimeType: (r.mime_type as string) || '',
      byteSize: Number(r.byte_size ?? 0),
      width: r.width !== null && r.width !== undefined ? Number(r.width) : null,
      height: r.height !== null && r.height !== undefined ? Number(r.height) : null,
      thumbnailUrl: thumbId ? (thumbUrls.get(thumbId) ?? null) : null,
      answeredAt: iso(r.answered_at)!,
      editedAt: iso(r.edited_at),
    };
  };

  return sessionRows.map((s) => {
    const colMeta = collectionMap.get(s.collection_slug as string);
    const subMeta = subcategoryMap.get(s.subcategory_slug as string);
    const answers = ansBySession.get(s.id as string) ?? [];
    const mineRaw = answers.find((a) => a.user_id === viewerUserId) ?? null;
    const partnerRaw = answers.find((a) => a.user_id !== viewerUserId) ?? null;
    const status = s.status as QuestionSessionStatus;
    const shouldRevealPartner = status === 'completed' || (revealPartnerOnPartial && status === 'partial');

    return {
      id: s.id as string,
      workspaceId: s.workspace_id as string,
      questionId: s.question_id as string,
      prompt: s.prompt as string,
      questionType: s.question_type as QuestionType,
      collectionSlug: s.collection_slug as string,
      collectionTitle: (s.collection_title as string) || colMeta?.title || 'Questions',
      subcategorySlug: s.subcategory_slug as string,
      subcategoryTitle: (s.subcategory_title as string) || subMeta?.title || 'Prompt',
      intimacyLevel: (s.intimacy_level as IntimacyLevel | null) ?? null,
      source: s.source as QuestionSessionSource,
      allocatedDateIst: s.allocated_date_ist ? ymd(s.allocated_date_ist) : null,
      slotNumber: s.slot_number !== null && s.slot_number !== undefined ? Number(s.slot_number) : null,
      status,
      firstAnsweredBy: (s.first_answered_by as string | null) ?? null,
      firstAnsweredAt: iso(s.first_answered_at),
      completedAt: iso(s.completed_at),
      expiresAt: iso(s.expires_at),
      chatThreadId: (s.chat_thread_id as string | null) ?? null,
      myAnswer: mineRaw ? toAnswerDoc(mineRaw) : null,
      partnerAnswer: partnerRaw && shouldRevealPartner ? toAnswerDoc(partnerRaw) : null,
      partnerAnswered: Boolean(partnerRaw),
      canEditMine: Boolean(mineRaw) && status === 'partial',
      createdAt: iso(s.created_at)!,
      updatedAt: iso(s.updated_at)!,
    };
  });
}

async function fetchSessionById(q: Sql, sessionId: string, workspaceId: string) {
  const [row] = await q`
    SELECT cs.*, qn.prompt, qn.question_type, qn.collection_slug, qn.subcategory_slug, qn.intimacy_level,
           qc.title AS collection_title, qs.title AS subcategory_title
    FROM couple_question_sessions cs
    JOIN questions qn ON qn.id = cs.question_id
    JOIN question_collections qc ON qc.slug = qn.collection_slug
    JOIN question_subcategories qs ON qs.slug = qn.subcategory_slug
    WHERE cs.id = ${sessionId} AND cs.workspace_id = ${workspaceId}`;
  return row ?? null;
}

function formatAnswerForChatSeed(
  questionType: QuestionType,
  answerText: string,
  selectedPartnerName: string | null,
  hasPhoto: boolean
): string {
  const trimmed = answerText.trim();
  if (questionType === 'wml') {
    const pickLine = `Picked: ${selectedPartnerName || 'Partner'}`;
    return trimmed ? `${pickLine}\n“${trimmed}”` : pickLine;
  }
  if (questionType === 'photo') {
    return trimmed ? `📷 Shared a photo\n“${trimmed}”` : '📷 Shared a photo answer';
  }
  if (hasPhoto) {
    return trimmed ? `${trimmed}\n\n📷 Attached a photo` : '📷 Attached a photo';
  }
  return trimmed;
}

export const questionsRouter = Router();
questionsRouter.use(requireAuth);
const me = (req: unknown) => auth(req as AuthenticatedRequest).userId;

// ── 1. Collections & Taxonomy Metadata ──────────────────────────────────────
questionsRouter.get(
  '/collections',
  handler(async (_req, res) => {
    const { bankVersion, countsBySubcategory } = await getBankVersionAndCounts(sql);
    const collections = QUESTION_COLLECTIONS.map((c) => {
      const subcategories = QUESTION_SUBCATEGORIES.filter((s) => s.collectionSlug === c.slug).map((s) => ({
        ...s,
        questionCount: countsBySubcategory[s.slug] ?? 0,
      }));
      const totalQuestions = subcategories.reduce((acc, s) => acc + s.questionCount, 0);
      return {
        ...c,
        totalQuestions,
        subcategories,
      };
    });
    res.setHeader('Cache-Control', 'private, max-age=120');
    res.json({
      bankVersion,
      intimacyLevels: INTIMACY_LEVELS.map((lvl) => ({
        level: lvl,
        ...INTIMACY_LEVEL_META[lvl],
      })),
      collections,
    });
  })
);

// ── 2. Explore Questions Catalog ────────────────────────────────────────────
const exploreQuerySchema = z.object({
  collection: z.string().trim().max(64).optional(),
  subcategory: z.string().trim().max(64).optional(),
  intimacyLevel: z.enum(INTIMACY_LEVELS).optional(),
  questionType: z.enum(['text', 'wml', 'photo']).optional(),
  search: z.string().trim().max(80).optional(),
});

questionsRouter.get(
  '/explore',
  handler(async (req, res) => {
    const userId = me(req);
    const m = await requireMembership(userId);
    const q = parse(exploreQuerySchema, req.query);
    const searchLike = q.search ? `%${q.search}%` : null;

    const rows = await sql`
      SELECT qn.id, qn.collection_slug, qn.subcategory_slug, qn.question_type, qn.intimacy_level, qn.prompt,
             coalesce(comp.cnt, 0)::int AS answered_count,
             act.id AS active_session_id
      FROM questions qn
      LEFT JOIN (
        SELECT question_id, count(*)::int AS cnt
        FROM couple_question_sessions
        WHERE workspace_id = ${m.workspaceId} AND status = 'completed'
        GROUP BY question_id
      ) comp ON comp.question_id = qn.id
      LEFT JOIN couple_question_sessions act
        ON act.workspace_id = ${m.workspaceId}
       AND act.question_id = qn.id
       AND act.status IN ('available', 'partial')
      WHERE qn.active = true
        AND (${q.collection ?? null}::text IS NULL OR qn.collection_slug = ${q.collection ?? null})
        AND (${q.subcategory ?? null}::text IS NULL OR qn.subcategory_slug = ${q.subcategory ?? null})
        AND (${q.intimacyLevel ?? null}::text IS NULL OR qn.intimacy_level = ${q.intimacyLevel ?? null})
        AND (${q.questionType ?? null}::text IS NULL OR qn.question_type = ${q.questionType ?? null})
        AND (${searchLike}::text IS NULL OR qn.prompt ILIKE ${searchLike})
      ORDER BY qn.subcategory_slug ASC, qn.created_at ASC, qn.id ASC
      LIMIT 160`;

    const questions: QuestionCatalogItem[] = rows.map((r) => ({
      id: r.id as string,
      collectionSlug: r.collection_slug as string,
      subcategorySlug: r.subcategory_slug as string,
      questionType: r.question_type as QuestionType,
      intimacyLevel: (r.intimacy_level as IntimacyLevel | null) ?? null,
      prompt: r.prompt as string,
      answeredCount: Number(r.answered_count ?? 0),
      activeSessionId: (r.active_session_id as string | null) ?? null,
    }));

    res.json({ questions });
  })
);

questionsRouter.post(
  '/explore/start',
  handler(async (req, res) => {
    const userId = me(req);
    await rateLimit(`q_explore_start:${userId}`, 60, 600);
    const { questionId } = parse(z.object({ questionId: z.string().trim().min(2).max(80) }), req.body);

    const sessionId = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      await expireStaleSessionsForWorkspace(q, m.workspaceId);

      const [qn] = await q`SELECT id FROM questions WHERE id = ${questionId} AND active = true`;
      if (!qn) throw new HttpError(404, 'Question not found.', 'not_found');

      const [existing] = await q`
        SELECT id FROM couple_question_sessions
        WHERE workspace_id = ${m.workspaceId}
          AND question_id = ${questionId}
          AND status IN ('available', 'partial')
        LIMIT 1`;
      if (existing) return existing.id as string;

      const [created] = await q`
        INSERT INTO couple_question_sessions (workspace_id, question_id, source, initiated_by, status)
        VALUES (${m.workspaceId}, ${questionId}, 'explore', ${userId}, 'available')
        ON CONFLICT DO NOTHING
        RETURNING id`;
      if (created) {
        await q`
          INSERT INTO couple_question_exposure (workspace_id, question_id, last_served_at, cooldown_until, times_served)
          VALUES (${m.workspaceId}, ${questionId}, now(), now() + interval '14 days', 1)
          ON CONFLICT (workspace_id, question_id) DO UPDATE SET
            last_served_at = now(),
            times_served = couple_question_exposure.times_served + 1`;
        return created.id as string;
      }
      const [fallback] = await q`
        SELECT id FROM couple_question_sessions
        WHERE workspace_id = ${m.workspaceId}
          AND question_id = ${questionId}
          AND status IN ('available', 'partial')
        LIMIT 1`;
      return fallback.id as string;
    });

    const m = await requireMembership(userId);
    const row = await fetchSessionById(sql, sessionId, m.workspaceId);
    const names = await resolveMemberProfiles(sql, m.workspaceId);
    const [session] = await hydrateQuestionSessions(sql, row ? [row] : [], userId, names, true);
    res.json({ session });
  })
);

questionsRouter.post(
  '/challenge/start',
  handler(async (req, res) => {
    const userId = me(req);
    await rateLimit(`q_challenge_start:${userId}`, 60, 600);
    const { questionId } = parse(z.object({ questionId: z.string().trim().min(2).max(80) }), req.body);
    const todayIst = istYmd(new Date());

    const sessionId = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      await expireStaleSessionsForWorkspace(q, m.workspaceId);

      const [qn] = await q`SELECT id FROM questions WHERE id = ${questionId} AND active = true`;
      if (!qn) throw new HttpError(404, 'Question not found.', 'not_found');

      const [existing] = await q`
        SELECT id FROM couple_question_sessions
        WHERE workspace_id = ${m.workspaceId}
          AND question_id = ${questionId}
          AND status IN ('available', 'partial')
        LIMIT 1`;
      if (existing) return existing.id as string;

      const [created] = await q`
        INSERT INTO couple_question_sessions (
          workspace_id, question_id, source, allocated_date_ist, slot_number, initiated_by, status
        )
        VALUES (${m.workspaceId}, ${questionId}, 'daily', ${todayIst}::date, NULL, ${userId}, 'available')
        ON CONFLICT DO NOTHING
        RETURNING id`;
      if (created) {
        await q`
          INSERT INTO couple_question_exposure (workspace_id, question_id, last_served_at, cooldown_until, times_served)
          VALUES (${m.workspaceId}, ${questionId}, now(), now() + interval '14 days', 1)
          ON CONFLICT (workspace_id, question_id) DO UPDATE SET
            last_served_at = now(),
            times_served = couple_question_exposure.times_served + 1`;
        return created.id as string;
      }
      const [fallback] = await q`
        SELECT id FROM couple_question_sessions
        WHERE workspace_id = ${m.workspaceId}
          AND question_id = ${questionId}
          AND status IN ('available', 'partial')
        LIMIT 1`;
      return fallback.id as string;
    });

    const m = await requireMembership(userId);
    const row = await fetchSessionById(sql, sessionId, m.workspaceId);
    const names = await resolveMemberProfiles(sql, m.workspaceId);
    const [session] = await hydrateQuestionSessions(sql, row ? [row] : [], userId, names, true);
    res.json({ session });
  })
);

// ── 3. Daily Challenge Overview (Many Swipeable Cards + 3/Day Challenge Quota) ──
questionsRouter.get(
  '/overview',
  handler(async (req, res) => {
    const userId = me(req);
    const todayIst = istYmd(new Date());

    const m = await requireMembership(userId);
    const staleRow = await sql`
      SELECT 1 FROM couple_question_sessions
      WHERE workspace_id = ${m.workspaceId} AND status = 'partial' AND expires_at < now()
      LIMIT 1`;

    if (staleRow.length > 0) {
      await tx((q) => expireStaleSessionsForWorkspace(q, m.workspaceId));
    }

    const [
      { bankVersion },
      memberNames,
      usageRows,
      streak,
      challengePool,
      dailyRows,
      pendingRows,
      exploreRows,
      completedRows,
    ] = await Promise.all([
      getBankVersionAndCounts(sql),
      resolveMemberProfiles(sql, m.workspaceId),
      sql`
        SELECT answered_count::int AS cnt FROM daily_question_usage
        WHERE workspace_id = ${m.workspaceId} AND user_id = ${userId} AND date_ist = ${todayIst}::date`,
      loadStreakDoc(sql, m.workspaceId, todayIst),
      loadDailyChallengePool(sql, m.workspaceId, todayIst, 18),
      sql`
        SELECT cs.*, qn.prompt, qn.question_type, qn.collection_slug, qn.subcategory_slug, qn.intimacy_level,
               qc.title AS collection_title, qs.title AS subcategory_title
        FROM couple_question_sessions cs
        JOIN questions qn ON qn.id = cs.question_id
        JOIN question_collections qc ON qc.slug = qn.collection_slug
        JOIN question_subcategories qs ON qs.slug = qn.subcategory_slug
        WHERE cs.workspace_id = ${m.workspaceId}
          AND cs.source = 'daily'
          AND cs.allocated_date_ist = ${todayIst}::date
          AND cs.status IN ('available', 'partial')
        ORDER BY cs.created_at ASC`,
      // Partner already answered and viewer has NOT yet answered (shown first in Challenge!)
      sql`
        SELECT cs.*, qn.prompt, qn.question_type, qn.collection_slug, qn.subcategory_slug, qn.intimacy_level,
               qc.title AS collection_title, qs.title AS subcategory_title
        FROM couple_question_sessions cs
        JOIN questions qn ON qn.id = cs.question_id
        JOIN question_collections qc ON qc.slug = qn.collection_slug
        JOIN question_subcategories qs ON qs.slug = qn.subcategory_slug
        WHERE cs.workspace_id = ${m.workspaceId}
          AND cs.status = 'partial'
          AND cs.first_answered_by IS NOT NULL
          AND cs.first_answered_by <> ${userId}
        ORDER BY cs.first_answered_at DESC
        LIMIT 25`,
      // Active Explore sessions or prior-day carryover sessions
      sql`
        SELECT cs.*, qn.prompt, qn.question_type, qn.collection_slug, qn.subcategory_slug, qn.intimacy_level,
               qc.title AS collection_title, qs.title AS subcategory_title
        FROM couple_question_sessions cs
        JOIN questions qn ON qn.id = cs.question_id
        JOIN question_collections qc ON qc.slug = qn.collection_slug
        JOIN question_subcategories qs ON qs.slug = qn.subcategory_slug
        WHERE cs.workspace_id = ${m.workspaceId}
          AND cs.status IN ('available', 'partial')
          AND (cs.source = 'explore' OR (cs.source = 'daily' AND cs.allocated_date_ist < ${todayIst}::date))
        ORDER BY cs.updated_at DESC
        LIMIT 20`,
      sql`
        SELECT cs.*, qn.prompt, qn.question_type, qn.collection_slug, qn.subcategory_slug, qn.intimacy_level,
               qc.title AS collection_title, qs.title AS subcategory_title
        FROM couple_question_sessions cs
        JOIN questions qn ON qn.id = cs.question_id
        JOIN question_collections qc ON qc.slug = qn.collection_slug
        JOIN question_subcategories qs ON qs.slug = qn.subcategory_slug
        WHERE cs.workspace_id = ${m.workspaceId}
          AND cs.status = 'completed'
        ORDER BY cs.completed_at DESC
        LIMIT 8`,
    ]);

    const activeDailyRows = dailyRows.filter((r) => r.status !== 'completed');

    // Batch-hydrate with privacy guard (overview NEVER leaks partner's partial answer text)
    const allRows = [...activeDailyRows, ...pendingRows, ...exploreRows, ...completedRows];
    const uniqueById = Array.from(new Map(allRows.map((r) => [r.id as string, r])).values());
    const hydrated = await hydrateQuestionSessions(sql, uniqueById, userId, memberNames, false);
    const byId = new Map(hydrated.map((d) => [d.id, d]));

    const used = Number(usageRows[0]?.cnt ?? 0);
    const overview: QuestionsOverviewDoc = {
      todayIst,
      dailyQuota: { used, limit: DAILY_LIMIT, remaining: Math.max(0, DAILY_LIMIT - used) },
      streak,
      daily3: activeDailyRows.map((r) => byId.get(r.id as string)!).filter(Boolean),
      challengePool,
      pendingFromPartner: pendingRows.map((r) => byId.get(r.id as string)!).filter(Boolean),
      exploreActive: exploreRows
        .filter((r) => r.first_answered_by === null || r.first_answered_by === userId)
        .map((r) => byId.get(r.id as string)!)
        .filter(Boolean),
      recentCompleted: completedRows.map((r) => byId.get(r.id as string)!)
        .filter(Boolean),
      bankVersion,
    };

    res.json({ overview });
  })
);

// ── 4. Open Single Question Session (Reveals Partner 1's Answer if waiting) ──
questionsRouter.get(
  '/sessions/:id',
  handler(async (req, res) => {
    const userId = me(req);
    const sessionId = parse(zUuid, req.params.id);
    const m = await requireMembership(userId);

    const pre = await fetchSessionById(sql, sessionId, m.workspaceId);
    if (!pre) throw new HttpError(404, 'Question session not found.', 'not_found');

    if (pre.status === 'partial' && pre.expires_at && new Date(pre.expires_at as string).getTime() < Date.now()) {
      await tx((q) => expireStaleSessionsForWorkspace(q, m.workspaceId));
    }

    const row = await fetchSessionById(sql, sessionId, m.workspaceId);
    if (!row) throw new HttpError(404, 'Question session not found.', 'not_found');

    const names = await resolveMemberProfiles(sql, m.workspaceId);
    const [session] = await hydrateQuestionSessions(sql, [row], userId, names, true);
    res.json({ session });
  })
);

// ── 5. Submit or Edit Answer (+ Atomic Completion, Chat Handoff, Streak & Push) ──
const answerBodySchema = z.object({
  answerText: z.string().trim().max(2000).optional().default(''),
  selectedPartnerId: zUuid.nullable().optional(),
  driveFileId: z.string().trim().min(4).max(200).nullable().optional(),
  fileName: z.string().trim().max(200).optional().default(''),
  mimeType: zSafeImageMime.optional().default('image/jpeg'),
  byteSize: z.coerce.number().int().min(0).max(250_000_000).optional().default(0),
  width: z.coerce.number().int().positive().max(20000).nullable().optional(),
  height: z.coerce.number().int().positive().max(20000).nullable().optional(),
  thumbnailData: z.string().max(1_000_000).nullable().optional(),
});

async function handleAnswerMutation(req: Request, mode: 'create' | 'edit') {
  const userId = me(req);
  await rateLimit(`q_answer:${userId}`, 90, 3600);
  const sessionId = parse(zUuid, req.params.id);
  const b = parse(answerBodySchema, req.body);
  const todayIst = istYmd(new Date());

  // Verify Drive file before starting Neon DB transaction if photo provided
  const membership = await requireMembership(userId);
  let verifiedDriveFileId: string | null = b.driveFileId ?? null;
  if (verifiedDriveFileId) {
    const driveSession = await getWorkspaceDriveSession(membership.workspaceId);
    if (!driveSession) throw new HttpError(409, 'Google Drive is not connected.', 'drive_not_connected');
    const meta = await driveDriver().getFileMeta(driveSession.accessToken, verifiedDriveFileId);
    if (!meta || meta.trashed) {
      throw new HttpError(400, 'Uploaded question photo could not be verified in Google Drive.', 'invalid_drive_file');
    }
    verifiedDriveFileId = meta.id;
  }

  let newThumbId: string | null = null;
  if (b.thumbnailData) {
    newThumbId = await saveQuestionThumb(userId, b.thumbnailData);
  }

  let oldThumbToPurge: string | null = null;
  let oldDriveFileToTrash: string | null = null;

  try {
    const outcome = await tx(async (q) => {
      const m = await requireMembership(userId, null, q);
      await expireStaleSessionsForWorkspace(q, m.workspaceId);

      const [sess] = await q`
        SELECT cs.*, qn.prompt, qn.question_type, qn.collection_slug, qn.subcategory_slug, qn.intimacy_level,
               qc.title AS collection_title, qs.title AS subcategory_title
        FROM couple_question_sessions cs
        JOIN questions qn ON qn.id = cs.question_id
        JOIN question_collections qc ON qc.slug = qn.collection_slug
        JOIN question_subcategories qs ON qs.slug = qn.subcategory_slug
        WHERE cs.id = ${sessionId} AND cs.workspace_id = ${m.workspaceId}
        FOR UPDATE`;
      if (!sess) throw new HttpError(404, 'Question session not found.', 'not_found');

      if (sess.status === 'expired') {
        throw new HttpError(409, 'This question expired after 7 days without a reply.', 'question_expired');
      }
      if (sess.status === 'completed') {
        throw new HttpError(409, 'Both answers are locked once the question is completed.', 'question_locked');
      }

      const [existingMine] = await q`
        SELECT id, drive_file_id, file_name, mime_type, byte_size, width, height, thumb_media_id
        FROM couple_question_answers
        WHERE session_id = ${sessionId} AND user_id = ${userId}
        FOR UPDATE`;

      if (mode === 'create' && existingMine) {
        throw new HttpError(409, 'You already submitted an answer. Use edit while your partner responds.', 'already_answered');
      }
      if (mode === 'edit' && !existingMine) {
        throw new HttpError(404, 'No existing answer found to edit.', 'not_found');
      }

      const questionType = sess.question_type as QuestionType;
      const finalDriveFileId =
        verifiedDriveFileId ?? (mode === 'edit' ? ((existingMine?.drive_file_id as string | null) ?? null) : null);
      const finalThumbId =
        newThumbId ?? (verifiedDriveFileId ? null : mode === 'edit' ? ((existingMine?.thumb_media_id as string | null) ?? null) : null);
      const finalFileName =
        verifiedDriveFileId ? b.fileName || 'question-photo.jpg' : mode === 'edit' ? ((existingMine?.file_name as string) || '') : '';
      const finalMimeType =
        verifiedDriveFileId
          ? normalizeSafeRasterMime(b.mimeType)
          : mode === 'edit'
            ? ((existingMine?.mime_type as string) || '')
            : '';
      const finalByteSize =
        verifiedDriveFileId ? b.byteSize : mode === 'edit' ? Number(existingMine?.byte_size ?? 0) : 0;
      const finalWidth =
        verifiedDriveFileId ? (b.width ?? null) : mode === 'edit' ? ((existingMine?.width as number | null) ?? null) : null;
      const finalHeight =
        verifiedDriveFileId ? (b.height ?? null) : mode === 'edit' ? ((existingMine?.height as number | null) ?? null) : null;

      if (mode === 'edit' && verifiedDriveFileId && existingMine?.thumb_media_id && existingMine.thumb_media_id !== finalThumbId) {
        oldThumbToPurge = existingMine.thumb_media_id as string;
      }
      if (mode === 'edit' && verifiedDriveFileId && existingMine?.drive_file_id && existingMine.drive_file_id !== verifiedDriveFileId) {
        oldDriveFileToTrash = existingMine.drive_file_id as string;
      }

      // Per-type validation
      let selectedPartnerId: string | null = null;
      const trimmedText = b.answerText.trim();

      if (questionType === 'text') {
        if (!trimmedText) {
          throw new HttpError(400, 'Write an answer before submitting.', 'validation_error');
        }
      } else if (questionType === 'wml') {
        if (!b.selectedPartnerId) {
          throw new HttpError(400, 'Pick who is more likely before submitting.', 'validation_error');
        }
        if (b.selectedPartnerId !== userId && b.selectedPartnerId !== m.partnerId) {
          throw new HttpError(400, 'Selected person must be one of the partners in this couple.', 'validation_error');
        }
        selectedPartnerId = b.selectedPartnerId;
      } else if (questionType === 'photo') {
        if (!finalDriveFileId) {
          throw new HttpError(400, 'Upload a photo before submitting this question.', 'validation_error');
        }
      }

      // Quota check: ONLY for today's Daily 3 session on initial creation!
      // Pending carryover Daily 3 from prior IST days and all Explore sessions NEVER consume today's quota.
      const allocatedYmd = sess.allocated_date_ist ? ymd(sess.allocated_date_ist) : null;
      const consumesDailyQuota = mode === 'create' && sess.source === 'daily' && allocatedYmd === todayIst;

      if (consumesDailyQuota) {
        await q`
          INSERT INTO daily_question_usage (workspace_id, user_id, date_ist, answered_count)
          VALUES (${m.workspaceId}, ${userId}, ${todayIst}::date, 0)
          ON CONFLICT (workspace_id, user_id, date_ist) DO NOTHING`;
        const quotaUpdated = await q`
          UPDATE daily_question_usage
          SET answered_count = answered_count + 1
          WHERE workspace_id = ${m.workspaceId}
            AND user_id = ${userId}
            AND date_ist = ${todayIst}::date
            AND answered_count < ${DAILY_LIMIT}
          RETURNING answered_count`;
        if (!quotaUpdated[0]) {
          throw new HttpError(
            429,
            'You’ve completed today’s 3-answer Daily Challenge. Play any themed deck or wait for 12:00 AM IST.',
            'daily_quota_reached'
          );
        }
      }

      if (mode === 'edit') {
        await q`
          UPDATE couple_question_answers
          SET answer_text = ${trimmedText},
              selected_partner_id = ${selectedPartnerId},
              drive_file_id = ${finalDriveFileId},
              file_name = ${finalFileName},
              mime_type = ${finalMimeType},
              byte_size = ${finalByteSize},
              width = ${finalWidth},
              height = ${finalHeight},
              thumb_media_id = ${finalThumbId},
              edited_at = now()
          WHERE id = ${existingMine.id}`;
        await q`UPDATE couple_question_sessions SET updated_at = now() WHERE id = ${sessionId}`;

        return {
          workspaceId: m.workspaceId,
          partnerId: m.partnerId,
          completedNow: false,
          firstAnswerNow: false,
          chatThreadId: null as string | null,
          notifPayload: null as null | {
            type: 'question_answered' | 'question_completed';
            title: string;
            body: string;
            dedupeKey: string;
          },
        };
      }

      // Check if partner already submitted (i.e. viewer is the 2nd partner -> completes session!)
      const [partnerAns] = await q`
        SELECT id, user_id, answer_text, selected_partner_id, drive_file_id, answered_at
        FROM couple_question_answers
        WHERE session_id = ${sessionId} AND user_id <> ${userId}
        LIMIT 1`;

      const [mineInserted] = await q`
        INSERT INTO couple_question_answers (
          session_id, workspace_id, user_id, answer_text, selected_partner_id,
          drive_file_id, file_name, mime_type, byte_size, width, height, thumb_media_id
        )
        VALUES (
          ${sessionId}, ${m.workspaceId}, ${userId}, ${trimmedText}, ${selectedPartnerId},
          ${finalDriveFileId}, ${finalFileName}, ${finalMimeType}, ${finalByteSize}, ${finalWidth}, ${finalHeight}, ${finalThumbId}
        )
        RETURNING id, answered_at`;

      const memberNames = await resolveMemberProfiles(q, m.workspaceId);
      const myName = memberNames.get(userId) || 'Your partner';
      const partnerName = m.partnerId ? memberNames.get(m.partnerId) || 'there' : 'there';

      if (!partnerAns) {
        // Partner 1 submitted -> status becomes 'partial' with 7-day expiry
        await q`
          UPDATE couple_question_sessions
          SET status = 'partial',
              first_answered_by = ${userId},
              first_answered_at = now(),
              expires_at = now() + (${PARTIAL_EXPIRY_DAYS} * interval '1 day'),
              updated_at = now()
          WHERE id = ${sessionId}`;

        const title = `Hey ${partnerName}! ${myName} just answered a question ❤️`;
        const body = `Open DuoSync to see ${myName}’s answer and share yours — ${(sess.prompt as string).slice(0, 72)}`;

        if (m.partnerId) {
          await q`
            INSERT INTO notifications (recipient_id, sender_id, type, payload, dedupe_key)
            VALUES (
              ${m.partnerId}, ${userId}, 'question_answered',
              ${JSON.stringify({
                sessionId,
                collectionSlug: sess.collection_slug,
                collectionTitle: sess.collection_title,
                subcategoryTitle: sess.subcategory_title,
                questionType,
                senderName: myName,
                promptPreview: (sess.prompt as string).slice(0, 96),
                titleText: title,
              })}::jsonb,
              ${`question_answered:${sessionId}:${m.partnerId}`}
            )
            ON CONFLICT (recipient_id, dedupe_key) DO NOTHING`;
          await bumpUser(q, m.partnerId);
        }

        return {
          workspaceId: m.workspaceId,
          partnerId: m.partnerId,
          completedNow: false,
          firstAnswerNow: true,
          chatThreadId: null as string | null,
          notifPayload: m.partnerId
            ? {
                type: 'question_answered' as const,
                title,
                body,
                dedupeKey: `question_answered:${sessionId}`,
              }
            : null,
        };
      }

      // Partner 2 submitted -> atomically complete session, apply 6-month cooldown, record streak, and create 1 Chat thread!
      let chatThreadId = (sess.chat_thread_id as string | null) ?? null;
      if (!chatThreadId) {
        const threadTitle = (sess.prompt as string).slice(0, 118);
        const [thread] = await q`
          INSERT INTO chat_threads (workspace_id, topic_type, title, context_ref, created_by)
          VALUES (${m.workspaceId}, 'question_session', ${threadTitle}, ${sessionId}, ${userId})
          RETURNING id`;
        chatThreadId = thread.id as string;

        const p1UserId = partnerAns.user_id as string;
        const p1PickedName = partnerAns.selected_partner_id
          ? memberNames.get(partnerAns.selected_partner_id as string) || 'Partner'
          : null;
        const p2PickedName = selectedPartnerId ? memberNames.get(selectedPartnerId) || 'Partner' : null;

        const p1SeedBody = formatAnswerForChatSeed(
          questionType,
          String(partnerAns.answer_text || ''),
          p1PickedName,
          Boolean(partnerAns.drive_file_id)
        );
        const p2SeedBody = formatAnswerForChatSeed(
          questionType,
          trimmedText,
          p2PickedName,
          Boolean(finalDriveFileId)
        );

        const p1Ts = iso(partnerAns.answered_at) ?? new Date().toISOString();
        const p2Ts = iso(mineInserted.answered_at) ?? new Date(Date.now() + 5).toISOString();

        await q`
          INSERT INTO chat_messages (thread_id, sender_id, body, created_at)
          VALUES
            (${chatThreadId}, ${p1UserId}, ${p1SeedBody}, ${p1Ts}::timestamptz),
            (${chatThreadId}, ${userId}, ${p2SeedBody}, ${p2Ts}::timestamptz)`;
      }

      await q`
        UPDATE couple_question_sessions
        SET status = 'completed',
            completed_at = now(),
            expires_at = NULL,
            chat_thread_id = ${chatThreadId},
            updated_at = now()
        WHERE id = ${sessionId}`;

      await q`
        INSERT INTO couple_question_exposure (
          workspace_id, question_id, last_served_at, last_completed_at, cooldown_until, times_served
        )
        VALUES (
          ${m.workspaceId}, ${sess.question_id}, now(), now(), now() + (${COMPLETED_COOLDOWN_MONTHS} * interval '1 month'), 1
        )
        ON CONFLICT (workspace_id, question_id) DO UPDATE SET
          last_completed_at = now(),
          cooldown_until = now() + (${COMPLETED_COOLDOWN_MONTHS} * interval '1 month')`;

      await recordStreakCompletion(q, m.workspaceId, sessionId, todayIst);

      const title = `${myName} just answered your question ❤️`;
      const body = `Both answers are unlocked — ${(sess.prompt as string).slice(0, 72)}`;

      if (m.partnerId) {
        await q`
          INSERT INTO notifications (recipient_id, sender_id, type, payload, dedupe_key, thread_id)
          VALUES (
            ${m.partnerId}, ${userId}, 'question_completed',
            ${JSON.stringify({
              sessionId,
              chatThreadId,
              collectionSlug: sess.collection_slug,
              collectionTitle: sess.collection_title,
              subcategoryTitle: sess.subcategory_title,
              questionType,
              senderName: myName,
              promptPreview: (sess.prompt as string).slice(0, 96),
              titleText: title,
            })}::jsonb,
            ${`question_completed:${sessionId}:${m.partnerId}`},
            ${chatThreadId}
          )
          ON CONFLICT (recipient_id, dedupe_key) DO NOTHING`;
        await bumpUser(q, m.partnerId);
      }

      return {
        workspaceId: m.workspaceId,
        partnerId: m.partnerId,
        completedNow: true,
        firstAnswerNow: false,
        chatThreadId,
        notifPayload: m.partnerId
          ? {
              type: 'question_completed' as const,
              title,
              body,
              dedupeKey: `question_completed:${sessionId}`,
            }
          : null,
      };
    });

    if (oldThumbToPurge) await purgeMedia([oldThumbToPurge]).catch(() => undefined);
    if (oldDriveFileToTrash) {
      await withDriveSessionRetry(outcome.workspaceId, (tok) => driveDriver().trashItem(tok, oldDriveFileToTrash!)).catch(
        () => undefined
      );
    }

    if (outcome.partnerId && outcome.notifPayload && vapidConfig()) {
      const completedWithChat =
        outcome.notifPayload.type === 'question_completed' && Boolean(outcome.chatThreadId);
      const pushUrl = completedWithChat
        ? `/?open=notifications&thread=${outcome.chatThreadId}`
        : `/?open=questions&session=${sessionId}`;
      const pushAction = completedWithChat
        ? [{ action: 'open_chat', title: 'Open Chat' }]
        : [{ action: 'view', title: 'View Question' }];

      await sendPush(
        outcome.partnerId,
        {
          title: outcome.notifPayload.title,
          body: outcome.notifPayload.body,
          url: pushUrl,
          tag: outcome.notifPayload.dedupeKey,
          renotify: true,
          actions: pushAction,
        },
        { category: 'questions' }
      ).catch(() => undefined);
    }

    const row = await fetchSessionById(sql, sessionId, outcome.workspaceId);
    const names = await resolveMemberProfiles(sql, outcome.workspaceId);
    const [session] = await hydrateQuestionSessions(sql, row ? [row] : [], userId, names, true);
    return session;
  } catch (err) {
    if (newThumbId) await purgeMedia([newThumbId]).catch(() => undefined);
    throw err;
  }
}

questionsRouter.post(
  '/sessions/:id/answer',
  handler(async (req, res) => {
    const session = await handleAnswerMutation(req, 'create');
    res.json({ session });
  })
);

questionsRouter.patch(
  '/sessions/:id/answer',
  handler(async (req, res) => {
    const session = await handleAnswerMutation(req, 'edit');
    res.json({ session });
  })
);

// ── 6. Resumable Drive Photos + Neon S3 Thumbnail Cache ─────────────────────
const questionPhotoInitSchema = z.object({
  sessionId: zUuid,
  fileName: z.string().trim().min(1).max(200),
  mimeType: zSafeImageMime.default('image/jpeg'),
});

questionsRouter.post(
  '/photos/upload-init',
  handler(async (req, res) => {
    const userId = me(req);
    await rateLimit(`q_photo_init:${userId}`, 90, 3600);
    const b = parse(questionPhotoInitSchema, req.body);
    const m = await requireMembership(userId);

    const driveSession = await getWorkspaceDriveSession(m.workspaceId);
    if (!driveSession) {
      throw new HttpError(
        409,
        'Connect your shared Google Drive in Settings first to upload question photos.',
        'drive_not_connected'
      );
    }

    const [sess] = await sql`
      SELECT cs.id, cs.source, cs.drive_folder_id, cs.status, qn.prompt
      FROM couple_question_sessions cs
      JOIN questions qn ON qn.id = cs.question_id
      WHERE cs.id = ${b.sessionId} AND cs.workspace_id = ${m.workspaceId}`;
    if (!sess) throw new HttpError(404, 'Question session not found.', 'not_found');
    if (sess.status === 'completed' || sess.status === 'expired') {
      throw new HttpError(409, 'This question session is already closed.', 'question_locked');
    }

    const folderId = await withWorkspaceDriveLock(`q-folder:${b.sessionId}`, async () => {
      const [latest] = await sql`
        SELECT drive_folder_id FROM couple_question_sessions WHERE id = ${b.sessionId} AND workspace_id = ${m.workspaceId}`;
      if (latest?.drive_folder_id) return latest.drive_folder_id as string;

      // Ensure Questions/{Daily, Explore, Question-Sessions/<sessionId8>} hierarchy exists
      const branch = sess.source === 'daily' ? 'Daily' : 'Explore';
      await ensureQuestionsBranchFolder(m.workspaceId, branch);
      const { accessToken, folderId: sessionsParentId } = await ensureQuestionsBranchFolder(
        m.workspaceId,
        'Question-Sessions'
      );
      const createdId = await driveDriver().ensureFolder(
        accessToken,
        folderLabelWithId(String(sess.prompt || ''), 'Question', b.sessionId),
        sessionsParentId
      );
      await sql`UPDATE couple_question_sessions SET drive_folder_id = ${createdId}, updated_at = now() WHERE id = ${b.sessionId}`;
      return createdId;
    });

    const origin = trustedOrigin(req.headers.origin);
    const uploadUrl = await withDriveSessionRetry(m.workspaceId, (token) =>
      driveDriver().initResumableUpload(token, {
        folderId,
        fileName: b.fileName,
        mimeType: b.mimeType,
        origin,
      })
    );

    res.json({ uploadUrl, folderId });
  })
);

const questionPhotoCompleteSchema = z.object({
  sessionId: zUuid,
  driveFileId: z.string().trim().min(4).max(200),
  fileName: z.string().trim().min(1).max(200),
  mimeType: zSafeImageMime.default('image/jpeg'),
  byteSize: z.coerce.number().int().min(0).max(250_000_000).default(0),
  width: z.coerce.number().int().positive().max(20000).nullable().optional(),
  height: z.coerce.number().int().positive().max(20000).nullable().optional(),
  thumbnailData: z.string().max(1_000_000).nullable().optional(),
});

questionsRouter.post(
  '/photos/upload-complete',
  handler(async (req, res) => {
    const userId = me(req);
    const b = parse(questionPhotoCompleteSchema, req.body);
    const m = await requireMembership(userId);

    const [sess] = await sql`
      SELECT id, drive_folder_id FROM couple_question_sessions
      WHERE id = ${b.sessionId} AND workspace_id = ${m.workspaceId}`;
    if (!sess) throw new HttpError(404, 'Question session not found.', 'not_found');

    const driveSession = await getWorkspaceDriveSession(m.workspaceId);
    if (!driveSession) throw new HttpError(409, 'Google Drive is not connected.', 'drive_not_connected');

    const meta = await driveDriver().getFileMeta(driveSession.accessToken, b.driveFileId);
    if (!meta || meta.trashed) {
      throw new HttpError(400, 'Uploaded Google Drive file could not be verified.', 'invalid_drive_file');
    }
    if (sess.drive_folder_id && meta.parents.length > 0 && !meta.parents.includes(sess.drive_folder_id as string)) {
      throw new HttpError(403, 'Drive file does not belong to this question folder.', 'folder_mismatch');
    }

    res.json({
      photo: {
        driveFileId: meta.id,
        fileName: meta.name || b.fileName,
        mimeType: normalizeSafeRasterMime(b.mimeType),
        byteSize: b.byteSize || meta.size,
        width: b.width ?? null,
        height: b.height ?? null,
        thumbnailData: b.thumbnailData ?? null,
      },
    });
  })
);

questionsRouter.get(
  '/photos/:answerId/original',
  handler(async (req, res) => {
    const userId = me(req);
    const answerId = parse(zUuid, req.params.answerId);
    const m = await requireMembership(userId);

    const [ans] = await sql`
      SELECT qa.drive_file_id, qa.mime_type, cs.status, cs.first_answered_by
      FROM couple_question_answers qa
      JOIN couple_question_sessions cs ON cs.id = qa.session_id
      WHERE qa.id = ${answerId} AND cs.workspace_id = ${m.workspaceId}`;
    if (!ans?.drive_file_id) throw new HttpError(404, 'Question photo not found.', 'not_found');

    const driveSession = await getWorkspaceDriveSession(m.workspaceId);
    if (!driveSession) throw new HttpError(409, 'Google Drive is not connected.', 'drive_not_connected');

    const range = typeof req.headers.range === 'string' ? req.headers.range : undefined;
    const stream = await withDriveSessionRetry(m.workspaceId, (token) =>
      driveDriver().streamFileMedia(token, ans.drive_file_id as string, range)
    );
    res.status(stream.status);
    res.setHeader('Content-Type', normalizeSafeRasterMime(stream.contentType || (ans.mime_type as string)));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', typeof req.query.v === 'string' ? 'private, max-age=3600' : 'private, no-cache');
    if (stream.contentLength) res.setHeader('Content-Length', stream.contentLength);
    if (stream.contentRange) res.setHeader('Content-Range', stream.contentRange);
    res.send(stream.body);
  })
);

// ── 7. Paginated Question History + Detailed Streak ─────────────────────────
const historyQuerySchema = z.object({
  collection: z.string().trim().max(64).optional(),
  questionType: z.enum(['text', 'wml', 'photo']).optional(),
  search: z.string().trim().max(80).optional(),
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(5000).default(0),
});

questionsRouter.get(
  '/history',
  handler(async (req, res) => {
    const userId = me(req);
    const m = await requireMembership(userId);
    const q = parse(historyQuerySchema, req.query);
    const searchLike = q.search ? `%${q.search}%` : null;

    const [rows, totalRows, names] = await Promise.all([
      sql`
        SELECT cs.*, qn.prompt, qn.question_type, qn.collection_slug, qn.subcategory_slug, qn.intimacy_level,
               qc.title AS collection_title, qs.title AS subcategory_title
        FROM couple_question_sessions cs
        JOIN questions qn ON qn.id = cs.question_id
        JOIN question_collections qc ON qc.slug = qn.collection_slug
        JOIN question_subcategories qs ON qs.slug = qn.subcategory_slug
        WHERE cs.workspace_id = ${m.workspaceId}
          AND cs.status = 'completed'
          AND (${q.collection ?? null}::text IS NULL OR qn.collection_slug = ${q.collection ?? null})
          AND (${q.questionType ?? null}::text IS NULL OR qn.question_type = ${q.questionType ?? null})
          AND (${q.fromDate ?? null}::date IS NULL OR cs.completed_at >= ${q.fromDate ?? null}::date)
          AND (${q.toDate ?? null}::date IS NULL OR cs.completed_at < (${q.toDate ?? null}::date + interval '1 day'))
          AND (
            ${searchLike}::text IS NULL
            OR qn.prompt ILIKE ${searchLike}
            OR EXISTS (
              SELECT 1 FROM couple_question_answers qa
              WHERE qa.session_id = cs.id AND qa.answer_text ILIKE ${searchLike}
            )
          )
        ORDER BY cs.completed_at DESC
        LIMIT ${q.limit} OFFSET ${q.offset}`,
      sql`
        SELECT count(*)::int AS total
        FROM couple_question_sessions cs
        JOIN questions qn ON qn.id = cs.question_id
        WHERE cs.workspace_id = ${m.workspaceId}
          AND cs.status = 'completed'
          AND (${q.collection ?? null}::text IS NULL OR qn.collection_slug = ${q.collection ?? null})
          AND (${q.questionType ?? null}::text IS NULL OR qn.question_type = ${q.questionType ?? null})
          AND (${q.fromDate ?? null}::date IS NULL OR cs.completed_at >= ${q.fromDate ?? null}::date)
          AND (${q.toDate ?? null}::date IS NULL OR cs.completed_at < (${q.toDate ?? null}::date + interval '1 day'))
          AND (
            ${searchLike}::text IS NULL
            OR qn.prompt ILIKE ${searchLike}
            OR EXISTS (
              SELECT 1 FROM couple_question_answers qa
              WHERE qa.session_id = cs.id AND qa.answer_text ILIKE ${searchLike}
            )
          )`,
      resolveMemberProfiles(sql, m.workspaceId),
    ]);

    const baseSessions = await hydrateQuestionSessions(sql, rows, userId, names, true);
    const threadIds = [...new Set(baseSessions.map((s) => s.chatThreadId).filter((id): id is string => Boolean(id)))];
    const msgsByThread = new Map<string, Array<{ id: string; senderId: string; senderName: string; body: string; createdAt: string }>>();
    if (threadIds.length > 0) {
      const msgRows = await sql`
        SELECT id, thread_id, sender_id, body, created_at
        FROM chat_messages
        WHERE thread_id = ANY(${threadIds}::uuid[])
        ORDER BY created_at ASC`;
      for (const mr of msgRows) {
        const tid = mr.thread_id as string;
        const sid = mr.sender_id as string;
        const arr = msgsByThread.get(tid) ?? [];
        arr.push({
          id: mr.id as string,
          senderId: sid,
          senderName: names.get(sid) || 'Partner',
          body: String(mr.body || ''),
          createdAt: iso(mr.created_at)!,
        });
        msgsByThread.set(tid, arr);
      }
    }

    const sessions = baseSessions.map((s) => ({
      ...s,
      chatMessages: s.chatThreadId ? (msgsByThread.get(s.chatThreadId) ?? []) : [],
    }));
    const total = Number(totalRows[0]?.total ?? 0);
    res.json({
      sessions,
      total,
      hasMore: q.offset + sessions.length < total,
    });
  })
);

questionsRouter.get(
  '/streak',
  handler(async (req, res) => {
    const userId = me(req);
    const m = await requireMembership(userId);
    const todayIst = istYmd(new Date());
    const streak = await loadStreakDoc(sql, m.workspaceId, todayIst);
    res.json({ streak });
  })
);

// ── 8. Scheduled Expiry & Reminder Sweep (called cleanly from existing cron) ─
export async function sendDueQuestionExpiryReminders(now: Date = new Date()): Promise<{
  expired: number;
  reminded: number;
}> {
  const result = { expired: 0, reminded: 0 };

  // 1. Mark >7d partial sessions expired and recycle cleanly with 14d cooldown
  const stale = await sql`
    UPDATE couple_question_sessions
    SET status = 'expired', updated_at = now()
    WHERE status = 'partial' AND expires_at IS NOT NULL AND expires_at < ${now.toISOString()}::timestamptz
    RETURNING workspace_id, question_id`;
  result.expired = stale.length;
  for (const row of stale) {
    await sql`
      INSERT INTO couple_question_exposure (workspace_id, question_id, last_served_at, cooldown_until, times_served)
      VALUES (${row.workspace_id}, ${row.question_id}, now(), now() + (${EXPIRED_RECYCLE_DAYS} * interval '1 day'), 1)
      ON CONFLICT (workspace_id, question_id) DO UPDATE SET
        cooldown_until = now() + (${EXPIRED_RECYCLE_DAYS} * interval '1 day')`;
  }

  // 2. Send gentle reminder to the waiting partner when a partial question expires within 24 hours
  const soonRows = await sql`
    SELECT cs.id AS session_id, cs.workspace_id, cs.first_answered_by, qn.prompt,
           wm.user_id AS waiting_user_id,
           coalesce(nullif(trim(p1.display_name), ''), 'Your partner') AS first_name
    FROM couple_question_sessions cs
    JOIN questions qn ON qn.id = cs.question_id
    JOIN workspace_members wm ON wm.workspace_id = cs.workspace_id AND wm.user_id <> cs.first_answered_by
    LEFT JOIN user_profiles p1 ON p1.user_id = cs.first_answered_by
    WHERE cs.status = 'partial'
      AND cs.first_answered_by IS NOT NULL
      AND cs.expires_at BETWEEN ${now.toISOString()}::timestamptz AND (${now.toISOString()}::timestamptz + interval '24 hours')`;

  const pushReady = Boolean(vapidConfig());
  for (const r of soonRows) {
    const waitingUserId = r.waiting_user_id as string;
    const dedupeKey = `question_expiring:${r.session_id}:${waitingUserId}`;
    const inserted = await sql`
      INSERT INTO notifications (recipient_id, sender_id, type, payload, dedupe_key)
      VALUES (
        ${waitingUserId}, ${r.first_answered_by}, 'question_expiring',
        ${JSON.stringify({
          sessionId: r.session_id,
          senderName: r.first_name,
          promptPreview: (r.prompt as string).slice(0, 96),
          titleText: `${r.first_name}’s question is waiting for you`,
        })}::jsonb,
        ${dedupeKey}
      )
      ON CONFLICT (recipient_id, dedupe_key) DO NOTHING
      RETURNING id`;
    if (!inserted[0]) continue;
    await bumpUser(sql, waitingUserId);
    result.reminded++;

    if (pushReady) {
      await sendPush(
        waitingUserId,
        {
          title: `${r.first_name} is still waiting on your answer`,
          body: `Answer within 24 hours before it leaves the queue — ${(r.prompt as string).slice(0, 68)}`,
          url: `/?open=questions&session=${r.session_id}`,
          tag: `question_expiring:${r.session_id}`,
          renotify: false,
        },
        { category: 'questions' }
      ).catch(() => undefined);
    }
  }

  return result;
}
