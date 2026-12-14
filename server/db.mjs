import { DatabaseSync, backup } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function database(filename = ':memory:') {
  if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true, mode: 0o700 });
  const sqlite = new DatabaseSync(filename, { timeout: 2500 });
  sqlite.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT, login TEXT UNIQUE NOT NULL, password TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin','editor')), active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expiry INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expiry);
    CREATE TABLE IF NOT EXISTS prayers (
      id INTEGER PRIMARY KEY AUTOINCREMENT, message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'novo' CHECK (status IN ('novo','acolhido')),
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE TABLE IF NOT EXISTS editorial (
      id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL CHECK (kind IN ('versiculo','mensagem')),
      body TEXT NOT NULL, reference TEXT NOT NULL DEFAULT '', published INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT NOT NULL, action TEXT NOT NULL,
      target TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE INDEX IF NOT EXISTS prayers_created ON prayers(created_at);
    CREATE INDEX IF NOT EXISTS audit_created ON audit(created_at);
    CREATE TABLE IF NOT EXISTS tracks (
      id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, artist TEXT NOT NULL,
      playlist TEXT NOT NULL, duration_ms INTEGER NOT NULL CHECK (duration_ms >= 1000),
      source TEXT NOT NULL CHECK (source IN ('file','url')), url TEXT NOT NULL DEFAULT '',
      filename TEXT UNIQUE, mime TEXT NOT NULL DEFAULT '', bytes INTEGER NOT NULL DEFAULT 0,
      cors INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS programs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, playlist TEXT NOT NULL,
      day INTEGER NOT NULL CHECK (day BETWEEN 0 AND 6), start INTEGER NOT NULL,
      end INTEGER NOT NULL CHECK (start >= 0 AND end <= 1440 AND start < end)
    );
    CREATE TABLE IF NOT EXISTS traffic (
      month TEXT PRIMARY KEY, audio INTEGER NOT NULL DEFAULT 0, video INTEGER NOT NULL DEFAULT 0,
      r2_class_a INTEGER NOT NULL DEFAULT 0
    );
  `);
  try { sqlite.exec('ALTER TABLE traffic ADD COLUMN r2_class_a INTEGER NOT NULL DEFAULT 0'); } catch { /* Column already exists. */ }
  return {
    query(sql, values = []) {
      const statement = sqlite.prepare(sql);
      const args = values.map(value => typeof value === 'boolean' ? Number(value) : value);
      if (!statement.columns().length) return { rows: [], rowCount: Number(statement.run(...args).changes) };
      const rows = statement.all(...args).map(row => {
        if ('id' in row) row.id = String(row.id);
        for (const key of ['active', 'published', 'cors']) if (key in row) row[key] = Boolean(row[key]);
        return row;
      });
      return { rows, rowCount: rows.length };
    },
    transaction(work) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const result = work();
        sqlite.exec('COMMIT');
        return result;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
    backup: destination => backup(sqlite, destination),
    close: () => sqlite.close(),
  };
}

export function audit(db, user, action, target = '') {
  db.query('INSERT INTO audit(actor,action,target) VALUES (?,?,?)', [user, action, String(target)]);
}
