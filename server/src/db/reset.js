import { unlink } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { databasePath } from './connection.js';

const serverDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const projectDirectory = resolve(serverDirectory, '..');
const relativeDatabasePath = relative(projectDirectory, databasePath);

if (
  !relativeDatabasePath ||
  relativeDatabasePath === '..' ||
  relativeDatabasePath.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) ||
  isAbsolute(relativeDatabasePath)
) {
  throw new Error('Refusing to reset a database outside the project directory.');
}

for (const suffix of ['', '-wal', '-shm', '-journal']) {
  try {
    await unlink(`${databasePath}${suffix}`);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

const result = spawnSync(
  process.execPath,
  ['--experimental-sqlite', 'src/db/migrate.js'],
  { cwd: serverDirectory, env: process.env, stdio: 'inherit' },
);

if (result.error) throw result.error;
if (result.status !== 0) process.exitCode = result.status ?? 1;
