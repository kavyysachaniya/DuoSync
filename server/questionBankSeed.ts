import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { Sql } from './db.js';
import {
  INTIMACY_LEVELS,
  QUESTION_COLLECTIONS,
  QUESTION_SUBCATEGORIES,
  QUESTION_TYPES,
  type IntimacyLevel,
  type QuestionType,
} from '../shared/questions.js';

export interface SeedQuestionEntry {
  id: string;
  collectionSlug: string;
  subcategorySlug: string;
  questionType: QuestionType;
  intimacyLevel: IntimacyLevel | null;
  prompt: string;
  isSurpriseEligible?: boolean;
  active?: boolean;
}

export interface QuestionPackFile {
  version: number;
  notes: string;
  questions: SeedQuestionEntry[];
}

export function normalizePromptHash(prompt: string): string {
  const norm = prompt.trim().toLowerCase().replace(/\s+/g, ' ');
  return crypto.createHash('sha256').update(norm, 'utf8').digest('hex');
}

const VALID_COLLECTIONS = new Set(QUESTION_COLLECTIONS.map((c) => c.slug));
const SUBCAT_MAP = new Map(QUESTION_SUBCATEGORIES.map((s) => [s.slug, s]));
const VALID_TYPES = new Set<string>(QUESTION_TYPES);
const VALID_INTIMACY = new Set<string>(INTIMACY_LEVELS);

export function loadDefaultQuestionPack(): QuestionPackFile {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const packPath = path.resolve(here, '../data/questions-pack-v1.json');
  const raw = JSON.parse(fs.readFileSync(packPath, 'utf8')) as QuestionPackFile;
  return raw;
}

/**
 * Idempotently syncs curated collections, subcategories, and versioned question packs into Postgres.
 * Skips heavy upserts if the requested pack version + count is already recorded unless `force` is true.
 */
export async function seedQuestionBank(
  q: Sql,
  pack: QuestionPackFile = loadDefaultQuestionPack(),
  opts: { force?: boolean } = {}
): Promise<{ skipped: boolean; count: number; version: number }> {
  const [existingVer] = await q`
    SELECT version, question_count FROM question_bank_versions WHERE version = ${pack.version}`;
  if (!opts.force && existingVer && Number(existingVer.question_count) === pack.questions.length) {
    return { skipped: true, count: pack.questions.length, version: pack.version };
  }

  for (const col of QUESTION_COLLECTIONS) {
    await q`
      INSERT INTO question_collections (slug, title, subtitle, sort_order, is_intimacy)
      VALUES (${col.slug}, ${col.title}, ${col.subtitle}, ${col.sortOrder}, ${col.isIntimacy})
      ON CONFLICT (slug) DO UPDATE SET
        title = EXCLUDED.title,
        subtitle = EXCLUDED.subtitle,
        sort_order = EXCLUDED.sort_order,
        is_intimacy = EXCLUDED.is_intimacy`;
  }

  for (const sub of QUESTION_SUBCATEGORIES) {
    await q`
      INSERT INTO question_subcategories (slug, collection_slug, title, intimacy_level, sort_order)
      VALUES (${sub.slug}, ${sub.collectionSlug}, ${sub.title}, ${sub.intimacyLevel}, ${sub.sortOrder})
      ON CONFLICT (slug) DO UPDATE SET
        collection_slug = EXCLUDED.collection_slug,
        title = EXCLUDED.title,
        intimacy_level = EXCLUDED.intimacy_level,
        sort_order = EXCLUDED.sort_order`;
  }

  const seenHashes = new Set<string>();
  let upserted = 0;

  for (const entry of pack.questions) {
    if (!VALID_COLLECTIONS.has(entry.collectionSlug)) {
      throw new Error(`Invalid collectionSlug "${entry.collectionSlug}" for question ${entry.id}`);
    }
    const sub = SUBCAT_MAP.get(entry.subcategorySlug);
    if (!sub || sub.collectionSlug !== entry.collectionSlug) {
      throw new Error(`Invalid subcategorySlug "${entry.subcategorySlug}" for question ${entry.id}`);
    }
    if (!VALID_TYPES.has(entry.questionType)) {
      throw new Error(`Invalid questionType "${entry.questionType}" for question ${entry.id}`);
    }
    if (entry.intimacyLevel != null && !VALID_INTIMACY.has(entry.intimacyLevel)) {
      throw new Error(`Invalid intimacyLevel "${entry.intimacyLevel}" for question ${entry.id}`);
    }
    const cleanPrompt = entry.prompt.trim().replace(/\s+/g, ' ');
    const hash = normalizePromptHash(cleanPrompt);
    if (seenHashes.has(hash)) {
      throw new Error(`Duplicate question prompt detected in pack (${entry.id}): ${cleanPrompt}`);
    }
    seenHashes.add(hash);

    const intimacy = entry.intimacyLevel ?? sub.intimacyLevel ?? null;
    await q`
      INSERT INTO questions (
        id, collection_slug, subcategory_slug, question_type, intimacy_level,
        prompt, prompt_hash, is_surprise_eligible, active, pack_version
      )
      VALUES (
        ${entry.id}, ${entry.collectionSlug}, ${entry.subcategorySlug}, ${entry.questionType},
        ${intimacy}, ${cleanPrompt}, ${hash},
        ${entry.isSurpriseEligible ?? true}, ${entry.active ?? true}, ${pack.version}
      )
      ON CONFLICT (id) DO UPDATE SET
        collection_slug = EXCLUDED.collection_slug,
        subcategory_slug = EXCLUDED.subcategory_slug,
        question_type = EXCLUDED.question_type,
        intimacy_level = EXCLUDED.intimacy_level,
        prompt = EXCLUDED.prompt,
        prompt_hash = EXCLUDED.prompt_hash,
        is_surprise_eligible = EXCLUDED.is_surprise_eligible,
        active = EXCLUDED.active,
        pack_version = EXCLUDED.pack_version`;
    upserted++;
  }

  await q`
    INSERT INTO question_bank_versions (version, notes, question_count)
    VALUES (${pack.version}, ${pack.notes}, ${upserted})
    ON CONFLICT (version) DO UPDATE SET
      notes = EXCLUDED.notes,
      question_count = EXCLUDED.question_count,
      applied_at = now()`;

  return { skipped: false, count: upserted, version: pack.version };
}
