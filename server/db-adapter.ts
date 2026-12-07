import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import pg from 'pg';

export type DbDialect = 'postgres' | 'sqlite';

export interface RunResult {
  lastInsertRowid: number;
  changes: number;
}

export interface DbClient {
  readonly dialect: DbDialect;
  queryOne<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | undefined>;
  queryAll<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]>;
  run(sql: string, ...params: unknown[]): Promise<RunResult>;
  exec(sql: string): Promise<void>;
}

export interface AppDatabase extends DbClient {
  transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

// Parse PostgreSQL int8 (COUNT / SUM) as JavaScript numbers so numeric KPIs match SQLite
pg.types.setTypeParser(20, (val: string) => Number(val));

/**
 * Translates positional `?` placeholders (outside single-quoted SQL string literals)
 * into PostgreSQL `$1, $2, ...` placeholders.
 */
export function translateSqlPlaceholders(sql: string): string {
  let index = 0;
  let out = '';
  let inSingleQuote = false;

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'") {
      if (inSingleQuote && sql[i + 1] === "'") {
        out += "''";
        i += 1;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      out += ch;
      continue;
    }
    if (ch === '?' && !inSingleQuote) {
      index += 1;
      out += `$${index}`;
      continue;
    }
    out += ch;
  }

  return out;
}

function withPostgresReturningId(sql: string): string {
  const trimmed = sql.trim();
  if (/^INSERT\b/i.test(trimmed) && !/\bRETURNING\b/i.test(trimmed) && !/\bON\s+CONFLICT\b/i.test(trimmed)) {
    return `${trimmed.replace(/;$/, '')} RETURNING id`;
  }
  return sql;
}

function createPgClientWrapper(executor: pg.Pool | pg.PoolClient): DbClient {
  return {
    dialect: 'postgres',
    async queryOne<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | undefined> {
      const pgSql = translateSqlPlaceholders(sql);
      const res = await executor.query(pgSql, params);
      return res.rows[0] as T | undefined;
    },
    async queryAll<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]> {
      const pgSql = translateSqlPlaceholders(sql);
      const res = await executor.query(pgSql, params);
      return res.rows as T[];
    },
    async run(sql: string, ...params: unknown[]): Promise<RunResult> {
      const pgSql = translateSqlPlaceholders(withPostgresReturningId(sql));
      const res = await executor.query(pgSql, params);
      const insertedId = res.rows?.[0]?.id != null ? Number(res.rows[0].id) : 0;
      return {
        lastInsertRowid: insertedId,
        changes: Number(res.rowCount ?? 0),
      };
    },
    async exec(sql: string): Promise<void> {
      await executor.query(sql);
    },
  };
}

function resolvePgSslConfig(connectionString: string): boolean | { rejectUnauthorized: boolean } {
  const envSsl = (process.env.SUPABASE_DB_SSL || '').trim().toLowerCase();
  if (envSsl === 'false' || connectionString.includes('sslmode=disable')) {
    return false;
  }
  const isLocal =
    connectionString.includes('localhost') ||
    connectionString.includes('127.0.0.1') ||
    connectionString.includes('::1');
  if (isLocal && envSsl !== 'true') {
    return false;
  }
  return { rejectUnauthorized: false };
}

export function createPostgresDatabase(connectionString: string): AppDatabase {
  const pool = new pg.Pool({
    connectionString,
    max: 10,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    ssl: resolvePgSslConfig(connectionString),
  });

  pool.on('error', (err) => {
    const safeMsg = (err?.message || 'Unknown error').replace(/postgres(?:ql)?:\/\/\S+/gi, '[REDACTED_DB_URL]');
    console.error('Unexpected PostgreSQL pool error:', safeMsg);
  });

  const base = createPgClientWrapper(pool);

  return {
    ...base,
    async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const tx = createPgClientWrapper(client);
        const result = await fn(tx);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    async close(): Promise<void> {
      await pool.end();
    },
  };
}

export function createSqliteDatabase(dbFilePath?: string): AppDatabase {
  const resolvedPath = dbFilePath || path.resolve(process.cwd(), 'car_leasing.db');
  const sqlite = new DatabaseSync(resolvedPath);
  sqlite.exec('PRAGMA foreign_keys = ON;');
  sqlite.exec('PRAGMA journal_mode = WAL;');

  const client: DbClient = {
    dialect: 'sqlite',
    async queryOne<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | undefined> {
      return sqlite.prepare(sql).get(...(params as SQLInputValue[])) as T | undefined;
    },
    async queryAll<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]> {
      return sqlite.prepare(sql).all(...(params as SQLInputValue[])) as T[];
    },
    async run(sql: string, ...params: unknown[]): Promise<RunResult> {
      const res = sqlite.prepare(sql).run(...(params as SQLInputValue[]));
      return {
        lastInsertRowid: Number(res.lastInsertRowid ?? 0),
        changes: Number(res.changes ?? 0),
      };
    },
    async exec(sql: string): Promise<void> {
      sqlite.exec(sql);
    },
  };

  return {
    ...client,
    async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
      sqlite.exec('BEGIN IMMEDIATE;');
      try {
        const result = await fn(client);
        sqlite.exec('COMMIT;');
        return result;
      } catch (err) {
        sqlite.exec('ROLLBACK;');
        throw err;
      }
    },
    async close(): Promise<void> {
      sqlite.close();
    },
  };
}
