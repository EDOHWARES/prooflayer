import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export { decryptSensitiveString, encryptSensitiveString } from '@prooflayer/scanner-core';

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts as [string, string];
  const derived = scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return timingSafeEqual(derived, storedBuf);
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function generateApiKeyToken(): { rawKey: string; prefix: string; keyHash: string } {
  const secret = randomBytes(24).toString('hex');
  const rawKey = `pl_live_${secret}`;
  const prefix = rawKey.slice(0, 16);
  const keyHash = sha256Hex(rawKey);
  return { rawKey, prefix, keyHash };
}


