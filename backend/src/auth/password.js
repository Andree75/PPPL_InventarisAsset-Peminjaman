import { Buffer } from 'node:buffer';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const KEY_LENGTH = 64;

export function hashPassword(password) {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${scryptSync(password, salt, KEY_LENGTH).toString('hex')}`;
}

function parse(storedHash) {
  if (typeof storedHash !== 'string') return null;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return null;
  const [, saltHex, hashHex] = parts;
  if (!/^[0-9a-f]{32}$/.test(saltHex) || !/^[0-9a-f]{128}$/.test(hashHex)) return null;
  return { salt: Buffer.from(saltHex, 'hex'), hash: Buffer.from(hashHex, 'hex') };
}

export function verifyPassword(password, storedHash) {
  if (typeof password !== 'string') return false;
  const parsed = parse(storedHash);
  if (!parsed) {
    // Still pay the scrypt cost, but a malformed hash never authenticates.
    scryptSync(password, DUMMY_SALT, KEY_LENGTH);
    return false;
  }
  // parse() guarantees a 64-byte hash, so timingSafeEqual never sees mismatched lengths.
  return timingSafeEqual(scryptSync(password, parsed.salt, KEY_LENGTH), parsed.hash);
}

// Unknown usernames pay the same scrypt cost as real ones, so timing does not reveal which accounts exist.
const DUMMY_SALT = Buffer.alloc(16);