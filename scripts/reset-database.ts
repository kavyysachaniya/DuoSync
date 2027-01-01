/**
 * Guarded reset of a DISPOSABLE DuoSync database. Deletes every user, workspace, membership, invitation,
 * personal record, notification and session, keeps the v3 schema, then re-applies migrations.
 *
 * It refuses to run unless ALL of these hold:
 *   CONFIRM_DUOSYNC_RESET=YES
 *   DUOSYNC_RESET_TARGET_HOST=<the exact host printed for DATABASE_URL>  (you must name the database you mean)
 *   not a production environment (NODE_ENV / VERCEL_ENV / DUOSYNC_ENV != production)
 *   the host is not listed in DUOSYNC_PRODUCTION_HOSTS and the name does not look like production
 * A database that still has the pre-v3 positional schema cannot be preserved: its tables are dropped and rebuilt.
 */
import path from 'path';
import { fileURLToPath } from 'url';
import '../server/config.js';
import { closeDatabase, describeDatabaseTarget, execScript, isDatabaseConfigured, sql } from '../server/db.js';
import { isLegacySchema, migrate } from './migrate.js';

export const APP_TABLES = [
  'date_checklist_reminders', 'date_memory_photos', 'date_memories', 'date_idea_requests',
  'date_ideas', 'upcoming_dates', 'workspace_google_drive',
  'notifications', 'chat_messages', 'chat_threads',
  'outfit_suggestion_responses', 'outfit_suggestions', 'notification_templates',
  'outfits', 'wardrobe_items',
  'care_routine_snoozes', 'care_routine_schedules', 'routine_completions',
  'care_product_events', 'care_product_units', 'care_products',
  'user_cycle_logs', 'user_cycle_periods', 'user_cycle_settings',
  'user_health_logs', 'push_subscriptions', 'reminder_preferences',
  'workspace_invitations', 'workspace_members', 'workspaces',
  'media_objects', 'rate_limits', 'sessions', 'email_tokens', 'user_profiles', 'users',
  // legacy (pre-v3) tables
  'health_logs', 'pairing_codes',
];

export function assertResetAllowed(env: NodeJS.ProcessEnv, target: { host: string; database: string } | null): string[] {
  const problems: string[] = [];
  if (!target) problems.push('DATABASE_URL is missing or not a valid connection string.');
  if (env.CONFIRM_DUOSYNC_RESET !== 'YES') problems.push('Set CONFIRM_DUOSYNC_RESET=YES to confirm you want to erase data.');
  const prodEnv = [env.NODE_ENV, env.VERCEL_ENV, env.DUOSYNC_ENV].some((v) => v?.toLowerCase() === 'production');
  if (prodEnv) problems.push('Production environment detected (NODE_ENV / VERCEL_ENV / DUOSYNC_ENV). Reset is never allowed there.');
  if (target) {
    const prodHosts = (env.DUOSYNC_PRODUCTION_HOSTS || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (prodHosts.includes(target.host)) problems.push(`Host ${target.host} is listed in DUOSYNC_PRODUCTION_HOSTS.`);
    if (env.DUOSYNC_RESET_TARGET_HOST !== target.host) {
      problems.push(`Set DUOSYNC_RESET_TARGET_HOST=${target.host} to confirm this is the database you intend to erase.`);
    }
    if (/prod/i.test(target.database) || /prod/i.test(target.host)) {
      problems.push('The database name or host looks like production. Use a separate disposable database or branch.');
    }
  }
  return problems;
}

async function main() {
  if (!isDatabaseConfigured()) {
    console.error('DATABASE_URL is not set.');
    process.exit(1);
  }
  const target = describeDatabaseTarget();
  console.log(`Reset target: database "${target?.database}" on host ${target?.host}`);
  const problems = assertResetAllowed(process.env, target);
  if (problems.length) {
    console.error('\nRefusing to reset:\n - ' + problems.join('\n - '));
    process.exit(2);
  }

  if (await isLegacySchema()) {
    console.log('Legacy (partner1/partner2) schema detected: dropping its tables so the v3 schema can be applied.');
    await execScript(
      APP_TABLES.map((t) => `DROP TABLE IF EXISTS public.${t} CASCADE;`).join('\n') +
        '\nDROP TABLE IF EXISTS public.schema_migrations CASCADE;' +
        '\nDROP FUNCTION IF EXISTS public.enforce_workspace_capacity() CASCADE;' +
        '\nDROP SEQUENCE IF EXISTS public.sync_version_seq CASCADE;'
    );
  } else {
    const existing = (await sql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`).map(
      (r) => r.table_name as string
    );
    const present = APP_TABLES.filter((t) => existing.includes(t));
    if (present.length) {
      // TRUNCATE keeps tables, indexes, constraints and migration history intact.
      await execScript(`TRUNCATE TABLE ${present.map((t) => `public.${t}`).join(', ')} RESTART IDENTITY CASCADE;`);
      console.log(`Emptied ${present.length} tables (schema preserved).`);
    }
  }
  await migrate();
  console.log('Reset complete. Register fresh accounts.');
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main()
    .then(() => closeDatabase())
    .catch(async (err) => {
      console.error(err instanceof Error ? err.message : err);
      await closeDatabase();
      process.exit(1);
    });
}
