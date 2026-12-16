import pg from 'pg';
import { config } from './config.js';

// numeric (money, counts) comes back as string by default; keep as number.
pg.types.setTypeParser(1700, (v: string) => Number(v));
pg.types.setTypeParser(20, (v: string) => Number(v));
// Keep SQL date columns as YYYY-MM-DD strings (no timezone shifting).
pg.types.setTypeParser(1082, (v: string) => v);

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  max: Number(process.env.DB_POOL_MAX) || 20,
  idleTimeoutMillis: 30_000,
});

export type Db = pg.Pool | pg.PoolClient;

export async function query<T extends pg.QueryResultRow = any>(db: Db, sql: string, params: unknown[] = []): Promise<T[]> {
  const res = await db.query<T>(sql, params as any[]);
  return res.rows;
}

export async function one<T extends pg.QueryResultRow = any>(db: Db, sql: string, params: unknown[] = []): Promise<T | null> {
  const rows = await query<T>(db, sql, params);
  return rows[0] ?? null;
}

export type TxUser = { id: string; role: string } | null;

/**
 * Run fn in a transaction. When a user is present, the RLS context
 * (app.user_id, app.role) is set locally for this transaction.
 */
export async function tx<T>(user: TxUser, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (user) {
      await client.query("SELECT set_config('app.user_id', $1, true), set_config('app.role', $2, true)", [
        user.id,
        user.role,
      ]);
    }
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* ignore rollback failure */
    }
    throw err;
  } finally {
    client.release();
  }
}
