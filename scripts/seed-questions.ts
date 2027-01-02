// CLI script for seeding / expanding curated DuoSync question bank JSON packs without app updates.
// Usage: npx tsx scripts/seed-questions.ts [path/to/pack.json] [--force]
import fs from 'fs';
import path from 'path';
import '../server/config.js';
import { closeDatabase, describeDatabaseTarget, isDatabaseConfigured, tx } from '../server/db.js';
import { loadDefaultQuestionPack, seedQuestionBank, type QuestionPackFile } from '../server/questionBankSeed.js';

async function main() {
  if (!isDatabaseConfigured()) {
    console.error('DATABASE_URL is not set.');
    process.exit(1);
  }
  const args = process.argv.slice(2);
  const force = args.includes('--force');
  const fileArg = args.find((a) => !a.startsWith('--'));
  const pack: QuestionPackFile = fileArg
    ? (JSON.parse(fs.readFileSync(path.resolve(process.cwd(), fileArg), 'utf8')) as QuestionPackFile)
    : loadDefaultQuestionPack();

  const target = describeDatabaseTarget();
  console.log(`Seeding question pack v${pack.version} (${pack.questions.length} prompts) into ${target?.database} on ${target?.host}...`);
  const result = await tx((q) => seedQuestionBank(q, pack, { force }));
  console.log(
    result.skipped
      ? `Pack v${result.version} already applied (${result.count} questions). Pass --force to re-sync.`
      : `Applied pack v${result.version}: ${result.count} questions synced cleanly.`
  );
  await closeDatabase();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
