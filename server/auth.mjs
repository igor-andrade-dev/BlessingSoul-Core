import { createHash, randomBytes, scrypt as derive, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(derive);
const opts = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const dummyPassword = `${'0'.repeat(32)}:${'0'.repeat(128)}`;

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${(await scrypt(password, salt, 64, opts)).toString('hex')}`;
}

export async function verifyPassword(password, encoded) {
  const [salt, expected] = encoded.split(':');
  const actual = await scrypt(password, salt, 64, opts);
  return timingSafeEqual(actual, Buffer.from(expected, 'hex'));
}

export const issueToken = () => randomBytes(32).toString('hex');
export const digest = token => createHash('sha256').update(token).digest('hex');
