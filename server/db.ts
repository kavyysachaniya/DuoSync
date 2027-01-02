import { neon, Pool } from '@neondatabase/serverless';
import './config.js';

export type Row = Record<string, any>;
export type Sql = (strings: TemplateStringsArray, ...values: unknown[]) => Promise<Row[]>;

interface QueryResult {
  rows: Row[];
}
interface TestPg {
  exec?(text: string): Promise<unknown>;
  query(text: string, params?: unknown[]): Promise<QueryResult>;
  transaction?<T>(fn: (tx: { query(text: string, params?: unknown[]): Promise<QueryResult> }) => Promise<T>): Promise<T>;
}

let testDb: TestPg | null = null;
let httpSql: ReturnType<typeof neon> | null = null;
let pool: Pool | null = null;

/** Tests inject an in-process Postgres (PGlite). Never used in production code paths. */
export function setTestDatabase(db: TestPg | null): void {
  testDb = db;
}

function connectionString(): string {
  return process.env.DATABASE_URL || process.env.NEON_DATABASE_URL || '';
}

export function isDatabaseConfigured(): boolean {
  if (testDb) return true;
  const c = connectionString();
  return c.startsWith('postgres://') || c.startsWith('postgresql://');
}

function compile(strings: TemplateStringsArray, values: unknown[]): { text: string; params: unknown[] } {
  let text = strings[0];
  for (let i = 0; i < values.length; i++) text += `$${i + 1}${strings[i + 1]}`;
  return { text, params: values };
}

function getHttp() {
  if (!httpSql) {
    const c = connectionString();
    if (!c) throw new Error('DATABASE_URL is not configured.');
    httpSql = neon(c);
  }
  return httpSql;
}

function getPool(): Pool {
  if (!pool) {
    const c = connectionString();
    if (!c) throw new Error('DATABASE_URL is not configured.');
    pool = new Pool({
      connectionString: c,
      max: 3,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 10_000,
    });
  }
  return pool;
}

/** Single-statement query (autocommit). */
export const sql: Sql = async (strings, ...values) => {
  const { text, params } = compile(strings, values);
  if (testDb) return (await testDb.query(text, params)).rows;
  return (await getHttp().query(text, params as any[])) as Row[];
};

/** Interactive transaction. All statements commit atomically or roll back together. */
export async function tx<T>(fn: (q: Sql) => Promise<T>): Promise<T> {
  if (testDb) {
    const run = async (q: { query(t: string, p?: unknown[]): Promise<QueryResult> }) =>
      fn(async (strings, ...values) => {
        const { text, params } = compile(strings, values);
        return (await q.query(text, params)).rows;
      });
    if (testDb.transaction) return testDb.transaction(run);
    throw new Error('Test database must support transactions.');
  }
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(async (strings, ...values) => {
      const { text, params } = compile(strings, values);
      return (await client.query(text, params as any[])).rows as Row[];
    });
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* connection already gone */
    }
    throw err;
  } finally {
    client.release();
  }
}

/** Database host + name for safety checks (never includes credentials). */
export function describeDatabaseTarget(): { host: string; database: string } | null {
  const c = connectionString();
  if (!c) return null;
  try {
    const u = new URL(c);
    return { host: u.hostname, database: u.pathname.replace(/^\//, '') };
  } catch {
    return null;
  }
}

/** Runs a multi-statement SQL script (migrations) atomically. */
export async function execScript(script: string): Promise<void> {
  if (testDb) {
    if (!testDb.exec) throw new Error('Test database does not support exec.');
    await testDb.exec(script);
    return;
  }
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query(script);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function closeDatabase(): Promise<void> {
  if (pool) await pool.end();
  pool = null;
}
