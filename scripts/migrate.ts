import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import '../server/config.js';
import { closeDatabase, describeDatabaseTarget, execScript, isDatabaseConfigured, sql, tx } from '../server/db.js';
import { seedMessageTemplates } from '../server/messageTemplates.js';
import { seedQuestionBank } from '../server/questionBankSeed.js';

const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../neon/migrations');

export async function isLegacySchema(): Promise<boolean> {
  const rows = await sql`
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'workspace_members' AND column_name = 'slot' LIMIT 1`;
  return rows.length > 0;
}

/** Applies pending migrations in order. Never drops anything; refuses to touch the pre-v3 positional schema. */
export async function migrate(log: (m: string) => void = console.log): Promise<string[]> {
  await sql`CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`;
  if (await isLegacySchema()) {
    throw new Error(
      'This database still has the legacy partner1/partner2 schema. Migrations will not modify it automatically.\n' +
        'Run the guarded reset (README: "Resetting a development database") to start fresh on the v3 schema.'
    );
  }
  const applied = new Set((await sql`SELECT name FROM schema_migrations`).map((r) => r.name as string));
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  const ran: string[] = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    log(`Applying ${file}...`);
    const script = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    const safeName = file.replace(/[^A-Za-z0-9_.-]/g, '');
    await execScript(`${script}\nINSERT INTO schema_migrations (name) VALUES ('${safeName}');`);
    ran.push(file);
  }
  await tx(async (q) => {
    await seedMessageTemplates(q);
    await seedQuestionBank(q);
  });
  log(ran.length ? `Applied ${ran.length} migration(s).` : 'Database is up to date.');
  return ran;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  (async () => {
    if (!isDatabaseConfigured()) {
      console.error('DATABASE_URL is not set.');
      process.exit(1);
    }
    const target = describeDatabaseTarget();
    console.log(`Target database: ${target?.database} on ${target?.host}`);
    await migrate();
    await closeDatabase();
  })().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
