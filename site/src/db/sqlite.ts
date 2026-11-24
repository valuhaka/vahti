import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { SqlClient, SqlParam } from './client.ts';

/**
 * Opens the SQLite file read-only with Node's built-in `node:sqlite`, so
 * there is no native module to compile. Throws if the file does not exist.
 */
export function openSqlite(path: string): SqlClient {
  const db = new DatabaseSync(path, { readOnly: true });
  return {
    engine: 'sqlite',
    async all<T>(sql: string, params: readonly SqlParam[] = []) {
      // node:sqlite returns null-prototype rows; copy them into plain objects.
      return db.prepare(sql).all(...(params as SQLInputValue[])).map((row) => ({ ...row })) as T[];
    },
    async hasTable(name: string) {
      const row = db
        // `ballot` is a view since the ballots were packed (pipeline/rosters.py).
        .prepare("SELECT 1 FROM sqlite_master WHERE type IN ('table', 'view') AND name = ?")
        .get(name);
      return row !== undefined;
    },
    async hasColumn(table: string, column: string) {
      const row = db.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name = ?').get(table, column);
      return row !== undefined;
    },
    async close() {
      db.close();
    },
  };
}
