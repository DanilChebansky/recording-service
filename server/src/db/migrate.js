import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './connection.js';

const serverDirectory = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const migrationsDirectory = resolve(serverDirectory, 'migrations');
const database = openDatabase();

try {
  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  const filenames = (await readdir(migrationsDirectory))
    .filter((filename) => filename.endsWith('.sql'))
    .sort();

  for (const filename of filenames) {
    const alreadyApplied = database
      .prepare('SELECT 1 FROM schema_migrations WHERE filename = ?')
      .get(filename);

    if (alreadyApplied) continue;

    const sql = await readFile(resolve(migrationsDirectory, filename), 'utf8');
    database.exec('BEGIN IMMEDIATE');
    try {
      database.exec(sql);
      database
        .prepare('INSERT INTO schema_migrations (filename, applied_at) VALUES (?, ?)')
        .run(filename, new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'));
      database.exec('COMMIT');
      console.log(`Applied migration: ${filename}`);
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
  }
} finally {
  database.close();
}
