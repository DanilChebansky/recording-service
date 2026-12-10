import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const COST = 32_768;
const BLOCK_SIZE = 8;
const PARALLELIZATION = 1;
const KEY_LENGTH = 64;
const SALT_LENGTH = 16;
const MAX_MEMORY = 128 * 1024 * 1024;

export function hashPassword(password) {
  if (typeof password !== 'string' || password.length < 12) {
    throw new TypeError('Passwords must be strings of at least 12 characters.');
  }

  const salt = randomBytes(SALT_LENGTH);
  const derivedKey = scryptSync(password, salt, KEY_LENGTH, {
    N: COST,
    r: BLOCK_SIZE,
    p: PARALLELIZATION,
    maxmem: MAX_MEMORY,
  });

  return [
    'scrypt',
    COST,
    BLOCK_SIZE,
    PARALLELIZATION,
    salt.toString('hex'),
    derivedKey.toString('hex'),
  ].join('$');
}

export function verifyPassword(password, encodedHash) {
  if (typeof password !== 'string' || typeof encodedHash !== 'string') return false;

  const [algorithm, costText, blockSizeText, parallelizationText, saltHex, keyHex, extra] = encodedHash.split('$');
  if (algorithm !== 'scrypt' || extra !== undefined) return false;

  const cost = Number(costText);
  const blockSize = Number(blockSizeText);
  const parallelization = Number(parallelizationText);
  const salt = Buffer.from(saltHex ?? '', 'hex');
  const expectedKey = Buffer.from(keyHex ?? '', 'hex');

  if (
    !Number.isInteger(cost) || cost < 2 || cost > COST ||
    !Number.isInteger(blockSize) || blockSize < 1 || blockSize > 32 ||
    !Number.isInteger(parallelization) || parallelization < 1 || parallelization > 16 ||
    salt.length < 16 || expectedKey.length !== KEY_LENGTH
  ) {
    return false;
  }

  const actualKey = scryptSync(password, salt, expectedKey.length, {
    N: cost,
    r: blockSize,
    p: parallelization,
    maxmem: MAX_MEMORY,
  });

  return timingSafeEqual(actualKey, expectedKey);
}
