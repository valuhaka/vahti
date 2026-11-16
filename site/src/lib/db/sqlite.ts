import Database from 'better-sqlite3';
import type { SqlClient, SqlParam } from './client';

/** Opens the SQLite file read-only; throws if it does not exist. */
export function openSqlite(path: string): SqlClient {
  const db = new Database(path, { readonly: true, fileMustExist: true });
  return {
    engine: 'sqlite',
    async all<T>(sql: string, params: readonly SqlParam[] = []) {
      return db.prepare(sql).all(...params) as T[];
    },
    async hasTable(name: string) {
      const row = db
        .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
        .get(name);
      return row !== undefined;
    },
    async close() {
      db.close();
    },
  };
}
