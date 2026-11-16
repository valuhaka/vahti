import postgres from 'postgres';
import type { SqlClient, SqlParam } from './client.ts';

/** `?` placeholders to Postgres `$1, $2, ...`. Queries must not contain a literal `?`. */
export function toPostgresPlaceholders(sql: string): string {
  let n = 0;
  return sql.replace(/\?/g, () => {
    n += 1;
    return '$' + n;
  });
}

/**
 * Connects to Postgres / Supabase. Use a read-only role: the site never
 * writes. Supabase's transaction pooler does not support prepared
 * statements, so they are turned off.
 */
export async function openPostgres(url: string): Promise<SqlClient> {
  const sql = postgres(url, { max: 4, prepare: false, idle_timeout: 5 });
  await sql`SELECT 1`; // fail early so the caller can fall back to the empty state
  return {
    engine: 'postgres',
    async all<T>(query: string, params: readonly SqlParam[] = []) {
      const rows = await sql.unsafe(toPostgresPlaceholders(query), params as SqlParam[]);
      return rows as unknown as T[];
    },
    async hasTable(name: string) {
      const rows = await sql`SELECT to_regclass(${name}) IS NOT NULL AS present`;
      return Boolean(rows[0]?.present);
    },
    async hasColumn(table: string, column: string) {
      const rows = await sql`SELECT EXISTS (SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = ${table} AND column_name = ${column}) AS present`;
      return Boolean(rows[0]?.present);
    },
    async close() {
      await sql.end({ timeout: 5 });
    },
  };
}
