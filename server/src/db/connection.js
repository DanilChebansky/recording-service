import { mkdirSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const serverDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const projectDirectory = resolve(serverDirectory, '..');

const configuredPath = process.env.DATABASE_PATH?.trim();
const databasePath = configuredPath
  ? (isAbsolute(configuredPath) ? configuredPath : resolve(projectDirectory, configuredPath))
  : resolve(serverDirectory, 'data', 'booking.sqlite');

export function openDatabase() {
  mkdirSync(dirname(databasePath), { recursive: true });
  const database = new DatabaseSync(databasePath);
  database.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  return database;
}

export { databasePath };
