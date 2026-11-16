/**
 * Read-only SQL access to the pipeline's store.
 *
 * Today the pipeline writes SQLite (`data/vahti.sqlite`); per vahti-stack.md
 * it moves to Postgres (Supabase) later. Queries are written once, with `?`
 * placeholders, in the SQL subset both engines accept; each driver adapts
 * them. Pages only ever go through `queries.ts`.
 *
 * Configure with VAHTI_DATABASE_URL:
 *   postgres://user:pass@host:5432/db   Postgres / Supabase
 *   sqlite:../data/vahti.sqlite         SQLite file (the `sqlite:` prefix is optional)
 * Unset, it defaults to the pipeline's SQLite file at <repo>/data/vahti.sqlite.
 */
import { resolve } from 'node:path';

export type SqlParam = string | number | null;

export interface SqlClient {
  readonly engine: 'sqlite' | 'postgres';
  /** Run a read query and return every row. */
  all<T>(sql: string, params?: readonly SqlParam[]): Promise<T[]>;
  /** Whether a table exists, so queries can skip tables the pipeline has not created yet. */
  hasTable(name: string): Promise<boolean>;
  /** Whether a table has a column, for columns added after a table first shipped. */
  hasColumn(table: string, column: string): Promise<boolean>;
  close(): Promise<void>;
}

export type Target = { engine: 'postgres'; url: string } | { engine: 'sqlite'; path: string };

/** <repo>/data/vahti.sqlite, found from the site's working directory (`site/`). */
export function defaultSqlitePath(cwd: string = process.cwd()): string {
  return resolve(cwd, '..', 'data', 'vahti.sqlite');
}

export function parseTarget(value: string | undefined): Target {
  const raw = value?.trim();
  if (!raw) return { engine: 'sqlite', path: defaultSqlitePath() };
  if (/^postgres(ql)?:\/\//i.test(raw)) return { engine: 'postgres', url: raw };
  return { engine: 'sqlite', path: raw.replace(/^sqlite:(\/\/)?/i, '') };
}

/**
 * Open the configured store, or return null when it is not reachable
 * (for example a fresh checkout with no `data/` yet). Callers render an
 * empty state instead of failing the build.
 */
export async function openDatabase(
  value: string | undefined = process.env.VAHTI_DATABASE_URL,
): Promise<SqlClient | null> {
  const target = parseTarget(value);
  try {
    if (target.engine === 'postgres') {
      const { openPostgres } = await import('./postgres.ts');
      return await openPostgres(target.url);
    }
    const { openSqlite } = await import('./sqlite.ts');
    return openSqlite(target.path);
  } catch (error) {
    console.warn(`[vahti] database unavailable (${target.engine}): ${(error as Error).message}`);
    return null;
  }
}
