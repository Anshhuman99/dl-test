import { describe, it, expect } from 'vitest';
import { hashPassword, verifyPassword } from './password';

describe('Password Hashing and Verification Unit Tests', () => {
  it('hashes password with salt and returns correct format', async () => {
    const password = 'SecurePassword123!';
    const hash = await hashPassword(password);

    expect(hash).toBeDefined();
    expect(hash.startsWith('scrypt$v1$')).toBe(true);
    const parts = hash.split('$');
    expect(parts.length).toBe(4);
    expect(parts[2].length).toBe(32); // 16 bytes in hex = 32 chars
    expect(parts[3].length).toBe(128); // 64 bytes in hex = 128 chars
  });

  it('generates distinct hashes for identical passwords due to salt uniqueness', async () => {
    const password = 'SamePassword456!';
    const hash1 = await hashPassword(password);
    const hash2 = await hashPassword(password);

    expect(hash1).not.toBe(hash2);
    expect(await verifyPassword(password, hash1)).toBe(true);
    expect(await verifyPassword(password, hash2)).toBe(true);
  });

  it('successfully verifies a correct password against its hash', async () => {
    const password = 'CorrectHorseBatteryStaple!';
    const hash = await hashPassword(password);

    const isMatch = await verifyPassword(password, hash);
    expect(isMatch).toBe(true);
  });

  it('rejects an incorrect password', async () => {
    const password = 'CorrectPassword123!';
    const wrongPassword = 'WrongPassword123!';
    const hash = await hashPassword(password);

    const isMatch = await verifyPassword(wrongPassword, hash);
    expect(isMatch).toBe(false);
  });

  it('handles invalid or malformed hash strings gracefully without throwing', async () => {
    expect(await verifyPassword('test', '')).toBe(false);
    expect(await verifyPassword('test', 'not-a-hash')).toBe(false);
    expect(await verifyPassword('test', 'scrypt$v2$invalid$hash')).toBe(false);
    expect(await verifyPassword('test', 'scrypt$v1$invalid_hex$invalid_hex')).toBe(false);
  });

  it('throws when hashing empty or non-string passwords', async () => {
    await expect(hashPassword('')).rejects.toThrow();
    // @ts-expect-error test invalid type
    await expect(hashPassword(null)).rejects.toThrow();
  });
});
