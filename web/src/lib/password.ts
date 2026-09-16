import crypto from 'node:crypto';

const KEY_LENGTH = 64;
const SALT_LENGTH = 16;
const SCRYPT_PREFIX = 'scrypt$v1$';

/**
 * Hashes a plaintext password using scrypt with a cryptographically secure random salt.
 * Output format: scrypt$v1$<salt_hex>$<derivedKey_hex>
 */
export async function hashPassword(password: string): Promise<string> {
  if (!password || typeof password !== 'string') {
    throw new Error('Password must be a non-empty string');
  }

  const salt = crypto.randomBytes(SALT_LENGTH).toString('hex');

  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, KEY_LENGTH, (err, derivedKey) => {
      if (err) return reject(err);
      resolve(`${SCRYPT_PREFIX}${salt}$${derivedKey.toString('hex')}`);
    });
  });
}

/**
 * Verifies a plaintext password against a stored scrypt hash using constant-time comparison
 * to protect against timing side-channel attacks.
 */
export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (!password || !storedHash || typeof password !== 'string' || typeof storedHash !== 'string') {
    return false;
  }

  const parts = storedHash.split('$');
  if (parts.length !== 4 || parts[0] !== 'scrypt' || parts[1] !== 'v1') {
    return false;
  }

  const salt = parts[2];
  const expectedHash = parts[3];

  // Validate salt and expectedHash length to prevent malformed hex or zero-length buffer bugs
  if (salt.length !== SALT_LENGTH * 2 || expectedHash.length !== KEY_LENGTH * 2) {
    return false;
  }

  // Validate that strings are valid hex
  if (!/^[0-9a-fA-F]+$/.test(salt) || !/^[0-9a-fA-F]+$/.test(expectedHash)) {
    return false;
  }

  const expectedBuffer = Buffer.from(expectedHash, 'hex');
  if (expectedBuffer.length !== KEY_LENGTH) {
    return false;
  }

  return new Promise((resolve) => {
    crypto.scrypt(password, salt, expectedBuffer.length, (err, derivedKey) => {
      if (err) return resolve(false);
      try {
        const match = crypto.timingSafeEqual(expectedBuffer, derivedKey);
        resolve(match);
      } catch {
        resolve(false);
      }
    });
  });
}
