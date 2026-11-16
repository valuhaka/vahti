/**
 * Read-only SQL access to the pipeline's SQLite file (`data/vahti.sqlite`).
 * Pages only ever go through `queries.ts`.
 *
 * Set VAHTI_SQLITE to read another file; unset, the site reads
 * <repo>/data/vahti.sqlite.
 */
import { resolve } from 'node:path';

export type SqlParam = string | number | null;

export interface SqlClient {
  /** Run a read query and return every row. */
  all<T>(sql: string, params?: readonly SqlParam[]): Promise<T[]>;
  /** Whether a table exists, so queries can skip tables the pipeline has not created yet. */
  hasTable(name: string): Promise<boolean>;
  /** Whether a table has a column, for columns added after a table first shipped. */
  hasColumn(table: string, column: string): Promise<boolean>;
  close(): Promise<void>;
}

/** <repo>/data/vahti.sqlite, found from the site's working directory (`site/`). */
export function defaultSqlitePath(cwd: string = process.cwd()): string {
  return resolve(cwd, '..', 'data', 'vahti.sqlite');
}

/** The file to read: the given path, else the default. */
export function databasePath(value: string | undefined): string {
  const raw = value?.trim();
  return raw ? raw : defaultSqlitePath();
}

/**
 * Open the SQLite file, or return null when it is not there (for example a
 * fresh checkout with no `data/` yet). Callers render an empty state instead
 * of failing the build.
 */
export async function openDatabase(
  value: string | undefined = process.env.VAHTI_SQLITE,
): Promise<SqlClient | null> {
  const path = databasePath(value);
  try {
    const { openSqlite } = await import('./sqlite.ts');
    return openSqlite(path);
  } catch (error) {
    console.warn(`[vahti] database unavailable (${path}): ${(error as Error).message}`);
    return null;
  }
}
